# KEP (qualified electronic signature) — signing and server-side verification

Date: 2026-12-01

## Signing modes

`VITE_KEP_MODE` selects how the applicant signs (the server check is the same):

- **`file` (default).** Step 5 gives the applicant the application file (`zayava-<surname>-<date>.json`, the signed
  payload below). The applicant signs it in a free state service ([id.gov.ua/sign](https://id.gov.ua/sign) or
  [czo.gov.ua/sign](https://czo.gov.ua/sign)) with any KEP (file key, token, Дія.Підпис, other cloud keys),
  format **CAdES** (`.p7s`, detached or enveloped, binary / base64 / PEM) or **ASiC-E / ASiC-S** (`.asice`, `.asics`,
  CAdES or XAdES inside), and uploads the signed file. No ІСЕІ contract is needed. The page must stay open between
  download and upload.
- **`widget`.** The IIT sign widget inside the page (described below). Needs the origin registered (paid ІСЕІ contract).

## Admin signature check (AdminDashboard -> «Перевірка КЕП»)

`src/pages/admin/VerifyKepTab.tsx` + `POST /api/kep/verify`: staff (`admin` or `teacher` JWT required) can upload a `.p7s`
(and the signed file for a detached CAdES signature, up to 20 MB) or an ASiC container (`.asice`, `.asics`). The server
verifies every signer with the same IIT worker (signature, chain to a КНЕДП at signing time, OCSP status) and returns
signer, provider, КЕП/УЕП level, format, signing time and certificate validity. Nothing is stored; nginx limits the
route to 10 requests per minute per IP.
This is a technical check with the certified IIT library and the current КНЕДП list, not a legal validation report;
the tab links to [id.gov.ua/verifyeu](https://id.gov.ua/verifyeu) for an official report sealed by КНЕДП «Дія».

## How it works (since 2026-12-01)

1. **Signing in the browser** (`src/pages/Application.tsx`, step 5; `src/lib/kepWidget.ts`).
   The IIT sign widget (iframe `https://eu.iit.com.ua/sign-widget/v20240301/`, connector
   `public/iit/eusign-20240701.js`) reads the applicant's key: file keys, hardware tokens and cloud keys of any
   КНЕДП from the IIT list (Diia.Pidpys, SmartID, Vchasno, DepositSign, Ukrgasbank EcoSign, ...). The key and its
   password stay inside the iframe. Cloud keys ask for a QR confirmation (`ConfirmKSPOperation` event); the page shows it.
2. **What is signed** (`src/lib/kepPayload.ts`): a JSON text, format `zoippo-qc-application/1`, with the applicant
   fields, a nonce, the creation time and the SHA-256 of every uploaded scan. Signature: detached CAdES-X Long
   (algorithm chosen from the key type: DSTU 4145, RSA or ECDSA). If the data or the scans change after signing,
   the page asks to sign again.
3. **Verification on the server** (`POST /api/applications`, `api/server.js` + `api/kep/`):
   - the payload format and fields (`api/kep/application.js`);
   - every uploaded scan matches its signed SHA-256, name and size, in the signed order;
   - the IIT library (`api/kep/verifier.cjs`, in a worker thread) checks the signature against the data, the
     certificate chain up to a КНЕДП from `CACertificates.p7b` at the signing time, and the certificate status
     through the КНЕДП OCSP responder (`CAs.json`). Exactly one signer is allowed;
   - the certificate is not a TSA certificate; optionally (`KEP_REQUIRE_QSCD=1`) the key is on a QSCD;
   - the certificate full name contains the applicant's surname and first name (and the patronymic, if both have one);
   - the signing time (timestamp) is at most 24 hours old and close to the payload creation time;
   - an enveloped signature must contain exactly the application file given on the page.
   Then the service calls `submit_application()` with `service_role` and stores `signature_details` with
   `status: 'verified'`, the `.p7s`, the signed text, the signer certificate and the verification facts.
   Since migration `014_kep_server_submission.sql`, anon and authenticated users cannot call `submit_application()`.
   Since migration `015_remove_email_otp.sql`, email OTP codes are no longer required for submission.
4. **Errors:** a bad signature, a revoked certificate or a name mismatch → HTTP 400 with a reason;
   OCSP unreachable or the library not ready → HTTP 503 (the application is not stored: fail closed).
5. **Admin panel:** server-verified applications show the verification details and offer the signed data (`.json`)
   and the signature (`.json.p7s`) for an independent check at [id.gov.ua/verifyeu](https://id.gov.ua/verifyeu).
   Older applications keep their old statuses (`signed`, `password_verified`, `unverified`) and are marked as not verified.

### КЕП vs УЕП

A file key (Key-6.dat, .jks, .pfx) with a qualified certificate gives an advanced signature based on a qualified
certificate (УЕП); a key on a qualified device (token, ID card, cloud КНЕДП) gives КЕП (`IsQSCD`).
The default `KEP_REQUIRE_QSCD=0` accepts both and records the level in `signature_details.type`.
Whether the procedure requires КЕП strictly is a decision for the Qualification Center.

### Vendor files and updates

- The IIT library is **not** in the repository. `api/Dockerfile` downloads `EUSignCP-JS-20260707.zip`, checks its
  SHA-256 (`IIT_JS_SHA256`), and copies `Modules/euscpt.js`, `Modules/euscpm.js` and `Modules/euscp.ex.js` (as `euscp.js`)
  to `/app/vendor/iit/lib` (the extended `euscp.ex.js` build is required for ASiC-S / ASiC-E; the 8 MB `euscp.js` only supports CAdES).
  To update: download the new archive named in appendix В of the ІСЕІ documentation, compute its SHA-256 and change
  `IIT_JS_URL` / `IIT_JS_SHA256`.
- The КНЕДП list (`CACertificates.p7b`, `CAs.json`) is downloaded from iit.com.ua at every image build
  (`/app/vendor/iit/data`); the build log prints the file hashes. Rebuild the api image regularly (for example monthly)
  to pick up new КНЕДП certificates.
- The IIT test CA data (`CAs.Test.json`, `CACertificates.Test.p7b` from the archive) is in `/app/vendor/iit/data-test`.
  Set `KEP_DATA_DIR=/app/vendor/iit/data-test` to test with test keys (for example the test key `Key-6.pfx` from
  `EUSignCP-EID-Usages-*.zip`, password in its `pass.txt`). Never use it in production.
- Under Node the library makes OCSP/TSP requests synchronously through a child `node` process and temp files in
  `KEP_TMP_DIR` (default `/tmp`), so the container needs a writable `/tmp` and outbound HTTP (port 80) to the КНЕДП servers.

## Registering the portal for the sign widget (checked 2026-12-01)

Source: [id.gov.ua/connect](https://id.gov.ua/connect), [id.gov.ua/connectqa](https://id.gov.ua/connectqa).

- Both widgets refuse unregistered origins: on 2026-12-01 `eu.iit.com.ua/sign-widget/v20240301/` answered 403 for
  `https://lms.ele.zp.ua` (200 only for `http://localhost:5173`); `id.gov.ua/sign-widget/v20220527/` and
  `test.id.gov.ua/sign-widget/v2022testnew/` answered «Доступ заборонено» for both origins.
  The IIT usage notes point to id.gov.ua/connect for widget access, so the registration path is the ІСЕІ contract
  (assumption: the eu.iit.com.ua widget has no separate public registration).
- **Procedure:** the head of the institution (or an authorised signer) logs in to the Electronic Cabinet
  [cabinet.id.gov.ua](https://cabinet.id.gov.ua/) as «Керівник/Підписант» (KEP, BankID or Дія.Підпис), fills in
  «Заява про приєднання», names the system URL, signs and submits it. Contract with ДП «ДІЯ» (technical administrator
  of ІСЕІ). Instructions: [Instruction_E-cabinet.pdf](https://id.gov.ua/downloads/Instruction_E-cabinet.pdf).
  Contract text: Statement_for_accession_06072026. Questions: contract@id.gov.ua.
- **Cost** (UAH incl. VAT, per URL): 10 860.00 one-time for connecting to the signing widget, 7 332.00 per month for
  using the signing/verification widget. Exempt: state bodies, local self-government bodies, «державні установи та
  заклади» and others listed on the page. КЗ «ЗОІППО» ЗОР is a communal institution of the regional council;
  the page does not say whether communal institutions are exempt — ask contract@id.gov.ua before signing.
- **Test environment:** free, through a separate «Заява про приєднання до тестового середовища ІСЕІ» in the same cabinet;
  widget `https://test.id.gov.ua/sign-widget/v2022testnew/`, valid for one calendar month from connection;
  test keys: [test_certificatesqa_2026.zip](https://id.gov.ua/downloads/test_certificatesqa_2026.zip);
  test CA list: [CACertificates.Test.All.p7b](https://iit.com.ua/download/productfiles/CACertificates.Test.All.p7b).
- **After registration:** build the frontend with `VITE_KEP_WIDGET_URL=https://id.gov.ua/sign-widget/v20220527/`
  (or the test URL for the test contract). No code change is needed.

## Self-test with the ІСЕІ test key (passed offline on 2026-12-01)

`api/kep/selftest.cjs` signs a sample application with a test key, verifies it through the same worker as the api,
runs the application checks and expects tampered data to be rejected (`EU error 35, Невірний підпис`).
Test key: `Key-6.pfx` (password `12345`, «ТЕСТ Фізична Особа», issuer «Адміністратор ІТС ЦЗО (CA TEST)», certificate
valid until 2026-12-31) with its certificates `47-4849.cer`, `47-4849-KEP.cer` from `EUSignCP-EID-Usages-*.zip`
(`UsagePHP/Data`). Offline the key certificates must be passed explicitly:

```
docker build -t lms-api-kep-test ./api
docker run --rm [--network none -e KEP_OFFLINE=1] -e KEP_DATA_DIR=/app/vendor/iit/data-test \
  -v <dir with Key-6.pfx and the .cer files>:/keys:ro lms-api-kep-test \
  node kep/selftest.cjs /keys/Key-6.pfx 12345 /keys/47-4849.cer /keys/47-4849-KEP.cer
```

Library quirks found by the self-test:
- The vendor scripts must run in the global scope (`api/kep/iit-loader.cjs`, `vm.runInThisContext`); a direct
  `eval` inside a module clashes with module names (`Identifier 'fs' has already been declared`).
- Times come back as Kyiv wall-clock time; `api/kep/library-time.cjs` converts them (`KEP_LIBRARY_TZ`).
- Verification failed with EU error 2 (bad parameter) until `CheckCertChainOnSignTime` was moved from a context
  parameter to a runtime parameter and the signature was passed as bytes (which of the two fixed it is not isolated).

## Deployment checklist

1. Register the production origin (`https://lms.ele.zp.ua`) for the IIT sign widget; without it the iframe answers
   403 «Доступ заборонено». Only `localhost` works for development.
2. Rebuild and restart the api service (`docker compose build api && docker compose up -d api`); check
   `GET /api/health` → `"kep": "ready"`.
3. Apply migration 014 (`./apply_migration.sh`), then run `scripts/check-rls.sh`.
4. Reload nginx with the new `/api/applications` location (45 MB body limit, rate limit).
5. Make one real test submission with a personal KEP and check it at id.gov.ua/verifyeu with the downloaded files.

## Research findings (2026-12-01)

Primary source: ІСЕІ technical documentation [IDInfoProcessingD.pdf](https://id.gov.ua/downloads/IDInfoProcessingD.pdf)
(version V21_14012026), section 4 and appendix В.

- **Server-side library for Node.js exists.** "Бібліотека підпису користувача ЦСК з JavaScript-інтерфейсом для веб-браузерів
  та середовища виконання NodeJS, без підтримки апаратних носіїв":
  [EUSignCP-JS-20260707.zip](https://iit.com.ua/download/EUSignCP-JS-20260707.zip). It contains `euscpt.js`, `euscpm.js`,
  `euscp.js` (~8 MB, Emscripten build), a NodeJS sample with `VerifyData(data, sign)` / `VerifyDataInternal(sign)`,
  and docs (`EUSignJavaScriptD.doc`, `EUSignJavaScriptAppendixJ.doc`). Verification returns `EndUserSignInfo`
  with the signer's CN, full name, DRFO code, issuer CN, certificate serial and signing time / timestamp.
  `CtxGetSignerInfo` returns the full certificate info (validity period, `IsQSCD`, OCSP/TSP access points).
  The vendor notes say the library runs synchronously on the Node main thread.
- **CA trust data:** [CACertificates.p7b](https://iit.com.ua/download/productfiles/CACertificates.p7b) and
  [CAs.json](https://iit.com.ua/download/productfiles/CAs.json) (OCSP/TSP addresses per КНЕДП); test variants
  `CACertificates.Test.p7b` / `CAs.Test.json` ship with the archive. They must be refreshed regularly.
- **Sign widget:** `eusign.js` (connector, version 20240701) + an iframe. Endpoints:
  `https://eu.iit.com.ua/sign-widget/v20240301/` (IIT) and `https://id.gov.ua/sign-widget/v20220527/` (ІСЕІ).
  The iframe receives `?address=<site origin>&formType=..` and **allows only registered origins**:
  on 2026-12-01 the IIT widget answered 200 for `http://localhost:5173` and 403 «Доступ заборонено» for other origins;
  the id.gov.ua widget refused all tested origins. Production use needs the portal domain registered
  (ІСЕІ connection: https://id.gov.ua/connect; styles via contract@id.gov.ua).
  API: `ReadPrivateKey()`, then `SignData(data, external, asBase64, SignAlgo, previousSign, SignType)`;
  `SignType.CAdES_X_Long` embeds the chain and the OCSP response.
- **id.gov.ua/verifyeu:** no public programmatic API was found; it stays a manual check.

## Status and open items (2026-12-01)

Verified on the local stack with the ІСЕІ test key: library load, signing, verification with OCSP and a TSP
timestamp from the test CA, rejection of changed data (EU error 35), and `POST /api/applications` end to end
(application `ЗЯ-2026-0001` stored with `status: verified`; a changed copy rejected with HTTP 400; email code used up).
Script: `api/kep/selftest.cjs` with `KEP_SELFTEST_SUBMIT`.

Open:
- A real submission with a personal KEP signed at id.gov.ua/sign (production trust list), through the browser.
- Local `.env` has no `SMTP_USER`/`SMTP_PASS`, so the local api cannot send email codes.
- License / terms of use of the IIT library and the widget connector (no license text in the archives). Ask IIT.
- Widget mode only after an ІСЕІ contract (cost and exemption: see above).
