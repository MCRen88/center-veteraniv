// Entrance test question sanitization and server-side grading logic.

export const ENTRANCE_TIME_LIMIT_SECONDS = 90 * 60; // 90 minutes

export function sanitizePublicQuestion(row) {
  return {
    id: row.id,
    moduleId: row.module_id,
    moduleName: row.module_name,
    topicName: row.topic_name || null,
    questionType: row.question_type,
    sortOrder: row.sort_order,
    question: row.question,
    options: row.options
  };
}

export function getRecommendedLevel(percentage) {
  if (percentage >= 90) return 'Високий';
  if (percentage >= 80) return 'Достатній';
  if (percentage >= 70) return 'Середній';
  return 'Потребує додаткового опрацювання';
}

export function gradeQuestion(questionRow, rawAnswer) {
  const type = questionRow.question_type;
  const correct = questionRow.correct_answer;

  if (type === 'single' || type === 'boolean') {
    const selected = typeof rawAnswer === 'number' && Number.isInteger(rawAnswer) ? rawAnswer : null;
    const isCorrect = selected !== null && selected === correct;
    return { isCorrect, normalizedAnswer: selected };
  }

  if (type === 'multiple') {
    const arr = Array.isArray(rawAnswer)
      ? [...new Set(rawAnswer.filter((v) => typeof v === 'number' && Number.isInteger(v)))].sort((a, b) => a - b)
      : [];
    const expected = Array.isArray(correct) ? [...correct].sort((a, b) => a - b) : [];
    const isCorrect = arr.length === expected.length && arr.every((val, idx) => val === expected[idx]);
    return { isCorrect, normalizedAnswer: arr };
  }

  if (type === 'matching') {
    const expected = Array.isArray(correct) ? correct : [];
    const arr = Array.isArray(rawAnswer)
      ? rawAnswer.slice(0, expected.length).map((v) => (typeof v === 'number' && Number.isInteger(v) ? v : -1))
      : [];
    const isCorrect =
      arr.length === expected.length &&
      expected.length > 0 &&
      arr.every((val, idx) => val === expected[idx]);
    return { isCorrect, normalizedAnswer: arr };
  }

  if (type === 'open') {
    const text = typeof rawAnswer === 'string' ? rawAnswer.trim().slice(0, 5000) : '';
    return { isCorrect: null, normalizedAnswer: text };
  }

  return { isCorrect: false, normalizedAnswer: null };
}

export function gradeEntranceSubmission(questionRows, submissionItems, meta = {}) {
  const byId = new Map();
  if (Array.isArray(submissionItems)) {
    for (const item of submissionItems) {
      if (item && typeof item.id === 'number') {
        byId.set(item.id, item);
      }
    }
  }

  let score = 0;
  let maxAutoScore = 0;
  let openQuestionsCount = 0;
  const moduleMap = new Map();
  const evaluatedQuestions = [];

  for (const row of questionRows) {
    const submitted = byId.get(row.id) || {};
    const { isCorrect, normalizedAnswer } = gradeQuestion(row, submitted.answer);

    if (!moduleMap.has(row.module_id)) {
      moduleMap.set(row.module_id, {
        moduleId: row.module_id,
        moduleName: row.module_name,
        score: 0,
        maxAutoScore: 0,
        openCount: 0
      });
    }
    const mod = moduleMap.get(row.module_id);

    if (row.question_type === 'open') {
      openQuestionsCount += 1;
      mod.openCount += 1;
    } else {
      maxAutoScore += 1;
      mod.maxAutoScore += 1;
      if (isCorrect) {
        score += 1;
        mod.score += 1;
      }
    }

    evaluatedQuestions.push({
      id: row.id,
      moduleId: row.module_id,
      moduleName: row.module_name,
      topicName: row.topic_name || null,
      questionType: row.question_type,
      question: row.question,
      options: row.options,
      answer: normalizedAnswer,
      correctAnswer: row.correct_answer,
      explanation: row.explanation || null,
      isCorrect,
      timeSpent: typeof submitted.timeSpent === 'number' && submitted.timeSpent >= 0 ? Math.round(submitted.timeSpent) : 0,
      changes: typeof submitted.changes === 'number' && submitted.changes >= 0 ? Math.round(submitted.changes) : 0
    });
  }

  const terminated = Boolean(meta.terminated);
  const percentage = maxAutoScore > 0 ? Math.round((score / maxAutoScore) * 100) : 0;
  const level = terminated ? 'Анульовано через порушення правил' : getRecommendedLevel(percentage);
  const moduleBreakdown = Array.from(moduleMap.values());

  return {
    score,
    maxAutoScore,
    openQuestionsCount,
    openReviewStatus: openQuestionsCount > 0 ? 'pending' : 'not_applicable',
    percentage,
    level,
    terminated,
    moduleBreakdown,
    details: {
      questions: evaluatedQuestions,
      moduleBreakdown,
      totalTime: typeof meta.totalTime === 'number' && meta.totalTime >= 0 ? Math.round(meta.totalTime) : 0,
      tabSwitches: typeof meta.tabSwitches === 'number' && meta.tabSwitches >= 0 ? Math.round(meta.tabSwitches) : 0,
      terminated,
      percentage,
      level
    }
  };
}
