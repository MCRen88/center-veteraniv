// Small server-side api for the LMS portal.
// It is the only place that holds the Supabase service_role key.
//   POST   /api/applications      { signedData, signature, documents } -> verifies the KEP signature
//                                  (IIT library, OCSP) and stores the application; returns its number
//   POST   /api/kep/verify        { signature, file? }     -> staff check of any CAdES (.p7s) or ASiC (.asice/.asics) signature
//   POST   /api/admin/users       { email, password, name, role, testPermission }
//   PATCH  /api/admin/users/:id   { name?, email?, password?, role?, testPermission? }
//   DELETE /api/admin/users/:id
//   POST   /api/admin/applications/:id/approve
//   POST   /api/admin/applications/:id/entrance-test { enabled, sendEmail? }
//   GET    /api/admin/entrance-attempts
//   PATCH  /api/admin/entrance-attempts/:id/review   { openScore?, reviewerComment?, status? }
//   GET    /api/entrance/:token
//   POST   /api/entrance/:token/submit
//   GET    /api/health
// Admin routes require "Authorization: Bearer <access token of a user with role admin>".
// /api/kep/verify and /api/admin/entrance-attempts* require a staff session (role admin or teacher).

import http from 'node:http';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { warmUp, verifierStatus, verifySignature, KepVerifierError } from './kep/index.js';
import {
  ApplicationError, parseSignedPayload, matchDocuments, signerMatchesApplicant,
  checkSigningTime, buildSignatureDetails, normalizeSignature, describeSigner
} from './kep/application.js';
import { sendApplicationApprovedEmail, sendEntranceTestOpenedEmail } from './mailer.js';
import { ENTRANCE_TIME_LIMIT_SECONDS, sanitizePublicQuestion, gradeEntranceSubmission } from './entrance.js';

