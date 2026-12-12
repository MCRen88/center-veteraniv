import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { speakText, stopSpeaking } from '../utils/tts';

export type EntranceQuestionType = 'single' | 'multiple' | 'boolean' | 'matching' | 'open';

export interface MatchingOptions {
  left: string[];
  right: string[];
}

export interface EntranceQuestion {
  id: number;
  moduleId: string;
  moduleName: string;
  topicName: string | null;
  questionType: EntranceQuestionType;
  sortOrder: number;
  question: string;
  options: string[] | MatchingOptions;
}

export type EntranceAnswer = number | number[] | string | null;

export interface EntranceModuleBreakdown {
  moduleId: string;
  moduleName: string;
  score: number;
  maxAutoScore: number;
  openCount: number;
}

interface CompletedSummary {
  id: string;
  score: number;
  maxAutoScore: number;
  openQuestionsCount: number;
  openReviewStatus?: string;
  openScore?: number | null;
  percentage: number;
  level: string | null;
  terminated: boolean;
  moduleBreakdown: EntranceModuleBreakdown[];
  createdAt: string;
}

interface EntrancePayload {
  status: 'open' | 'closed' | 'completed';
  applicant: { name: string; appNumber: string };
  timeLimitSeconds?: number;
  questions?: EntranceQuestion[];
  attempt?: CompletedSummary;
}

const LETTERS = ['А', 'Б', 'В', 'Г', 'Д', 'Е'];

function isMatchingOptions(opts: string[] | MatchingOptions): opts is MatchingOptions {
  return Boolean(opts && !Array.isArray(opts) && Array.isArray(opts.left) && Array.isArray(opts.right));
}

function isQuestionAnswered(q: EntranceQuestion, ans: EntranceAnswer): boolean {
  if (q.questionType === 'single' || q.questionType === 'boolean') {
    return typeof ans === 'number' && ans >= 0;
  }
  if (q.questionType === 'multiple') {
    return Array.isArray(ans) && ans.length > 0;
  }
  if (q.questionType === 'matching') {
    const len = isMatchingOptions(q.options) ? q.options.left.length : 0;
    return Array.isArray(ans) && len > 0 && ans.length === len && ans.every((v) => typeof v === 'number' && v >= 0);
  }
  if (q.questionType === 'open') {
    return typeof ans === 'string' && ans.trim().length > 0;
  }
  return false;
}

function questionTypeLabel(type: EntranceQuestionType): string {
  switch (type) {
    case 'single': return 'Одна правильна відповідь';
    case 'multiple': return 'Оберіть усі правильні відповіді';
    case 'boolean': return 'Так чи ні';
    case 'matching': return 'Установіть відповідність';
    case 'open': return 'Відкритий кейс (перевіряється експертом)';
  }
}

