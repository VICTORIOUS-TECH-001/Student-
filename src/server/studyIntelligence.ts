// The learner memory, mastery, review cards and AI allowance Fire Counsel keeps
// for this student. Everything here reads and writes Fire Counsel's own tables
// through Fire Counsel's own code (./firecounsel).
import type { DatabaseDriver } from './database.ts';
import { assertAiEntitlement, finishUsage, getAllowance, reserveUsage } from './firecounsel/ai/quota.js';
import { MEMORY_KEYS, cleanMemoryValue, extractMemories, forgetLearnerMemory, learnerBrief, listLearnerMemory, loadLearnerProfile, looksLikeInstruction, saveLearnerMemories } from './firecounsel/intelligence/learnerMemory.js';
import { assembleAwareness, awarenessBrief } from './firecounsel/learning/awareness.js';
import { recordExamResultEvidence } from './firecounsel/learning/events.js';
import { listMastery } from './firecounsel/learning/mastery.js';
import { listMisconceptions } from './firecounsel/learning/misconceptions.js';
import { buildRecommendations, completeRecommendation } from './firecounsel/learning/recommendations.js';
import { completeReview, createReviewItem, dueReviews, reviewLoad } from './firecounsel/learning/reviews.js';
import type { ExamAttempt, ExamRecord, StudyOverview, StudyTask } from '../shared/types.ts';

export type AiFeature = 'chat' | 'questions' | 'extract';
export type ReviewRating = 'again' | 'hard' | 'good' | 'easy';
type AiEnv = { AI_TIMEZONE?: string };

const courseIdOf = (subjectId: string) => (/^course-[0-9a-f-]{36}$/.test(subjectId) ? subjectId.slice(7) : null);

/**
 * Runs one AI request inside the student's Fire Counsel allowance. A failed
 * request is given back. Marking is not counted, but does need AI access,
 * because here students can write their own papers.
 */
export async function withAiAllowance<T>(
  driver: DatabaseDriver | null, uid: string, isAdmin: boolean, feature: AiFeature, env: AiEnv, work: () => Promise<T>
): Promise<T> {
  if (!driver) return work();
  const options: any = { env, isAdmin };
  if (feature === 'extract') await assertAiEntitlement(driver.pool, uid, options);
  const usage = await reserveUsage(driver.pool, uid, feature, options);
  try {
    const result = await work();
    await finishUsage(driver.pool, usage, 'completed', { provider: 'student-workspace' } as any);
    return result;
  } catch (error) {
    await finishUsage(driver.pool, usage, 'failed').catch(() => {});
    throw error;
  }
}

/** Private background for the AI. Never use it for text other students will read. */
export async function studentBrief(driver: DatabaseDriver | null, uid: string, courseName: string, topic: string): Promise<string> {
  if (!driver) return '';
  try {
    const [profile, awareness] = await Promise.all([
      loadLearnerProfile(driver.pool, uid),
      assembleAwareness(driver.pool, uid, { courseName, topic, includeProfile: false } as any),
    ]);
    return [learnerBrief(profile), awarenessBrief(awareness)].filter(Boolean).join('\n\n');
  } catch (error) {
    console.error('Learner background was not loaded:', error instanceof Error ? error.message : error);
    return '';
  }
}

/** A marked examination updates the same mastery and review cards Fire Counsel uses. */
export async function recordMarkedExam(driver: DatabaseDriver | null, uid: string, exam: ExamRecord, attempt: ExamAttempt): Promise<void> {
  if (!driver || attempt.totalAwardedMarks == null) return;
  const topic = exam.selections[0]?.label || exam.title;
  const misconceptions = attempt.gradingResults
    .filter((r) => !r.reviewRequired)
    .flatMap((r) => r.feedback.errors.map((description) => ({ topic, description })))
    .slice(0, 6);
  try {
    await recordExamResultEvidence(driver.pool, uid, {
      status: attempt.gradingResults.some((r) => r.reviewRequired) ? 'needs_review' : 'marked',
      result_id: `sw-${attempt.id}`, session_id: attempt.id, exam_id: exam.id, exam_title: exam.title,
      course_id: courseIdOf(exam.subjectId), course_name: exam.subjectName ?? '', topic,
      score: attempt.totalAwardedMarks, total_marks: exam.questions.reduce((sum, q) => sum + q.marks, 0),
      result_data: { misconceptions },
    }, exam.questions.map((q) => ({
      question_id: q.id, question_number: q.questionOrder, question_content: q.questionText,
      answer_text: attempt.answers.find((a) => a.questionId === q.id)?.answerText ?? '',
    })) as any);
  } catch (error) {
    // The mark itself is saved; the learning record can be rebuilt by re-marking.
    console.error('Exam evidence was not recorded:', error instanceof Error ? error.message : error);
  }
}

const toTask = (r: Record<string, any>): StudyTask => ({ id: r.id, title: r.title, dueOn: r.due_on ?? null, done: Boolean(r.done_at) });

