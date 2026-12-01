# KEP (qualified electronic signature) — current state and verification plan

Date: 2026-12-01

## Provider list

The application form (`src/pages/Application.tsx`, select "Кваліфікований надавач електронних довірчих послуг")
lists qualified trust service providers (КНЕДП). Added on 2026-12-01:

- `КНЕДП АБ «Укргазбанк» (у т.ч. хмарний «EcoSign»)` — the bank runs its own КНЕДП
  ([regulations](https://qca.ukrgasbank.com/storage/app/media/qca.ukrgasbank.com/documents/Reglament_KNEDP_UGB.pdf))
  and offers a cloud KEP "EcoSign" in the EcoBank app
  ([instruction](https://qca.ukrgasbank.com/storage/app/media/qca.ukrgasbank.com/documents/Instruktsia_Cloud_KEP.pdf)).

The selected provider is only a label today: no logic depends on it except the PrivatBank checks.

## Current implementation is NOT a qualified signature

`handleKepSign` in `src/pages/Application.tsx` (after the security-audit fixes, commit `46bf4bc`) records honestly
what it checked in `signatureDetails.status`:

- `signed` — RSA `.pfx`/`.p12`: a real PKCS#1 signature over the application JSON. Ukrainian KEPs use DSTU 4145,
  so this path almost never applies.
- `password_verified` — JKS (PrivatBank): only the keystore password is checked; no DSTU 4145 signature is made.
- `unverified` — `Key-6.dat`, `.zs2` and other DSTU 4145 keys: they cannot be opened in the browser without the IIT library.
- `ocspStatus` says the certificate validity (TSL / OCSP) was not checked by the portal. No OCSP/CRL/TSL request is made.
- Nothing is verified on the server (`api/server.js` has no signature checks).

Result: no application currently carries a legally valid qualified signature.

## Target design

1. **Signing in the browser — IIT EUSign sign widget.** Supports keys of all КНЕДП from the Trust List
   (file keys, hardware tokens, cloud keys such as Diia.Pidpys and Ukrgasbank EcoSign).
   Output: CAdES `.p7s` with the certificate chain and a timestamp. Replaces the custom JKS/PFX parsing.
2. **Verification on the server** (Supabase edge function or a separate service) with the IIT EUSignCP library:
   - cryptographic validity of the signature;
   - the issuer is a КНЕДП from the Trust List (TSL, czo.gov.ua);
   - the certificate was valid at signing time (OCSP/CRL + timestamp);
   - the signed content hash matches the submitted application data;
   - DRFO / full name from the certificate match the applicant.
   Store the `.p7s` and the verification result in the database. Client-side checks only are not legally sufficient.
3. **Fallback / manual check:** the state service [id.gov.ua/verifyeu](https://id.gov.ua/verifyeu)
   (updated by the Ministry of Digital Transformation; validates Ukrainian and EU signatures; issues a report sealed by КНЕДП «Дія»).
   The previous version was recommended to be replaced by 2026-06-01.

## Open items (not verified yet)

- Current URL and version of the IIT sign widget; its integration docs.
- License and terms of the server-side EUSignCP library (Node/Java/Python builds).
- Whether id.gov.ua offers a programmatic verification API (or only the manual page).
