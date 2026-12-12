import React, { useMemo, useState } from 'react';
import type { Application, User } from '../../context/AppContext';
import type { EntranceAttemptRow } from '../../lib/database.types';

// One place for both testing gates:
//   * entrance test: per approved application (token link, invite email, results review);
//   * final test (exam): per user account (profiles.test_permission).
// Applications and accounts are joined by e-mail, so one row is one candidate.

interface Props {
  applications: Application[];
  users: User[];
  entranceAttempts: EntranceAttemptRow[];
  isAdmin: boolean;
  busyAppId: string | null;
  busyUserId: string | null;
  onOpenEntrance: (app: Application) => void;
  onCloseEntrance: (app: Application) => void;
  onCopyEntranceLink: (app: Application) => void;
  onViewEntranceResults: (app: Application, attempt: EntranceAttemptRow) => void;
  onToggleFinal: (user: User) => void;
  onCreateAccount: (app: Application) => void;
  onViewUser: (user: User) => void;
}

interface CandidateRow {
  key: string;
  name: string;
  email: string;
  app: Application | null;
  user: User | null;
  attempt: EntranceAttemptRow | null;
}

type Filter = 'all' | 'entrance-open' | 'entrance-review' | 'final-granted' | 'final-closed' | 'no-account';

const normalizeEmail = (value: string | null | undefined) => String(value || '').trim().toLowerCase();

const badge = (background: string): React.CSSProperties => ({
  background,
  color: '#fff',
  padding: '3px 8px',
  borderRadius: '4px',
  fontSize: '11px',
  display: 'inline-block'
});

const smallBtn = (color?: string): React.CSSProperties => ({
  padding: '4px 8px',
  fontSize: '12px',
  ...(color ? { color, borderColor: color } : {})
});