export async function studyOverview(driver: DatabaseDriver | null, uid: string, isAdmin: boolean, env: AiEnv): Promise<StudyOverview> {
  const memoryKeys = Object.entries(MEMORY_KEYS as Record<string, string>).map(([key, label]) => ({ key, label }));
  if (!driver) {
    return { memoryKeys, memory: [], mastery: [], misconceptions: [], reviews: [], reviewLoad: { total: 0, due: 0, next7Days: 0 }, recommendations: [], tasks: [], fireCounselResults: [], allowance: null };
  }
  const db = driver.pool;
  const [memory, mastery, misconceptions, reviews, load, recommendations, tasks, results, allowance] = await Promise.all([
    listLearnerMemory(db, uid), listMastery(db, uid, { limit: 30 }), listMisconceptions(db, uid, { status: 'active', limit: 10 } as any),
    dueReviews(db, uid, { limit: 20 }), reviewLoad(db, uid), buildRecommendations(db, uid),
    driver.sql`SELECT id, title, due_on::text AS due_on, done_at FROM student_workspace.study_tasks
      WHERE user_id = ${uid} ORDER BY (done_at IS NOT NULL), due_on NULLS LAST, created_at DESC LIMIT 300`,
    driver.sql`SELECT r.session_id, r.score, r.total_marks, r.status, r.marked_at, s.submitted_at, e.title, e.course_name
      FROM exam_results r JOIN exam_sessions s ON s.id = r.session_id JOIN exams e ON e.id = r.exam_id
      WHERE r.student_uid = ${uid} AND r.expires_at > NOW()
      ORDER BY COALESCE(s.submitted_at, r.marked_at) DESC NULLS LAST LIMIT 50`,
    getAllowance(db, uid, { env, isAdmin } as any),
  ]);
  return {
    memoryKeys,
    memory: memory.filter((m: any) => !m.expired).map((m: any) => ({ key: m.key, label: m.label, value: m.value })),
    mastery: mastery.map((m: any) => ({ topic: m.topic, course: m.course_name, score: m.score, samples: m.sample_count, level: m.level_label })),
    misconceptions: misconceptions.map((m: any) => ({ id: m.id, topic: m.topic, description: m.description, correction: m.correction ?? '' })),
    reviews: reviews.map((r: any) => ({ id: r.id, topic: r.topic, prompt: r.prompt || `Recall the key rules and authorities for ${r.topic}.`, answer: r.answer, overdueDays: r.overdue_days })),
    reviewLoad: { total: Number(load.total), due: Number(load.due), next7Days: Number(load.next_7_days) },
    recommendations: recommendations.filter((r: any) => r.status === 'open').map((r: any) => ({ id: r.id, title: r.title, reason: r.reason, topic: r.topic })),
    tasks: tasks.map(toTask),
    fireCounselResults: results.map((r) => ({
      id: String(r.session_id), title: String(r.title), course: String(r.course_name ?? ''), status: String(r.status),
      score: r.score == null ? null : Number(r.score), totalMarks: Number(r.total_marks) || 0,
      date: r.submitted_at || r.marked_at ? new Date(r.submitted_at ?? r.marked_at).toISOString() : null,
    })),
    allowance: {
      premium: allowance.premium, paused: allowance.paused,
      features: Object.entries(allowance.features as Record<string, any>)
        .filter(([key]) => key === 'chat' || key === 'questions')
        .map(([key, f]) => ({ key, label: f.label, limit: f.limit, used: f.used })),
    },
  };
}

export async function rememberFact(driver: DatabaseDriver, uid: string, key: string, value: string): Promise<boolean> {
  const clean = cleanMemoryValue(value);
  if (!(key in MEMORY_KEYS) || !clean || looksLikeInstruction(clean)) return false;
  return (await saveLearnerMemories(driver.pool, uid, [{ key, value: clean, confidence: 1, source: 'profile' }] as any)) === 1;
}

/** Facts the student states in a tutor question ("I am in 300 level"), as Fire Counsel's chat does. */
export async function rememberFromMessage(driver: DatabaseDriver | null, uid: string, text: string): Promise<string[]> {
  const facts = driver ? extractMemories(text) : [];
  if (!driver || !facts.length) return [];
  try {
    await saveLearnerMemories(driver.pool, uid, facts as any);
    return facts.map((f: any) => `${(MEMORY_KEYS as Record<string, string>)[f.key]}: ${f.value}`);
  } catch (error) {
    console.error('Learner memory was not saved:', error instanceof Error ? error.message : error);
    return [];
  }
}

export const forgetFact = (driver: DatabaseDriver, uid: string, key: string) => forgetLearnerMemory(driver.pool, uid, key as any);

export const setRecommendation = (driver: DatabaseDriver, uid: string, id: string, status: 'done' | 'dismissed') =>
  completeRecommendation(driver.pool, uid, id, status);

export async function rateReview(driver: DatabaseDriver, uid: string, id: string, rating: ReviewRating): Promise<boolean> {
  return Boolean(await completeReview(driver.pool, uid, id, rating));
}

export const addCard = (driver: DatabaseDriver, uid: string, front: string, back: string) =>
  createReviewItem(driver.pool, uid, { topic: front, prompt: front, answer: back } as any);

export async function addTask(driver: DatabaseDriver, uid: string, id: string, title: string, dueOn: string | null, done = false): Promise<void> {
  await driver.sql`
    INSERT INTO student_workspace.study_tasks (id, user_id, title, due_on, done_at)
    VALUES (${id}, ${uid}, ${title}, ${dueOn}::date, ${done ? new Date().toISOString() : null}::timestamptz) ON CONFLICT (id) DO NOTHING
  `;
}

export async function setTaskDone(driver: DatabaseDriver, uid: string, id: string, done: boolean): Promise<boolean> {
  const rows = await driver.sql`
    UPDATE student_workspace.study_tasks SET done_at = CASE WHEN ${done}::boolean THEN now() END
    WHERE id = ${id} AND user_id = ${uid} RETURNING id
  `;
  return rows.length > 0;
}

export async function removeTask(driver: DatabaseDriver, uid: string, id: string): Promise<boolean> {
  return (await driver.sql`DELETE FROM student_workspace.study_tasks WHERE id = ${id} AND user_id = ${uid} RETURNING id`).length > 0;
}
