import React, { useState } from 'react';
import type { ApplicationRow, EntranceAttemptRow, EntranceEvaluatedQuestion } from '../../lib/database.types';
import { apiRequest } from '../../lib/api';

interface Props {
  application: ApplicationRow;
  attempt: EntranceAttemptRow;
  onClose: () => void;
  onReviewed: (updated: EntranceAttemptRow) => void;
}

const LETTERS = ['А', 'Б', 'В', 'Г', 'Д', 'Е'];

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m} хв ${s} с` : `${s} с`;
}

function renderAnswerSummary(q: EntranceEvaluatedQuestion) {
  if (q.questionType === 'open') {
    return (
      <div style={{ background: '#fff', border: '1px solid #d1d5db', borderRadius: '6px', padding: '10px', whiteSpace: 'pre-wrap', fontSize: '13px' }}>
        {typeof q.answer === 'string' && q.answer.trim() ? q.answer : <em className="text-muted">Відповідь не надано</em>}
      </div>
    );
  }

  if (q.questionType === 'matching' && !Array.isArray(q.options) && q.options?.left && q.options?.right) {
    const userPairs = Array.isArray(q.answer) ? q.answer : [];
    const correctPairs = Array.isArray(q.correctAnswer) ? q.correctAnswer : [];
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px' }}>
        {q.options.left.map((leftText, i) => {
          const uIdx = userPairs[i];
          const cIdx = correctPairs[i];
          const ok = uIdx === cIdx;
          return (
            <div key={i} style={{ color: ok ? '#27ae60' : '#c0392b' }}>
              {ok ? '✓' : '✗'} <strong>{leftText}</strong> → {typeof uIdx === 'number' && uIdx >= 0 ? q.options && !Array.isArray(q.options) ? q.options.right[uIdx] : '—' : 'Не обрано'}
              {!ok && typeof cIdx === 'number' && !Array.isArray(q.options) && (
                <span style={{ color: '#27ae60' }}> (Правильно: {q.options.right[cIdx]})</span>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  if (Array.isArray(q.options)) {
    const selectedSet = new Set(
      Array.isArray(q.answer) ? q.answer : typeof q.answer === 'number' ? [q.answer] : []
    );
    const correctSet = new Set(
      Array.isArray(q.correctAnswer) ? q.correctAnswer : typeof q.correctAnswer === 'number' ? [q.correctAnswer] : []
    );
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', fontSize: '12px', paddingLeft: '6px' }}>
        {q.options.map((opt, idx) => {
          const isSel = selectedSet.has(idx);
          const isCor = correctSet.has(idx);
          let color = 'var(--text-body)';
          let weight: React.CSSProperties['fontWeight'] = 'normal';
          let icon = '○';
          if (isCor && isSel) {
            color = '#27ae60'; weight = 'bold'; icon = '🟢';
          } else if (isCor) {
            color = '#27ae60'; weight = 'bold'; icon = '✓';
          } else if (isSel) {
            color = '#e74c3c'; weight = 'bold'; icon = '🔴';
          }
          return (
            <div key={idx} style={{ color, fontWeight: weight }}>
              {icon} {LETTERS[idx] || idx + 1}. {opt}
            </div>
          );
        })}
      </div>
    );
  }
  return null;
}

export const EntranceAttemptModal: React.FC<Props> = ({ application, attempt, onClose, onReviewed }) => {
  const [openScore, setOpenScore] = useState<string>(attempt.open_score !== null && attempt.open_score !== undefined ? String(attempt.open_score) : '');
  const [comment, setComment] = useState<string>(attempt.reviewer_comment || '');
  const [saving, setSaving] = useState(false);
  const [showAllQuestions, setShowAllQuestions] = useState(false);

  const questions = attempt.details?.questions || [];
  const openQuestions = questions.filter((q) => q.questionType === 'open');
  const percentage = attempt.details?.percentage ?? Math.round((attempt.score / Math.max(1, attempt.max_auto_score)) * 100);

  const handleSaveReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest<{ ok: boolean; attempt: EntranceAttemptRow }>(
        `/admin/entrance-attempts/${attempt.id}/review`,
        'PATCH',
        {
          openScore: openScore === '' ? null : Number(openScore),
          reviewerComment: comment,
          status: 'reviewed'
        }
      );
      onReviewed(res.attempt);
      alert('Оцінку відкритих кейсів збережено!');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Не вдалося зберегти перевірку');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 1200, padding: '20px'
    }}>
      <div className="card" style={{ maxWidth: '960px', width: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '28px', background: '#fff', borderRadius: '12px' }}>
        <div className="d-flex justify-content-between align-items-center mb-4">
          <div>
            <h3 className="mb-1" style={{ color: 'var(--dark-blue)' }}>Результати вхідного тестування</h3>
            <div className="text-muted" style={{ fontSize: '14px' }}>
              {application.lname} {application.fname} {application.mname || ''} · Заява <strong>{application.app_number}</strong> · {new Date(attempt.created_at).toLocaleString('uk-UA')}
            </div>
          </div>
          <button className="btn btn-outline" style={{ padding: '4px 10px' }} onClick={onClose}>✕</button>
        </div>

        {/* Summary cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px', marginBottom: '20px' }}>
          <div style={{ background: '#f8fafd', border: '1px solid #e1e8ed', borderRadius: '8px', padding: '14px', textAlign: 'center' }}>
            <div className="text-muted" style={{ fontSize: '12px' }}>Тестова частина</div>
            <div style={{ fontSize: '22px', fontWeight: 'bold', color: 'var(--dark-blue)', margin: '4px 0' }}>
              {attempt.score} / {attempt.max_auto_score} ({percentage}%)
            </div>
            <span className="badge" style={{ background: attempt.terminated ? '#e74c3c' : percentage >= 70 ? '#2ecc71' : '#e67e22', color: '#fff', padding: '2px 8px', borderRadius: '10px', fontSize: '11px' }}>
              {attempt.details?.level || (attempt.terminated ? 'Анульовано' : 'Завершено')}
            </span>
          </div>
          <div style={{ background: '#f8fafd', border: '1px solid #e1e8ed', borderRadius: '8px', padding: '14px', textAlign: 'center' }}>
            <div className="text-muted" style={{ fontSize: '12px' }}>Відкриті кейси ({attempt.open_questions_count})</div>
            <div style={{ fontSize: '18px', fontWeight: 'bold', color: attempt.open_review_status === 'reviewed' ? '#27ae60' : '#d97706', margin: '6px 0' }}>
              {attempt.open_review_status === 'reviewed'
                ? (attempt.open_score !== null ? `Перевірено (${attempt.open_score} б.)` : 'Перевірено')
                : 'Очікує перевірки'}
            </div>
          </div>
          <div style={{ background: '#f8fafd', border: '1px solid #e1e8ed', borderRadius: '8px', padding: '14px', textAlign: 'center' }}>
            <div className="text-muted" style={{ fontSize: '12px' }}>Витрачений час</div>
            <div style={{ fontSize: '20px', fontWeight: 'bold', color: 'var(--dark-blue)', margin: '6px 0' }}>
              {formatTime(attempt.details?.totalTime || 0)}
            </div>
          </div>
          <div style={{ background: (attempt.details?.tabSwitches || 0) > 0 ? '#fdf2f2' : '#f8fafd', border: '1px solid #e1e8ed', borderRadius: '8px', padding: '14px', textAlign: 'center' }}>
            <div className="text-muted" style={{ fontSize: '12px' }}>Перемикань вкладок</div>
            <div style={{ fontSize: '20px', fontWeight: 'bold', color: (attempt.details?.tabSwitches || 0) > 0 ? '#c0392b' : 'var(--dark-blue)', margin: '6px 0' }}>
              {attempt.details?.tabSwitches || 0}
            </div>
          </div>
        </div>

        {/* Module breakdown */}
        {attempt.details?.moduleBreakdown && attempt.details.moduleBreakdown.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px', marginBottom: '22px' }}>
            {attempt.details.moduleBreakdown.map((m) => (
              <div key={m.moduleId} style={{ border: '1px solid #e5e7eb', borderRadius: '8px', padding: '12px' }}>
                <div style={{ fontWeight: 'bold', fontSize: '13px', color: 'var(--dark-blue)' }}>{m.moduleName}</div>
                <div style={{ fontSize: '18px', fontWeight: 'bold', color: 'var(--blue)', marginTop: '4px' }}>
                  {m.score} / {m.maxAutoScore}
                  {m.openCount > 0 ? <span style={{ fontSize: '12px', fontWeight: 'normal', color: '#856404' }}> (+{m.openCount} кейси)</span> : null}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Open questions review */}
        {openQuestions.length > 0 && (
          <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '18px', marginBottom: '22px' }}>
            <h4 className="mb-3" style={{ color: '#92400e', fontSize: '16px' }}>
              Відкриті кейси з психологічного супроводу ({openQuestions.length})
            </h4>
            {openQuestions.map((oq, idx) => (
              <div key={oq.id} className="mb-3" style={{ paddingBottom: '12px', borderBottom: idx < openQuestions.length - 1 ? '1px solid #fde68a' : 'none' }}>
                <div style={{ fontWeight: 'bold', fontSize: '13.5px', marginBottom: '6px' }}>{idx + 1}. {oq.question}</div>
                {renderAnswerSummary(oq)}
                {oq.explanation && (
                  <div className="text-muted mt-1" style={{ fontSize: '12px' }}>
                    <em>Критерій: {oq.explanation}</em>
                  </div>
                )}
              </div>
            ))}

            <form onSubmit={handleSaveReview} className="mt-3" style={{ borderTop: '1px solid #fcd34d', paddingTop: '14px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '180px 1fr', gap: '12px', alignItems: 'start' }}>
                <div>
                  <label style={{ fontSize: '12px', fontWeight: 'bold', display: 'block', marginBottom: '4px' }}>Бал за кейси (0–3)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    className="form-control"
                    value={openScore}
                    onChange={(e) => setOpenScore(e.target.value)}
                    placeholder="Напр., 3"
                  />
                </div>
                <div>
                  <label style={{ fontSize: '12px', fontWeight: 'bold', display: 'block', marginBottom: '4px' }}>Коментар експерта</label>
                  <textarea
                    className="form-control"
                    rows={2}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Короткий висновок щодо відкритих кейсів..."
                  />
                </div>
              </div>
              <div className="d-flex justify-content-end mt-3">
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Збереження...' : 'Зберегти перевірку кейсів'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Toggle full 60-question breakdown */}
        <div className="mb-3">
          <button className="btn btn-outline" onClick={() => setShowAllQuestions((v) => !v)}>
            {showAllQuestions ? '▲ Сховати повний розбір питань' : `▼ Показати повний розбір усіх запитань (${questions.length})`}
          </button>
        </div>

        {showAllQuestions && (
          <div style={{ overflowX: 'auto', maxHeight: '420px', border: '1px solid #eee', borderRadius: '8px' }}>
            <table className="data-table" style={{ fontSize: '13px' }}>
              <thead style={{ position: 'sticky', top: 0, background: '#f9f9f9', zIndex: 1 }}>
                <tr>
                  <th style={{ width: '40px', textAlign: 'center' }}>№</th>
                  <th style={{ width: '150px' }}>Блок</th>
                  <th>Запитання та відповідь</th>
                  <th style={{ width: '90px', textAlign: 'center' }}>Результат</th>
                </tr>
              </thead>
              <tbody>
                {questions.map((q, i) => (
                  <tr key={q.id} style={{ background: q.isCorrect === true ? '#f9fefb' : q.isCorrect === false ? '#fff9f9' : '#fffdf5' }}>
                    <td style={{ textAlign: 'center', fontWeight: 'bold' }}>{i + 1}</td>
                    <td style={{ fontSize: '11px' }}>{q.moduleName}</td>
                    <td>
                      <div style={{ fontWeight: 'bold', marginBottom: '6px' }}>{q.question}</div>
                      {renderAnswerSummary(q)}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      {q.isCorrect === true && <span style={{ color: '#27ae60', fontWeight: 'bold' }}>✓ Так</span>}
                      {q.isCorrect === false && <span style={{ color: '#e74c3c', fontWeight: 'bold' }}>✗ Ні</span>}
                      {q.isCorrect === null && <span style={{ color: '#d97706', fontWeight: 'bold' }}>Кейс</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="d-flex justify-content-end mt-4">
          <button className="btn btn-outline" onClick={onClose}>Закрити</button>
        </div>
      </div>
    </div>
  );
};
