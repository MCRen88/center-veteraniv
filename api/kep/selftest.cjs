// Self-test of the KEP verifier inside the api image, with an IIT test key.
//   docker run --rm -e KEP_DATA_DIR=/app/vendor/iit/data-test [-e KEP_OFFLINE=1] \
//     -v /path/to/keys:/keys:ro <api image> node kep/selftest.cjs /keys/Key-6.pfx <password> [/keys/cert.cer ...]
// Certificate files of the key (.cer, DER or base64 text) are needed offline: online the library
// downloads them from the CA (CMP).
// KEP_SELFTEST_SUBMIT=<api base URL> (e.g. http://host.docker.internal:54474) also submits the signed
// application to POST /api/applications, as the browser does. The api must trust the same CA
// (KEP_DATA_DIR=/app/vendor/iit/data-test) and the email selftest@example.invalid needs a verified code.
// It signs a sample application payload with the test key (IIT library, CAdES-X Long when online),
// verifies it through kep/index.js (the same worker the api uses), runs the application checks,
// and expects a tampered payload to be rejected. Exit code 0 = all checks passed.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const [keyFile, password, ...certFiles] = process.argv.slice(2);
if (!keyFile || password === undefined) {
  console.error('Usage: node kep/selftest.cjs <key file> <password>');
  process.exit(2);
}
const LIB_DIR = process.env.KEP_LIB_DIR || '/app/vendor/iit/lib';
const DATA_DIR = process.env.KEP_DATA_DIR || '/app/vendor/iit/data-test';
const OFFLINE = process.env.KEP_OFFLINE === '1';
// Issuer of the IIT test keys (as in the vendor NodeJS sample); its TSP/OCSP come from CAs.json.
const ISSUER_CN = process.env.KEP_TEST_ISSUER || 'Тестовий надавач електронних довірчих послуг';
const SUBMIT_URL = process.env.KEP_SELFTEST_SUBMIT || '';

// The Emscripten runtime re-throws uncaught exceptions from line 1 of its 8 MB script; print the error itself.
process.on('uncaughtException', (err) => {
  console.error('selftest uncaught exception:', (err && (err.stack || err.message)) || err);
  process.exit(1);
});

let libraryLoaded = false;
const iit = require('./iit-loader.cjs').loadIitLibrary(LIB_DIR, {
  maxDataMb: 20,
  onInitialized: (isInitialized) => { libraryLoaded = isInitialized; }
});
const euSign = iit.EUSignCP();

function waitForLibrary() {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (libraryLoaded) return resolve();
      if (Date.now() - started > 120000) return reject(new Error('IIT library load timeout'));
      setTimeout(tick, 10);
    };
    tick();
  });
}

// Signing settings: TSP/OCSP of the test CA (from CAs.json) when online.
function setupSigner(issuerCN) {
  const CAs = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'CAs.json'), 'utf8').replace(/^﻿/, ''));
  const ca = CAs.find((c) => c.issuerCNs.includes(issuerCN)) || null;
  euSign.Initialize();
  euSign.SetJavaStringCompliant(true);
  euSign.SetCharset('UTF-8');
  euSign.SetXMLHTTPTempDir(require('os').tmpdir());
  euSign.SetXMLHTTPDirectAccess(true);
  let s = euSign.CreateFileStoreSettings(); s.SetPath(''); s.SetSaveLoadedCerts(false); euSign.SetFileStoreSettings(s);
  s = euSign.CreateModeSettings(); s.SetOfflineMode(OFFLINE || !ca); euSign.SetModeSettings(s);
  s = euSign.CreateProxySettings(); euSign.SetProxySettings(s);
  s = euSign.CreateTSPSettings();
  s.SetGetStamps(!OFFLINE && Boolean(ca));
  if (!OFFLINE && ca) { s.SetAddress(ca.tspAddress); s.SetPort(ca.tspAddressPort); }
  euSign.SetTSPSettings(s);
  s = euSign.CreateOCSPSettings();
  if (!OFFLINE && ca) { s.SetUseOCSP(true); s.SetBeforeStore(true); s.SetAddress(ca.ocspAccessPointAddress); s.SetPort(ca.ocspAccessPointPort || '80'); }
  euSign.SetOCSPSettings(s);
  s = euSign.CreateCMPSettings(); s.SetUseCMP(false); euSign.SetCMPSettings(s);
  s = euSign.CreateLDAPSettings(); euSign.SetLDAPSettings(s);
  if (ca && !OFFLINE) {
    for (const host of [ca.address, ca.tspAddress, ca.ocspAccessPointAddress]) {
      if (host) euSign.AddXMLHTTPDirectAccessAddress(host.split('/')[0]);
    }
  }
  euSign.SaveCertificates(new Uint8Array(fs.readFileSync(path.join(DATA_DIR, 'CACertificates.p7b'))));
}

