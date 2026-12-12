import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeQuestion, gradeEntranceSubmission, sanitizePublicQuestion } from './entrance.js';

test('sanitizePublicQuestion strips correct_answer and explanation', () => {
  const pub = sanitizePublicQuestion({
    id: 1,
    module_id: 'safety',
    module_name: 'Блок 1',
    topic_name: 'Тема',
    question_type: 'single',
    sort_order: 1,
    question: 'Q?',
    options: ['A', 'B'],
    correct_answer: 1,
    explanation: 'Secret'
  });
  assert.equal(pub.correct_answer, undefined);
  assert.equal(pub.explanation, undefined);
  assert.equal(pub.moduleId, 'safety');
});

test('gradeQuestion handles single, boolean, multiple, matching and open', () => {
  assert.equal(gradeQuestion({ question_type: 'single', correct_answer: 2 }, 2).isCorrect, true);
  assert.equal(gradeQuestion({ question_type: 'single', correct_answer: 2 }, 1).isCorrect, false);

  assert.equal(gradeQuestion({ question_type: 'boolean', correct_answer: 1 }, 1).isCorrect, true);
  assert.equal(gradeQuestion({ question_type: 'boolean', correct_answer: 1 }, 0).isCorrect, false);

  // Multiple: exact set match only
  assert.equal(gradeQuestion({ question_type: 'multiple', correct_answer: [0, 1, 3] }, [3, 0, 1]).isCorrect, true);
  assert.equal(gradeQuestion({ question_type: 'multiple', correct_answer: [0, 1, 3] }, [0, 1]).isCorrect, false);
  assert.equal(gradeQuestion({ question_type: 'multiple', correct_answer: [0, 1, 3] }, [0, 1, 2, 3]).isCorrect, false);

  // Matching: exact pair order
  assert.equal(gradeQuestion({ question_type: 'matching', correct_answer: [2, 1, 0, 3] }, [2, 1, 0, 3]).isCorrect, true);
  assert.equal(gradeQuestion({ question_type: 'matching', correct_answer: [2, 1, 0, 3] }, [0, 1, 2, 3]).isCorrect, false);

  // Open: null correctness, trimmed text
  const openRes = gradeQuestion({ question_type: 'open', correct_answer: null }, '  Моя відповідь  ');
  assert.equal(openRes.isCorrect, null);
  assert.equal(openRes.normalizedAnswer, 'Моя відповідь');
});

test('gradeEntranceSubmission aggregates score, modules, and open count', () => {
  const rows = [
    { id: 1, module_id: 'safety', module_name: 'Safety', question_type: 'single', question: 'Q1', options: ['a', 'b'], correct_answer: 0 },
    { id: 2, module_id: 'psychology', module_name: 'Psych', question_type: 'open', question: 'Q2', options: [], correct_answer: null },
    { id: 3, module_id: 'veteran', module_name: 'Vet', question_type: 'multiple', question: 'Q3', options: ['a', 'b', 'c'], correct_answer: [0, 2] }
  ];
  const res = gradeEntranceSubmission(rows, [
    { id: 1, answer: 0, timeSpent: 15, changes: 0 },
    { id: 2, answer: 'Кейс відповідь', timeSpent: 120, changes: 1 },
    { id: 3, answer: [2, 0], timeSpent: 30, changes: 2 }
  ], { totalTime: 165, tabSwitches: 0, terminated: false });

  assert.equal(res.score, 2);
  assert.equal(res.maxAutoScore, 2);
  assert.equal(res.openQuestionsCount, 1);
  assert.equal(res.openReviewStatus, 'pending');
  assert.equal(res.percentage, 100);
  assert.equal(res.level, 'Високий');
  assert.equal(res.moduleBreakdown.length, 3);
});
