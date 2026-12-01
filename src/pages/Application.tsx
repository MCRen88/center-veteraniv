import React, { useEffect, useRef, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { useNavigate } from 'react-router-dom';
import { escapeHtml } from '../utils/escapeHtml';
import { apiRequest } from '../lib/api';
import { createKepWidget, keyOwner, type KepConfirmRequest, type KepKeyCertificate, type KepWidget } from '../lib/kepWidget';
import { buildSignedPayload } from '../lib/kepPayload';

const KEP_WIDGET_PARENT_ID = 'kep-sign-widget';
// 'file' (default): the applicant downloads the application file, signs it in a state service
// (id.gov.ua/sign, czo.gov.ua/sign) and uploads the .p7s. 'widget': the IIT sign widget, which needs
// the site origin registered under an ІСЕІ contract (see docs/kep-verification.md).
const KEP_MODE: 'file' | 'widget' = import.meta.env.VITE_KEP_MODE === 'widget' ? 'widget' : 'file';

const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

export const Application: React.FC = () => {
  const { state, sendVerificationEmail, verifyEmailCode } = useAppContext();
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
    const signTime = signedAt ? new Date(signedAt).toLocaleString('uk-UA') : '—';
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
                <td class="kep-val">Підпис і чинність сертифіката (OCSP) перевірено сервером порталу</td>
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

  // Signature (КЕП) through the IIT sign widget; the api service verifies it on submission.
  //   loading -> widget iframe is loading; key -> waiting for the applicant to read the key;
  //   ready -> key read, can sign; signing; signed -> detached .p7s is ready.
  const [kepPhase, setKepPhase] = useState<'loading' | 'key' | 'ready' | 'signing' | 'signed'>('loading');
  const [kepInfo, setKepInfo] = useState<{ name: string; drfo: string; issuer: string } | null>(null);
  const [kepCerts, setKepCerts] = useState<KepKeyCertificate[]>([]);
  const [kepWidgetKey, setKepWidgetKey] = useState(0);
  const kepWidgetRef = useRef<KepWidget | null>(null);
  const [kepConfirm, setKepConfirm] = useState<KepConfirmRequest | null>(null);
  // File mode: the application file given to the applicant and the name of the uploaded signature file.
  const [kepFile, setKepFile] = useState<{ signedData: string; nonce: string; createdAt: string; fileName: string } | null>(null);
  const [kepSignatureName, setKepSignatureName] = useState('');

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

  // What was signed: the exact JSON text, its detached signature and the values that make it unique.
  const [signed, setSigned] = useState<{ signedData: string; signature: string; nonce: string; createdAt: string } | null>(null);
  const isSigned = signed !== null;
  // Signing time confirmed by the server (from the signature timestamp).
  const [signedAt, setSignedAt] = useState<string | null>(null);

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

  const applicantFields = () => ({
    lname: formData.lname,
    fname: formData.fname,
    mname: formData.mname,
    birthdate: formData.birthdate,
    passport: formData.passport,
    phone: formData.phone,
    email: formData.email,
    level: formData.level,
    education: formData.education,
    university: formData.university,
    field: formData.field,
    experience: formData.experience
  });

  // Show the IIT widget on the signing step until the application is signed.
  useEffect(() => {
    if (KEP_MODE !== 'widget' || step !== 5 || success || isSigned) return;
    let cancelled = false;
    let widget: KepWidget | null = null;
    createKepWidget(KEP_WIDGET_PARENT_ID, (request) => { if (!cancelled) setKepConfirm(request); })
      .then((w) => {
        if (cancelled) {
          w.destroy();
          return;
        }
        widget = w;
        kepWidgetRef.current = w;
        setKepPhase('key');
        return w.readKey().then((certificates) => {
          if (cancelled) return;
          setKepCerts(certificates);
          setKepInfo(keyOwner(certificates));
          setKepPhase('ready');
        });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setKepError(`Не вдалося зчитати ключ у модулі підпису: ${e instanceof Error ? e.message : String(e)}`);
        setKepPhase('key');
      });
    return () => {
      cancelled = true;
      widget?.destroy();
      if (kepWidgetRef.current === widget) kepWidgetRef.current = null;
      // The next widget starts from the loading state.
      setKepPhase(prev => (prev === 'signed' ? prev : 'loading'));
      setKepError(null);
    };
  }, [step, success, isSigned, kepWidgetKey]);

  const handleKepSign = async () => {
    const widget = kepWidgetRef.current;
    if (!widget || kepPhase !== 'ready') return;
    setKepError(null);
    setKepPhase('signing');
    try {
      const nonce = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      const signedData = await buildSignedPayload(applicantFields(), uploadedDocs, nonce, createdAt);
      const signature = await widget.sign(signedData, kepCerts);
      setSigned({ signedData, signature, nonce, createdAt });
      setFormData(prev => ({ ...prev, consent: true }));
      setKepPhase('signed');
    } catch (e) {
      setKepError(`Підпис не створено: ${e instanceof Error ? e.message : String(e)}`);
      setKepPhase('ready');
    }
  };

  // File mode, step 1: build the application file and give it to the applicant.
  const handleDownloadApplicationFile = async () => {
    setKepError(null);
    try {
      const nonce = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      const signedData = await buildSignedPayload(applicantFields(), uploadedDocs, nonce, createdAt);
      const fileName = `zayava-${formData.lname.trim() || 'zayavnyk'}-${createdAt.slice(0, 10)}.json`.replace(/[\\/:*?"<>|\s]+/g, '_');
      const url = URL.createObjectURL(new Blob([signedData], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setKepFile({ signedData, nonce, createdAt, fileName });
      setSigned(null);
      setKepSignatureName('');
    } catch (e) {
      setKepError(`Не вдалося сформувати файл заяви: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // File mode, step 3: read the .p7s the applicant made in a signing service.
  const handleSignatureFile = async (file: File | undefined) => {
    if (!file || !kepFile) return;
    setKepError(null);
    if (file.size > 2 * 1024 * 1024) {
      setKepError('Файл підпису завеликий. Оберіть файл .p7s, створений для файлу заяви.');
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    setKepSignatureName(file.name);
    setSigned({ signedData: kepFile.signedData, signature: bytesToBase64(bytes), nonce: kepFile.nonce, createdAt: kepFile.createdAt });
    setFormData(prev => ({ ...prev, consent: true }));
  };

  // Drop the signature and start the signing step again (another key, or the data changed).
  const resetKepSignature = () => {
    setKepFile(null);
    setKepSignatureName('');
    setSigned(null);
    setSignedAt(null);
    setKepConfirm(null);
    setKepInfo(null);
    setKepCerts([]);
    setKepError(null);
    setKepPhase('loading');
    setKepWidgetKey(k => k + 1);
  };

  const submitApplication = async () => {
    if (!signed) {
      alert("Будь ласка, підпишіть заяву кваліфікованим електронним підписом перед відправкою.");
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
    try {
      // The data must not change after signing: the server stores exactly what was signed.
      const current = await buildSignedPayload(applicantFields(), uploadedDocs, signed.nonce, signed.createdAt);
      if (current !== signed.signedData) {
        alert("Дані заяви або документи змінилися після підписання. Підпишіть заяву ще раз.");
        resetKepSignature();
        return;
      }
      // The server verifies the signature (IIT library, OCSP), checks the scans and assigns the number.
      const res = await apiRequest<{ appNumber: string; signer: { name: string; drfo: string; issuer: string }; signedAt: string }>(
        '/applications',
        'POST',
        { signedData: signed.signedData, signature: signed.signature, documents: uploadedDocs }
      );
      setKepInfo(res.signer);
      setSignedAt(res.signedAt);
      setAppNumber(res.appNumber);
      setSuccess(true);
    } catch (e) {
      alert("Заяву не прийнято: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setIsSubmitting(false);
    }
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
                        <span style={{ fontSize: '12px', color: '#16a34a', fontWeight: 'bold' }}>✓ ПЕРЕВІРЕНО СЕРВЕРОМ</span>
                      </div>
                      <table style={{ width: '100%', fontSize: '13px', lineHeight: '1.7' }}>
                        <tbody>
                          <tr><td style={{ color: '#64748b', width: '32%' }}>Підписувач:</td><td><strong>{kepInfo?.name || `${formData.lname} ${formData.fname} ${formData.mname}`}</strong></td></tr>
                          <tr><td style={{ color: '#64748b' }}>РНОКПП (ДРФО):</td><td><strong>{kepInfo?.drfo || '—'}</strong></td></tr>
                          <tr><td style={{ color: '#64748b' }}>АЦСК Надавач:</td><td>{kepInfo?.issuer || 'Акредитований центр сертифікації ключів'}</td></tr>
                          <tr><td style={{ color: '#64748b' }}>Час підписання:</td><td>{signedAt ? new Date(signedAt).toLocaleString('uk-UA') : '—'}</td></tr>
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
                      <h4 style={{ fontSize: '16px', marginBottom: '10px' }}>2. Кваліфікований електронний підпис (КЕП)</h4>
                      {KEP_MODE === 'file' && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', fontSize: '14px', lineHeight: 1.55 }}>
                          <p style={{ margin: 0 }}>
                            Заява підписується вашим КЕП у державному сервісі підписання. Портал не отримує ваш ключ і пароль:
                            він приймає лише готовий файл підпису і перевіряє його на сервері (підпис, сертифікат, OCSP надавача).
                          </p>
                          <div>
                            <strong>Крок 1.</strong> Завантажте файл заяви. У ньому ваші дані та контрольні суми доданих документів.
                            <div style={{ marginTop: '8px', display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                              <button type="button" className="btn btn-outline" onClick={handleDownloadApplicationFile}>
                                {kepFile ? 'Завантажити файл заяви ще раз' : 'Завантажити файл заяви'}
                              </button>
                              {kepFile && <span style={{ color: '#475569', overflowWrap: 'anywhere' }}>{kepFile.fileName}</span>}
                            </div>
                          </div>
                          <div>
                            <strong>Крок 2.</strong> Підпишіть цей файл на{' '}
                            <a href="https://id.gov.ua/sign" target="_blank" rel="noopener noreferrer">id.gov.ua/sign</a> або{' '}
                            <a href="https://czo.gov.ua/sign" target="_blank" rel="noopener noreferrer">czo.gov.ua/sign</a>.
                            Підійде будь-який КЕП: файловий ключ, токен, Дія.Підпис чи інший хмарний підпис.
                            Оберіть формат <strong>CAdES</strong>: підпис окремим файлом або дані й підпис в одному файлі.
                            Не змінюйте вміст файлу заяви до підписання.
                          </div>
                          <div>
                            <strong>Крок 3.</strong> Додайте отриманий файл підпису (<code>.p7s</code>).
                            <div style={{ marginTop: '8px' }}>
                              <input
                                type="file"
                                accept=".p7s,.p7m,.sig,application/pkcs7-signature"
                                disabled={!kepFile}
                                aria-label="Файл підпису заяви (.p7s)"
                                onChange={(e) => { void handleSignatureFile(e.target.files?.[0]); e.target.value = ''; }}
                              />
                              {!kepFile && <div style={{ color: '#64748b', fontSize: '13px', marginTop: '4px' }}>Спершу завантажте файл заяви (крок 1).</div>}
                            </div>
                          </div>
                          {isSigned && (
                            <div className="sign-success-badge">
                              <div style={{ fontSize: '28px', color: '#2cbd72' }}>✓</div>
                              <div style={{ flexGrow: 1 }}>
                                <div style={{ fontWeight: 'bold', color: '#14532d', fontSize: '15px', overflowWrap: 'anywhere' }}>
                                  Файл підпису додано: {kepSignatureName}
                                </div>
                                <div style={{ fontSize: '13px', color: '#166534', marginTop: '4px' }}>
                                  Сервер перевірить підпис під час відправлення заяви. Не закривайте цю сторінку до відправлення.
                                </div>
                              </div>
                            </div>
                          )}
                          {kepError && (
                            <div role="alert" style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '8px', padding: '12px 16px', fontSize: '13.5px', lineHeight: 1.4 }}>
                              {kepError}
                            </div>
                          )}
                        </div>
                      )}
                      {KEP_MODE === 'widget' && !isSigned && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                          <p style={{ margin: 0, fontSize: '14px', lineHeight: 1.5 }}>
                            Оберіть свого надавача (КНЕДП) і зчитайте ключ у формі нижче: файловий ключ, токен або хмарний КЕП
                            (Дія.Підпис, SmartID, Вчасно, DepositSign, EcoSign тощо). Ключ і пароль обробляє модуль підпису АТ «ІІТ»,
                            портал їх не отримує. Після відправлення сервер перевіряє підпис і чинність сертифіката.
                          </p>
                          {kepPhase === 'loading' && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', color: '#475569' }}>
                              <div className="spinner-border spinner-border-sm" role="status"></div>
                              <span>Завантаження модуля підпису…</span>
                            </div>
                          )}
                          {(kepPhase === 'ready' || kepPhase === 'signing') && kepInfo && (
                            <div style={{ background: '#f1f5f9', padding: '12px 14px', borderRadius: '6px', fontSize: '14px', lineHeight: 1.6 }}>
                              Зчитано ключ: <strong>{kepInfo.name || '—'}</strong>
                              {kepInfo.drfo && <> · РНОКПП {kepInfo.drfo}</>}
                              {kepInfo.issuer && <><br />Надавач: {kepInfo.issuer}</>}
                            </div>
                          )}
                          <div
                            key={kepWidgetKey}
                            id={KEP_WIDGET_PARENT_ID}
                            style={{ width: '100%', height: kepPhase === 'ready' || kepPhase === 'signing' ? '0' : '620px', overflow: 'hidden' }}
                          />
                          {kepConfirm && (
                            <div role="status" style={{ display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px 16px', fontSize: '14px', lineHeight: 1.5 }}>
                              {kepConfirm.qrImage && (
                                <a href={kepConfirm.url} target="_blank" rel="noopener noreferrer">
                                  <img src={`data:image/bmp;base64,${kepConfirm.qrImage}`} alt="QR-код для підтвердження підпису" width={180} height={180} style={{ background: '#fff', padding: '8px' }} />
                                </a>
                              )}
                              <span>
                                Підтвердіть підписання в застосунку {kepConfirm.mobileAppName || 'вашого надавача'}: відскануйте QR-код
                                {kepConfirm.url && <> або <a href={kepConfirm.url} target="_blank" rel="noopener noreferrer">відкрийте посилання</a></>}.
                              </span>
                            </div>
                          )}
                          {kepError && (
                            <div role="alert" style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '8px', padding: '12px 16px', fontSize: '13.5px', lineHeight: 1.4 }}>
                              {kepError}
                            </div>
                          )}
                          {(kepPhase === 'ready' || kepPhase === 'signing') && (
                            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                              <button type="button" className="btn btn-primary" onClick={handleKepSign} disabled={kepPhase === 'signing'}>
                                {kepPhase === 'signing' ? 'Накладання підпису…' : 'Підписати заяву'}
                              </button>
                              <button type="button" className="btn btn-outline" onClick={resetKepSignature} disabled={kepPhase === 'signing'}>
                                Обрати інший ключ
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {KEP_MODE === 'widget' && isSigned && (
                        <div className="sign-success-badge">
                          <div style={{ fontSize: '28px', color: '#2cbd72' }}>✓</div>
                          <div style={{ flexGrow: 1 }}>
                            <div style={{ fontWeight: 'bold', color: '#14532d', fontSize: '15px' }}>
                              Заяву підписано. Перевірка підпису відбудеться під час відправлення.
                            </div>
                            <table className="sign-info-table">
                              <tbody>
                                <tr>
                                  <td>Підписувач:</td>
                                  <td>{kepInfo?.name || '—'}</td>
                                </tr>
                                <tr>
                                  <td>РНОКПП:</td>
                                  <td>{kepInfo?.drfo || '—'}</td>
                                </tr>
                                <tr>
                                  <td>Надавач:</td>
                                  <td>{kepInfo?.issuer || '—'}</td>
                                </tr>
                                <tr>
                                  <td>Формат:</td>
                                  <td>CAdES-X Long, відокремлений підпис</td>
                                </tr>
                              </tbody>
                            </table>
                            <button
                              type="button"
                              className="btn btn-outline"
                              style={{ marginTop: '10px', padding: '2px 8px', fontSize: '12px', color: '#166534', borderColor: '#bbf7d0' }}
                              onClick={resetKepSignature}
                            >
                              Підписати іншим ключем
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
