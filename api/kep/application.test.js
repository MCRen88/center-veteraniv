// Unit tests for the library-independent checks of a signed application: node --test kep/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  PAYLOAD_FORMAT, ApplicationError, parseSignedPayload, matchDocuments,
  normalizeName, signerMatchesApplicant, checkSigningTime, buildSignatureDetails
} from './application.js';

const fileBytes = Buffer.from('%PDF-1.4 test scan');
const dataUrl = `data:application/pdf;base64,${fileBytes.toString('base64')}`;
const sha = crypto.createHash('sha256').update(fileBytes).digest('hex');

function payload(overrides = {}) {
  return {
    format: PAYLOAD_FORMAT,
    nonce: '6f1c2d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f',
    createdAt: '2026-12-01T10:00:00.000Z',
    applicant: {
      lname: 'Мар’яненко', fname: 'Олена', mname: 'Іванівна', birthdate: '1990-05-01', passport: 'АА 123456',
      phone: '+380501112233', email: 'test@example.org', level: 'Фахівець із супроводу',
      education: 'Бакалавр', university: '', field: '', experience: '3'
    },
    documents: [{ category: 'passport', name: 'passport.pdf', size: fileBytes.length, sha256: sha }],
    ...overrides
  };
}

test('parseSignedPayload accepts a valid payload', () => {
  const p = parseSignedPayload(JSON.stringify(payload()));
  assert.equal(p.applicant.lname, 'Мар’яненко');
  assert.equal(p.documents.length, 1);
});

test('parseSignedPayload rejects a wrong format, missing fields and bad JSON', () => {
  assert.throws(() => parseSignedPayload(JSON.stringify(payload({ format: 'x' }))), ApplicationError);
  const noName = payload();
  noName.applicant.fname = '';
  assert.throws(() => parseSignedPayload(JSON.stringify(noName)), ApplicationError);
  assert.throws(() => parseSignedPayload('{'), ApplicationError);
  assert.throws(() => parseSignedPayload(''), ApplicationError);
});

test('matchDocuments accepts files that match the signed hashes', () => {
  const p = parseSignedPayload(JSON.stringify(payload()));
  const stored = matchDocuments(p.documents, { passport: [{ name: 'passport.pdf', size: '1 KB', dataUrl }] });
  assert.equal(stored.passport[0].sha256, sha);
});

test('matchDocuments rejects a changed, extra or renamed file', () => {
  const p = parseSignedPayload(JSON.stringify(payload()));
  const changed = `data:application/pdf;base64,${Buffer.from('other').toString('base64')}`;
  assert.throws(() => matchDocuments(p.documents, { passport: [{ name: 'passport.pdf', dataUrl: changed }] }), ApplicationError);
  assert.throws(() => matchDocuments(p.documents, {
    passport: [{ name: 'passport.pdf', dataUrl }], other: [{ name: 'x.pdf', dataUrl }]
  }), ApplicationError);
  assert.throws(() => matchDocuments(p.documents, { passport: [{ name: 'renamed.pdf', dataUrl }] }), ApplicationError);
  assert.throws(() => matchDocuments(p.documents, { education: [{ name: 'passport.pdf', dataUrl }] }), ApplicationError);
});

test('normalizeName unifies apostrophes and case', () => {
  assert.equal(normalizeName("Мар'ЯНА"), normalizeName('марʼяна'));
  assert.equal(normalizeName('  Іваненко   Петро '), 'іваненко петро');
});

test('signerMatchesApplicant compares the certificate name with the applicant', () => {
  const a = payload().applicant;
  assert.ok(signerMatchesApplicant({ fullName: "МАР'ЯНЕНКО ОЛЕНА ІВАНІВНА" }, a));
  assert.ok(signerMatchesApplicant({ fullName: '', cn: 'Марʼяненко Олена Іванівна' }, a));
  assert.ok(signerMatchesApplicant({ fullName: 'Мар’яненко Олена' }, a));
  assert.ok(!signerMatchesApplicant({ fullName: 'Мар’яненко Олена Петрівна' }, a));
  assert.ok(!signerMatchesApplicant({ fullName: 'Іваненко Олена Іванівна' }, a));
  assert.ok(!signerMatchesApplicant({ fullName: '', cn: '' }, a));
  // ІСЕІ test key: the surname is only in the CN.
  const t = { ...a, lname: 'ТЕСТ', fname: 'Фізична', mname: 'Особа' };
  assert.ok(signerMatchesApplicant({ fullName: 'Фізична Особа', cn: 'ТЕСТ Фізична Особа' }, t));
  assert.ok(!signerMatchesApplicant({ fullName: 'Фізична Особа', cn: 'Фізична Особа' }, t));
});

