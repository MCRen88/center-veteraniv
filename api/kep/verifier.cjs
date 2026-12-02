// Worker thread that verifies CAdES signatures with the IIT EUSignCP JavaScript library
// ("Бібліотека підпису користувача ЦСК з JavaScript-інтерфейсом ... NodeJS", see docs/kep-verification.md).
//
// The library is an Emscripten build that runs synchronously and makes its OCSP/TSP requests
// through a synchronous XMLHttpRequest polyfill (a child `node` process plus temp files),
// so it runs here, off the main thread of the api service.
//
// Environment:
//   KEP_LIB_DIR   directory with euscpt.js, euscpm.js, euscp.js (Usage/NodeJS/lib of the IIT archive)
//   KEP_DATA_DIR  directory with CAs.json and CACertificates.p7b (trusted КНЕДП list)
//   KEP_TMP_DIR   writable directory for the polyfill temp files (default: os.tmpdir())
//   KEP_OFFLINE   "1" = do not contact OCSP/TSP servers (tests only; certificate status is not checked)
//   KEP_MAX_DATA_MB  largest signed file the library accepts (default 20; the vendor default is 5)
//
// Messages: { id, cmd: 'verify', data: Uint8Array | null, sign: string (base64) }
//   data = null: the signature must contain the data (enveloped CAdES); the data is returned.
// Replies:  { id, ok: true, result } | { id, ok: false, error: { code, message } }
//

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { parentPort } = require('worker_threads');
const { loadIitLibrary } = require('./iit-loader.cjs');
const { libraryTimeToIso } = require('./library-time.cjs');

const LIB_DIR = process.env.KEP_LIB_DIR || '/app/vendor/iit/lib';
const DATA_DIR = process.env.KEP_DATA_DIR || '/app/vendor/iit/data';
const TMP_DIR = process.env.KEP_TMP_DIR || os.tmpdir();
const OFFLINE = process.env.KEP_OFFLINE === '1';

// Name of the State Certification Centre (ЦЗО) host, as in the IIT VerifySign sample.
const CZO_SERVER = 'czo.gov.ua';

// The Emscripten runtime re-throws every uncaught exception from line 1 of its 8 MB script, so Node prints
// that whole line and the real error is lost. Report the error itself first.
process.on('uncaughtException', (err) => {
  console.error('KEP verifier uncaught exception:', (err && (err.stack || err.message)) || err);
  process.exit(1);
});

let libraryLoaded = false;
const iit = loadIitLibrary(LIB_DIR, {
  maxDataMb: Number(process.env.KEP_MAX_DATA_MB || 20),
  onInitialized: (isInitialized) => { libraryLoaded = isInitialized; }
});
const euSign = iit.EUSignCP();