let failures = 0;
const check = (ok, label, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failures++;
};

(async () => {
  const { verifyDetached, verifySignature, warmUp } = await import('./index.js');
  const app = await import('./application.js');
  const verifierReady = warmUp();

  await waitForLibrary();
  setupSigner(ISSUER_CN);
  for (const certFile of certFiles) {
    let bytes = fs.readFileSync(certFile);
    if (bytes[0] !== 0x30) {
      // A certificate saved as base64 text (or PEM).
      bytes = Buffer.from(bytes.toString('latin1').replace(/-----(BEGIN|END)[^-]*-----/g, '').replace(/\s+/g, ''), 'base64');
    }
    if (certFile.toLowerCase().endsWith('.p7b')) euSign.SaveCertificates(new Uint8Array(bytes));
    else euSign.SaveCertificate(new Uint8Array(bytes));
    console.log(`loaded certificate file ${path.basename(certFile)} (${bytes.length} bytes)`);
  }
  euSign.ReadPrivateKeyBinary(new Uint8Array(fs.readFileSync(keyFile)), password);
  const owner = euSign.GetPrivateKeyOwnerInfo();
  const fullName = owner.GetSubjFullName() || owner.GetSubjCN();
  console.log(`key owner: ${fullName} | issuer: ${owner.GetIssuerCN()} | DRFO: ${owner.GetSubjDRFOCode() || '—'}`);

  // A payload in the format the browser builds (src/lib/kepPayload.ts), named after the key owner.
  const [lname = 'Тест', fname = 'Тест', mname = ''] = String(fullName).split(/\s+/);
  const scan = Buffer.from('%PDF-1.4 selftest');
  const payload = {
    format: app.PAYLOAD_FORMAT,
    nonce: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    applicant: {
      lname, fname, mname, birthdate: '1990-01-01', passport: 'АА 000000', phone: '+380000000000',
      email: 'selftest@example.invalid', level: 'Фахівець із супроводу', education: 'Бакалавр',
      university: '', field: '', experience: '1'
    },
    documents: [{ category: 'passport', name: 'scan.pdf', size: scan.length, sha256: crypto.createHash('sha256').update(scan).digest('hex') }]
  };
  const signedData = JSON.stringify(payload);
  const data = Buffer.from(signedData, 'utf8');

  let signature;
  try {
    // Detached signature, base64 (as in the vendor NodeJS sample); online it carries a TSP timestamp.
    signature = euSign.SignData(new Uint8Array(data), true);
    check(typeof signature === 'string' && signature.length > 100, 'test key signs the payload', `${signature.length} base64 chars`);
  } catch (e) {
    check(false, 'test key signs the payload', `${e.errorCode ?? ''} ${e.message || e}`);
    process.exit(1);
  }

  await verifierReady.catch((e) => check(false, 'verifier worker starts', e.message));

  try {
    const result = await verifyDetached(new Uint8Array(data), signature);
    check(true, 'verifier accepts the valid signature');
    console.log(JSON.stringify({ signer: result.signer, time: result.time, cert: { ...result.certificate, der: undefined }, signType: result.signType, offline: result.offline }, null, 2));
    check(app.signerMatchesApplicant(result.signer, payload.applicant), 'signer name matches the applicant');
    try {
      const parsed = app.parseSignedPayload(signedData);
      app.checkSigningTime(result, parsed);
      check(true, 'signing time is present and fresh');
    } catch (e) {
      check(false, 'signing time is present and fresh', e.message);
    }
    try {
      app.matchDocuments(app.parseSignedPayload(signedData).documents, { passport: [{ name: 'scan.pdf', dataUrl: `data:application/pdf;base64,${scan.toString('base64')}` }] });
      check(true, 'scan matches its signed hash');
    } catch (e) {
      check(false, 'scan matches its signed hash', e.message);
    }
  } catch (e) {
    check(false, 'verifier accepts the valid signature', `${e.code} ${e.euCode ?? ''} ${e.message}`);
  }

  const tampered = Buffer.from(signedData.replace('"experience":"1"', '"experience":"9"'), 'utf8');
  try {
    await verifyDetached(new Uint8Array(tampered), signature);
    check(false, 'verifier rejects tampered data');
  } catch (e) {
    // A rejection must come from the signature check itself, not from a bad call (EU error 2 = bad parameter).
    const realRejection = typeof e.euCode === 'number' && e.euCode !== 2;
    check(realRejection, 'verifier rejects tampered data', `${e.code} ${e.euCode ?? ''} ${e.message}`.trim());
  }

  // ASiC-E (CAdES), ASiC-S (CAdES) and ASiC-E (XAdES) round-trip verification.
  const asicCases = [
    ['ASiC-E', iit.EU_ASIC_TYPE_E, iit.EU_ASIC_SIGN_TYPE_CADES, OFFLINE ? iit.EU_SIGN_TYPE_CADES_BES : iit.EU_SIGN_TYPE_CADES_X_LONG],
    ['ASiC-S', iit.EU_ASIC_TYPE_S, iit.EU_ASIC_SIGN_TYPE_CADES, OFFLINE ? iit.EU_SIGN_TYPE_CADES_BES : iit.EU_SIGN_TYPE_CADES_X_LONG],
    ['ASiC-E', iit.EU_ASIC_TYPE_E, iit.EU_ASIC_SIGN_TYPE_XADES, OFFLINE ? iit.EU_XADES_SIGN_LEVEL_B_B : iit.EU_XADES_SIGN_LEVEL_B_LT]
  ];
  for (const [label, asicType, signType, signLevel] of asicCases) {
    const tag = `${label}/${signType === iit.EU_ASIC_SIGN_TYPE_XADES ? 'XAdES' : 'CAdES'}`;
    try {
      const ref = new iit.EndUserReference('zayava-test.json', new Uint8Array(data));
      const asicB64 = euSign.ASiCSignData(asicType, signType, signLevel, [ref], true);
      check(typeof asicB64 === 'string' && asicB64.length > 100, `test key signs ${tag}`, `${asicB64.length} base64 chars`);
      const asicRes = await verifySignature(null, asicB64);
      const extracted = Buffer.from(asicRes.data || '', 'base64').toString('utf8');
      check(
        asicRes.container === label && asicRes.allContentCovered && extracted === signedData && asicRes.contentName === 'zayava-test.json',
        `verifier accepts valid ${tag} and extracts payload`,
        `${app.formatSignatureStandard(asicRes)} | ref=${asicRes.contentName}`
      );
      // Corrupting a byte inside the ASiC container must fail verification.
      const badZip = Buffer.from(asicB64, 'base64');
      badZip[Math.floor(badZip.length / 2)] ^= 0xff;
      try {
        await verifySignature(null, badZip.toString('base64'));
        check(false, `verifier rejects tampered ${tag}`);
      } catch (e) {
        check(true, `verifier rejects tampered ${tag}`, `${e.code} ${e.euCode ?? ''}`.trim());
      }
    } catch (e) {
      check(false, `${tag} check`, `${e.code ?? ''} ${e.euCode ?? ''} ${e.message || e}`.trim());
    }
  }

  if (SUBMIT_URL) {
    const documents = { passport: [{ name: 'scan.pdf', size: '1 KB', type: 'application/pdf', dataUrl: `data:application/pdf;base64,${scan.toString('base64')}` }] };
    const post = async (data) => {
      const res = await fetch(`${SUBMIT_URL.replace(/\/$/, '')}/api/applications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signedData: data, signature, documents })
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    };
    try {
      // The changed application goes first: the valid one uses up the email code.
      const forged = await post(signedData.replace('"experience":"1"', '"experience":"9"'));
      check(forged.status === 400 && /Підпис/.test(String(forged.body.error)), 'api rejects a changed application',
        `HTTP ${forged.status} ${JSON.stringify(forged.body)}`);
      const real = await post(signedData);
      check(real.status === 200 && typeof real.body.appNumber === 'string', 'api accepts the signed application',
        `HTTP ${real.status} ${JSON.stringify(real.body)}`);
    } catch (e) {
      check(false, 'api reachable', e.message);
    }
  }

  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => {
  console.error('selftest crashed:', e && (e.stack || e.message || e));
  process.exit(1);
});
