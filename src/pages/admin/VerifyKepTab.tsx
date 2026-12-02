import React, { useState } from 'react';
import { apiRequest } from '../../lib/api';

// Staff-only check of a CAdES signature (.p7s). The api service verifies it with the IIT library:
// the signature itself, the certificate chain up to a КНЕДП and the certificate status (OCSP).
// Nothing is stored.

interface VerifiedSigner {
  name: string;
  drfo: string;
  edrpou: string;
  org: string;
  title: string;
  issuer: string;
  serial: string;
  level: string;
  format: string;
  signedAt: string | null;
  timeIsTimestamp: boolean;
  certValidFrom: string | null;
  certValidTo: string | null;
  isTimeStampAuthority: boolean;
}

interface VerifyResponse {
  valid: boolean;
  container?: string;
  internal: boolean;
  contentName?: string | null;
  references?: string[] | null;
  contentSize: number;
  content: string | null;
  offline: boolean;
  certificateStatusChecked: boolean;
  checkedAt: string;
  signers: VerifiedSigner[];
}

const MAX_FILE_MB = 20;

const toBase64 = async (file: File) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

const fmt = (value: string | null) => (value ? new Date(value).toLocaleString('uk-UA') : '—');

export const VerifyKepTab: React.FC = () => {
  const [signatureFile, setSignatureFile] = useState<File | null>(null);
  const [dataFile, setDataFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerifyResponse | null>(null);

  const onVerify = async () => {
    if (!signatureFile) return;
    setError(null);
    setResult(null);
    if (signatureFile.size > 4 * 1024 * 1024 || (dataFile && dataFile.size > MAX_FILE_MB * 1024 * 1024)) {
      setError(`Файл завеликий. Підписаний файл — до ${MAX_FILE_MB} МБ.`);
      return;
    }
    setBusy(true);
    try {
      const body: { signature: string; file?: string } = { signature: await toBase64(signatureFile) };
      if (dataFile) body.file = await toBase64(dataFile);
      setResult(await apiRequest<VerifyResponse>('/kep/verify', 'POST', body));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const downloadContent = () => {
    if (!result?.content || !signatureFile) return;
    const binary = atob(result.content);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes]));
    const a = document.createElement('a');
    a.href = url;
    a.download = result.contentName || signatureFile.name.replace(/\.(p7s|p7m|sig|asice|asics|sce|scs)$/i, '') || 'signed-data';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div style={{ maxWidth: '820px' }}>
      <div className="card" style={{ padding: '24px' }}>
        <h3 className="mb-2">Перевірка електронного підпису</h3>
        <p className="text-muted mb-4" style={{ lineHeight: 1.5, fontSize: '14px' }}>
          Перевірте файл, підписаний кваліфікованим електронним підписом: <strong>CAdES</strong> (<code>.p7s</code>) або <strong>ASiC-E / ASiC-S</strong> (<code>.asice</code>, <code>.asics</code>).
          Файли не зберігаються на порталі.
        </p>

        <div className="form-group">
          <label className="form-label" htmlFor="verify-signature">Файл підпису (.p7s, .asice, .asics) *</label>
          <input
            id="verify-signature"
            type="file"
            className="form-control"
            accept=".p7s,.p7m,.sig,.asice,.asics,.sce,.scs,application/pkcs7-signature,application/vnd.etsi.asic-e+zip,application/vnd.etsi.asic-s+zip"
            onChange={(e) => { setSignatureFile(e.target.files?.[0] ?? null); setResult(null); setError(null); }}
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="verify-data">Підписаний файл (лише якщо підпис CAdES збережено окремо від даних)</label>
          <input
            id="verify-data"
            type="file"
            className="form-control"
            onChange={(e) => { setDataFile(e.target.files?.[0] ?? null); setResult(null); setError(null); }}
          />
          <div style={{ fontSize: '13px', color: '#64748b', marginTop: '4px' }}>
            Для контейнерів ASiC (.asice, .asics) або CAdES із даними всередині додайте лише файл підпису.
          </div>
        </div>
        <button type="button" className="btn btn-primary" onClick={onVerify} disabled={!signatureFile || busy}>
          {busy ? 'Перевірка… (до хвилини)' : 'Перевірити підпис'}
        </button>

        {error && (
          <div role="alert" style={{ marginTop: '20px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '8px', padding: '14px 16px', lineHeight: 1.5 }}>
            <strong>Підпис не підтверджено.</strong> {error}
          </div>
        )}

        {result && (
          <div role="status" style={{ marginTop: '20px' }}>
            <div style={{ background: result.offline ? '#fffbeb' : '#f0fdf4', border: `1px solid ${result.offline ? '#fde68a' : '#bbf7d0'}`, color: result.offline ? '#78350f' : '#14532d', borderRadius: '8px', padding: '14px 16px', lineHeight: 1.5 }}>
              <strong>{result.offline ? 'Підпис математично дійсний; статус сертифіката не перевірявся (тестовий режим сервера).' : 'Підпис дійсний. Сертифікат чинний за даними OCSP надавача.'}</strong>
              <div style={{ fontSize: '13px', marginTop: '4px' }}>
                Перевірено {fmt(result.checkedAt)}.{' '}
                {result.references && result.references.length > 0
                  ? `Контейнер ${result.container || 'ASiC'}; підписані файли: ${result.references.join(', ')}.`
                  : result.internal
                    ? `Дані містяться у файлі підпису (${result.contentSize} байт).`
                    : `Підпис окремий; перевірено файл ${dataFile?.name ?? ''}.`}
              </div>
              {result.internal && result.content && (
                <button type="button" className="btn btn-outline" style={{ marginTop: '10px', fontSize: '13px', padding: '4px 10px' }} onClick={downloadContent}>
                  Завантажити підписані дані
                </button>
              )}
            </div>

            {result.signers.map((s, i) => (
              <div key={`${s.serial}-${i}`} style={{ marginTop: '14px', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '14px 16px' }}>
                <div style={{ fontWeight: 600, marginBottom: '8px' }}>Підписувач {result.signers.length > 1 ? i + 1 : ''}</div>
                <table style={{ width: '100%', fontSize: '14px', lineHeight: 1.6 }}>
                  <tbody>
                    {([
                      ['ПІБ', s.name],
                      ['РНОКПП', s.drfo || '—'],
                      ...(s.org ? [['Організація', `${s.org}${s.edrpou ? ` (ЄДРПОУ ${s.edrpou})` : ''}`]] : []),
                      ...(s.title ? [['Посада', s.title]] : []),
                      ['Надавач (КНЕДП)', s.issuer],
                      ['Тип підпису', s.level],
                      ['Формат', s.format],
                      [s.timeIsTimestamp ? 'Час підписання (позначка часу)' : 'Час підписання (вказаний підписувачем)', fmt(s.signedAt)],
                      ['Сертифікат чинний', `${fmt(s.certValidFrom)} — ${fmt(s.certValidTo)}`],
                      ['Серійний номер сертифіката', s.serial]
                    ] as [string, string][]).map(([label, value]) => (
                      <tr key={label}>
                        <td style={{ color: '#64748b', width: '40%', verticalAlign: 'top', paddingRight: '10px' }}>{label}</td>
                        <td style={{ overflowWrap: 'anywhere' }}>{value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}

        <p style={{ fontSize: '13px', color: '#64748b', margin: '20px 0 0', lineHeight: 1.5 }}>
          Перевірку виконує бібліотека підпису АТ «ІІТ» з актуальним списком кваліфікованих надавачів.
          Офіційний протокол перевірки з печаткою можна отримати на{' '}
          <a href="https://id.gov.ua/verifyeu" target="_blank" rel="noopener noreferrer">id.gov.ua/verifyeu</a>.
        </p>
      </div>
    </div>
  );
};