export const EntranceTest: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(() => Boolean(token));
  const [loadError, setLoadError] = useState<string | null>(() => (token ? null : 'Посилання на вхідне тестування некоректне.'));
  const [payload, setPayload] = useState<EntrancePayload | null>(null);

  const [started, setStarted] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<number, EntranceAnswer>>({});
  const [timeLeft, setTimeLeft] = useState(5400);
  const [examEndTime, setExamEndTime] = useState<number | null>(null);
  const [warnings, setWarnings] = useState(0);
  const [showWarningModal, setShowWarningModal] = useState(false);
  const [warningReason, setWarningReason] = useState('');
  const [showCompletionModal, setShowCompletionModal] = useState(false);
  const [wasTerminated, setWasTerminated] = useState(false);

  const [questionStartTime, setQuestionStartTime] = useState<number>(0);
  const [timePerQuestion, setTimePerQuestion] = useState<Record<number, number>>({});
  const [answerChanges, setAnswerChanges] = useState<Record<number, number>>({});

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<CompletedSummary | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const isSavingRef = useRef(false);
  const isRestoredRef = useRef(false);
  const lastViolationTimeRef = useRef(0);

  const storageKey = token ? `lms_entrance_test_state_${token}` : '';
  const questions = useMemo(() => payload?.questions ?? [], [payload]);

  // Load test definition by token and restore any unfinished local attempt
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch(`/api/entrance/${encodeURIComponent(token)}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Помилка завантаження (HTTP ${res.status})`);
        return data as EntrancePayload;
      })
      .then((data) => {
        if (cancelled) return;
        setPayload(data);
        if (data.status === 'completed' && data.attempt) {
          setResult(data.attempt);
        }
        if (data.status === 'open') {
          setTimeLeft(data.timeLimitSeconds || 5400);
          if (storageKey && !isRestoredRef.current) {
            const saved = localStorage.getItem(storageKey);
            if (saved) {
              try {
                const parsed = JSON.parse(saved);
                if (parsed.started) {
                  setStarted(true);
                  setCurrentIndex(parsed.currentIndex ?? 0);
                  setAnswers(parsed.answers ?? {});
                  setWarnings(parsed.warnings ?? 0);
                  setWasTerminated(Boolean(parsed.wasTerminated));
                  setTimePerQuestion(parsed.timePerQuestion ?? {});
                  setAnswerChanges(parsed.answerChanges ?? {});
                  setQuestionStartTime(Date.now());
                  if (parsed.examEndTime) {
                    const remaining = Math.round((parsed.examEndTime - Date.now()) / 1000);
                    setTimeLeft(remaining > 0 ? remaining : 0);
                    setExamEndTime(parsed.examEndTime);
                  } else {
                    setTimeLeft(parsed.timeLeft ?? (data.timeLimitSeconds || 5400));
                  }
                }
              } catch (e) {
                console.error('Failed to restore entrance test state:', e);
              }
            }
            isRestoredRef.current = true;
          }
        }
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err?.message || 'Не вдалося завантажити тестування.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      stopSpeaking();
    };
  }, [token, storageKey]);

  // Persist progress to localStorage
  useEffect(() => {
    if (!storageKey || !isRestoredRef.current || result) return;
    if (started) {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          started,
          currentIndex,
          answers,
          timeLeft,
          examEndTime,
          warnings,
          wasTerminated,
          timePerQuestion,
          answerChanges
        })
      );
    }
  }, [storageKey, started, currentIndex, answers, timeLeft, examEndTime, warnings, wasTerminated, timePerQuestion, answerChanges, result]);

  // Stop speech on question change
  useEffect(() => {
    return () => {
      stopSpeaking();
      setIsSpeaking(false);
    };
  }, [currentIndex, started, result]);

  const moduleRanges = useMemo(() => {
    const groups: { moduleId: string; moduleName: string; startIdx: number; endIdx: number }[] = [];
    questions.forEach((q, idx) => {
      const last = groups[groups.length - 1];
      if (!last || last.moduleId !== q.moduleId) {
        groups.push({ moduleId: q.moduleId, moduleName: q.moduleName, startIdx: idx, endIdx: idx });
      } else {
        last.endIdx = idx;
      }
    });
    return groups;
  }, [questions]);

  const answeredCount = useMemo(
    () => questions.filter((q) => isQuestionAnswered(q, answers[q.id] ?? null)).length,
    [questions, answers]
  );

  const hasAnsweredAll = questions.length > 0 && answeredCount === questions.length;

  const startTest = () => {
    const limit = payload?.timeLimitSeconds || 5400;
    setStarted(true);
    setCurrentIndex(0);
    setTimeLeft(limit);
    setExamEndTime(Date.now() + limit * 1000);
    setQuestionStartTime(Date.now());
  };

  const goToQuestion = (nextIdx: number) => {
    const now = Date.now();
    const curQ = questions[currentIndex];
    if (curQ) {
      const elapsed = Math.max(0, Math.round((now - questionStartTime) / 1000));
      setTimePerQuestion((prev) => ({ ...prev, [curQ.id]: (prev[curQ.id] || 0) + elapsed }));
    }
    setQuestionStartTime(now);
    setCurrentIndex(nextIdx);
  };

  const updateAnswer = (q: EntranceQuestion, nextValue: EntranceAnswer) => {
    const prevWasAll = hasAnsweredAll;
    const prevHadAnswer = isQuestionAnswered(q, answers[q.id] ?? null);
    if (prevHadAnswer) {
      setAnswerChanges((prev) => ({ ...prev, [q.id]: (prev[q.id] || 0) + 1 }));
    }
    const nextAnswers = { ...answers, [q.id]: nextValue };
    setAnswers(nextAnswers);

    const nextIsAll = questions.length > 0 && questions.every((item) => isQuestionAnswered(item, nextAnswers[item.id] ?? null));
    if (!prevWasAll && nextIsAll && q.questionType !== 'open') {
      setShowCompletionModal(true);
    }
  };

  const submitAttempt = async (terminated: boolean) => {
    if (!token || isSavingRef.current) return;
    isSavingRef.current = true;
    setIsSubmitting(true);
    setShowCompletionModal(false);
    setSubmitError(null);
    if (terminated) setWasTerminated(true);

    const now = Date.now();
    const curQ = questions[currentIndex];
    const finalTimes: Record<number, number> = { ...timePerQuestion };
    if (curQ) {
      finalTimes[curQ.id] = (finalTimes[curQ.id] || 0) + Math.max(0, Math.round((now - questionStartTime) / 1000));
    }
    const totalTime = Object.values(finalTimes).reduce((a, b) => a + b, 0);

    try {
      const res = await fetch(`/api/entrance/${encodeURIComponent(token)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          terminated,
          totalTime,
          tabSwitches: warnings,
          questions: questions.map((q) => ({
            id: q.id,
            answer: answers[q.id] ?? null,
            timeSpent: finalTimes[q.id] || 0,
            changes: answerChanges[q.id] || 0
          }))
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Помилка збереження (HTTP ${res.status})`);
      if (storageKey) localStorage.removeItem(storageKey);
      setResult(data.attempt);
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : 'Не вдалося зберегти результат тестування.');
    } finally {
      setIsSubmitting(false);
      isSavingRef.current = false;
    }
  };

  const submitRef = useRef(submitAttempt);
  useEffect(() => {
    submitRef.current = submitAttempt;
  });

  // Countdown timer
  useEffect(() => {
    if (!started || result) return;
    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          submitRef.current(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [started, result]);

  // Anti-tab-switch / window blur monitoring (same mechanic as Test.tsx)
  useEffect(() => {
    if (!started || result) return;

    const handleViolation = (reason: string) => {
      if (isSavingRef.current) return;
      const now = Date.now();
      if (now - lastViolationTimeRef.current < 1000) return;
      lastViolationTimeRef.current = now;

      setWarnings((prev) => {
        const next = prev + 1;
        if (next >= 2) {
          submitRef.current(true);
          return next;
        }
        setWarningReason(reason);
        setShowWarningModal(true);
        return next;
      });
    };

    const onVisibility = () => {
      if (document.hidden) handleViolation('перемикання вкладки або згортання браузера');
    };
    const onBlur = () => {
      handleViolation('втрата фокусу вікна тестування');
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
    };
  }, [started, result]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const speakCurrentQuestion = () => {
    if (isSpeaking) {
      stopSpeaking();
      setIsSpeaking(false);
      return;
    }
    const q = questions[currentIndex];
    if (!q) return;
    let extra = '';
    if (Array.isArray(q.options) && q.options.length > 0) {
      extra = ' Варіанти відповідей: ' + q.options.map((opt, i) => `Варіант ${LETTERS[i] || i + 1}: ${opt}`).join('. ');
    } else if (isMatchingOptions(q.options)) {
      extra = ' Твердження: ' + q.options.left.map((l, i) => `${i + 1}: ${l}`).join('. ');
    }
    speakText(
      `Запитання ${currentIndex + 1}. ${q.question}.${extra}`,
      () => setIsSpeaking(true),
      () => setIsSpeaking(false)
    );
  };

  if (loading) {
    return (
      <div className="container mt-5 mb-5 text-center">
        <div className="card" style={{ maxWidth: '560px', margin: '0 auto', padding: '40px' }}>
          <div style={{ fontSize: '42px', marginBottom: '15px' }}>⏳</div>
          <h3>Завантаження вхідного тестування...</h3>
          <p className="text-muted mt-2">Перевіряємо персональне посилання та готуємо запитання.</p>
        </div>
      </div>
    );
  }

  if (loadError || !payload) {
    return (
      <div className="container mt-5 mb-5 text-center">
        <div className="card" style={{ maxWidth: '600px', margin: '0 auto', padding: '35px' }}>
          <h3 className="mb-3" style={{ color: '#c0392b' }}>Доступ недоступний</h3>
          <p className="text-muted mb-4">{loadError || 'Посилання недійсне.'}</p>
          <button className="btn btn-primary" onClick={() => navigate('/')}>На головну</button>
        </div>
      </div>
    );
  }

  if (payload.status === 'closed' && !result) {
    return (
      <div className="container mt-5 mb-5 text-center">
        <div className="card" style={{ maxWidth: '640px', margin: '0 auto', padding: '35px' }}>
          <h3 className="mb-3">Вхідне тестування наразі закрито</h3>
          <p className="mb-2"><strong>Кандидат:</strong> {payload.applicant.name}</p>
          <p className="mb-3"><strong>Заява:</strong> {payload.applicant.appNumber}</p>
          <div className="alert alert-warning">
            Адміністратор ще не відкрив або тимчасово закрив доступ до вхідного тестування для вашої заяви.
          </div>
          <button className="btn btn-outline mt-3" onClick={() => navigate('/')}>На головну</button>
        </div>
      </div>
    );
  }

  // Finished / Completed screen
  if (result) {
    const pct = result.percentage ?? Math.round((result.score / Math.max(1, result.maxAutoScore)) * 100);
    return (
      <div className="container mt-5 mb-5">
        <div className="card text-center" style={{ maxWidth: '820px', margin: '0 auto', padding: '35px' }}>
          <h2 className="mb-2">Результати вхідного тестування</h2>
          <p className="text-muted mb-3">
            {payload.applicant.name} · Заява № {payload.applicant.appNumber}
          </p>

          <div style={{ fontSize: '72px', fontWeight: 'bold', color: result.terminated ? '#e74c3c' : pct >= 70 ? '#2ecc71' : '#e67e22' }}>
            {result.terminated ? '⚠️' : `${pct}%`}
          </div>

          <p style={{ fontSize: '19px', marginBottom: '20px' }}>
            {result.terminated
              ? 'Тестування автоматично завершено через повторне перемикання вкладок/вікон.'
              : `Правильних відповідей у тестовій частині: ${result.score} з ${result.maxAutoScore}.`}
          </p>

          {result.level && !result.terminated && (
            <div className="mb-4">
              <span className="badge" style={{ background: 'var(--blue)', color: '#fff', padding: '6px 14px', borderRadius: '20px', fontSize: '14px' }}>
                Рівень за тестовою частиною: {result.level}
              </span>
            </div>
          )}

          {result.moduleBreakdown && result.moduleBreakdown.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '15px', marginBottom: '25px', textAlign: 'left' }}>
              {result.moduleBreakdown.map((m) => (
                <div key={m.moduleId} style={{ background: '#f8fafd', border: '1px solid #e1e8ed', borderRadius: '8px', padding: '15px' }}>
                  <div style={{ fontWeight: 'bold', color: 'var(--dark-blue)', fontSize: '14px', marginBottom: '8px' }}>{m.moduleName}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', color: 'var(--blue)' }}>
                    {m.score} / {m.maxAutoScore}
                  </div>
                  {m.openCount > 0 && (
                    <div style={{ fontSize: '12px', color: '#856404', marginTop: '6px' }}>
                      + {m.openCount} відкритих кейси на перевірці експерта
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {result.openQuestionsCount > 0 && (
            <div className="alert alert-info" style={{ textAlign: 'left' }}>
              <strong>Відкриті кейси ({result.openQuestionsCount} завд.):</strong> ваші розгорнуті відповіді збережено та передано викладачу/експерту Кваліфікаційного центру на індивідуальну перевірку.
            </div>
          )}

          <div className="mt-4 d-flex justify-content-center gap-3">
            <button className="btn btn-primary" onClick={() => navigate('/')}>На головну сторінку порталу</button>
          </div>
        </div>
      </div>
    );
  }

  // Pre-start instructions screen (matching Test.tsx start card)
  if (!started) {
    return (
      <div className="container mt-5 mb-5">
        <div className="card" style={{ maxWidth: '820px', margin: '0 auto', padding: '35px' }}>
          <div className="text-center mb-4">
            <span className="badge" style={{ background: 'var(--blue)', color: '#fff', padding: '5px 14px', borderRadius: '20px', fontSize: '13px', marginBottom: '12px', display: 'inline-block' }}>
              Заява № {payload.applicant.appNumber}
            </span>
            <h2 className="mb-2">Вхідне тестування кандидата</h2>
            <p className="text-muted" style={{ fontSize: '16px' }}>
              {payload.applicant.name}
            </p>
          </div>

          <div style={{ background: '#f8fafd', border: '1px solid #e1e8ed', borderRadius: '8px', padding: '20px', marginBottom: '20px' }}>
            <h4 className="mb-3" style={{ color: 'var(--dark-blue)' }}>Структура тестування ({questions.length} завдань):</h4>
            <ul style={{ margin: 0, paddingLeft: '20px', lineHeight: 1.7 }}>
              {moduleRanges.map((m) => (
                <li key={m.moduleId}>
                  <strong>{m.moduleName}</strong> — запитання {m.startIdx + 1}–{m.endIdx + 1} ({m.endIdx - m.startIdx + 1} завд.)
                </li>
              ))}
            </ul>
          </div>

          <div className="alert alert-warning mb-4" style={{ textAlign: 'left', lineHeight: 1.6 }}>
            <strong>Правила проходження:</strong>
            <ul style={{ margin: '8px 0 0', paddingLeft: '20px' }}>
              <li>Відведений час: <strong>{Math.round((payload.timeLimitSeconds || 5400) / 60)} хвилин</strong>. Надається <strong>одна спроба</strong>.</li>
              <li>У тесті є завдання з однією правильною відповіддю, множинним вибором (обирайте всі правильні), «Так/Ні», на встановлення відповідності та 3 відкриті кейси.</li>
              <li>Не перемикайте вкладки браузера та не згортайте вікно: на друге порушення тестування буде автоматично завершено.</li>
            </ul>
          </div>

          <div className="text-center">
            <button className="btn btn-primary btn-lg" onClick={startTest} style={{ padding: '14px 36px', fontSize: '16px' }}>
              Розпочати вхідне тестування
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Active testing screen (exact layout & style of Test.tsx)
  const question = questions[currentIndex];
  const currentAnswer = question ? (answers[question.id] ?? null) : null;

  return (
    <>
      <style>{`
        .test-layout { display: grid; grid-template-columns: 1fr 300px; gap: 30px; }
        @media (max-width: 992px) { .test-layout { grid-template-columns: 1fr; } }
        .option-card { padding: 15px 20px; border: 2px solid #eee; border-radius: var(--radius-sm); margin-bottom: 15px; cursor: pointer; transition: var(--transition); display: flex; align-items: flex-start; gap: 12px; }
        .option-card:hover { border-color: var(--light-blue); background: var(--bg-light); }
        .option-card.selected { border-color: var(--blue); background: rgba(81, 144, 207, 0.1); }
        .q-map-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; }
        .q-map-btn { aspect-ratio: 1; border-radius: 6px; border: 1px solid #ddd; background: white; cursor: pointer; font-weight: 600; font-size: 13px; transition: all 0.2s ease; }
        .q-map-btn:hover { border-color: var(--blue); }
        .q-map-btn.current { border-color: var(--blue); border-width: 2px; box-shadow: 0 0 0 2px rgba(81, 144, 207, 0.35); }
        .q-map-btn.answered { background: var(--light-blue); color: white; border-color: var(--light-blue); }
        .matching-row { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; align-items: center; padding: 14px; border: 1px solid #e5e7eb; border-radius: 8px; margin-bottom: 12px; background: #fafcff; }
        @media (max-width: 768px) { .matching-row { grid-template-columns: 1fr; } }
      `}</style>

      {showWarningModal && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.6)', display: 'flex', justifyContent: 'center', alignItems: 'center',
          zIndex: 9999, padding: '20px', backdropFilter: 'blur(4px)'
        }}>
          <div className="card" style={{ maxWidth: '500px', width: '100%', textAlign: 'center', padding: '30px', boxShadow: '0 10px 40px rgba(0,0,0,0.2)' }}>
            <div style={{ fontSize: '60px', color: '#f1c40f', marginBottom: '20px' }}>⚠️</div>
            <h3 style={{ color: '#c0392b', marginBottom: '15px', fontFamily: 'Comfortaa, sans-serif' }}>Попередження!</h3>
            <p style={{ fontSize: '15px', lineHeight: 1.5, marginBottom: '20px', color: 'var(--text-dark)' }}>
              Ви вийшли з вікна тестування ({warningReason}).
              Перемикання вкладок, згортання браузера або перехід до інших програм під час тестування суворо заборонено!
            </p>
            <div style={{
              background: '#fce8e6', border: '1px solid #f5c2c7', padding: '12px 15px',
              borderRadius: '8px', color: '#d93025', fontWeight: 'bold', fontSize: '18px', marginBottom: '20px'
            }}>
              Попередження: {warnings} з 2
            </div>
            <p className="text-muted" style={{ fontSize: '13px', marginBottom: '25px' }}>
              При повторному виході з вікна тестування спробу буде автоматично завершено.
            </p>
            <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => setShowWarningModal(false)}>
              Я зрозумів(ла), повернутися до тесту
            </button>
          </div>
        </div>
      )}

      {showCompletionModal && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.6)', display: 'flex', justifyContent: 'center', alignItems: 'center',
          zIndex: 9999, padding: '20px', backdropFilter: 'blur(4px)'
        }}>
          <div className="card" style={{ maxWidth: '500px', width: '100%', textAlign: 'center', padding: '30px', boxShadow: '0 10px 40px rgba(0,0,0,0.2)' }}>
            <div style={{ fontSize: '60px', marginBottom: '20px' }}>🎉</div>
            <h3 style={{ color: 'var(--dark-blue)', marginBottom: '15px', fontFamily: 'Comfortaa, sans-serif' }}>Усі відповіді заповнено!</h3>
            <p style={{ fontSize: '16px', lineHeight: 1.5, marginBottom: '25px', color: 'var(--text-dark)' }}>
              Ви відповіли на всі {questions.length} завдань вхідного тестування. Бажаєте завершити тест чи перевірити свої відповіді?
            </p>
            <div className="d-flex flex-column gap-2">
              <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => submitAttempt(false)} disabled={isSubmitting}>
                {isSubmitting ? 'Збереження...' : 'Завершити та надіслати тест'}
              </button>
              <button className="btn btn-outline" style={{ width: '100%' }} onClick={() => setShowCompletionModal(false)}>
                Переглянути відповіді
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="container mt-4 mb-5 test-layout">
        <div>
          <div className="alert alert-info mb-3 d-flex justify-content-between align-items-center" style={{ borderRadius: '8px', borderLeft: '5px solid var(--blue)', flexWrap: 'wrap', gap: '8px' }}>
            <div>
              <strong>Вхідне тестування</strong> · {payload.applicant.name} ({payload.applicant.appNumber})
            </div>
            <span style={{ fontSize: '13px', fontWeight: 'bold' }}>
              Відповідей: {answeredCount} / {questions.length}
            </span>
          </div>

          {submitError && (
            <div className="alert alert-danger mb-3">{submitError}</div>
          )}

          {question && (
            <>
              <div className="d-flex justify-content-between align-items-center mb-3" style={{ flexWrap: 'wrap', gap: '10px' }}>
                <div className="d-flex align-items-center" style={{ gap: '10px', flexWrap: 'wrap' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Запитання {currentIndex + 1} з {questions.length}</span>
                  <span style={{
                    background: 'var(--blue)', color: 'white', padding: '3px 10px',
                    borderRadius: '4px', fontSize: '12px', fontWeight: 'bold'
                  }}>
                    {questionTypeLabel(question.questionType)}
                  </span>
                </div>
                <span style={{ color: 'var(--blue)', fontWeight: 500, fontSize: '14px' }}>
                  {question.moduleName}{question.topicName ? ` · ${question.topicName}` : ''}
                </span>
              </div>

              <div className="card mb-4">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '15px', marginBottom: '20px' }}>
                  <h3 style={{ fontSize: '19px', lineHeight: 1.45, margin: 0, fontFamily: 'Roboto, sans-serif', flex: 1 }}>
                    {question.question}
                  </h3>
                  <button
                    className={`btn ${isSpeaking ? 'btn-danger tts-speaking' : 'btn-outline'}`}
                    onClick={speakCurrentQuestion}
                    style={{
                      padding: '6px 12px', fontSize: '14px', display: 'flex', alignItems: 'center',
                      gap: '6px', borderRadius: '20px', flexShrink: 0
                    }}
                    title={isSpeaking ? 'Зупинити озвучування' : 'Озвучити запитання'}
                  >
                    {isSpeaking ? '⏹️ Зупинити' : '🔊 Озвучити'}
                  </button>
                </div>

                {/* Single choice & Boolean */}
                {(question.questionType === 'single' || question.questionType === 'boolean') && Array.isArray(question.options) && (
                  <div className="options">
                    {question.options.map((opt, idx) => {
                      const isSelected = currentAnswer === idx;
                      return (
                        <div
                          key={idx}
                          className={`option-card${isSelected ? ' selected' : ''}`}
                          onClick={() => updateAnswer(question, idx)}
                        >
                          <span style={{ fontWeight: 'bold', color: 'var(--blue)', flexShrink: 0 }}>
                            {question.questionType === 'boolean' ? (isSelected ? '●' : '○') : `${LETTERS[idx] || idx + 1}.`}
                          </span>
                          <span>{opt}</span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Multiple choice */}
                {question.questionType === 'multiple' && Array.isArray(question.options) && (
                  <div className="options">
                    <p className="text-muted" style={{ fontSize: '13px', marginBottom: '12px' }}>
                      Позначте всі правильні варіанти. Бал нараховується за повністю правильний набір відповідей.
                    </p>
                    {question.options.map((opt, idx) => {
                      const selectedList = Array.isArray(currentAnswer) ? currentAnswer : [];
                      const isSelected = selectedList.includes(idx);
                      const toggle = () => {
                        const next = isSelected
                          ? selectedList.filter((v) => v !== idx)
                          : [...selectedList, idx].sort((a, b) => a - b);
                        updateAnswer(question, next);
                      };
                      return (
                        <div
                          key={idx}
                          className={`option-card${isSelected ? ' selected' : ''}`}
                          onClick={toggle}
                        >
                          <span style={{ fontSize: '18px', lineHeight: 1.2, color: isSelected ? 'var(--blue)' : '#999', flexShrink: 0 }}>
                            {isSelected ? '☑' : '☐'}
                          </span>
                          <span><strong>{LETTERS[idx] || idx + 1}.</strong> {opt}</span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Matching */}
                {question.questionType === 'matching' && isMatchingOptions(question.options) && (
                  <div>
                    <p className="text-muted" style={{ fontSize: '13px', marginBottom: '14px' }}>
                      Для кожного твердження ліворуч оберіть відповідний варіант праворуч.
                    </p>
                    {question.options.left.map((leftItem, leftIdx) => {
                      const opts = question.options as MatchingOptions;
                      const currentPairs = Array.isArray(currentAnswer)
                        ? [...currentAnswer]
                        : new Array(opts.left.length).fill(-1);
                      const selectedRight = typeof currentPairs[leftIdx] === 'number' ? currentPairs[leftIdx] : -1;

                      return (
                        <div key={leftIdx} className="matching-row">
                          <div style={{ fontSize: '14px', lineHeight: 1.45 }}>
                            <strong style={{ color: 'var(--blue)' }}>{leftIdx + 1}.</strong> {leftItem}
                          </div>
                          <div>
                            <select
                              className="form-control"
                              style={{ width: '100%', whiteSpace: 'normal', minHeight: '42px' }}
                              value={selectedRight}
                              onChange={(e) => {
                                const nextPairs = [...currentPairs];
                                nextPairs[leftIdx] = Number(e.target.value);
                                updateAnswer(question, nextPairs);
                              }}
                            >
                              <option value={-1}>— Оберіть відповідність —</option>
                              {opts.right.map((rightItem, rightIdx) => (
                                <option key={rightIdx} value={rightIdx}>
                                  {LETTERS[rightIdx] || rightIdx + 1}. {rightItem}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Open-ended case */}
                {question.questionType === 'open' && (
                  <div>
                    <p className="text-muted" style={{ fontSize: '13px', marginBottom: '10px' }}>
                      Напишіть розгорнуту професійну відповідь. Це завдання оцінюється експертом Кваліфікаційного центру.
                    </p>
                    <textarea
                      className="form-control"
                      rows={8}
                      style={{ width: '100%', padding: '14px', fontSize: '15px', lineHeight: 1.5, resize: 'vertical' }}
                      placeholder="Введіть вашу відповідь щодо ситуації..."
                      value={typeof currentAnswer === 'string' ? currentAnswer : ''}
                      onChange={(e) => updateAnswer(question, e.target.value)}
                      maxLength={5000}
                    />
                    <div className="text-muted mt-2" style={{ fontSize: '12px', textAlign: 'right' }}>
                      Символів: {typeof currentAnswer === 'string' ? currentAnswer.length : 0} / 5000
                    </div>
                  </div>
                )}
              </div>

              <div className="d-flex justify-content-between" style={{ gap: '15px' }}>
                <button className="btn btn-outline" onClick={() => goToQuestion(currentIndex - 1)} disabled={currentIndex === 0}>
                  Назад
                </button>
                {currentIndex < questions.length - 1 ? (
                  <button className="btn btn-primary" onClick={() => goToQuestion(currentIndex + 1)}>
                    Далі
                  </button>
                ) : (
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      if (!hasAnsweredAll) {
                        if (!confirm(`Ви відповіли на ${answeredCount} із ${questions.length} завдань. Все одно завершити тестування?`)) {
                          return;
                        }
                      }
                      submitAttempt(false);
                    }}
                    disabled={isSubmitting}
                  >
                    {isSubmitting ? 'Збереження...' : 'Завершити тест'}
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {/* Sticky sidebar matching Test.tsx */}
        <div>
          <div className="card" style={{ position: 'sticky', top: '90px' }}>
            <div className="timer-box mb-4" style={{
              padding: '15px', borderRadius: '8px',
              background: timeLeft < 300 ? '#fce8e6' : 'var(--bg-light)',
              border: timeLeft < 300 ? '1px solid #f5c2c7' : '1px solid #ddd',
              textAlign: 'center', marginBottom: '20px'
            }}>
              <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '5px' }}>Залишилося часу</div>
              <div style={{
                fontSize: '28px', fontWeight: 'bold',
                color: timeLeft < 300 ? '#d93025' : 'var(--dark-blue)',
                fontFamily: 'monospace'
              }}>
                {formatTime(timeLeft)}
              </div>
            </div>

            <h4 className="mb-3">Карта питань</h4>
            <div style={{ maxHeight: '420px', overflowY: 'auto', paddingRight: '4px', marginBottom: '16px' }}>
              {moduleRanges.map((mod) => (
                <div key={mod.moduleId} className="mb-3">
                  <div style={{ fontSize: '12px', fontWeight: 'bold', color: 'var(--dark-blue)', marginBottom: '6px' }}>
                    {mod.moduleName}
                  </div>
                  <div className="q-map-grid notranslate" translate="no">
                    {questions.slice(mod.startIdx, mod.endIdx + 1).map((q, offset) => {
                      const idx = mod.startIdx + offset;
                      let classes = 'q-map-btn notranslate';
                      if (currentIndex === idx) classes += ' current';
                      if (isQuestionAnswered(q, answers[q.id] ?? null)) classes += ' answered';
                      return (
                        <button
                          key={q.id}
                          className={classes}
                          onClick={() => goToQuestion(idx)}
                          translate="no"
                          title={`Запитання ${idx + 1}`}
                        >
                          {idx + 1}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="d-flex flex-column gap-1 mb-3" style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              <div className="d-flex align-items-center gap-2">
                <span style={{ width: '12px', height: '12px', borderRadius: '3px', background: 'var(--light-blue)', display: 'inline-block', flexShrink: 0 }}></span>
                <span>Відповідь надано ({answeredCount}/{questions.length})</span>
              </div>
              <div className="d-flex align-items-center gap-2">
                <span style={{ width: '12px', height: '12px', borderRadius: '3px', border: '1px solid #ddd', background: '#fff', display: 'inline-block', flexShrink: 0 }}></span>
                <span>Без відповіді</span>
              </div>
            </div>

            <button
              className="btn btn-primary"
              style={{ width: '100%' }}
              disabled={isSubmitting}
              onClick={() => {
                if (!hasAnsweredAll) {
                  if (!confirm(`Ви відповіли на ${answeredCount} із ${questions.length} завдань. Завершити тестування зараз?`)) {
                    return;
                  }
                }
                submitAttempt(false);
              }}
            >
              {isSubmitting ? 'Збереження...' : 'Завершити тест'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
};
