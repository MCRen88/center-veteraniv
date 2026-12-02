// Checks for a signed application that do not need the IIT library:
// the signed payload format, the uploaded documents against their signed hashes,
// the signer name against the applicant and the signing time.
// The browser builds the same payload in src/lib/kepPayload.ts.

import crypto from 'node:crypto';

export const PAYLOAD_FORMAT = 'zoippo-qc-application/1';
export const DOC_CATEGORIES = ['passport', 'education', 'experience', 'other'];

export const MAX_DOCUMENTS = 40;
export const MAX_DOCUMENTS_BYTES = 30 * 1024 * 1024;
const MAX_FIELD_LENGTH = 500;
// The signature must be made shortly before the submission (the payload carries a nonce too).
// 24 hours leave time to sign the downloaded file in Дія or on id.gov.ua.
export const MAX_SIGNATURE_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

const APPLICANT_FIELDS = [
  'lname', 'fname', 'mname', 'birthdate', 'passport', 'phone', 'email',
  'level', 'education', 'university', 'field', 'experience'
];

export class ApplicationError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const fail = (message, status = 400) => {
  throw new ApplicationError(status, message);
};

/** Parses and validates the exact JSON string the applicant signed. */
export function parseSignedPayload(signedData) {
  if (typeof signedData !== 'string' || signedData.length === 0 || signedData.length > 64 * 1024) {
    fail('Відсутні або завеликі підписані дані заяви.');
  }
  let payload;
  try {
    payload = JSON.parse(signedData);
  } catch {
    fail('Підписані дані заяви пошкоджені.');
  }
  if (!payload || payload.format !== PAYLOAD_FORMAT) fail('Невідомий формат підписаної заяви.');
  if (typeof payload.nonce !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.nonce)) fail('Підписана заява не містить ідентифікатора.');
  if (typeof payload.createdAt !== 'string' || Number.isNaN(Date.parse(payload.createdAt))) fail('Підписана заява не містить дати.');

  const a = payload.applicant;
  if (!a || typeof a !== 'object') fail('Підписана заява не містить даних заявника.');
  const applicant = {};
  for (const key of APPLICANT_FIELDS) {
    const value = a[key] ?? '';
    if (typeof value !== 'string' || value.length > MAX_FIELD_LENGTH) fail(`Некоректне поле заяви: ${key}.`);
    applicant[key] = value.trim();
  }
  for (const key of ['lname', 'fname', 'birthdate', 'phone', 'email']) {
    if (!applicant[key]) fail('Заповніть усі обов’язкові поля заяви.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(applicant.birthdate)) fail('Некоректна дата народження.');
  if (applicant.experience && !/^\d{1,2}$/.test(applicant.experience)) fail('Некоректний стаж роботи.');

  if (!Array.isArray(payload.documents) || payload.documents.length > MAX_DOCUMENTS) fail('Некоректний перелік документів.');
  const documents = payload.documents.map((d) => {
    if (!d || !DOC_CATEGORIES.includes(d.category) || typeof d.name !== 'string' || d.name.length > 255
      || !Number.isInteger(d.size) || d.size < 0 || typeof d.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(d.sha256)) {
      fail('Некоректний опис документа в підписаній заяві.');
    }
    return { category: d.category, name: d.name, size: d.size, sha256: d.sha256 };
  });

  return { nonce: payload.nonce, createdAt: payload.createdAt, applicant, documents };
}

function decodeDataUrl(dataUrl) {
  const match = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(String(dataUrl || ''));
  if (!match || !match[2]) fail('Документ має бути переданий як base64 data URL.');
  return Buffer.from(match[3], 'base64');
}

/**
 * Compares the uploaded files with the documents listed in the signed payload
 * (same order, names and SHA-256), so every stored scan is covered by the signature.
 * Returns the uploaded documents in the shape the portal stores.
 */
export function matchDocuments(signedDocuments, uploaded) {
  const flat = [];
  for (const category of DOC_CATEGORIES) {
    const list = uploaded?.[category] ?? [];
    if (!Array.isArray(list)) fail('Некоректний перелік завантажених документів.');
    for (const item of list) flat.push({ category, item });
  }
  if (flat.length !== signedDocuments.length) fail('Перелік документів не збігається з підписаною заявою. Підпишіть заяву ще раз.');

  let total = 0;
  const stored = { passport: [], education: [], experience: [], other: [] };
  flat.forEach(({ category, item }, i) => {
    const signed = signedDocuments[i];
    const bytes = decodeDataUrl(item?.dataUrl);
    total += bytes.length;
    if (total > MAX_DOCUMENTS_BYTES) fail('Загальний розмір документів перевищує 30 МБ.', 413);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    if (signed.category !== category || signed.name !== item.name || signed.sha256 !== sha256 || signed.size !== bytes.length) {
      fail(`Документ «${String(item?.name || '').slice(0, 80)}» не збігається з підписаною заявою. Підпишіть заяву ще раз.`);
    }
    stored[category].push({
      name: signed.name,
      size: typeof item.size === 'string' ? item.size.slice(0, 32) : '',
      type: typeof item.type === 'string' ? item.type.slice(0, 100) : '',
      dataUrl: item.dataUrl,
      sha256
    });
  });
  return stored;
}

// Letters only, lower case, apostrophe variants unified: "Мар'яна" == "Марʼяна".
export function normalizeName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[ʼ’‘`´']/g, '')
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The certificate must name the applicant: surname and first name must match, and the patronymic too
 * when both have one. Both the full-name field and the CN are tried: some certificates (e.g. the ІСЕІ
 * test key) keep the surname only in the CN.
 */
export function signerMatchesApplicant(signer, applicant) {
  const split = (value) => normalizeName(value).split(/[\s-]+/).filter(Boolean);
  const need = [...split(applicant.lname), ...split(applicant.fname)];
  if (need.length === 0) return false;
  const patronymic = split(applicant.mname);
  const matches = (certName) => {
    const words = split(certName);
    if (words.length === 0) return false;
    const set = new Set(words);
    if (!need.every((w) => set.has(w))) return false;
    // A certificate without a patronymic is accepted; one with a different patronymic is not.
    if (patronymic.length > 0 && words.length > need.length) return patronymic.every((w) => set.has(w));
    return true;
  };
  return matches(signer.fullName) || matches(signer.cn);
}

/** Signing time from the signature: a timestamp (from data or signature) or the signing-time attribute. */
export function signingTime(result) {
  const t = result.time || {};
  return t.signTimeStamp || t.time || null;
}

export function checkSigningTime(result, payload, now = Date.now()) {
  const time = signingTime(result);
  if (!time) fail('Підпис не містить часу підписання. Підпишіть заяву ще раз.');
  const signedAt = Date.parse(time);
  if (signedAt > now + MAX_CLOCK_SKEW_MS) fail('Час підписання в майбутньому. Перевірте годинник пристрою.');
  if (now - signedAt > MAX_SIGNATURE_AGE_MS) fail('Підпис застарів. Підпишіть заяву ще раз.');
  const createdAt = Date.parse(payload.createdAt);
  if (Math.abs(createdAt - signedAt) > MAX_SIGNATURE_AGE_MS) fail('Дата заяви не відповідає часу підписання. Підпишіть заяву ще раз.');
  return new Date(signedAt).toISOString();
}

const isDer = (buf) => buf.length > 0 && buf[0] === 0x30;
const isZip = (buf) => buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;

/**
 * Returns the signature as base64 of its binary bytes (DER for CAdES .p7s or ZIP for ASiC .asice/.asics).
 * Accepts binary .p7s / .asice / .asics, base64-encoded text, or PEM files.
 */
export function normalizeSignature(fileBase64) {
  const raw = Buffer.from(String(fileBase64 || ''), 'base64');
  if (raw.length === 0) fail('Файл підпису порожній.');
  if (isDer(raw) || isZip(raw)) return raw.toString('base64');
  const text = raw.toString('latin1').replace(/-----(BEGIN|END)[^-]*-----/g, '').replace(/\s+/g, '');
  if (/^[A-Za-z0-9+/]+=*$/.test(text)) {
    const decoded = Buffer.from(text, 'base64');
    if (isDer(decoded) || isZip(decoded)) return decoded.toString('base64');
  }
  fail('Файл не схожий на підпис CAdES (.p7s) або ASiC (.asice, .asics). Оберіть формат CAdES або ASiC під час підписання.');
}

const SIGN_TYPES = { 1: 'CAdES-BES', 4: 'CAdES-T', 8: 'CAdES-C', 16: 'CAdES-X Long', 128: 'CAdES-X Long Trusted', 144: 'CAdES-X Long Trusted' };
const XADES_LEVELS = { 1: 'XAdES-B-B', 4: 'XAdES-B-T', 16: 'XAdES-B-LT', 32: 'XAdES-B-LTA' };
const KEY_TYPES = { 1: 'ДСТУ 4145', 2: 'RSA', 4: 'ECDSA' };

export function formatSignatureStandard(s) {
  if (s.container === 'ASiC-S' || s.container === 'ASiC-E') {
    const inner = s.asicSignType === 2
      ? (XADES_LEVELS[s.signType] || `XAdES (рівень ${s.signType})`)
      : (SIGN_TYPES[s.signType] || `CAdES (тип ${s.signType})`);
    return `${s.container} (${inner})`;
  }
  return SIGN_TYPES[s.signType] || `CAdES (тип ${s.signType})`;
}

/** Short description of one verified signer (for the admin verification tab). */
export function describeSigner(s) {
  return {
    name: s.signer.fullName || s.signer.cn,
    drfo: s.signer.drfo || '',
    edrpou: s.signer.edrpou || '',
    org: s.signer.org || '',
    title: s.signer.title || '',
    issuer: s.signer.issuerCN,
    serial: s.signer.serial,
    level: s.certificate.isQSCD
      ? 'Кваліфікований електронний підпис (КЕП)'
      : 'Удосконалений електронний підпис на основі кваліфікованого сертифіката',
    format: formatSignatureStandard(s),
    signedAt: s.time.signTimeStamp || s.time.time || null,
    timeIsTimestamp: Boolean(s.time.signTimeStamp || s.time.isTimeStamp),
    certValidFrom: s.certificate.validFrom,
    certValidTo: s.certificate.validTo,
    isTimeStampAuthority: s.certificate.isTimeStampAuthority
  };
}

/** Builds the signature_details object stored with the application (shape of src/lib/database.types.ts). */
export function buildSignatureDetails({ result, signedAt, signedData, signature, documents, verifiedAt }) {
  const qualified = result.certificate.isQSCD;
  return {
    status: 'verified',
    type: qualified
      ? 'Кваліфікований електронний підпис (КЕП)'
      : 'Удосконалений електронний підпис на основі кваліфікованого сертифіката',
    standard: `${formatSignatureStandard(result)}, ${KEY_TYPES[result.certificate.publicKeyType] || 'алгоритм невідомий'}`,
    signerName: result.signer.fullName || result.signer.cn,
    signerDrfo: result.signer.drfo || '',
    issuer: result.signer.issuerCN,
    serialNumber: result.signer.serial,
    timestamp: signedAt,
    signature,
    certificate: result.certificate.der || '',
    signedData,
    ocspStatus: result.offline
      ? 'Статус сертифіката не перевірявся (тестовий офлайн-режим сервера)'
      : 'Сертифікат чинний: перевірено сервером порталу (OCSP КНЕДП, ланцюг до ЦЗО) на момент подачі',
    verification: {
      verifiedAt,
      library: 'IIT EUSignCP-JS',
      offline: result.offline,
      isQSCD: qualified,
      certValidFrom: result.certificate.validFrom,
      certValidTo: result.certificate.validTo,
      signerEdrpou: result.signer.edrpou || '',
      signerOrg: result.signer.org || '',
      signerTitle: result.signer.title || ''
    },
    uploaded_documents: documents
  };
}