export const TestAccessTab: React.FC<Props> = ({
  applications,
  users,
  entranceAttempts,
  isAdmin,
  busyAppId,
  busyUserId,
  onOpenEntrance,
  onCloseEntrance,
  onCopyEntranceLink,
  onViewEntranceResults,
  onToggleFinal,
  onCreateAccount,
  onViewUser
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const rows = useMemo<CandidateRow[]>(() => {
    const learners = users.filter((u) => u.role === 'user');
    const usersByEmail = new Map(learners.map((u) => [normalizeEmail(u.email), u]));
    // Attempts arrive newest first; keep the latest one per application.
    const attemptByApp = new Map<string, EntranceAttemptRow>();
    for (const a of entranceAttempts) {
      if (!attemptByApp.has(a.application_id)) attemptByApp.set(a.application_id, a);
    }

    const result: CandidateRow[] = [];
    const linkedUserIds = new Set<string>();
    for (const app of applications) {
      if (app.status !== 'approved') continue;
      const user = usersByEmail.get(normalizeEmail(app.email)) || null;
      if (user) linkedUserIds.add(user.id);
      result.push({
        key: `app-${app.id}`,
        name: `${app.lname} ${app.fname} ${app.mname || ''}`.trim(),
        email: app.email,
        app,
        user,
        attempt: attemptByApp.get(app.id) || null
      });
    }
    for (const user of learners) {
      if (linkedUserIds.has(user.id)) continue;
      result.push({ key: `user-${user.id}`, name: user.name, email: user.email, app: null, user, attempt: null });
    }
    return result.sort((a, b) => a.name.localeCompare(b.name, 'uk'));
  }, [applications, users, entranceAttempts]);

  const visibleRows = rows.filter((row) => {
    const q = search.trim().toLowerCase();
    if (q) {
      const haystack = `${row.name} ${row.email} ${row.app?.app_number || ''}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    switch (filter) {
      case 'entrance-open': return !!row.app?.entrance_test_enabled;
      case 'entrance-review': return row.attempt?.open_review_status === 'pending';
      case 'final-granted': return !!row.user?.testPermission;
      case 'final-closed': return !!row.user && !row.user.testPermission;
      case 'no-account': return !row.user;
      default: return true;
    }
  });

  const pendingReviews = rows.filter((r) => r.attempt?.open_review_status === 'pending').length;

  const renderEntranceStatus = (row: CandidateRow) => {
    const { app, attempt } = row;
    if (!app) return <span className="text-muted" style={{ fontSize: '12px' }}>Немає схваленої заяви</span>;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
        {app.entrance_test_enabled ? (
          <span style={badge('#2980b9')}>🔓 Відкрито</span>
        ) : attempt ? (
          <span style={badge(attempt.terminated ? '#e74c3c' : '#27ae60')}>
            {attempt.terminated ? '⚠️ Анульовано' : `✓ ${attempt.score}/${attempt.max_auto_score}`}
          </span>
        ) : (
          <span style={badge('#95a5a6')}>🔒 Закрито</span>
        )}
        {attempt?.open_review_status === 'pending' && (
          <span style={{ fontSize: '11px', color: '#d97706', fontWeight: 'bold' }}>⏳ Кейси на перевірці</span>
        )}
        {attempt?.open_review_status === 'reviewed' && (
          <span style={{ fontSize: '11px', color: '#27ae60' }}>
            ✓ Кейси перевірено{attempt.open_score !== null ? ` (${attempt.open_score} б.)` : ''}
          </span>
        )}
      </div>
    );
  };

  const renderEntranceActions = (row: CandidateRow) => {
    const { app, attempt } = row;
    if (!app) return null;
    const busy = busyAppId === app.id;
    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
        {isAdmin && !app.entrance_test_enabled && (
          <button className="btn btn-outline" style={smallBtn('#2980b9')} disabled={busy}
            onClick={() => onOpenEntrance(app)} title="Відкрити вхідний тест і надіслати лист із посиланням">
            🔓 Відкрити
          </button>
        )}
        {isAdmin && app.entrance_test_enabled && (
          <>
            <button className="btn btn-outline" style={smallBtn()}
              onClick={() => onCopyEntranceLink(app)} title="Скопіювати персональне посилання на тест">
              📋 Посилання
            </button>
            <button className="btn btn-outline" style={smallBtn('#2980b9')} disabled={busy}
              onClick={() => onOpenEntrance(app)} title="Надіслати лист із посиланням ще раз">
              ✉️ Лист
            </button>
            <button className="btn btn-outline" style={smallBtn('#e67e22')} disabled={busy}
              onClick={() => onCloseEntrance(app)} title="Закрити доступ до вхідного тесту">
              🔒 Закрити
            </button>
          </>
        )}
        {attempt && (
          <button className="btn btn-outline" style={smallBtn('#27ae60')}
            onClick={() => onViewEntranceResults(app, attempt)}
            title="Переглянути результати вхідного тесту та оцінити відкриті кейси">
            📊 Результати
          </button>
        )}
      </div>
    );
  };

  const renderFinal = (row: CandidateRow) => {
    const { user, app } = row;
    if (!user) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', alignItems: 'flex-start' }}>
          <span className="text-muted" style={{ fontSize: '12px' }}>Немає облікового запису</span>
          {isAdmin && app && (
            <button className="btn btn-outline" style={smallBtn('#2980b9')} onClick={() => onCreateAccount(app)}
              title="Створити обліковий запис кандидата для вихідного тесту">
              ＋ Створити обліковий запис
            </button>
          )}
        </div>
      );
    }
    const exams = (user.testScores || []).filter((s) => s.mode === 'exam');
    const lastExam = exams[0];
    const busy = busyUserId === user.id;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={badge(user.testPermission ? '#27ae60' : '#95a5a6')}>
            {user.testPermission ? '✅ Допущено' : '🔒 Не допущено'}
          </span>
          {isAdmin && (
            <button className="btn btn-outline" style={smallBtn(user.testPermission ? '#e67e22' : '#27ae60')}
              disabled={busy} onClick={() => onToggleFinal(user)}>
              {user.testPermission ? 'Закрити допуск' : 'Надати допуск'}
            </button>
          )}
        </div>
        <span style={{ fontSize: '11px', color: '#64748b' }}>
          {lastExam
            ? `Спроб: ${exams.length} · остання: ${lastExam.score}/${lastExam.total} ${lastExam.passed ? '(склав)' : '(не склав)'}`
            : 'Спроб ще не було'}
        </span>
      </div>
    );
  };

  return (
    <div className="card">
      <h4 className="mb-2">Допуск до тестування</h4>
      <p className="text-muted" style={{ fontSize: '13.5px', marginBottom: '16px' }}>
        Вхідне тестування відкривається для схваленої заяви: кандидат отримує персональне посилання на e-mail.
        Вихідний тест доступний після входу в обліковий запис кандидата з наданим допуском.
        Заяву та обліковий запис зіставлено за e-mail.
      </p>

      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '16px' }}>
        <input
          className="form-control"
          style={{ flex: '1 1 260px', maxWidth: '420px' }}
          placeholder="Пошук за ПІБ, e-mail або номером заяви"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select className="form-control" style={{ flex: '0 1 280px' }} value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
          <option value="all">Усі кандидати ({rows.length})</option>
          <option value="entrance-open">Вхідне тестування відкрито</option>
          <option value="entrance-review">Кейси на перевірці ({pendingReviews})</option>
          <option value="final-granted">Допущені до вихідного тесту</option>
          <option value="final-closed">Не допущені до вихідного тесту</option>
          <option value="no-account">Без облікового запису</option>
        </select>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Кандидат</th>
              <th>Вхідне тестування</th>
              <th>Дії (вхідне)</th>
              <th>Вихідний тест</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={4} style={{ textAlign: 'center', color: '#999', padding: '20px' }}>
                  {rows.length === 0 ? 'Немає схвалених заяв і облікових записів кандидатів' : 'Нічого не знайдено'}
                </td>
              </tr>
            ) : (
              visibleRows.map((row) => (
                <tr key={row.key}>
                  <td>
                    {row.user ? (
                      <button
                        style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', cursor: 'pointer', color: 'var(--rich-blue)', textDecoration: 'underline', fontWeight: 'bold', fontFamily: 'inherit', fontSize: 'inherit' }}
                        onClick={() => onViewUser(row.user as User)}
                        title="Переглянути профіль та статистику"
                      >
                        {row.name}
                      </button>
                    ) : (
                      <strong>{row.name}</strong>
                    )}
                    <div style={{ fontSize: '11.5px', color: '#64748b' }}>{row.email}</div>
                    {row.app && <div style={{ fontSize: '11px', color: '#94a3b8' }}>Заява {row.app.app_number}</div>}
                  </td>
                  <td>{renderEntranceStatus(row)}</td>
                  <td>{renderEntranceActions(row)}</td>
                  <td>{renderFinal(row)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
