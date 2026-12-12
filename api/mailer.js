// SMTP mailer for candidate notifications (application approval & entrance test access).
import nodemailer from 'nodemailer';

const SMTP_HOST = process.env.SMTP_HOST || 'smtp.gmail.com';
const SMTP_PORT = Number(process.env.SMTP_PORT || 465);
const SMTP_USER = (process.env.SMTP_USER || '').trim();
const SMTP_PASS = (process.env.SMTP_PASS || '').trim();
const MAIL_FROM_NAME = (process.env.MAIL_FROM_NAME || 'Кваліфікаційний центр КЗ «ЗОІППО» ЗОР').trim();

let cachedTransporter = null;

export function isMailerConfigured() {
  return Boolean(SMTP_USER && SMTP_PASS);
}

function getTransporter() {
  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465,
      auth: {
        user: SMTP_USER,
        pass: SMTP_PASS
      }
    });
  }
  return cachedTransporter;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendMail({ to, subject, text, html }) {
  if (!isMailerConfigured()) {
    return { sent: false, error: 'SMTP не налаштовано (перевірте SMTP_USER та SMTP_PASS у .env).' };
  }
  try {
    const transporter = getTransporter();
    await transporter.sendMail({
      from: `"${MAIL_FROM_NAME.replace(/"/g, '')}" <${SMTP_USER}>`,
      to,
      subject,
      text,
      html
    });
    return { sent: true, error: null };
  } catch (err) {
    console.error('Failed to send email:', err?.message || err);
    return { sent: false, error: err?.message || 'Не вдалося надіслати лист через SMTP.' };
  }
}

export async function sendApplicationApprovedEmail({ to, fullName, appNumber, siteUrl }) {
  const cleanSiteUrl = String(siteUrl || '').replace(/\/+$/, '');
  const subject = `Заяву ${appNumber} схвалено — Кваліфікаційний центр`;
  const text = [
    `Вітаємо, ${fullName}!`,
    '',
    `Вашу заяву № ${appNumber} на проходження оцінювання у Кваліфікаційному центрі КЗ «ЗОІППО» ЗОР схвалено.`,
    '',
    'Наступний етап — проходження вхідного тестування.',
    'Щойно адміністратор відкриє для вас доступ до вхідного тестування, ви отримаєте окремий лист із персональним посиланням на тест.',
    '',
    `Портал Кваліфікаційного центру: ${cleanSiteUrl}`,
    '',
    'З повагою,',
    MAIL_FROM_NAME
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1f2937; line-height: 1.6;">
      <div style="background: #1e3a5f; color: #ffffff; padding: 20px 24px; border-radius: 8px 8px 0 0;">
        <h2 style="margin: 0; font-size: 20px;">Заяву схвалено</h2>
        <p style="margin: 6px 0 0; font-size: 13px; opacity: 0.9;">${escapeHtml(MAIL_FROM_NAME)}</p>
      </div>
      <div style="border: 1px solid #e5e7eb; border-top: none; padding: 24px; border-radius: 0 0 8px 8px; background: #ffffff;">
        <p>Вітаємо, <strong>${escapeHtml(fullName)}</strong>!</p>
        <p>Вашу заяву <strong>№ ${escapeHtml(appNumber)}</strong> успішно розглянуто та <strong>схвалено</strong>.</p>
        <p>Наступним кроком є проходження <strong>вхідного тестування</strong>. Щойно адміністратор відкриє доступ до тесту, на цю електронну адресу надійде окремий лист із вашим персональним посиланням.</p>
        <div style="margin: 24px 0; text-align: center;">
          <a href="${escapeHtml(cleanSiteUrl)}" style="display: inline-block; background: #2c6cb0; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 6px; font-weight: bold;">
            Перейти на портал
          </a>
        </div>
        <p style="font-size: 13px; color: #6b7280; margin-top: 20px;">
          Якщо кнопка не відкривається, скопіюйте посилання у браузер:<br/>
          <a href="${escapeHtml(cleanSiteUrl)}" style="color: #2c6cb0;">${escapeHtml(cleanSiteUrl)}</a>
        </p>
      </div>
    </div>
  `;

  return sendMail({ to, subject, text, html });
}

export async function sendEntranceTestOpenedEmail({ to, fullName, appNumber, testUrl }) {
  const subject = `Відкрито доступ до вхідного тестування (${appNumber})`;
  const text = [
    `Вітаємо, ${fullName}!`,
    '',
    `Для вашої заяви № ${appNumber} відкрито доступ до вхідного тестування.`,
    '',
    `Перейдіть за персональним посиланням для проходження тесту:`,
    testUrl,
    '',
    'Коротка інструкція:',
    '• Тестування містить 60 завдань у 3 блоках (Охорона праці, Психологічний супровід, Соціально-правовий супровід ветеранів).',
    '• Відведено 90 хвилин та одну спробу.',
    '• Під час тестування не перемикайте вкладки браузера.',
    '',
    'З повагою,',
    MAIL_FROM_NAME
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1f2937; line-height: 1.6;">
      <div style="background: #1e3a5f; color: #ffffff; padding: 20px 24px; border-radius: 8px 8px 0 0;">
        <h2 style="margin: 0; font-size: 20px;">Відкрито доступ до вхідного тестування</h2>
        <p style="margin: 6px 0 0; font-size: 13px; opacity: 0.9;">${escapeHtml(MAIL_FROM_NAME)}</p>
      </div>
      <div style="border: 1px solid #e5e7eb; border-top: none; padding: 24px; border-radius: 0 0 8px 8px; background: #ffffff;">
        <p>Вітаємо, <strong>${escapeHtml(fullName)}</strong>!</p>
        <p>Для вашої схваленої заяви <strong>№ ${escapeHtml(appNumber)}</strong> відкрито доступ до <strong>вхідного тестування</strong>.</p>
        <ul style="padding-left: 20px; color: #374151;">
          <li><strong>60 завдань</strong> у 3 блоках: Охорона праці, Психологічний супровід (включно з 3 відкритими кейсами) та Соціально-правовий супровід ветеранів.</li>
          <li><strong>Тривалість:</strong> 90 хвилин, <strong>1 спроба</strong>.</li>
          <li><strong>Увага:</strong> не перемикайте вкладки браузера під час проходження тесту.</li>
        </ul>
        <div style="margin: 24px 0; text-align: center;">
          <a href="${escapeHtml(testUrl)}" style="display: inline-block; background: #27ae60; color: #ffffff; text-decoration: none; padding: 12px 26px; border-radius: 6px; font-weight: bold;">
            Розпочати вхідне тестування
          </a>
        </div>
        <p style="font-size: 13px; color: #6b7280; margin-top: 20px;">
          Персональне посилання (не передавайте його іншим особам):<br/>
          <a href="${escapeHtml(testUrl)}" style="color: #2c6cb0; word-break: break-all;">${escapeHtml(testUrl)}</a>
        </p>
      </div>
    </div>
  `;

  return sendMail({ to, subject, text, html });
}