function required(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required environment variable ${name}`);
    process.exit(1);
  }
  return value;
}

const PORT = Number(process.env.PORT || 8787);
const SUPABASE_URL = process.env.SUPABASE_URL || 'http://kong:8000';
const SERVICE_ROLE_KEY = required('SERVICE_ROLE_KEY');
const CONFIGURED_SITE_URL = (process.env.SITE_URL || '').trim().replace(/\/+$/, '');

function resolveSiteUrl(req) {
  if (CONFIGURED_SITE_URL) return CONFIGURED_SITE_URL;
  const origin = req?.headers?.origin;
  if (typeof origin === 'string' && /^https?:\/\//i.test(origin)) return origin.replace(/\/+$/, '');
  return 'http://localhost:5173';
}

const ROLES = new Set(['user', 'teacher', 'admin']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Uploaded scans travel as base64 inside the JSON body (30 MB of files -> about 40 MB of base64).
const APPLICATION_BODY_LIMIT = 45 * 1024 * 1024;
// Staff signature check: a file up to 20 MB plus its signature, as base64.
const VERIFY_BODY_LIMIT = 30 * 1024 * 1024;
const VERIFY_MAX_FILE_BYTES = 20 * 1024 * 1024;
// "1" = accept only signatures whose key is on a qualified device (QSCD), i.e. KEP in the strict sense.
const KEP_REQUIRE_QSCD = process.env.KEP_REQUIRE_QSCD === '1';

const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
});

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const normalizeEmail = (value) => String(value || '').trim().toLowerCase();

function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, 'Запит завеликий'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'Некоректний JSON'));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

// --- Signed applications -------------------------------------------------------

// Error codes of the IIT library that mean "try again later" rather than "bad signature".
const EU_TEMPORARY_ERRORS = new Set([0x0051 /* GET_OCSP_STATUS */, 0x0052 /* BAD_OCSP_RESPONSE */]);
const EU_CERT_BAD_BY_OCSP = 0x0053;

// Runs the IIT verification and turns library errors into user-facing HTTP errors.
async function runVerification(data, signature) {
  try {
    return await verifySignature(data, signature);
  } catch (err) {
    if (!(err instanceof KepVerifierError)) throw err;
    console.error('KEP verification failed:', err.code, err.euCode ?? '', err.message);
    if (err.euCode === EU_CERT_BAD_BY_OCSP) {
      throw new HttpError(400, 'Сертифікат підписувача недійсний (скасований або блокований) за даними OCSP КНЕДП.');
    }
    if (EU_TEMPORARY_ERRORS.has(err.euCode) || ['timeout', 'worker_exit', 'library_init', 'library_not_ready'].includes(err.code)) {
      throw new HttpError(503, 'Не вдалося перевірити статус сертифіката зараз. Спробуйте за кілька хвилин.');
    }
    if (err.code === 'bad_format') throw new HttpError(400, 'Файл не є підписом CAdES (.p7s) або ASiC (.asice, .asics) чи пошкоджений.');
    if (err.code === 'data_required') throw new HttpError(400, 'Підпис окремий від даних: додайте також підписаний файл.');
    if (err.code === 'signers_count') throw new HttpError(400, 'У файлі немає підписів.');
    throw new HttpError(400, `Підпис не пройшов перевірку${err.message ? `: ${err.message}` : ''}.`);
  }
}

// The signature comes from the sign widget (base64 of DER) or from a .p7s / .asice / .asics file
// the applicant made in Дія / on id.gov.ua (base64 of the file bytes); detached/enveloped CAdES and ASiC-S/E are accepted.
async function submitSignedApplication(body) {
  const signedData = body.signedData;
  if (typeof body.signature !== 'string' || body.signature.length === 0 || body.signature.length > 4 * 1024 * 1024) {
    throw new HttpError(400, 'Відсутній або завеликий файл підпису заяви.');
  }
  const signature = normalizeSignature(body.signature);

  const payload = parseSignedPayload(signedData);
  const email = normalizeEmail(payload.applicant.email);
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Некоректна адреса email');
  const documents = matchDocuments(payload.documents, body.documents);

  const result = await runVerification(Buffer.from(signedData, 'utf8'), signature);
  if (result.signers.length !== 1) throw new HttpError(400, 'Заява має бути підписана одним підписувачем.');
  if (result.container === 'ASiC-S' || result.container === 'ASiC-E') {
    if (!result.allContentCovered) {
      throw new HttpError(400, 'Підпис у контейнері ASiC охоплює не всі файли. Підпишіть файл заяви ще раз.');
    }
    if (!Array.isArray(result.references) || result.references.length !== 1) {
      throw new HttpError(400, 'Контейнер ASiC має містити лише один підписаний файл — файл заяви.');
    }
  }
  // An enveloped CAdES or ASiC container must contain exactly this application file.
  if (result.internal && Buffer.from(result.data || '', 'base64').toString('utf8') !== signedData) {
    throw new HttpError(400, 'Підписаний файл не збігається з цією заявою. Підпишіть файл, завантажений на цій сторінці.');
  }

  if (result.certificate.isTimeStampAuthority) throw new HttpError(400, 'Підпис зроблено сертифікатом позначки часу, а не особистим ключем.');
  if (KEP_REQUIRE_QSCD && !result.certificate.isQSCD) {
    throw new HttpError(400, 'Потрібен кваліфікований електронний підпис: ключ має зберігатися на захищеному носії або в хмарному сервісі КНЕДП.');
  }
  if (!signerMatchesApplicant(result.signer, payload.applicant)) {
    throw new HttpError(400, `ПІБ у сертифікаті підписувача («${result.signer.fullName || result.signer.cn}») не збігається з ПІБ у заяві.`);
  }
  const signedAt = checkSigningTime(result, payload);

  const signatureDetails = buildSignatureDetails({
    result, signedAt, signedData, signature, documents, verifiedAt: new Date().toISOString()
  });
  const a = payload.applicant;
  const { data: number, error } = await db.rpc('submit_application', {
    p: {
      lname: a.lname, fname: a.fname, mname: a.mname, birthdate: a.birthdate, passport: a.passport,
      phone: a.phone, email, level: a.level, education: a.education, experience: a.experience,
      signature_details: signatureDetails
    }
  });
  if (error || typeof number !== 'string') {
    console.error('submit_application failed:', error?.message);
    throw new HttpError(500, 'Не вдалося зберегти заяву. Спробуйте ще раз.');
  }
  return {
    ok: true,
    appNumber: number,
    signer: { name: signatureDetails.signerName, drfo: signatureDetails.signerDrfo, issuer: signatureDetails.issuer },
    signedAt
  };
}

// Staff-only check of a signature file: who signed, when, with which certificate, and whether the
// certificate is valid (OCSP). Nothing is stored.
async function verifyStandalone(body) {
  if (typeof body.signature !== 'string' || body.signature.length === 0) throw new HttpError(400, 'Додайте файл підпису (.p7s, .asice або .asics).');
  const signature = normalizeSignature(body.signature);
  let data = null;
  if (typeof body.file === 'string' && body.file.length > 0) {
    data = Buffer.from(body.file, 'base64');
    if (data.length > VERIFY_MAX_FILE_BYTES) throw new HttpError(413, 'Файл більший за 20 МБ.');
  }
  const result = await runVerification(data, signature);
  return {
    ok: true,
    valid: true,
    container: result.container || 'CAdES',
    internal: result.internal,
    contentName: result.contentName || null,
    references: result.references || null,
    contentSize: result.internal ? Buffer.from(result.data || '', 'base64').length : data?.length ?? 0,
    content: result.internal ? result.data : null,
    offline: result.offline,
    certificateStatusChecked: !result.offline,
    checkedAt: new Date().toISOString(),
    signers: result.signers.map(describeSigner)
  };
}

// --- Admin user management ------------------------------------------------------

async function requireRole(req, allowedRoles, forbiddenMessage) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw new HttpError(401, 'Потрібна авторизація');

  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) throw new HttpError(401, 'Сесія недійсна. Увійдіть знову.');

  const { data: profile } = await db.from('profiles').select('role').eq('id', data.user.id).single();
  if (!allowedRoles.has(profile?.role)) throw new HttpError(403, forbiddenMessage);
  return data.user;
}

const ADMIN_ROLES = new Set(['admin']);
const STAFF_ROLES = new Set(['admin', 'teacher']);
const requireAdmin = (req) => requireRole(req, ADMIN_ROLES, 'Доступ лише для адміністратора');
const requireStaff = (req) => requireRole(req, STAFF_ROLES, 'Доступ лише для адміністратора або викладача');

function validateUserFields(body, { partial }) {
  const out = {};
  if (body.email !== undefined || !partial) {
    const email = normalizeEmail(body.email);
    if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Некоректний email');
    out.email = email;
  }
  if ((body.password !== undefined && body.password !== '') || !partial) {
    const password = String(body.password || '');
    if (password.length < 8) throw new HttpError(400, 'Пароль має містити щонайменше 8 символів');
    out.password = password;
  }
  if (body.name !== undefined || !partial) {
    const name = String(body.name || '').trim();
    if (!name) throw new HttpError(400, 'Вкажіть імʼя');
    out.name = name.slice(0, 200);
  }
  if (body.role !== undefined || !partial) {
    if (!ROLES.has(body.role)) throw new HttpError(400, 'Некоректна роль');
    out.role = body.role;
  }
  if (body.testPermission !== undefined) out.testPermission = Boolean(body.testPermission);
  return out;
}

async function createUser(body) {
  const f = validateUserFields(body, { partial: false });
  const { data, error } = await db.auth.admin.createUser({
    email: f.email,
    password: f.password,
    email_confirm: true,
    user_metadata: { name: f.name, role: f.role }
  });
  if (error) throw new HttpError(400, error.message);

  const { error: profileError } = await db.from('profiles').insert({
    id: data.user.id,
    name: f.name,
    email: f.email,
    role: f.role,
    test_permission: f.testPermission ?? false
  });
  if (profileError) {
    // Do not leave a login without a profile behind.
    await db.auth.admin.deleteUser(data.user.id);
    throw new HttpError(500, `Не вдалося створити профіль: ${profileError.message}`);
  }
  return { ok: true, id: data.user.id };
}

async function updateUser(admin, userId, body) {
  const f = validateUserFields(body, { partial: true });
  if (userId === admin.id && f.role && f.role !== 'admin') {
    throw new HttpError(400, 'Не можна зняти роль адміністратора із самого себе');
  }

  const authUpdates = {};
  if (f.email) authUpdates.email = f.email;
  if (f.password) authUpdates.password = f.password;
  if (f.name || f.role) {
    authUpdates.user_metadata = {};
    if (f.name) authUpdates.user_metadata.name = f.name;
    if (f.role) authUpdates.user_metadata.role = f.role;
  }
  if (Object.keys(authUpdates).length > 0) {
    const { error } = await db.auth.admin.updateUserById(userId, authUpdates);
    if (error) throw new HttpError(400, error.message);
  }

  const profileUpdates = {};
  if (f.name) profileUpdates.name = f.name;
  if (f.email) profileUpdates.email = f.email;
  if (f.role) profileUpdates.role = f.role;
  if (f.testPermission !== undefined) profileUpdates.test_permission = f.testPermission;
  if (Object.keys(profileUpdates).length > 0) {
    const { error } = await db.from('profiles').update(profileUpdates).eq('id', userId);
    if (error) throw new HttpError(500, `Акаунт оновлено, але профіль ні: ${error.message}`);
  }
  return { ok: true };
}

async function deleteUser(admin, userId) {
  if (userId === admin.id) throw new HttpError(400, 'Не можна видалити власний акаунт');
  const { error } = await db.auth.admin.deleteUser(userId);
  if (error) throw new HttpError(400, error.message);
  const { error: profileError } = await db.from('profiles').delete().eq('id', userId);
  if (profileError) throw new HttpError(500, `Акаунт видалено, але профіль ні: ${profileError.message}`);
  return { ok: true };
}

// --- Application approval & Entrance testing -----------------------------------

const ENTRANCE_TOKEN_RE = /^[0-9a-f]{32,64}$/i;

function formatApplicantName(app) {
  return [app.lname, app.fname, app.mname].filter(Boolean).join(' ').trim();
}

async function approveApplication(appId, req) {
  const { data: app, error } = await db
    .from('applications')
    .select('id, app_number, lname, fname, mname, email, status')
    .eq('id', appId)
    .single();
  if (error || !app) throw new HttpError(404, 'Заяву не знайдено');

  const nowIso = new Date().toISOString();
  const { error: updErr } = await db
    .from('applications')
    .update({ status: 'approved', approved_at: nowIso })
    .eq('id', appId);
  if (updErr) throw new HttpError(500, `Не вдалося схвалити заяву: ${updErr.message}`);

  const siteUrl = resolveSiteUrl(req);
  const mailResult = await sendApplicationApprovedEmail({
    to: app.email,
    fullName: formatApplicantName(app),
    appNumber: app.app_number,
    siteUrl
  });

  if (mailResult.sent) {
    await db
      .from('applications')
      .update({ approval_email_sent_at: new Date().toISOString() })
      .eq('id', appId);
  }

  return {
    ok: true,
    status: 'approved',
    emailSent: mailResult.sent,
    emailError: mailResult.error
  };
}

async function toggleEntranceTest(appId, body, req) {
  const enabled = Boolean(body?.enabled);
  const sendEmail = body?.sendEmail !== false;

  const { data: app, error } = await db
    .from('applications')
    .select('id, app_number, lname, fname, mname, email, status, entrance_test_token')
    .eq('id', appId)
    .single();
  if (error || !app) throw new HttpError(404, 'Заяву не знайдено');

  if (enabled && app.status !== 'approved') {
    throw new HttpError(400, 'Вхідне тестування можна відкрити лише для схваленої заяви');
  }

  let token = app.entrance_test_token;
  const nowIso = new Date().toISOString();
  const updates = { entrance_test_enabled: enabled };

  if (enabled) {
    if (!token) {
      token = crypto.randomBytes(24).toString('hex');
      updates.entrance_test_token = token;
    }
    updates.entrance_test_opened_at = nowIso;
  }

  const { error: updErr } = await db.from('applications').update(updates).eq('id', appId);
  if (updErr) throw new HttpError(500, `Не вдалося оновити доступ до тесту: ${updErr.message}`);

  const testUrl = token ? `${resolveSiteUrl(req)}/entrance-test/${token}` : null;
  let mailResult = { sent: false, error: null };

  if (enabled && sendEmail && testUrl) {
    mailResult = await sendEntranceTestOpenedEmail({
      to: app.email,
      fullName: formatApplicantName(app),
      appNumber: app.app_number,
      testUrl
    });
    if (mailResult.sent) {
      await db
        .from('applications')
        .update({ entrance_test_email_sent_at: new Date().toISOString() })
        .eq('id', appId);
    }
  }

  return {
    ok: true,
    enabled,
    token,
    testUrl,
    emailSent: mailResult.sent,
    emailError: mailResult.error
  };
}

async function listEntranceAttempts() {
  const { data, error } = await db
    .from('entrance_attempts')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new HttpError(500, `Не вдалося завантажити результати: ${error.message}`);
  return { ok: true, attempts: data || [] };
}

async function reviewEntranceAttempt(staff, attemptId, body) {
  const updates = {
    open_review_status: body?.status === 'pending' ? 'pending' : 'reviewed',
    reviewed_by: staff.id,
    reviewed_at: new Date().toISOString()
  };
  if (body?.openScore !== undefined) {
    if (body.openScore === null || body.openScore === '') {
      updates.open_score = null;
    } else {
      const n = Number(body.openScore);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        throw new HttpError(400, 'Некоректний бал за відкриті питання');
      }
      updates.open_score = Math.round(n);
    }
  }
  if (body?.reviewerComment !== undefined) {
    updates.reviewer_comment = String(body.reviewerComment || '').trim().slice(0, 4000) || null;
  }

  const { data, error } = await db
    .from('entrance_attempts')
    .update(updates)
    .eq('id', attemptId)
    .select('*')
    .single();
  if (error || !data) throw new HttpError(404, 'Спробу не знайдено');
  return { ok: true, attempt: data };
}

async function getEntranceTestByToken(token) {
  if (!ENTRANCE_TOKEN_RE.test(token)) throw new HttpError(404, 'Посилання на тестування недійсне');

  const { data: app, error } = await db
    .from('applications')
    .select('id, app_number, lname, fname, mname, status, entrance_test_enabled, entrance_test_completed_at')
    .eq('entrance_test_token', token)
    .single();
  if (error || !app || app.status !== 'approved') {
    throw new HttpError(404, 'Посилання на тестування недійсне або заяву не схвалено');
  }

  const applicant = {
    name: formatApplicantName(app),
    appNumber: app.app_number
  };

  if (!app.entrance_test_enabled) {
    const { data: lastAttempt } = await db
      .from('entrance_attempts')
      .select('id, score, max_auto_score, open_questions_count, open_review_status, open_score, terminated, details, created_at')
      .eq('application_id', app.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (lastAttempt) {
      return {
        status: 'completed',
        applicant,
        attempt: {
          id: lastAttempt.id,
          score: lastAttempt.score,
          maxAutoScore: lastAttempt.max_auto_score,
          openQuestionsCount: lastAttempt.open_questions_count,
          openReviewStatus: lastAttempt.open_review_status,
          openScore: lastAttempt.open_score,
          terminated: lastAttempt.terminated,
          percentage: lastAttempt.details?.percentage ?? Math.round((lastAttempt.score / Math.max(1, lastAttempt.max_auto_score)) * 100),
          level: lastAttempt.details?.level || null,
          moduleBreakdown: lastAttempt.details?.moduleBreakdown || [],
          createdAt: lastAttempt.created_at
        }
      };
    }
    return { status: 'closed', applicant };
  }

  const { data: rows, error: qErr } = await db
    .from('entrance_questions')
    .select('id, module_id, module_name, topic_name, question_type, sort_order, question, options')
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true });
  if (qErr) throw new HttpError(500, 'Не вдалося завантажити запитання тесту');

  return {
    status: 'open',
    applicant,
    timeLimitSeconds: ENTRANCE_TIME_LIMIT_SECONDS,
    questions: (rows || []).map(sanitizePublicQuestion)
  };
}

async function submitEntranceTestByToken(token, body) {
  if (!ENTRANCE_TOKEN_RE.test(token)) throw new HttpError(404, 'Посилання на тестування недійсне');

  const { data: app, error } = await db
    .from('applications')
    .select('id, app_number, lname, fname, mname, status, entrance_test_enabled')
    .eq('entrance_test_token', token)
    .single();
  if (error || !app || app.status !== 'approved') {
    throw new HttpError(404, 'Посилання на тестування недійсне або заяву не схвалено');
  }
  if (!app.entrance_test_enabled) {
    throw new HttpError(403, 'Доступ до цього тесту вже закрито або спробу вже використано');
  }

  const { data: rows, error: qErr } = await db
    .from('entrance_questions')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true });
  if (qErr || !rows || rows.length === 0) {
    throw new HttpError(500, 'Не вдалося завантажити еталонні запитання для перевірки');
  }

  const graded = gradeEntranceSubmission(rows, body?.questions || [], {
    totalTime: body?.totalTime,
    tabSwitches: body?.tabSwitches,
    terminated: body?.terminated
  });

  const { data: attempt, error: insErr } = await db
    .from('entrance_attempts')
    .insert({
      application_id: app.id,
      score: graded.score,
      max_auto_score: graded.maxAutoScore,
      open_questions_count: graded.openQuestionsCount,
      open_review_status: graded.openReviewStatus,
      terminated: graded.terminated,
      details: graded.details
    })
    .select('id, created_at')
    .single();
  if (insErr || !attempt) {
    throw new HttpError(500, `Не вдалося зберегти результат тестування: ${insErr?.message || ''}`);
  }

  await db
    .from('applications')
    .update({
      entrance_test_enabled: false,
      entrance_test_completed_at: attempt.created_at
    })
    .eq('id', app.id);

  return {
    ok: true,
    attempt: {
      id: attempt.id,
      score: graded.score,
      maxAutoScore: graded.maxAutoScore,
      openQuestionsCount: graded.openQuestionsCount,
      openReviewStatus: graded.openReviewStatus,
      percentage: graded.percentage,
      level: graded.level,
      terminated: graded.terminated,
      moduleBreakdown: graded.moduleBreakdown,
      createdAt: attempt.created_at
    }
  };
}

// --- Router -------------------------------------------------------------------------

const USER_PATH = /^\/api\/admin\/users\/([0-9a-f-]{36})$/i;
const APP_APPROVE_PATH = /^\/api\/admin\/applications\/([0-9a-f-]{36})\/approve$/i;
const APP_ENTRANCE_PATH = /^\/api\/admin\/applications\/([0-9a-f-]{36})\/entrance-test$/i;
const ATTEMPT_REVIEW_PATH = /^\/api\/admin\/entrance-attempts\/([0-9a-f-]{36})\/review$/i;
const ENTRANCE_GET_PATH = /^\/api\/entrance\/([0-9a-f]{32,64})$/i;
const ENTRANCE_SUBMIT_PATH = /^\/api\/entrance\/([0-9a-f]{32,64})\/submit$/i;

const server = http.createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;

    if (req.method === 'GET' && path === '/api/health') return send(res, 200, { ok: true, kep: verifierStatus().status });
    if (req.method === 'POST' && path === '/api/kep/verify') {
      await requireStaff(req);
      return send(res, 200, await verifyStandalone(await readJson(req, VERIFY_BODY_LIMIT)));
    }
    if (req.method === 'POST' && path === '/api/applications') {
      return send(res, 200, await submitSignedApplication(await readJson(req, APPLICATION_BODY_LIMIT)));
    }

    // Public token-gated entrance test routes
    const entranceGetMatch = path.match(ENTRANCE_GET_PATH);
    if (entranceGetMatch && req.method === 'GET') {
      return send(res, 200, await getEntranceTestByToken(entranceGetMatch[1]));
    }
    const entranceSubmitMatch = path.match(ENTRANCE_SUBMIT_PATH);
    if (entranceSubmitMatch && req.method === 'POST') {
      return send(res, 200, await submitEntranceTestByToken(entranceSubmitMatch[1], await readJson(req, 2 * 1024 * 1024)));
    }

    // Staff entrance test attempts & review
    if (req.method === 'GET' && path === '/api/admin/entrance-attempts') {
      await requireStaff(req);
      return send(res, 200, await listEntranceAttempts());
    }
    const reviewMatch = path.match(ATTEMPT_REVIEW_PATH);
    if (reviewMatch && req.method === 'PATCH') {
      const staff = await requireStaff(req);
      return send(res, 200, await reviewEntranceAttempt(staff, reviewMatch[1], await readJson(req)));
    }

    // Admin application approval & entrance test access
    const approveMatch = path.match(APP_APPROVE_PATH);
    if (approveMatch && req.method === 'POST') {
      await requireAdmin(req);
      return send(res, 200, await approveApplication(approveMatch[1], req));
    }
    const appEntranceMatch = path.match(APP_ENTRANCE_PATH);
    if (appEntranceMatch && req.method === 'POST') {
      await requireAdmin(req);
      return send(res, 200, await toggleEntranceTest(appEntranceMatch[1], await readJson(req), req));
    }

    if (req.method === 'POST' && path === '/api/admin/users') {
      await requireAdmin(req);
      return send(res, 200, await createUser(await readJson(req)));
    }
    const match = path.match(USER_PATH);
    if (match && req.method === 'PATCH') {
      const admin = await requireAdmin(req);
      return send(res, 200, await updateUser(admin, match[1], await readJson(req)));
    }
    if (match && req.method === 'DELETE') {
      const admin = await requireAdmin(req);
      return send(res, 200, await deleteUser(admin, match[1]));
    }
    send(res, 404, { error: 'Not found' });
  } catch (err) {
    if (err instanceof HttpError || err instanceof ApplicationError) return send(res, err.status, { error: err.message });
    console.error(err);
    send(res, 500, { error: 'Внутрішня помилка сервера' });
  }
});

server.listen(PORT, () => console.log(`api listening on :${PORT}`));

// Load the IIT library in the background: the first verification should not wait for it.
if (process.env.KEP_DISABLED !== '1') {
  warmUp()?.then(
    () => console.log(`KEP verifier ready${verifierStatus().offline ? ' (OFFLINE test mode)' : ''}`),
    (err) => console.error('KEP verifier failed to start:', err.message)
  );
}