test('checkSigningTime requires a recent signing time', () => {
  const p = parseSignedPayload(JSON.stringify(payload()));
  const now = Date.parse('2026-12-01T10:30:00.000Z');
  const ok = { time: { signTimeStamp: '2026-12-01T10:01:00.000Z', time: null } };
  assert.equal(checkSigningTime(ok, p, now), '2026-12-01T10:01:00.000Z');
  assert.throws(() => checkSigningTime({ time: {} }, p, now), ApplicationError);
  assert.throws(() => checkSigningTime({ time: { time: '2026-11-30T10:00:00.000Z' } }, p, now), ApplicationError);
  assert.throws(() => checkSigningTime({ time: { time: '2026-12-01T11:00:00.000Z' } }, p, now), ApplicationError);
});

test('buildSignatureDetails marks the result as verified by the server', () => {
  const result = {
    signer: { cn: 'Мар’яненко Олена', fullName: 'Мар’яненко Олена Іванівна', drfo: '1234567890', issuerCN: 'КНЕДП Тест', serial: 'AB' },
    certificate: { isQSCD: true, publicKeyType: 1, der: 'MII=', validFrom: null, validTo: null },
    signType: 16,
    offline: false
  };
  const d = buildSignatureDetails({ result, signedAt: 't', signedData: '{}', signature: 'MIA=', documents: {}, verifiedAt: 'v' });
  assert.equal(d.status, 'verified');
  assert.equal(d.signerDrfo, '1234567890');
  assert.match(d.standard, /CAdES-X Long, ДСТУ 4145/);
  assert.match(d.type, /КЕП/);
});

test('normalizeSignature accepts binary, base64-text, PEM .p7s and ASiC ZIP files', async () => {
  const { normalizeSignature } = await import('./application.js');
  const der = Buffer.from([0x30, 0x82, 0x01, 0x02, 0x06, 0x09]);
  const b64 = der.toString('base64');
  assert.equal(normalizeSignature(b64), b64);
  assert.equal(normalizeSignature(Buffer.from(b64).toString('base64')), b64);
  const pem = `-----BEGIN PKCS7-----\n${b64}\n-----END PKCS7-----\n`;
  assert.equal(normalizeSignature(Buffer.from(pem).toString('base64')), b64);
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
  const zipB64 = zip.toString('base64');
  assert.equal(normalizeSignature(zipB64), zipB64);
  assert.equal(normalizeSignature(Buffer.from(zipB64).toString('base64')), zipB64);
  assert.throws(() => normalizeSignature(Buffer.from('hello world').toString('base64')), ApplicationError);
  assert.throws(() => normalizeSignature(''), ApplicationError);
});

test('describeSigner summarises CAdES and ASiC verified signers', async () => {
  const { describeSigner } = await import('./application.js');
  const base = {
    signer: { cn: 'Іваненко Петро', fullName: 'Іваненко Петро Іванович', drfo: '1', edrpou: '', org: '', title: '', issuerCN: 'КНЕДП', serial: 'S' },
    time: { signTimeStamp: '2026-12-01T10:00:00.000Z', time: null, isTimeStamp: false },
    certificate: { isQSCD: false, validFrom: 'a', validTo: 'b', isTimeStampAuthority: false }
  };
  const d = describeSigner({ ...base, signType: 1 });
  assert.equal(d.name, 'Іваненко Петро Іванович');
  assert.equal(d.format, 'CAdES-BES');
  assert.match(d.level, /Удосконалений/);
  assert.equal(d.timeIsTimestamp, true);

  const asicCades = describeSigner({ ...base, container: 'ASiC-E', asicSignType: 1, signType: 16 });
  assert.equal(asicCades.format, 'ASiC-E (CAdES-X Long)');
  const asicXades = describeSigner({ ...base, container: 'ASiC-S', asicSignType: 2, signType: 4 });
  assert.equal(asicXades.format, 'ASiC-S (XAdES-B-T)');
});