function readCAs() {
  const text = fs.readFileSync(path.join(DATA_DIR, 'CAs.json'), 'utf8').replace(/^﻿/, '');
  return JSON.parse(text.replace(/\\'/g, "'"));
}

function hostOf(uri) {
  if (!uri) return '';
  return uri.includes('://') ? uri.split('/')[2] : uri.split('/')[0];
}

// Settings follow the IIT VerifySign sample (euverifysign.worker.js), with direct access instead of
// the browser proxy handler.
function applySettings() {
  const CAs = readCAs();

  euSign.SetJavaStringCompliant(true);
  euSign.SetCharset('UTF-8');
  euSign.SetXMLHTTPTempDir(TMP_DIR);

  let s = euSign.CreateFileStoreSettings();
  s.SetPath('');
  s.SetSaveLoadedCerts(true);
  euSign.SetFileStoreSettings(s);

  s = euSign.CreateModeSettings();
  s.SetOfflineMode(OFFLINE);
  euSign.SetModeSettings(s);

  s = euSign.CreateProxySettings();
  euSign.SetProxySettings(s);

  s = euSign.CreateTSPSettings();
  euSign.SetTSPSettings(s);

  s = euSign.CreateOCSPSettings();
  if (!OFFLINE) {
    s.SetUseOCSP(true);
    s.SetBeforeStore(true);
    s.SetAddress('');
    s.SetPort('80');
  }
  euSign.SetOCSPSettings(s);

  s = euSign.CreateCMPSettings();
  euSign.SetCMPSettings(s);

  s = euSign.CreateLDAPSettings();
  euSign.SetLDAPSettings(s);

  // OCSP responder of each КНЕДП, found by the issuer CN of the signer certificate.
  s = euSign.CreateOCSPAccessInfoModeSettings();
  s.SetEnabled(true);
  euSign.SetOCSPAccessInfoModeSettings(s);
  s = euSign.CreateOCSPAccessInfoSettings();
  for (const ca of CAs) {
    s.SetAddress(ca.ocspAccessPointAddress);
    s.SetPort(ca.ocspAccessPointPort);
    for (const cn of ca.issuerCNs) {
      s.SetIssuerCN(cn);
      euSign.SetOCSPAccessInfoSettings(s);
    }
  }

  // Node has no CORS limits: register every КНЕДП host (not only those with browser directAccess/CORS)
  // so OCSP/TSP requests go straight to all 33 CAs (including UkrSibbank, Ukrgasbank, Oschadbank, monobank, etc.).
  euSign.SetXMLHTTPDirectAccess(true);
  const hosts = new Set([CZO_SERVER]);
  for (const ca of CAs) {
    for (const uri of [ca.address, ca.tspAddress, ca.cmpAddress, ca.ocspAccessPointAddress]) {
      const host = hostOf(uri);
      if (host) hosts.add(host);
    }
  }
  for (const host of hosts) euSign.AddXMLHTTPDirectAccessAddress(host);

  euSign.SaveCertificates(new Uint8Array(fs.readFileSync(path.join(DATA_DIR, 'CACertificates.p7b'))));
}

let initialized = false;

function ensureInitialized() {
  if (initialized) return;
  if (!libraryLoaded) {
    throw Object.assign(new Error('IIT library is not loaded yet'), { code: 'library_not_ready' });
  }
  if (!euSign.IsInitialized()) euSign.Initialize();
  if (euSign.DoesNeedSetSettings()) applySettings();
  // Check the certificate chain at the signing time (timestamp), not only now. Not used by the vendor
  // samples and not documented, so a library that does not know it only logs a warning.
  try {
    euSign.SetRuntimeParameter(iit.EU_CHECK_CERT_CHAIN_ON_SIGN_TIME_PARAMETER, true);
  } catch (e) {
    console.warn(`KEP verifier: ${iit.EU_CHECK_CERT_CHAIN_ON_SIGN_TIME_PARAMETER} not set: ${e.message || e}`);
  }
  initialized = true;
}

// Names the library call that failed, so an error such as "Невірний параметр" points to its cause.
function step(name, fn) {
  try {
    return fn();
  } catch (e) {
    if (e && typeof e === 'object') {
      if (!e.step) e.step = name;
      throw e;
    }
    throw Object.assign(new Error(String(e)), { step: name });
  }
}

const iso = libraryTimeToIso;

function signerResult(signInfo, certificate, signType) {
  const owner = signInfo.GetOwnerInfo();
  const time = signInfo.GetTimeInfo();
  const cert = certificate.GetInfoEx();
  const certData = certificate.GetData();
  return {
    signer: {
      cn: owner.GetSubjCN(),
      fullName: owner.GetSubjFullName(),
      drfo: owner.GetSubjDRFOCode(),
      edrpou: owner.GetSubjEDRPOUCode(),
      org: owner.GetSubjOrg(),
      title: owner.GetSubjTitle(),
      issuer: owner.GetIssuer(),
      issuerCN: owner.GetIssuerCN(),
      serial: owner.GetSerial()
    },
    time: {
      available: Boolean(time.IsTimeAvail()),
      isTimeStamp: Boolean(time.IsTimeAvail() && time.IsTimeStamp()),
      time: time.IsTimeAvail() ? iso(time.GetTime()) : null,
      signTimeStamp: time.IsSignTimeStampAvail() ? iso(time.GetSignTimeStamp()) : null
    },
    certificate: {
      validFrom: iso(cert.GetCertBeginTime()),
      validTo: iso(cert.GetCertEndTime()),
      isQSCD: Boolean(cert.IsQSCD()),
      publicKeyType: cert.GetPublicKeyType(),
      policies: cert.GetPolicies(),
      isTimeStampAuthority: String(cert.GetExtKeyUsages() || '').includes(iit.UA_OID_EXT_KEY_USAGE_STAMP),
      der: certData ? Buffer.from(certData).toString('base64') : null
    },
    signType
  };
}

// Verifies every signer of a CAdES (.p7s) or ASiC-S / ASiC-E (.asics / .asice) signature.
// An enveloped CAdES or ASiC container is verified with its embedded data and that data is returned;
// a detached CAdES signature needs `data`.
// Throws when a signature does not match the data, the chain does not lead to a trusted КНЕДП,
// or the certificate status (OCSP) is bad or cannot be obtained.
function isZip(bytes) {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

function verifyAsic(context, sign) {
  let asicType;
  try {
    asicType = euSign.ASiCGetASiCType(sign);
  } catch (e) {
    throw Object.assign(new Error(`Not an ASiC signature: ${e.message || e}`), { code: 'bad_format', step: 'ASiCGetASiCType' });
  }
  if (asicType !== iit.EU_ASIC_TYPE_S && asicType !== iit.EU_ASIC_TYPE_E) {
    throw Object.assign(new Error(`Unknown ASiC type: ${asicType}`), { code: 'bad_format', step: 'ASiCGetASiCType' });
  }
  const container = asicType === iit.EU_ASIC_TYPE_S ? 'ASiC-S' : 'ASiC-E';
  const asicSignType = step('ASiCGetSignType', () => euSign.ASiCGetSignType(sign));
  const signsCount = step('ASiCGetSignsCount', () => euSign.ASiCGetSignsCount(sign));
  if (signsCount < 1) {
    throw Object.assign(new Error('The ASiC container has no signers'), { code: 'signers_count' });
  }

  const signers = [];
  for (let i = 0; i < signsCount; i++) {
    const signInfo = step('ASiCVerifyData', () => euSign.ASiCVerifyData(i, sign));
    const certificate = step('CtxASiCGetSignerInfo', () => euSign.CtxASiCGetSignerInfo(context, i, sign));
    const signType = step('ASiCGetSignLevel', () => euSign.ASiCGetSignLevel(i, sign));
    const references = step('ASiCGetSignReferences', () => euSign.ASiCGetSignReferences(i, sign)) || [];
    const allContentCovered = Boolean(step('ASiCIsAllContentCovered', () => euSign.ASiCIsAllContentCovered(i, sign)));
    signers.push({
      ...signerResult(signInfo, certificate, signType),
      container,
      asicSignType,
      references,
      allContentCovered
    });
  }

  const references = signers[0].references || [];
  let content = null;
  let contentName = null;
  if (references.length === 1) {
    contentName = references[0];
    const refBytes = step('ASiCGetReference', () => euSign.ASiCGetReference(sign, contentName));
    content = refBytes ? Buffer.from(refBytes).toString('base64') : null;
  }

  return {
    ...signers[0],
    signers,
    container,
    asicSignType,
    internal: true,
    references,
    allContentCovered: signers.every((s) => s.allContentCovered),
    contentName,
    data: content,
    offline: OFFLINE
  };
}

function verify(data, signBase64) {
  ensureInitialized();
  // The vendor samples pass the signature as bytes; every call below accepts Uint8Array.
  const sign = new Uint8Array(Buffer.from(signBase64, 'base64'));

  const context = step('CtxCreate', () => euSign.CtxCreate());
  try {
    if (isZip(sign)) return verifyAsic(context, sign);

    let internal;
    try {
      internal = euSign.IsDataInSignedDataAvailable(sign);
    } catch (e) {
      throw Object.assign(new Error(`Not a CAdES signature: ${e.message || e}`), { code: 'bad_format', step: 'IsDataInSignedDataAvailable' });
    }
    if (!internal && data === null) {
      throw Object.assign(new Error('Detached signature: the signed file is required'), { code: 'data_required' });
    }
    const signsCount = step('CtxGetSignsCount', () => euSign.CtxGetSignsCount(context, sign));
    if (signsCount < 1) {
      throw Object.assign(new Error('The file has no signers'), { code: 'signers_count' });
    }

    const signers = [];
    let content = null;
    for (let i = 0; i < signsCount; i++) {
      const signInfo = internal
        ? step('CtxVerifyDataInternal', () => euSign.CtxVerifyDataInternal(context, i, sign))
        : step('CtxVerifyData', () => euSign.CtxVerifyData(context, data, i, sign));
      if (internal && content === null) content = signInfo.GetData();
      const certificate = step('CtxGetSignerInfo', () => euSign.CtxGetSignerInfo(context, i, sign));
      const signType = step('GetSignType', () => euSign.GetSignType(i, sign));
      signers.push({ ...signerResult(signInfo, certificate, signType), container: 'CAdES' });
    }

    return {
      // The first signer is kept at the top level for the application flow.
      ...signers[0],
      signers,
      container: 'CAdES',
      internal,
      contentName: null,
      references: null,
      allContentCovered: true,
      data: content ? Buffer.from(content).toString('base64') : null,
      offline: OFFLINE
    };
  } finally {
    euSign.CtxFree(context);
  }
}

function toError(e) {
  const where = e && e.step ? `${e.step}: ` : '';
  if (e && typeof e.errorCode === 'number') {
    return { code: `eu_${e.errorCode}`, euCode: e.errorCode, message: `${where}${String(e.message || '')}` };
  }
  return { code: (e && e.code) || 'internal', message: `${where}${String((e && e.message) || e)}` };
}

function waitForLibrary(timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (libraryLoaded) return resolve();
      if (Date.now() - started > timeoutMs) return reject(new Error('IIT library load timeout'));
      setTimeout(tick, 10);
    };
    tick();
  });
}

waitForLibrary()
  .then(() => {
    ensureInitialized();
    parentPort.postMessage({ ready: true, offline: OFFLINE });
  })
  .catch((e) => parentPort.postMessage({ ready: false, error: toError(e) }));

parentPort.on('message', (msg) => {
  if (!msg || msg.cmd !== 'verify') {
    parentPort.postMessage({ id: msg && msg.id, ok: false, error: { code: 'bad_command', message: 'Unknown command' } });
    return;
  }
  try {
    const data = msg.data === null || msg.data === undefined ? null : new Uint8Array(msg.data);
    const result = verify(data, String(msg.sign));
    parentPort.postMessage({ id: msg.id, ok: true, result });
  } catch (e) {
    parentPort.postMessage({ id: msg.id, ok: false, error: toError(e) });
  }
});
