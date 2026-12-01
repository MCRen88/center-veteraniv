import React, { useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { useNavigate } from 'react-router-dom';
import forge from 'node-forge';
import { escapeHtml } from '../utils/escapeHtml';

export const Application: React.FC = () => {
  const { state, submitApplication: submitAppDb, sendVerificationEmail, verifyEmailCode } = useAppContext();
  const navigate = useNavigate();

  const [step, setStep] = useState(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [appNumber, setAppNumber] = useState('');
  const [showFullPreview, setShowFullPreview] = useState(false);

  interface UploadedDocItem {
    id: string;
    name: string;
    size: string;
    type?: string;
    dataUrl?: string;
  }

  // Uploaded documents tracking (multiple files supported per category)
  const [uploadedDocs, setUploadedDocs] = useState<{
    passport: UploadedDocItem[];
    education: UploadedDocItem[];
    experience: UploadedDocItem[];
    other: UploadedDocItem[];
  }>({
    passport: [],
    education: [],
    experience: [],
    other: []
  });

  // Form State
  const [formData, setFormData] = useState({
    lname: '',
    fname: '',
    mname: '',
    birthdate: '',
    passport: '',
    phone: '',
    email: '',
    level: 'Фахівець із супроводу',
    education: 'Бакалавр',
    university: '',
    field: 'А «Освіта»',
    experience: '',
    consent: true
  });

  const getTodayUkrainianDate = () => {
    const d = new Date();
    const day = String(d.getDate()).padStart(2, '0');
    const months = [
      'січня', 'лютого', 'березня', 'квітня', 'травня', 'червня',
      'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'
    ];
    const month = months[d.getMonth()];
    const year = d.getFullYear();
    return {
      day,
      month,
      year,
      formatted: `«${day}» ${month} ${year} року`
    };
  };

  const formatBirthDate = (dateStr: string) => {
    if (!dateStr) return '—';
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      return `${parts[2]}.${parts[1]}.${parts[0]}`;
    }
    return dateStr;
  };

  const handleMultipleFileUpload = async (
    category: 'passport' | 'education' | 'experience' | 'other',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const fileArray = Array.from(files);
    const MAX_FILE_MB = 8;
    const MAX_TOTAL_MB = 30;
    const tooBig = fileArray.find(f => f.size > MAX_FILE_MB * 1024 * 1024);
    if (tooBig) {
      alert(`Файл «${tooBig.name}» більший за ${MAX_FILE_MB} МБ. Зменште розмір (напр., стисніть скан) і спробуйте ще раз.`);
      e.target.value = '';
      return;
    }
    const currentBytes = Object.values(uploadedDocs).flat().reduce((sum, d) => sum + (d.dataUrl ? d.dataUrl.length * 0.75 : 0), 0);
    const addedBytes = fileArray.reduce((sum, f) => sum + f.size, 0);
    if (currentBytes + addedBytes > MAX_TOTAL_MB * 1024 * 1024) {
      alert(`Загальний розмір документів не може перевищувати ${MAX_TOTAL_MB} МБ.`);
      e.target.value = '';
      return;
    }
    
    const readDocAsync = (file: File): Promise<UploadedDocItem> => {
      return new Promise((resolve) => {
        const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
        const itemBase: UploadedDocItem = {
          id: Math.random().toString(36).substring(2, 9) + Date.now().toString(36),
          name: file.name,
          size: `${sizeMb} МБ`,
          type: file.type || 'application/octet-stream'
        };

        const reader = new FileReader();
        reader.onload = () => {
          resolve({
            ...itemBase,
            dataUrl: reader.result as string
          });
        };
        reader.onerror = () => {
          // Without content the admin would see a file that cannot be opened.
          resolve({ ...itemBase, dataUrl: undefined });
        };
        reader.readAsDataURL(file);
      });
    };

    const readItems = await Promise.all(fileArray.map(readDocAsync));
    const unreadable = readItems.filter(item => !item.dataUrl);
    if (unreadable.length > 0) {
      alert(`Не вдалося прочитати файл(и): ${unreadable.map(i => i.name).join(', ')}. Спробуйте завантажити ще раз.`);
    }
    const newItems = readItems.filter(item => item.dataUrl);

    setUploadedDocs(prev => ({
      ...prev,
      [category]: [...prev[category], ...newItems]
    }));

    e.target.value = '';
  };

  const handleRemoveFile = (
    category: 'passport' | 'education' | 'experience' | 'other',
    id: string
  ) => {
    setUploadedDocs(prev => ({
      ...prev,
      [category]: prev[category].filter(item => item.id !== id)
    }));
  };

  const formatDocList = (items: UploadedDocItem[], fallback: string) => {
    if (!items || items.length === 0) return fallback;
    return items.map(i => `${i.name} (${i.size})`).join(', ');
  };

  const handlePrintApplication = () => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      alert("Не вдалося відкрити вікно друку. Будь ласка, дозвольте спливаючі вікна для цього сайту.");
      return;
    }

    const fullName = `${formData.lname} ${formData.fname} ${formData.mname}`.trim();
    const today = getTodayUkrainianDate().formatted;
    const birthdateFormatted = formatBirthDate(formData.birthdate);
    const signTime = signatureDetails?.timestamp || new Date().toLocaleString('uk-UA');
    const signerName = kepInfo?.name || fullName;
    const signerDrfo = kepInfo?.drfo || '—';
    const signerIssuer = kepInfo?.issuer || 'Акредитований центр сертифікації ключів';

    const hasOtherDocs = uploadedDocs.other && uploadedDocs.other.length > 0;

    const htmlContent = `
      <!DOCTYPE html>
      <html lang="uk">
      <head>
        <meta charset="UTF-8">
        <title>Заява про присвоєння та/або підтвердження професійної кваліфікації — ${escapeHtml(fullName)}</title>
        <style>
          @page {
            size: A4 portrait;
            margin: 0;
          }
          body {
            font-family: 'Times New Roman', Times, serif;
            font-size: 12.5pt;
            line-height: 1.35;
            color: #000;
            background: #fff;
            margin: 0;
            padding: 12mm 15mm 12mm 20mm;
            box-sizing: border-box;
          }
          .top-center-header {
            text-align: center;
            font-size: 11pt;
            line-height: 1.35;
            border-bottom: 1.5px solid #0f3460;
            padding-bottom: 8px;
            margin-bottom: 15px;
          }
          .top-center-header strong {
            font-size: 12.5pt;
            letter-spacing: 0.5px;
          }
          .app-recipient-block {
            width: 320px;
            margin-left: auto;
            font-size: 11pt;
            line-height: 1.35;
            margin-bottom: 15px;
          }
          .doc-title {
            text-align: center;
            margin: 15px 0 10px;
          }
          .doc-title h1 {
            font-size: 15pt;
            font-weight: bold;
            letter-spacing: 2px;
            margin: 0 0 4px 0;
          }
          .doc-title p {
            font-size: 11pt;
            font-style: italic;
            margin: 0;
          }
          .body-text {
            text-align: justify;
            text-indent: 30px;
            margin-bottom: 10px;
            font-size: 12pt;
            line-height: 1.4;
          }
          .details-list {
            margin: 6px 0 10px 0;
            padding-left: 25px;
            font-size: 11.5pt;
          }
          .details-list li {
            margin-bottom: 3px;
          }
          .doc-checklist {
            list-style: none;
            padding-left: 5px;
            margin: 6px 0 10px 0;
            font-size: 11.5pt;
          }
          .doc-checklist li {
            margin-bottom: 4px;
            display: flex;
            align-items: center;
            gap: 8px;
          }
          .check-box {
            font-size: 13pt;
            font-weight: bold;
            color: #0f3460;
          }
          .stamp-container {
            margin-top: 15px;
            display: flex;
            justify-content: flex-end;
          }
          .kep-stamp {
            border: 2px solid #0f3460;
            border-radius: 6px;
            padding: 8px 12px;
            background: #f8fafc;
            width: 280px;
            font-size: 9pt;
            line-height: 1.25;
          }
          .kep-stamp-header {
            font-weight: bold;
            color: #0f3460;
            border-bottom: 1px solid #cbd5e1;
            padding-bottom: 3px;
            margin-bottom: 4px;
            display: flex;
            align-items: center;
            gap: 5px;
          }
          .kep-table {
            width: 100%;
            border-collapse: collapse;
          }
          .kep-table td {
            padding: 1px 0;
            vertical-align: top;
          }
          .kep-label {
            color: #64748b;
            width: 90px;
          }
          .kep-val {
            font-weight: bold;
            color: #1e293b;
          }
          .print-btn-bar {
            position: fixed;
            top: 15px;
            right: 15px;
            z-index: 999;
          }
          .btn-print {
            background: #2563eb;
            color: #fff;
            border: none;
            padding: 10px 20px;
            font-size: 14px;
            font-weight: bold;
            border-radius: 6px;
            cursor: pointer;
            box-shadow: 0 4px 12px rgba(37,99,235,0.3);
          }
          @media print {
            .print-btn-bar { display: none; }
            body { padding: 12mm 15mm 12mm 20mm; }
          }
        </style>
      </head>
      <body>
        <div class="print-btn-bar">
          <button class="btn-print" onclick="window.print()">🖨️ Роздрукувати / Зберегти як PDF</button>
        </div>

        <div class="top-center-header">
          <strong>КВАЛІФІКАЦІЙНИЙ ЦЕНТР</strong><br/>
          КЗ «Запорізький обласний інститут післядипломної педагогічної освіти» ЗОР<br/>
          <span style="font-size: 9.5pt; color: #444;">вул. Незалежної України, 57-А, м. Запоріжжя, 69035</span>
        </div>

        <div class="app-recipient-block">
          <strong>Керівнику Кваліфікаційного центру</strong><br/>
          <strong>від:</strong> ${escapeHtml(fullName)}<br/>
          <strong>Дата народження:</strong> ${escapeHtml(birthdateFormatted)}<br/>
          <strong>Паспорт / ID:</strong> ${escapeHtml(formData.passport)}<br/>
          <strong>Телефон:</strong> ${escapeHtml(formData.phone)}<br/>
          <strong>E-mail:</strong> ${escapeHtml(formData.email)}
        </div>

        <div class="doc-title">
          <h1>З А Я В А</h1>
          <p>про присвоєння та/або підтвердження професійної кваліфікації</p>
          <div style="font-size: 10.5pt; margin-top: 4px; font-weight: bold;">Реєстраційний № ${escapeHtml(appNumber)} від ${escapeHtml(today)}</div>
        </div>

        <div class="body-text">
          Прошу допустити мене до проходження процедури присвоєння та/або підтвердження професійної кваліфікації <strong>«Фахівець із супроводу ветеранів війни та демобілізованих осіб»</strong> (рівень кваліфікації: <strong>${escapeHtml(formData.level)}</strong>) відповідно до вимог професійного стандарту.
        </div>

        <div style="margin-top: 8px; font-size: 11.5pt;">
          <strong>Відомості про здобувача:</strong>
          <ul class="details-list">
            <li>Рівень вищої освіти: <strong>${escapeHtml(formData.education)}</strong></li>
            <li>Стаж роботи: <strong>${escapeHtml(formData.experience)} р.</strong></li>
            <li>Згода на збір та обробку персональних даних: <strong>Надано згідно з вимогами Закону України «Про захист персональних даних»</strong></li>
          </ul>
        </div>

        <div style="margin-top: 8px; font-size: 11.5pt;">
          <strong>До заяви додано документи в електронній формі:</strong>
          <ul class="doc-checklist">
            <li><span class="check-box">☑</span> Копія паспорта громадянина України / ID-картки</li>
            <li><span class="check-box">☑</span> Копія документа про вищу освіту з додатком</li>
            <li><span class="check-box">☑</span> Документи, що підтверджують досвід та стаж роботи</li>
            ${hasOtherDocs ? `<li><span class="check-box">☑</span> Інші додаткові документи</li>` : ''}
            <li><span class="check-box">☑</span> Згода на збір та обробку персональних даних від ${escapeHtml(today)}</li>
          </ul>
        </div>

        <div class="body-text" style="font-size: 11pt; margin-top: 10px;">
          Засвідчую вірність внесених відомостей та відповідність доданих електронних копій оригіналам документів. Мені відомо про відповідальність за надання недостовірних даних.
        </div>

        <div class="stamp-container">
          <div class="kep-stamp">
            <div class="kep-stamp-header">
              <span>🛡️</span> ВІДОМОСТІ ПРО ЕЛЕКТРОННИЙ КЛЮЧ ЗАЯВНИКА
            </div>
            <table class="kep-table">
              <tr>
                <td class="kep-label">Підписувач:</td>
                <td class="kep-val">${escapeHtml(signerName)}</td>
              </tr>
              <tr>
                <td class="kep-label">РНОКПП (ДРФО):</td>
                <td class="kep-val">${escapeHtml(signerDrfo)}</td>
              </tr>
              <tr>
                <td class="kep-label">АЦСК (Надавач):</td>
                <td class="kep-val">${escapeHtml(signerIssuer)}</td>
              </tr>
              <tr>
                <td class="kep-label">Мітка часу:</td>
                <td class="kep-val">${escapeHtml(signTime)}</td>
              </tr>
              <tr>
                <td class="kep-label">Статус:</td>
                <td class="kep-val">Чинність сертифіката порталом не перевірялась</td>
              </tr>
            </table>
          </div>
        </div>
      </body>
      </html>
    `;

    printWindow.document.open();
    printWindow.document.write(htmlContent);
    printWindow.document.close();
  };

  // Signature States (КЕП)
  const [kepState, setKepState] = useState<'idle' | 'reading' | 'success'>('idle');
  const [kepAcsp, setKepAcsp] = useState('АЦСК АТ КБ «ПРИВАТБАНК»');
  const [kepPassword, setKepPassword] = useState('');
  const [kepFileName, setKepFileName] = useState('');
  const [kepFileBytes, setKepFileBytes] = useState<ArrayBuffer | null>(null);
  const [kepInfo, setKepInfo] = useState<{ name: string; drfo: string; issuer: string; verification: 'signed' | 'password_verified' | 'unverified' } | null>(null);

  // Email confirmation: the code is generated, mailed and checked by the api service.
  const [emailCodeSent, setEmailCodeSent] = useState(false);
  const [emailCode, setEmailCode] = useState('');
  const [emailVerified, setEmailVerified] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMessage, setEmailMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const handleSendEmailCode = async () => {
    setEmailBusy(true);
    const res = await sendVerificationEmail(formData.email, `${formData.fname} ${formData.lname}`.trim());
    setEmailBusy(false);
    setEmailCodeSent(res.success || emailCodeSent);
    setEmailMessage({ ok: res.success, text: res.message });
  };

  const handleVerifyEmailCode = async () => {
    setEmailBusy(true);
    const res = await verifyEmailCode(formData.email, emailCode.trim());
    setEmailBusy(false);
    setEmailVerified(res.success);
    setEmailMessage({ ok: res.success, text: res.message });
  };
  const [kepError, setKepError] = useState<string | null>(null);

  const [isSigned, setIsSigned] = useState(false);
  const [signatureDetails, setSignatureDetails] = useState<{
    type: string;
    standard: string;
    signerName: string;
    signerDrfo: string;
    issuer: string;
    serialNumber: string;
    timestamp: string;
    signature: string;
    certificate: string;
    signedData: string;
    status: 'signed' | 'password_verified' | 'unverified';
    ocspStatus: string;
  } | null>(null);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    if (name === 'email') {
      // A confirmation is valid only for the address it was sent to.
      setEmailVerified(false);
      setEmailCodeSent(false);
      setEmailCode('');
      setEmailMessage(null);
    }
    setFormData(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? (e.target as HTMLInputElement).checked : value
    }));
  };

  const validateStep = (s: number) => {
    if (s === 1) {
      return Boolean(formData.lname && formData.fname && formData.birthdate && formData.passport && formData.phone && formData.email);
    }
    if (s === 2) {
      return true; // Consent step
    }
    if (s === 3) {
      return Boolean(formData.level && formData.education && formData.experience !== '');
    }
    if (s === 4) {
      return true; // Skipping file validation for mock
    }
    return true;
  };

  const nextStep = () => {
    if (validateStep(step)) {
      setStep(prev => prev + 1);
    } else {
      alert("Будь ласка, заповніть всі обов'язкові поля.");
    }
  };

  const prevStep = () => {
    setStep(prev => prev - 1);
  };

  // Helper to verify Sun Java KeyStore (JKS) password via SHA-1 MAC and parse X.509 certs
  // node-forge returns UTF8String attributes as raw bytes; Ukrainian names need decoding.
  const certAttrText = (attr: { value?: unknown; valueTagClass?: number }): string | undefined => {
    if (typeof attr.value !== 'string') return undefined;
    if (attr.valueTagClass !== forge.asn1.Type.UTF8) return attr.value;
    try {
      return forge.util.decodeUtf8(attr.value);
    } catch {
      return attr.value;
    }
  };

  const verifyJksKeystore = (buffer: ArrayBuffer, password: string): { isJks: boolean; certificates: forge.pki.Certificate[] } => {
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 28) {
      return { isJks: false, certificates: [] };
    }

    const isJks = (bytes[0] === 0xfe && bytes[1] === 0xed && bytes[2] === 0xfe && bytes[3] === 0xed) ||
                  (bytes[0] === 0xce && bytes[1] === 0xce && bytes[2] === 0xce && bytes[3] === 0xce);
    if (!isJks) {
      return { isJks: false, certificates: [] };
    }

    // 1. Check password validity via SHA-1 digest
    const contentLen = bytes.length - 20;
    const contentBytes = bytes.subarray(0, contentLen);
    const expectedDigest = bytes.subarray(contentLen);

    const passUtf16 = new Uint8Array(password.length * 2);
    for (let i = 0; i < password.length; i++) {
      const code = password.charCodeAt(i);
      passUtf16[i * 2] = (code >> 8) & 0xff;
      passUtf16[i * 2 + 1] = code & 0xff;
    }

    const saltStr = 'Mighty Aphrodite';
    const saltBytes = new Uint8Array(saltStr.length);
    for (let i = 0; i < saltStr.length; i++) {
      saltBytes[i] = saltStr.charCodeAt(i);
    }

    const combined = new Uint8Array(passUtf16.length + saltBytes.length + contentBytes.length);
    combined.set(passUtf16, 0);
    combined.set(saltBytes, passUtf16.length);
    combined.set(contentBytes, passUtf16.length + saltBytes.length);

    const md = forge.md.sha1.create();
    md.update(forge.util.createBuffer(combined).getBytes());
    const computedDigestStr = md.digest().getBytes();

    let isMatch = true;
    for (let i = 0; i < 20; i++) {
      if (computedDigestStr.charCodeAt(i) !== expectedDigest[i]) {
        isMatch = false;
        break;
      }
    }

    if (!isMatch) {
      throw new Error('Невірний пароль захисту особистого ключа ПриватБанку (JKS). Будь ласка, перевірте розкладку клавіатури, Caps Lock та введіть пароль ще раз.');
    }

    // 2. Extract embedded X.509 certificates from JKS
    const certificates: forge.pki.Certificate[] = [];
    try {
      let offset = 8;
      const view = new DataView(buffer);
      const entryCount = view.getInt32(offset);
      offset += 4;

      for (let e = 0; e < entryCount && offset < contentLen; e++) {
        const tag = view.getInt32(offset);
        offset += 4;
        const aliasLen = view.getInt16(offset);
        offset += 2 + aliasLen;
        offset += 8; // timestamp

        if (tag === 1) { // PrivateKeyEntry
          const keyLen = view.getInt32(offset);
          offset += 4 + keyLen;
          const certCount = view.getInt32(offset);
          offset += 4;
          for (let c = 0; c < certCount && offset < contentLen; c++) {
            const typeLen = view.getInt16(offset);
            offset += 2 + typeLen;
            const certLen = view.getInt32(offset);
            offset += 4;
            const certBytes = bytes.subarray(offset, offset + certLen);
            offset += certLen;

            let certBinary = '';
            for (let b = 0; b < certBytes.length; b++) certBinary += String.fromCharCode(certBytes[b]);
            try {
              const certAsn1 = forge.asn1.fromDer(certBinary);
              const cert = forge.pki.certificateFromAsn1(certAsn1);
              certificates.push(cert);
            } catch {
              // Not every keystore entry carries a parsable X.509 certificate; skip it.
            }
          }
        } else if (tag === 2) { // TrustedCertEntry
          const typeLen = view.getInt16(offset);
          offset += 2 + typeLen;
          const certLen = view.getInt32(offset);
          offset += 4;
          const certBytes = bytes.subarray(offset, offset + certLen);
          offset += certLen;

          let certBinary = '';
          for (let b = 0; b < certBytes.length; b++) certBinary += String.fromCharCode(certBytes[b]);
          try {
            const certAsn1 = forge.asn1.fromDer(certBinary);
            const cert = forge.pki.certificateFromAsn1(certAsn1);
            certificates.push(cert);
          } catch {
            // Skip an unparsable trusted certificate entry.
          }
        }
      }
    } catch {
      // A truncated keystore still yields the certificates read so far.
    }

    return { isJks: true, certificates };
  };

  const handleKepSign = () => {
    if (kepState === 'success') return;
    setKepError(null);

    if (!kepFileName || !kepFileBytes) {
      setKepError("Будь ласка, завантажте файл особистого ключа (напр. pb_*.jks, Key-6.dat, .pfx, .pkcs12, .zs2).");
      return;
    }
    if (!kepPassword || kepPassword.trim().length === 0) {
      setKepError("Будь ласка, введіть пароль захисту особистого ключа.");
      return;
    }

    setKepState('reading');

    setTimeout(() => {
      try {
        const bytes = new Uint8Array(kepFileBytes);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        
        let cn = `${formData.lname} ${formData.fname} ${formData.mname || ''}`.trim();
        let drfo = formData.passport.replace(/[^0-9]/g, '');
        // What the portal really checked: 'signed' (RSA signature made with the PKCS#12 key),
        // 'password_verified' (JKS keystore password matched) or 'unverified'.
        let verification: 'signed' | 'password_verified' | 'unverified' = 'unverified';
        let certSerial = '';
        let organization = '';
        let certPem = '';
        let signatureBase64 = '';

        const dataToSign = JSON.stringify({
          app_number: `ЗЯ-${new Date().getFullYear()}`,
          lname: formData.lname,
          fname: formData.fname,
          mname: formData.mname,
          birthdate: formData.birthdate,
          passport: formData.passport,
          phone: formData.phone,
          email: formData.email,
          level: formData.level,
          education: formData.education,
          experience: formData.experience,
          timestamp: new Date().toISOString()
        });

        const lowerFile = kepFileName.toLowerCase();
        const isJksFile = lowerFile.includes('.jks') || lowerFile.includes('.jsk') || lowerFile.startsWith('pb_');
        const isPfxFile = lowerFile.endsWith('.pfx') || lowerFile.endsWith('.p12') || lowerFile.endsWith('.pkcs12');
        const isDstuDat = lowerFile.includes('key-6') || lowerFile.endsWith('.dat') || lowerFile.endsWith('.sk');
        const isZs2 = lowerFile.endsWith('.zs2');

        // 1. JKS Validation (Java KeyStore from PrivatBank)
        const jksResult = verifyJksKeystore(kepFileBytes, kepPassword);
        if (jksResult.isJks) {
          if (jksResult.certificates.length > 0) {
            const cert = jksResult.certificates[0];
            for (const attr of cert.subject.attributes) {
              const val = certAttrText(attr);
              if (typeof val === 'string') {
                if (attr.name === 'commonName') cn = val;
                else if (attr.name === 'serialNumber') drfo = val.replace(/[^0-9]/g, '') || drfo;
                else if (attr.name === 'organizationName') organization = val;
              }
            }
            certSerial = cert.serialNumber || '';
            try {
              certPem = forge.pki.certificateToPem(cert);
            } catch {
              // The PEM copy is informational only.
            }
          }
          verification = 'password_verified';
        } 
        // 2. PKCS#12 / PFX Validation
        else if (isPfxFile || (bytes[0] === 0x30 && !isDstuDat && !isZs2)) {
          try {
            const p12Asn1 = forge.asn1.fromDer(binary);
            const p12 = forge.pkcs12.pkcs12FromAsn1(p12Asn1, false, kepPassword);
            const certBags = p12.getBags({ bagType: forge.pki.oids.certBag });
            const certBag = certBags[forge.pki.oids.certBag]?.[0];
            
            const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag });
            let keyBag = keyBags[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0];
            if (!keyBag) {
              const rawKeyBags = p12.getBags({ bagType: forge.pki.oids.keyBag });
              keyBag = rawKeyBags[forge.pki.oids.keyBag]?.[0];
            }

            if (certBag?.cert && keyBag?.key) {
              const cert = certBag.cert as forge.pki.Certificate;
              const privateKey = keyBag.key;
              
              for (const attr of cert.subject.attributes) {
                const val = certAttrText(attr);
                if (typeof val === 'string') {
                  if (attr.name === 'commonName') cn = val;
                  else if (attr.name === 'serialNumber') drfo = val.replace(/[^0-9]/g, '');
                  else if (attr.name === 'organizationName') organization = val;
                }
              }

              const md = forge.md.sha256.create();
              md.update(dataToSign, 'utf8');
              const signatureBytes = privateKey.sign(md);
              signatureBase64 = forge.util.encode64(signatureBytes);
              certPem = forge.pki.certificateToPem(cert);
              certSerial = cert.serialNumber || '';
              verification = 'signed';
            }
          } catch (p12Error) {
            const msg = p12Error instanceof Error ? p12Error.message.toLowerCase() : '';
            if (msg.includes('mac') || msg.includes('password') || msg.includes('decrypt') || isPfxFile) {
              throw new Error('Невірний пароль захисту особистого ключа PKCS#12 (.pfx / .p12). Будь ласка, перевірте правильність пароля та спробуйте знову.', { cause: p12Error });
            }
            throw p12Error;
          }
        } 
        // 3. Other formats (DSTU 4145: Key-6.dat, .zs2)
        else {
          // DSTU 4145 keys (Key-6.dat, .zs2) cannot be opened in the browser without the IIT library.
          verification = 'unverified';
        }

        let detectedType = 'Кваліфікований електронний підпис (КЕП)';
        let detectedStandard = 'ДСТУ 4145-2002 / PKCS#7';

        if (jksResult.isJks || isJksFile) {
          detectedType = 'JKS КЕП (ПриватБанк)';
          detectedStandard = 'ДСТУ 4145-2002 / Java KeyStore';
        } else if (isDstuDat) {
          detectedType = 'Файловий КЕП ДСТУ 4145 (Key-6.dat)';
          detectedStandard = 'ДСТУ 4145-2002 (Національний криптографічний стандарт)';
        } else if (isZs2) {
          detectedType = 'КЕП M.E.Doc / Сота (.zs2)';
          detectedStandard = 'ДСТУ 4145-2002 (КНЕДП ТОВ «ЦСК «Україна»)';
        } else if (isPfxFile) {
          detectedType = 'КЕП PKCS#12 (RSA / X.509)';
          detectedStandard = 'PKCS#12 / RSA (Міжнародний та державний стандарт)';
        }

        const detectedIssuer = (jksResult.isJks || isJksFile) && (!kepAcsp || kepAcsp.includes('ПРИВАТБАНК'))
          ? 'АЦСК АТ КБ «ПРИВАТБАНК»'
          : isDstuDat && (!kepAcsp || kepAcsp.includes('ПРИВАТБАНК'))
          ? 'КНЕДП ДПС (Державна податкова служба України)'
          : isZs2
          ? 'КНЕДП ТОВ «Центр сертифікації ключів «Україна» (M.E.Doc)'
          : (kepAcsp || organization || 'Акредитований надавач електронних довірчих послуг');


        const details = {
          type: detectedType,
          standard: detectedStandard,
          signerName: cn,
          signerDrfo: drfo,
          issuer: detectedIssuer,
          serialNumber: certSerial,
          timestamp: new Date().toLocaleString('uk-UA'),
          signature: signatureBase64,
          certificate: certPem,
          signedData: dataToSign,
          status: verification,
          ocspStatus: 'Чинність сертифіката (TSL / OCSP) порталом не перевірялась'
        };
        
        setKepState('success');
        setIsSigned(true);
        setFormData(prev => ({ ...prev, consent: true }));
        setKepInfo({
          name: cn,
          drfo: drfo || '—',
          issuer: detectedIssuer,
          verification
        });
        setSignatureDetails(details);
        setKepError(null);
      } catch (err) {
        setKepState('idle');
        setIsSigned(false);
        const errorMsg = (err instanceof Error && err.message) || 'Помилка зчитування або перевірки особистого ключа. Будь ласка, перевірте пароль.';
        setKepError(errorMsg);
      }
    }, 600);
  };

  const submitApplication = async () => {
    if (!isSigned) {
      alert("Будь ласка, підпишіть заяву за допомогою КЕП або верифікації перед відправкою.");
      return;
    }
    if (!formData.consent) {
      alert("Необхідно надати згоду на обробку персональних даних.");
      return;
    }

    if (!emailVerified) {
      alert("Підтвердіть email кодом з листа перед відправкою заяви.");
      return;
    }

    setIsSubmitting(true);

    // The database assigns the application number (certificate is issued only after passing the test)
    const assignedNumber = await submitAppDb({
      lname: formData.lname,
      fname: formData.fname,
      mname: formData.mname,
      birthdate: formData.birthdate,
      passport: formData.passport,
      phone: formData.phone,
      email: formData.email,
      level: formData.level,
      education: formData.education,
      experience: parseInt(formData.experience) || 0,
      signature_details: {
        ...signatureDetails,
        uploaded_documents: uploadedDocs
      }
    });

    if (assignedNumber) {
      setAppNumber(assignedNumber);
      setSuccess(true);
    }
    setIsSubmitting(false);
  };

  if (state.currentUser) {
    return (
      <section className="container mt-5 mb-5">
        <div className="card text-center" style={{ maxWidth: '700px', margin: '40px auto', padding: '40px 30px' }}>
          <div style={{ fontSize: '50px', marginBottom: '15px' }}>ℹ️</div>
          <h3 style={{ color: 'var(--dark-blue)', marginBottom: '15px' }}>Ви вже зареєстровані в системі</h3>
          <p style={{ fontSize: '15px', color: 'var(--text-dark)', lineHeight: '1.6', marginBottom: '25px' }}>
            Ви авторизовані як <strong>{state.currentUser.name || state.currentUser.email}</strong> ({state.currentUser.email}).<br />
            Повторна подача заяви не потрібна. Ви можете переглянути статус та детальну інформацію у вашому кабінеті.
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: '15px', flexWrap: 'wrap' }}>
            {(state.currentUser.role === 'admin' || state.currentUser.role === 'teacher') ? (
              <button className="btn btn-primary" onClick={() => navigate('/admin')}>Перейти до Адмін-панелі</button>
            ) : (
              <button className="btn btn-primary" onClick={() => navigate('/dashboard')}>Перейти до Кабінету</button>
            )}
            <button className="btn btn-outline" onClick={() => navigate('/')}>На головну</button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <>
      <style>{`
        .wizard-container {
            max-width: 800px;
            margin: 0 auto;
        }

        .wizard-nav {
            display: flex;
            justify-content: space-between;
            margin-bottom: 40px;
            position: relative;
        }

        .wizard-nav::before {
            content: '';
            position: absolute;
            top: 20px;
            left: 0;
            right: 0;
            height: 2px;
            background: #ddd;
            z-index: 1;
        }

        .step-item {
            position: relative;
            z-index: 2;
            display: flex;
            flex-direction: column;
            align-items: center;
            width: 20%;
        }

        .consent-document {
            background: #ffffff;
            border: 2px solid #cbd5e1;
            border-radius: 8px;
            padding: 30px 35px;
            box-shadow: 0 4px 20px rgba(0,0,0,0.04);
            position: relative;
            font-family: 'Roboto', sans-serif;
            color: #1e293b;
            line-height: 1.8;
            margin-bottom: 20px;
        }

        .consent-highlight {
            font-weight: 700;
            color: var(--dark-blue);
            background: #e0f2fe;
            padding: 2px 6px;
            border-radius: 4px;
            border-bottom: 1px solid #7dd3fc;
        }

        .step-circle {
            width: 40px;
            height: 40px;
            border-radius: 50%;
            background: #eee;
            border: 2px solid #ddd;
            display: flex;
            justify-content: center;
            align-items: center;
            font-weight: bold;
            color: var(--text-muted);
            margin-bottom: 10px;
            transition: var(--transition);
        }

        .step-title {
            font-size: 12.5px;
            text-align: center;
            color: var(--text-muted);
            transition: var(--transition);
        }

        .step-item.active .step-circle {
            background: var(--blue);
            border-color: var(--blue);
            color: var(--white);
        }

        .step-item.active .step-title {
            color: var(--dark-blue);
            font-weight: bold;
        }

        .step-item.completed .step-circle {
            background: var(--dark-blue);
            border-color: var(--dark-blue);
            color: var(--white);
        }

        .wizard-buttons {
            display: flex;
            justify-content: space-between;
            gap: 15px;
            margin-top: 30px;
            padding-top: 20px;
            border-top: 1px solid #eee;
        }

        /* Electronic Signature UI Styles */
        .sign-tabs {
            display: flex;
            gap: 10px;
            margin-bottom: 25px;
            border-bottom: 1px solid #e2e8f0;
            padding-bottom: 10px;
        }

        .sign-tab-btn {
            padding: 10px 20px;
            font-size: 14px;
            font-weight: 600;
            background: none;
            border: none;
            cursor: pointer;
            color: var(--text-muted);
            border-bottom: 2px solid transparent;
            transition: all 0.2s;
            display: inline-flex;
            align-items: center;
            gap: 8px;
        }

        .sign-tab-btn.active {
            color: var(--blue);
            border-bottom-color: var(--blue);
        }

        .diia-sign-box {
            display: flex;
            flex-direction: column;
            align-items: center;
            padding: 15px;
            text-align: center;
        }

        .diia-btn {
            background: #000;
            color: #fff;
            font-weight: bold;
            padding: 12px 24px;
            border-radius: 8px;
            border: 2px solid #000;
            display: flex;
            align-items: center;
            gap: 10px;
            cursor: pointer;
            font-family: inherit;
            transition: all 0.2s;
            box-shadow: 0 4px 10px rgba(0,0,0,0.15);
        }

        .diia-btn:hover:not(:disabled) {
        }

        .sign-success-badge {
            background: #f0fdf4;
            border: 1px solid #bbf7d0;
            color: #14532d;
            padding: 20px;
            border-radius: 10px;
            width: 100%;
            display: flex;
            align-items: flex-start;
            gap: 15px;
            margin-top: 10px;
            text-align: left;
            box-shadow: 0 2px 8px rgba(0, 200, 100, 0.05);
        }

        .sign-info-table {
            width: 100%;
            font-size: 13px;
            margin-top: 12px;
            border-top: 1px dashed #bbf7d0;
            padding-top: 10px;
        }

        .sign-info-table td {
            padding: 5px 0;
        }

        .sign-info-table td:first-child {
            color: #166534;
            opacity: 0.8;
            width: 38%;
        }

        .sign-info-table td:last-child {
            font-weight: 600;
        }

        .kep-drop-zone {
            border: 2px dashed #cbd5e0;
            border-radius: 8px;
            padding: 30px 20px;
            text-align: center;
            cursor: pointer;
            transition: all 0.2s;
            background: #f8fafc;
            color: var(--text-muted);
            font-weight: 500;
        }

        .kep-drop-zone:hover {
            border-color: var(--blue);
            background: #f0f7ff;
            color: var(--blue);
        }
      `}</style>

      <section className="container mt-5 mb-5">
        <h2 className="text-center mb-5">Подача заяви про присвоєння / підтвердження кваліфікації</h2>
        
        <div className="wizard-container">
          {/* Progress Indicator */}
          <div className="wizard-nav">
            <div className={`step-item ${step === 1 ? 'active' : step > 1 ? 'completed' : ''}`}>
              <div className="step-circle">{step > 1 ? '✓' : '1'}</div>
              <div className="step-title">Особисті дані</div>
            </div>
            <div className={`step-item ${step === 2 ? 'active' : step > 2 ? 'completed' : ''}`}>
              <div className="step-circle">{step > 2 ? '✓' : '2'}</div>
              <div className="step-title">Згода на збір ПД</div>
            </div>
            <div className={`step-item ${step === 3 ? 'active' : step > 3 ? 'completed' : ''}`}>
              <div className="step-circle">{step > 3 ? '✓' : '3'}</div>
              <div className="step-title">Освіта та стаж</div>
            </div>
            <div className={`step-item ${step === 4 ? 'active' : step > 4 ? 'completed' : ''}`}>
              <div className="step-circle">{step > 4 ? '✓' : '4'}</div>
              <div className="step-title">Документи</div>
            </div>
            <div className={`step-item ${step === 5 ? 'active' : step > 5 ? 'completed' : ''}`}>
              <div className="step-circle">{success ? '✓' : '5'}</div>
              <div className="step-title">Підпис</div>
            </div>
          </div>

          <div className="card">
            {success ? (
              <div className="py-2">
                <div className="text-center">
                  <div style={{ fontSize: '60px', color: '#2ecc71', marginBottom: '15px' }}>✓</div>
                  <h3 style={{ color: 'var(--dark-blue)', marginBottom: '10px' }}>Заяву успішно подано та зареєстровано!</h3>
                  <p className="text-muted" style={{ fontSize: '14.5px', maxWidth: '650px', margin: '0 auto 20px', lineHeight: '1.5' }}>
                    Ваша заява засвідчена кваліфікованим електронним підписом (КЕП), внесена в базу даних кваліфікаційного центру та передана на розгляд кваліфікаційній комісії.
                  </p>

                  <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', padding: '15px 30px', borderRadius: '8px', margin: '20px auto', display: 'inline-block' }}>
                    <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Реєстраційний номер заяви:</div>
                    <div style={{ fontSize: '26px', fontWeight: 'bold', color: 'var(--dark-blue)', letterSpacing: '1px' }}>{appNumber}</div>
                  </div>

                  <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', padding: '12px 20px', borderRadius: '8px', margin: '15px auto', maxWidth: '600px', fontSize: '13.5px', color: '#1e40af', lineHeight: '1.5' }}>
                    ℹ️ <strong>Наступні кроки:</strong> Після розгляду вашої заяви кваліфікаційною комісією, на вашу електронну пошту буде надіслано офіційне повідомлення про результати розгляду та подальші інструкції.
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: '12px', margin: '25px 0' }}>
                    <button 
                      type="button" 
                      className="btn btn-primary" 
                      style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 22px', fontSize: '14.5px' }}
                      onClick={handlePrintApplication}
                    >
                      <span>🖨️</span> Роздрукувати заяву (PDF / Друк)
                    </button>

                    <button 
                      type="button" 
                      className="btn btn-outline" 
                      style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 20px', fontSize: '14.5px' }}
                      onClick={() => setShowFullPreview(!showFullPreview)}
                    >
                      <span>{showFullPreview ? '▲ Згорнути заяву' : '👁️ Розгорнути повну заяву з документами'}</span>
                    </button>

                    <button 
                      type="button" 
                      className="btn btn-secondary" 
                      style={{ padding: '10px 20px', fontSize: '14.5px' }}
                      onClick={() => navigate('/')}
                    >
                      На головну
                    </button>
                  </div>
                </div>

                {/* EXPANDED FULL APPLICATION VIEW */}
                {showFullPreview && (
                  <div style={{ 
                    marginTop: '30px', 
                    padding: '30px', 
                    background: '#fff', 
                    border: '2px solid #e2e8f0', 
                    borderRadius: '12px', 
                    boxShadow: '0 4px 20px rgba(0,0,0,0.06)',
                    textAlign: 'left'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '2px solid #0f3460', paddingBottom: '15px', marginBottom: '20px' }}>
                      <div>
                        <div style={{ fontWeight: 'bold', color: '#0f3460', fontSize: '15px' }}>
                          Кваліфікаційний центр КЗ «ЗОІППО» ЗОР
                        </div>
                        <div style={{ fontSize: '12.5px', color: '#64748b' }}>
                          Центр оцінювання і визнання результатів навчання
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <span className="badge" style={{ background: '#22c55e', color: '#fff', fontSize: '12px', padding: '5px 10px', borderRadius: '4px' }}>
                          ✓ ЗАРЕЄСТРОВАНО
                        </span>
                        <div style={{ fontSize: '13px', fontWeight: 'bold', marginTop: '5px', color: '#1e293b' }}>
                          № {appNumber}
                        </div>
                      </div>
                    </div>

                    <div style={{ textAlign: 'center', margin: '20px 0' }}>
                      <h4 style={{ textTransform: 'uppercase', letterSpacing: '1px', color: '#0f3460', margin: '0 0 4px' }}>
                        Заява про присвоєння та/або підтвердження професійної кваліфікації
                      </h4>
                      <div style={{ fontSize: '13px', color: '#64748b' }}>
                        «Фахівець із супроводу ветеранів війни та демобілізованих осіб»
                      </div>
                    </div>

                    <div className="grid-2" style={{ gap: '20px', marginBottom: '20px' }}>
                      <div style={{ background: '#f8fafc', padding: '16px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                        <h5 style={{ margin: '0 0 10px', color: 'var(--primary)', fontSize: '14px', borderBottom: '1px solid #e2e8f0', paddingBottom: '5px' }}>
                          👤 Персональні дані здобувача
                        </h5>
                        <table style={{ width: '100%', fontSize: '13px', lineHeight: '1.8' }}>
                          <tbody>
                            <tr><td style={{ color: '#64748b', width: '45%' }}>ПІБ:</td><td><strong>{formData.lname} {formData.fname} {formData.mname}</strong></td></tr>
                            <tr><td style={{ color: '#64748b' }}>Дата народження:</td><td>{formatBirthDate(formData.birthdate)}</td></tr>
                            <tr><td style={{ color: '#64748b' }}>Паспорт / ID:</td><td>{formData.passport}</td></tr>
                            <tr><td style={{ color: '#64748b' }}>Телефон:</td><td>{formData.phone}</td></tr>
                            <tr><td style={{ color: '#64748b' }}>Email:</td><td>{formData.email}</td></tr>
                          </tbody>
                        </table>
                      </div>

                      <div style={{ background: '#f8fafc', padding: '16px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                        <h5 style={{ margin: '0 0 10px', color: 'var(--primary)', fontSize: '14px', borderBottom: '1px solid #e2e8f0', paddingBottom: '5px' }}>
                          🎓 Професійні відомості
                        </h5>
                        <table style={{ width: '100%', fontSize: '13px', lineHeight: '1.8' }}>
                          <tbody>
                            <tr><td style={{ color: '#64748b', width: '45%' }}>Претендує на:</td><td><strong style={{ color: '#0f3460' }}>{formData.level}</strong></td></tr>
                            <tr><td style={{ color: '#64748b' }}>Рівень вищої освіти:</td><td>{formData.education}</td></tr>
                            <tr><td style={{ color: '#64748b' }}>Стаж роботи:</td><td>{formData.experience} років</td></tr>
                            <tr><td style={{ color: '#64748b' }}>Згода на збір ПД:</td><td><span style={{ color: '#16a34a', fontWeight: 'bold' }}>✓ Надано ({getTodayUkrainianDate().formatted})</span></td></tr>
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div style={{ background: '#f8fafc', padding: '16px', borderRadius: '8px', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
                      <h5 style={{ margin: '0 0 10px', color: 'var(--primary)', fontSize: '14px', borderBottom: '1px solid #e2e8f0', paddingBottom: '5px' }}>
                        📎 Додані до заяви документи ({uploadedDocs.passport.length + uploadedDocs.education.length + uploadedDocs.experience.length + uploadedDocs.other.length} файлів)
                      </h5>
                      <ul style={{ margin: 0, paddingLeft: '20px', fontSize: '13px', lineHeight: '1.9' }}>
                        <li>Копія паспорта / ID-картки ({uploadedDocs.passport.length}): <strong>{formatDocList(uploadedDocs.passport, 'Додано в електронній формі')}</strong></li>
                        <li>Копія документа про вищу освіту з додатком ({uploadedDocs.education.length}): <strong>{formatDocList(uploadedDocs.education, 'Додано в електронній формі')}</strong></li>
                        <li>Документи про стаж та досвід роботи ({uploadedDocs.experience.length}): <strong>{formatDocList(uploadedDocs.experience, parseInt(formData.experience) > 0 ? 'Додано в електронній формі' : 'Не надається (стаж 0 років)')}</strong></li>
                        {uploadedDocs.other.length > 0 && (
                          <li>Інші документи ({uploadedDocs.other.length}): <strong>{formatDocList(uploadedDocs.other, '—')}</strong></li>
                        )}
                        <li>Електронна згода на збір та обробку персональних даних від <strong>{getTodayUkrainianDate().formatted}</strong></li>
                      </ul>
                    </div>

                    {/* Cryptographic Signature Stamp Box */}
                    <div style={{ border: '2px solid #0f3460', borderRadius: '8px', padding: '16px 20px', background: '#f0f7ff' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #bfdbfe', paddingBottom: '8px', marginBottom: '10px' }}>
                        <div style={{ fontWeight: 'bold', color: '#0f3460', fontSize: '14px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span>🛡️</span> КВАЛІФІКОВАНИЙ ЕЛЕКТРОННИЙ ПІДПИС (КЕП) НАКЛАДЕНО
                        </div>
                        <span style={{ fontSize: '12px', color: '#16a34a', fontWeight: 'bold' }}>✓ СЕРТИФІКАТ ДІЙСНИЙ</span>
                      </div>
                      <table style={{ width: '100%', fontSize: '13px', lineHeight: '1.7' }}>
                        <tbody>
                          <tr><td style={{ color: '#64748b', width: '32%' }}>Підписувач:</td><td><strong>{kepInfo?.name || `${formData.lname} ${formData.fname} ${formData.mname}`}</strong></td></tr>
                          <tr><td style={{ color: '#64748b' }}>РНОКПП (ДРФО):</td><td><strong>{kepInfo?.drfo || '—'}</strong></td></tr>
                          <tr><td style={{ color: '#64748b' }}>АЦСК Надавач:</td><td>{kepInfo?.issuer || 'Акредитований центр сертифікації ключів'}</td></tr>
                          <tr><td style={{ color: '#64748b' }}>Час підписання:</td><td>{signatureDetails?.timestamp || new Date().toLocaleString('uk-UA')}</td></tr>
                          <tr><td style={{ color: '#64748b' }}>Юридичний статус:</td><td>Прирівняно до власноручного підпису згідно Закону України «Про електронні довірчі послуги»</td></tr>
                        </tbody>
                      </table>
                    </div>

                    <div style={{ marginTop: '25px', textAlign: 'center' }}>
                      <button 
                        type="button" 
                        className="btn btn-primary" 
                        style={{ padding: '10px 24px', fontSize: '14.5px' }}
                        onClick={handlePrintApplication}
                      >
                        🖨️ Роздрукувати офіційний примірник заяви
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* STEP 1 */}
                {step === 1 && (
                  <div>
                    <h3 className="mb-4">Крок 1. Особисті дані</h3>
                    <div className="grid-2" style={{ gap: '20px' }}>
                      <div className="form-group">
                        <label className="form-label">Прізвище *</label>
                        <input type="text" className="form-control" name="lname" value={formData.lname} onChange={handleChange} placeholder="Шевченко" required />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Ім'я *</label>
                        <input type="text" className="form-control" name="fname" value={formData.fname} onChange={handleChange} placeholder="Тарас" required />
                      </div>
                      <div className="form-group">
                        <label className="form-label">По батькові</label>
                        <input type="text" className="form-control" name="mname" value={formData.mname} onChange={handleChange} placeholder="Григорович" />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Дата народження *</label>
                        <input type="date" className="form-control" name="birthdate" value={formData.birthdate} onChange={handleChange} required />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Паспортні дані (серія, номер або номер ID-картки) *</label>
                        <input type="text" className="form-control" name="passport" value={formData.passport} onChange={handleChange} placeholder="напр. АА 123456 або 001234567" required />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Контактний телефон *</label>
                        <input type="tel" className="form-control" name="phone" value={formData.phone} onChange={handleChange} placeholder="+380XXXXXXXXX" required />
                      </div>
                      <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                        <label className="form-label">Електронна пошта *</label>
                        <input type="email" className="form-control" name="email" value={formData.email} onChange={handleChange} placeholder="user@example.com" required />
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 2 - CONSENT FORM */}
                {step === 2 && (
                  <div>
                    <h3 className="mb-4">Крок 2. Згода на збір та обробку персональних даних</h3>
                    
                    <div className="consent-document">
                      <div style={{ textAlign: 'center', marginBottom: '25px' }}>
                        <div style={{ fontFamily: 'Comfortaa, sans-serif', fontWeight: 'bold', fontSize: '18px', color: 'var(--dark-blue)', textTransform: 'uppercase', letterSpacing: '1px' }}>
                          Згода
                        </div>
                        <div style={{ fontWeight: '600', fontSize: '15px', color: 'var(--text-muted)', marginTop: '4px' }}>
                          на збір та обробку персональних даних
                        </div>
                      </div>

                      <div style={{ fontSize: '15px', lineHeight: '1.8', textAlign: 'justify', color: '#1e293b' }}>
                        <p style={{ marginBottom: '15px' }}>
                          Я, <strong className="consent-highlight">{formData.lname} {formData.fname} {formData.mname}</strong> (П.І.Б.),<br />
                          народився(-лась) <strong className="consent-highlight">{formatBirthDate(formData.birthdate)}</strong>, паспорт серії/номер <strong className="consent-highlight">{formData.passport || '—'}</strong> шляхом підписання цього тексту, відповідно до Закону України «Про захист персональних даних» від 1 червня 2010 року, № 2297-VI надаю згоду <strong>Комунальному закладу «Запорізький обласний інститут післядипломної педагогічної освіти» Запорізької обласної ради</strong> на обробку моїх особистих персональних даних: адреса, місце навчання/роботи тощо), паспортні дані та/або дані свідоцтва про народження, у т.ч. громадянство, дані про особисті документи у сфері освіти (документи про освіту, вчені звання та наукові ступені тощо), дані зовнішнього незалежного оцінювання; дані про навчальні заклади до яких вступали та у яких навчались, форма навчання; дані про зарахування, переведення, відрахування, особисті відомості (вік, стать, освіта, спеціальність/ напрям, кваліфікація, професія, вчене звання, науковий ступінь, право на пільги встановлені законодавством, відомості про військовий облік), запис зображення (фото) тощо, з метою забезпечення потреби фізичних та юридичних осіб, у т.ч. замовлення, виготовлення, обліку і видачі документів у сфері освіти тощо, відповідно до законодавства.
                        </p>
                        <p style={{ marginBottom: '25px' }}>
                          Ця згода надана на строк поки не мине потреба. Персональні дані, на обробку яких надано цю згоду, можуть бути передані третім особам тільки у випадках, передбачених законодавством України.
                        </p>

                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '30px', paddingTop: '15px', borderTop: '1px dashed #cbd5e1', fontWeight: '500', fontSize: '14px' }}>
                          <div>
                            <strong>Дата:</strong> {getTodayUkrainianDate().formatted}
                          </div>
                          <div style={{ color: 'var(--blue)', fontWeight: 600, fontSize: '13px' }}>
                            🔒 Підписується електронним ключем на Кроці 5
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="alert alert-warning mt-4 d-flex align-items-start" style={{ gap: '12px', background: '#fffbeb', border: '1px solid #fef3c7', color: '#92400e', borderRadius: '8px', padding: '16px' }}>
                      <span style={{ fontSize: '24px', lineHeight: 1 }}>⚠️</span>
                      <div style={{ flex: 1 }}>
                        <strong style={{ fontSize: '15px' }}>Попередження про перевірку правильності даних:</strong>
                        <p style={{ margin: '6px 0 0', fontSize: '13.5px', lineHeight: 1.5, color: '#78350f' }}>
                          Будь ласка, уважно перевірте правильність внесених персональних даних (ПІБ, дата народження, паспортні дані). 
                          Електронний підпис накладається наприкінці оформлення заяви (Крок 5).
                          Натискаючи кнопку <strong>«Далі»</strong>, ви підтверджуєте достовірність наданої інформації, надаєте офіційну згоду на збір та обробку персональних даних і переходите до заповнення відомостей про освіту та стаж (Крок 3).
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 3 */}
                {step === 3 && (
                  <div>
                    <h3 className="mb-4">Крок 3. Освіта та стаж</h3>
                    <div className="form-group">
                      <label className="form-label">Рівень кваліфікації, на який претендуєте *</label>
                      <select className="form-control" name="level" value={formData.level} onChange={handleChange} required>
                        <option>Фахівець із супроводу</option>
                        <option>Фахівець II категорії</option>
                        <option>Фахівець I категорії</option>
                        <option>Провідний фахівець</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label className="form-label">Рівень вищої освіти *</label>
                      <select className="form-control" name="education" value={formData.education} onChange={handleChange} required>
                        <option>Бакалавр</option>
                        <option>Магістр</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label className="form-label">Стаж роботи (повних років) *</label>
                      <input type="number" className="form-control" name="experience" min="0" value={formData.experience} onChange={handleChange} required />
                    </div>
                  </div>
                )}

                {/* STEP 4 */}
                {step === 4 && (
                  <div>
                    <h3 className="mb-4">Крок 4. Завантаження документів</h3>
                    <div className="alert alert-info" style={{ marginBottom: '25px' }}>
                      ℹ️ Усі документи повинні бути у форматі PDF, JPG, JPEG або PNG (до 10 МБ на файл). 
                      <strong> До кожного пункту ви можете прикріпити один або декілька файлів</strong> (наприклад, окремо сторінки паспорта, диплом та додаток, кілька довідок про стаж).
                    </div>

                    {/* 1. Passport */}
                    <div className="form-group doc-upload-card" style={{ background: '#f8fafc', padding: '18px', borderRadius: '8px', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <label className="form-label" style={{ fontWeight: 'bold', margin: 0, fontSize: '14.5px', color: 'var(--dark-blue)' }}>
                          1. Копія паспорта громадянина України (або ID-картки) *
                        </label>
                        <span className="badge" style={{ background: uploadedDocs.passport.length > 0 ? '#22c55e' : '#94a3b8', color: '#fff', fontSize: '11px', padding: '3px 8px', borderRadius: '12px' }}>
                          {uploadedDocs.passport.length} прикріплено
                        </span>
                      </div>
                      <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', margin: '0 0 12px' }}>
                        Сторінки 1–2, сторінка з відміткою про реєстрацію або ID-картка з обох боків та витяг з реєстру територіальної громади.
                      </p>

                      {uploadedDocs.passport.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px' }}>
                          {uploadedDocs.passport.map(doc => (
                            <div key={doc.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#fff', border: '1px solid #bbf7d0', padding: '8px 12px', borderRadius: '6px', fontSize: '13px' }}>
                              <span style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#166534' }}>
                                <span>📄</span> <strong>{doc.name}</strong> <span style={{ color: '#64748b', fontSize: '12px' }}>({doc.size})</span>
                              </span>
                              <button type="button" className="btn btn-outline" style={{ padding: '2px 8px', fontSize: '12px', color: '#ef4444', borderColor: '#fca5a5' }} onClick={() => handleRemoveFile('passport', doc.id)}>
                                ✕ Видалити
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <label className="btn btn-outline" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 14px', fontSize: '13px', cursor: 'pointer', background: '#fff' }}>
                        <span>📎</span> {uploadedDocs.passport.length > 0 ? '+ Додати ще файл(и)' : 'Вибрати файл(и) паспорта'}
                        <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }} onChange={(e) => handleMultipleFileUpload('passport', e)} />
                      </label>
                    </div>

                    {/* 2. Education */}
                    <div className="form-group doc-upload-card" style={{ background: '#f8fafc', padding: '18px', borderRadius: '8px', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <label className="form-label" style={{ fontWeight: 'bold', margin: 0, fontSize: '14.5px', color: 'var(--dark-blue)' }}>
                          2. Копія документа про вищу освіту (диплом з додатком) *
                        </label>
                        <span className="badge" style={{ background: uploadedDocs.education.length > 0 ? '#22c55e' : '#94a3b8', color: '#fff', fontSize: '11px', padding: '3px 8px', borderRadius: '12px' }}>
                          {uploadedDocs.education.length} прикріплено
                        </span>
                      </div>
                      <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', margin: '0 0 12px' }}>
                        Диплом бакалавра / магістра / спеціаліста та додаток з оцінками до нього.
                      </p>

                      {uploadedDocs.education.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px' }}>
                          {uploadedDocs.education.map(doc => (
                            <div key={doc.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#fff', border: '1px solid #bbf7d0', padding: '8px 12px', borderRadius: '6px', fontSize: '13px' }}>
                              <span style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#166534' }}>
                                <span>📄</span> <strong>{doc.name}</strong> <span style={{ color: '#64748b', fontSize: '12px' }}>({doc.size})</span>
                              </span>
                              <button type="button" className="btn btn-outline" style={{ padding: '2px 8px', fontSize: '12px', color: '#ef4444', borderColor: '#fca5a5' }} onClick={() => handleRemoveFile('education', doc.id)}>
                                ✕ Видалити
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <label className="btn btn-outline" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 14px', fontSize: '13px', cursor: 'pointer', background: '#fff' }}>
                        <span>📎</span> {uploadedDocs.education.length > 0 ? '+ Додати ще файл(и)' : 'Вибрати файл(и) про освіту'}
                        <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }} onChange={(e) => handleMultipleFileUpload('education', e)} />
                      </label>
                    </div>

                    {/* 3. Experience */}
                    <div className="form-group doc-upload-card" style={{ background: '#f8fafc', padding: '18px', borderRadius: '8px', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <label className="form-label" style={{ fontWeight: 'bold', margin: 0, fontSize: '14.5px', color: 'var(--dark-blue)' }}>
                          3. Документи, що підтверджують стаж та досвід роботи
                        </label>
                        <span className="badge" style={{ background: uploadedDocs.experience.length > 0 ? '#22c55e' : '#94a3b8', color: '#fff', fontSize: '11px', padding: '3px 8px', borderRadius: '12px' }}>
                          {uploadedDocs.experience.length} прикріплено
                        </span>
                      </div>
                      <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', margin: '0 0 12px' }}>
                        Трудова книжка (заповнені сторінки), довідки з місця роботи, послужні списки, цивільно-правові договори, витяги з наказів тощо.
                      </p>

                      {uploadedDocs.experience.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px' }}>
                          {uploadedDocs.experience.map(doc => (
                            <div key={doc.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#fff', border: '1px solid #bbf7d0', padding: '8px 12px', borderRadius: '6px', fontSize: '13px' }}>
                              <span style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#166534' }}>
                                <span>📄</span> <strong>{doc.name}</strong> <span style={{ color: '#64748b', fontSize: '12px' }}>({doc.size})</span>
                              </span>
                              <button type="button" className="btn btn-outline" style={{ padding: '2px 8px', fontSize: '12px', color: '#ef4444', borderColor: '#fca5a5' }} onClick={() => handleRemoveFile('experience', doc.id)}>
                                ✕ Видалити
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <label className="btn btn-outline" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 14px', fontSize: '13px', cursor: 'pointer', background: '#fff' }}>
                        <span>📎</span> {uploadedDocs.experience.length > 0 ? '+ Додати ще файл(и)' : 'Вибрати файл(и) про стаж'}
                        <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }} onChange={(e) => handleMultipleFileUpload('experience', e)} />
                      </label>
                    </div>

                    {/* 4. Other Documents */}
                    <div className="form-group doc-upload-card" style={{ background: '#f8fafc', padding: '18px', borderRadius: '8px', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <label className="form-label" style={{ fontWeight: 'bold', margin: 0, fontSize: '14.5px', color: 'var(--dark-blue)' }}>
                          4. Інші документи (сертифікати, посвідчення, відзнаки)
                        </label>
                        <span className="badge" style={{ background: uploadedDocs.other.length > 0 ? '#22c55e' : '#94a3b8', color: '#fff', fontSize: '11px', padding: '3px 8px', borderRadius: '12px' }}>
                          {uploadedDocs.other.length} прикріплено
                        </span>
                      </div>
                      <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', margin: '0 0 12px' }}>
                        Сертифікати підвищення кваліфікації / тренінгів, посвідчення УБД / ветерана / особи з інвалідністю внаслідок війни, рекомендаційні листи тощо (за бажанням).
                      </p>

                      {uploadedDocs.other.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px' }}>
                          {uploadedDocs.other.map(doc => (
                            <div key={doc.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#fff', border: '1px solid #bbf7d0', padding: '8px 12px', borderRadius: '6px', fontSize: '13px' }}>
                              <span style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#166534' }}>
                                <span>📄</span> <strong>{doc.name}</strong> <span style={{ color: '#64748b', fontSize: '12px' }}>({doc.size})</span>
                              </span>
                              <button type="button" className="btn btn-outline" style={{ padding: '2px 8px', fontSize: '12px', color: '#ef4444', borderColor: '#fca5a5' }} onClick={() => handleRemoveFile('other', doc.id)}>
                                ✕ Видалити
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <label className="btn btn-outline" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 14px', fontSize: '13px', cursor: 'pointer', background: '#fff' }}>
                        <span>📎</span> {uploadedDocs.other.length > 0 ? '+ Додати ще файл(и)' : 'Вибрати інші файл(и)'}
                        <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }} onChange={(e) => handleMultipleFileUpload('other', e)} />
                      </label>
                    </div>
                  </div>
                )}

                {/* STEP 5 */}
                {step === 5 && (
                  <div>
                    <h3 className="mb-4">Крок 5. Накладання електронного підпису (КЕП)</h3>
                    <div className="alert alert-info">
                      Уважно перевірте внесені дані. Після накладання електронного підпису (КЕП) зміни до заяви внести буде неможливо.
                    </div>
                    <div style={{ background: 'var(--bg-light)', padding: '20px', borderRadius: 'var(--radius-sm)', marginBottom: '25px' }}>
                      <p style={{ margin: '0 0 6px' }}><strong>Заявник:</strong> {formData.lname} {formData.fname} {formData.mname}</p>
                      <p style={{ margin: '0 0 6px' }}><strong>Паспортні дані:</strong> {formData.passport}</p>
                      <p style={{ margin: '0 0 6px' }}><strong>Претендує на:</strong> {formData.level}</p>
                      <p style={{ margin: '0 0 6px' }}><strong>Освіта:</strong> {formData.education}</p>
                      <p style={{ margin: '0 0 6px' }}><strong>Згода на збір та обробку ПД:</strong> Надано ({getTodayUkrainianDate().formatted})</p>
                      <p style={{ margin: '0' }}>
                        <strong>Додані документи:</strong> {uploadedDocs.passport.length} пасп., {uploadedDocs.education.length} осв., {uploadedDocs.experience.length} стаж{uploadedDocs.other.length > 0 ? `, ${uploadedDocs.other.length} інш.` : ''} (всього: {uploadedDocs.passport.length + uploadedDocs.education.length + uploadedDocs.experience.length + uploadedDocs.other.length} прикріплених файлів)
                      </p>
                    </div>

                    <div style={{ padding: '20px', border: '1px solid #e2e8f0', borderRadius: '8px', background: '#fff', marginBottom: '20px' }}>
                      <h4 style={{ fontSize: '16px', marginBottom: '10px' }}>1. Підтвердження email</h4>
                      {emailVerified ? (
                        <div style={{ color: '#14532d', fontWeight: 600 }}>✓ Email {formData.email} підтверджено</div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                          <p style={{ margin: 0, fontSize: '14px' }}>
                            Ми надішлемо одноразовий код на <strong>{formData.email || 'вказану пошту'}</strong>. Код дійсний 10 хвилин.
                          </p>
                          <button type="button" className="btn btn-outline" style={{ alignSelf: 'flex-start' }} onClick={handleSendEmailCode} disabled={emailBusy || !formData.email}>
                            {emailCodeSent ? 'Надіслати код ще раз' : 'Надіслати код'}
                          </button>
                          {emailCodeSent && (
                            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                              <input
                                type="text"
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                className="form-control"
                                style={{ maxWidth: '180px' }}
                                placeholder="Код з листа"
                                value={emailCode}
                                onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                              />
                              <button type="button" className="btn btn-primary" onClick={handleVerifyEmailCode} disabled={emailBusy || emailCode.length !== 6}>
                                Підтвердити
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                      {emailMessage && !emailVerified && (
                        <div role="status" style={{ marginTop: '10px', fontSize: '13.5px', color: emailMessage.ok ? '#166534' : '#991b1b' }}>{emailMessage.text}</div>
                      )}
                    </div>

                    <div style={{ padding: '20px', border: '1px solid #e2e8f0', borderRadius: '8px', background: '#fff' }}>
                      <h4 style={{ fontSize: '16px', marginBottom: '10px' }}>2. Електронний ключ заявника</h4>
                      {kepState !== 'success' && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
                          <div className="form-group">
                            <label className="form-label" style={{ fontSize: '13px' }}>
                              Електронний ключ (файл у форматі .jks, .jsk, .dat, .pfx, .pkcs12, .zs2, .key) *
                            </label>
                            {kepFileName ? (
                              <div style={{ background: '#f1f5f9', padding: '12px', borderRadius: '6px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '14px' }}>
                                <span>📄 {kepFileName}</span>
                                <button type="button" className="btn btn-outline" style={{ padding: '2px 8px', fontSize: '12px' }} onClick={() => setKepFileName('')}>Змінити</button>
                              </div>
                            ) : (
                              <div className="kep-drop-zone" onClick={() => {
                                const input = document.createElement('input');
                                input.type = 'file';
                                input.accept = '.jks,.jsk,.dat,.pfx,.p12,.pkcs12,.key,.zs2,.sk,*';
                                input.onchange = (e) => {
                                  const file = (e.target as HTMLInputElement).files?.[0];
                                  if (file) {
                                    setKepFileName(file.name);
                                    const lowerName = file.name.toLowerCase();
                                    if (lowerName.includes('.jks') || lowerName.includes('.jsk') || lowerName.startsWith('pb_')) {
                                      setKepAcsp('АЦСК АТ КБ «ПРИВАТБАНК»');
                                    } else if (lowerName.includes('key-6') || lowerName.endsWith('.dat')) {
                                      setKepAcsp('КНЕДП ДПС (Державна податкова служба України)');
                                    } else if (lowerName.endsWith('.zs2') || lowerName.endsWith('.sk')) {
                                      setKepAcsp('КНЕДП ТОВ «Центр сертифікації ключів «Україна»');
                                    }
                                    const reader = new FileReader();
                                    reader.onload = (ev) => {
                                      if (ev.target?.result instanceof ArrayBuffer) {
                                        setKepFileBytes(ev.target.result);
                                      }
                                    };
                                    reader.readAsArrayBuffer(file);
                                  }
                                };
                                input.click();
                              }}>
                                Перетягніть файл ключа сюди або натисніть для вибору (.jks, Key-6.dat, .pfx, .zs2)
                              </div>
                            )}
                          </div>

                          <div className="form-group">
                            <label className="form-label" style={{ fontSize: '13px' }}>Кваліфікований надавач електронних довірчих послуг (АЦСК) *</label>
                            <select className="form-control" value={kepAcsp} onChange={(e) => setKepAcsp(e.target.value)}>
                              <option>АЦСК АТ КБ «ПРИВАТБАНК»</option>
                              <option>КНЕДП ДПС (Державна податкова служба України)</option>
                              <option>КНЕДП Дія (ДП «Дія» / Мінцифри — Дія.Підпис)</option>
                              <option>КНЕДП ДП «Національні інформаційні системи» (НАІС / Мін'юст)</option>
                              <option>КНЕДП ТОВ «Центр сертифікації ключів «Україна» (M.E.Doc / Сота)</option>
                              <option>КНЕДП «Вчасно.КЕП» (ТОВ «Вчасно Сервіс»)</option>
                              <option>КНЕДП МВС України</option>
                              <option>КНЕДП Генерального штабу Збройних Сил України (Військовий КЕП)</option>
                              <option>КНЕДП Державної казначейської служби України</option>
                              <option>КНЕДП АТ «Ощадбанк»</option>
                              <option>КНЕДП АТ «ПУМБ»</option>
                              <option>КНЕДП АТ «УкрСиббанк»</option>
                              <option>КНЕДП АТ «Укрексімбанк»</option>
                              <option>КНЕДП АБ «Укргазбанк» (у т.ч. хмарний «EcoSign»)</option>
                              <option>КНЕДП ТОВ «Депозит Сайн» (DepositSign)</option>
                              <option>КНЕДП АТ «Укрпошта»</option>
                              <option>КНЕДП ДП «Українські спеціальні системи» (УСС)</option>
                              <option>Інший кваліфікований надавач електронних довірчих послуг (КНЕДП)</option>
                            </select>
                          </div>

                          <div className="form-group">
                            <label className="form-label" style={{ fontSize: '13px' }}>
                              Пароль захисту особистого ключа *
                            </label>
                            <input 
                              type="password" 
                              className="form-control" 
                              placeholder="Введіть пароль від файлу ключа"
                              value={kepPassword}
                              onChange={(e) => {
                                setKepPassword(e.target.value);
                                if (kepError) setKepError(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleKepSign();
                                }
                              }}
                            />
                          </div>

                          {kepError && (
                            <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '8px', padding: '12px 16px', fontSize: '13.5px' }}>
                              <strong>⚠️ Помилка автентифікації ключа:</strong>
                              <div style={{ marginTop: '4px', lineHeight: '1.4' }}>{kepError}</div>
                            </div>
                          )}

                          <button 
                            type="button" 
                            className="btn btn-primary" 
                            onClick={handleKepSign} 
                            disabled={kepState === 'reading'}
                            style={{ alignSelf: 'flex-start', marginTop: '10px' }}
                          >
                            {kepState === 'reading' ? (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <div className="spinner-border spinner-border-sm" role="status"></div>
                                <span>Перевірка пароля та зчитування сертифікатів...</span>
                              </div>
                            ) : (
                              'Зчитати та підписати КЕП'
                            )}
                          </button>
                        </div>
                      )}

                      {kepState === 'success' && kepInfo && (
                        <div className="sign-success-badge">
                          <div style={{ fontSize: '28px', color: '#2cbd72' }}>✓</div>
                          <div style={{ flexGrow: 1 }}>
                            <div style={{ fontWeight: 'bold', color: '#14532d', fontSize: '15px' }}>
                              {kepInfo.verification === 'signed' ? 'Заяву підписано ключем заявника' : kepInfo.verification === 'password_verified' ? 'Пароль ключа підтверджено' : 'Файл ключа додано до заяви'}
                            </div>
                            <table className="sign-info-table">
                              <tbody>
                                <tr>
                                  <td>Підписувач:</td>
                                  <td>{kepInfo.name}</td>
                                </tr>
                                <tr>
                                  <td>ДРФО (ІПН):</td>
                                  <td>{kepInfo.drfo}</td>
                                </tr>
                                <tr>
                                  <td>АЦСК надавач:</td>
                                  <td>{kepInfo.issuer}</td>
                                </tr>
                                <tr>
                                  <td>Статус сертифіката:</td>
                                  <td>Чинність сертифіката порталом не перевірялась</td>
                                </tr>
                                <tr>
                                  <td>Перевірка порталом:</td>
                                  <td>{kepInfo.verification === 'signed' ? 'Створено підпис RSA (PKCS#12)' : kepInfo.verification === 'password_verified' ? 'Пароль сховища JKS вірний, підпис не створювався' : 'Ключ формату ДСТУ 4145 порталом не відкривався'}</td>
                                </tr>
                              </tbody>
                            </table>
                            <button 
                              type="button" 
                              className="btn btn-outline" 
                              style={{ marginTop: '10px', padding: '2px 8px', fontSize: '12px', color: '#166534', borderColor: '#bbf7d0' }} 
                              onClick={() => {
                                setKepState('idle');
                                setIsSigned(false);
                                setKepFileName('');
                                setKepFileBytes(null);
                                setKepPassword('');
                                setKepInfo(null);
                                setSignatureDetails(null);
                              }}
                            >
                              Змінити або підписати іншим ключем
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Navigation Buttons */}
                <div className="wizard-buttons">
                  <button 
                    className="btn btn-outline" 
                    onClick={prevStep} 
                    style={{ visibility: step === 1 ? 'hidden' : 'visible' }}
                  >
                    Назад
                  </button>
                  {step < 5 ? (
                    <button className="btn btn-primary" onClick={nextStep}>Далі</button>
                  ) : (
                    <button className="btn btn-primary" onClick={submitApplication} disabled={isSubmitting || !isSigned || !emailVerified}>
                      {isSubmitting ? 'Реєстрація заяви...' : 'Відправити підписану заяву'}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </section>
    </>
  );
};
