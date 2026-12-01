// Builds the exact text the applicant signs with KEP: the application fields plus the
// SHA-256 of every uploaded scan. The api service (api/kep/application.js) parses the same
// format, checks the scans against these hashes and stores what was signed.

export const PAYLOAD_FORMAT = 'zoippo-qc-application/1';
export const DOC_CATEGORIES = ['passport', 'education', 'experience', 'other'] as const;
export type DocCategory = typeof DOC_CATEGORIES[number];

export interface PayloadDocument {
  name: string;
  dataUrl?: string;
}

export interface ApplicantFields {
  lname: string;
  fname: string;
  mname: string;
  birthdate: string;
  passport: string;
  phone: string;
  email: string;
  level: string;
  education: string;
  university: string;
  field: string;
  experience: string;
}

function dataUrlBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Returns the JSON text to sign (indented, so it is readable when opened in a signing service).
 * `nonce` and `createdAt` identify one signing attempt.
 */
export async function buildSignedPayload(
  applicant: ApplicantFields,
  documents: Record<DocCategory, PayloadDocument[]>,
  nonce: string,
  createdAt: string
): Promise<string> {
  const docs = [];
  for (const category of DOC_CATEGORIES) {
    for (const doc of documents[category] ?? []) {
      if (!doc.dataUrl) throw new Error(`Документ «${doc.name}» не завантажено повністю.`);
      const bytes = dataUrlBytes(doc.dataUrl);
      docs.push({ category, name: doc.name, size: bytes.length, sha256: await sha256Hex(bytes) });
    }
  }
  const fields: ApplicantFields = {
    lname: applicant.lname.trim(),
    fname: applicant.fname.trim(),
    mname: applicant.mname.trim(),
    birthdate: applicant.birthdate,
    passport: applicant.passport.trim(),
    phone: applicant.phone.trim(),
    email: applicant.email.trim().toLowerCase(),
    level: applicant.level,
    education: applicant.education,
    university: applicant.university.trim(),
    field: applicant.field,
    experience: String(applicant.experience).trim()
  };
  return JSON.stringify({
    format: PAYLOAD_FORMAT,
    title: 'Заява про присвоєння та/або підтвердження професійної кваліфікації «Фахівець із супроводу ветеранів війни та демобілізованих осіб»',
    recipient: 'Кваліфікаційний центр КЗ «ЗОІППО» ЗОР',
    nonce,
    createdAt,
    applicant: fields,
    documents: docs
  }, null, 2);
}
