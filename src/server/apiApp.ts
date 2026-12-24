import { Hono } from 'hono';
import { z } from 'zod';
import type { DatabaseDriver } from './database.ts';
import { FireCounselRepository } from './db.ts';
import { ACADEMIC_LEVELS, signInFireCounselAccount } from './fireCounselAccount.ts';
import { FIREBASE_PROJECT_ID, SignInError, verifyFirebaseIdToken } from './firebaseToken.ts';
import { SESSION_SECRET_MIN_LENGTH, signInReadiness } from './env.ts';
import {
  addCard, addTask, forgetFact, rateReview, recordMarkedExam, rememberFact, rememberFromMessage, removeTask,
  setRecommendation, setTaskDone, studentBrief, studyOverview, withAiAllowance,
} from './studyIntelligence.ts';
import {
  canReadPdfScripts,
  computeSourceCoverage,
  generateGroundedExam,
  getProviderAvailability,
  gradeQuestionWithRubric,
  runGroupScopedAiAssistant,
  runStudyTutor,
  testAiRouterConnection,
  transcribeHandwrittenScript,
  type AIRouterEnv,
} from './aiRouter.ts';
import { notifyUser, type NotificationEnv } from './notifications.ts';
import { registerSocialRoutes } from './socialRoutes.ts';
import {
  generateId,
  getSigningSecret,
  sanitizeUntrustedText,
  signSessionToken,
  verifySessionToken,
} from './security.ts';
import type {
  ExamAttempt,
  ExamQuestion,
  ExamRecord,
  KnowledgeSource,
  NotificationRecord,
  PublishedWorkspaceConfig,
  QuestionGradingResult,
  ReadingGroupMessage,
  SourceSelectionInput,
  SourceType,
} from '../shared/types.ts';

export interface AppEnv extends AIRouterEnv, NotificationEnv {
  DATABASE_URL?: string;
  /** Fire Counsel accepts the AI key under either name; see resolveAppEnv. */
  VICTORIOUS_API_KEY?: string;
  /** Opened by server.ts or worker/index.ts from DATABASE_URL. */
  DB?: DatabaseDriver | null;
  /** NEW, separate Neon database for Fire Counsel Social (owner correction:
   *  Social does NOT reuse the shared DATABASE_URL above). */
  SOCIAL_DATABASE_URL?: string;
  /** Opened by server.ts or worker/index.ts from SOCIAL_DATABASE_URL. */
  SOCIAL_DB?: DatabaseDriver | null;
  SESSION_SECRET?: string;
  AI_TIMEZONE?: string;
  APP_URL?: string;
  /** Local preview only; ignored whenever a database is set. */
  ALLOW_SAMPLE_SIGN_IN?: string;
}

export interface RealtimeHooks {
  broadcastGroupMessage?: (groupId: string, message: ReadingGroupMessage) => void;
  pushUserNotification?: (userId: string, notification: NotificationRecord) => void;
  realtimeMode?: 'websocket' | 'polling';
}

// Lightweight per-isolate rate limiter
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const cur = rateBuckets.get(key);
  if (!cur || cur.resetAt < now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (cur.count >= maxRequests) return false;
  cur.count += 1;
  return true;
}

export function createApiApp(getEnv: (c: any) => AppEnv, realtime: RealtimeHooks = {}) {
  const app = new Hono();

  const getRepo = (c: any) => new FireCounselRepository(getEnv(c).DB);
  const SESSION_MS = 60 * 60_000;
  const sampleSignIn = (env: AppEnv) => !env.DATABASE_URL && !env.DB && env.ALLOW_SAMPLE_SIGN_IN === 'true';

  // Known problems carry a status and a message a student can act on. Anything
  // else is logged here and never shown.
  app.onError((err, c) => {
    const status = Number((err as { status?: number }).status);
    if (status >= 400 && status < 600) return c.json({ error: err.message }, status as 400);
    console.error('Request failed:', c.req.method, new URL(c.req.url).pathname, err);
    return c.json({ error: 'Something went wrong on our side. Try again in a moment.' }, 500);
  });

  async function requireAuth(c: any): Promise<{ userId: string; role: string } | null> {
    const authHeader = c.req.header('Authorization') ?? '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) return null;
    const secret = getSigningSecret(getEnv(c).SESSION_SECRET);
    return verifySessionToken(token, secret);
  }

  async function requireAdmin(c: any): Promise<{ userId: string; role: 'admin' } | null> {
    const auth = await requireAuth(c);
    if (!auth || auth.role !== 'admin') return null;
    return { userId: auth.userId, role: 'admin' };
  }

  // ---- FIRE COUNSEL SOCIAL (on its own new Neon database) ----
  registerSocialRoutes(app, {
    getEnv,
    requireAuth,
    getWorkspaceUser: (c, id) => getRepo(c).findUserById(id),
    isSampleMode: (env) => sampleSignIn(env),
  });

  /** Limits and entitlement keep their own status; engine problems are a 502. */
  function aiFailure(c: any, err: unknown, fallback: string) {
    const status = Number((err as { status?: number })?.status);
    if (status >= 400 && status < 600) return c.json({ error: (err as Error).message }, status);
    console.error('AI request failed:', err);
    return c.json({ error: err instanceof z.ZodError || !(err instanceof Error) ? fallback : err.message }, 502);
  }

  // ---- HEALTH & PUBLIC WORKSPACE CONFIG ----
  app.get('/api/health', async (c) => {
    const env = getEnv(c);
    const repo = getRepo(c);
    const avail = getProviderAvailability(env);
    const readiness = signInReadiness(env);
    return c.json({
      ok: true,
      databaseMode: repo.mode,
      // Fire Counsel Social runs on its OWN new Neon database (SOCIAL_*) — never
      // the shared DATABASE_URL above. `preview_local` means the seeded
      // pseudo-world in memory; set SOCIAL_DATABASE_URL to persist for real.
      social: {
        mode: env.SOCIAL_DB ? 'neon_new' : 'preview_local',
        configured: Boolean(env.SOCIAL_DB),
      },
      // Enough to tell a broken deployment from a signed-out student: both
      // values must be true before Google sign-in can open a workspace.
      signIn: readiness,
      // Names the Firebase project the ID tokens are checked against.
      firebaseProjectId: FIREBASE_PROJECT_ID,
      sampleSignIn: sampleSignIn(env),
      intelligenceReady: avail.firecounsel || avail.gemini || avail.openaiCompatible || avail.cloudflareWorkersAi,
      providers: {
        // Student-facing endpoints never reveal active vendor routing or API keys
        gemini: false,
        openaiCompatible: false,
        cloudflareWorkersAi: false,
      },
      emailConfigured: Boolean(env.RESEND_API_KEY && env.RESEND_API_KEY.trim()),
      realtimeMode: realtime.realtimeMode ?? 'polling',
      serverTime: new Date().toISOString(),
    });
  });

  app.get('/api/workspace-config', async (c) => {
    const config = await getRepo(c).getPublicWorkspaceConfig();
    return c.json(config);
  });

  // ---- AUTHENTICATION ----
  // Google sign-in with the student's Fire Counsel account.
  app.post('/api/auth/firebase', async (c) => {
    const env = getEnv(c);
    if (!env.DB) {
      console.error('DATABASE_URL is not set on this deployment, so the shared Fire Counsel data cannot be read.');
      throw new SignInError(503, 'The Fire Counsel database is not connected yet.');
    }
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
      // The owner reads this in `wrangler tail`; the student sees only the
      // sentence below, which tells them there is nothing to retry.
      console.error(`SESSION_SECRET is missing or shorter than ${SESSION_SECRET_MIN_LENGTH} characters on this deployment.`);
      throw new SignInError(503, 'The workspace is not finished being set up. Tell the Fire Counsel administrator.');
    }
    const body = await c.req.json<Record<string, any>>().catch(() => ({} as Record<string, any>));
    const identity = await verifyFirebaseIdToken(String(body.idToken ?? ''));
    const user = await signInFireCounselAccount(env.DB, identity);
    const token = await signSessionToken({ userId: user.id, role: user.role, exp: Date.now() + SESSION_MS }, env.SESSION_SECRET);
    return c.json({ token, user });
  });

  // Sample data for local work. Refused whenever a database is configured.
  app.post('/api/auth/sample', async (c) => {
    const env = getEnv(c);
    if (!sampleSignIn(env)) return c.json({ error: 'Not found' }, 404);
    const user = await getRepo(c).findUserById('user-hillary');
    const token = await signSessionToken({ userId: user!.id, role: user!.role, exp: Date.now() + SESSION_MS }, getSigningSecret(env.SESSION_SECRET));
    return c.json({ token, user });
  });

  app.get('/api/auth/me', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const user = await getRepo(c).findUserById(auth.userId);
    if (!user) return c.json({ error: 'User not found' }, 404);
    return c.json({ user });
  });

  app.patch('/api/auth/me', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const body = await c.req.json<Record<string, any>>().catch(() => ({} as Record<string, any>));
    const updated = await getRepo(c).updateUserProfile(auth.userId, {
      fullName: typeof body.fullName === 'string' ? sanitizeUntrustedText(body.fullName, 100) : undefined,
      academicLevel: ACADEMIC_LEVELS.includes(body.academicLevel) ? body.academicLevel : undefined,
    });
    return c.json({ user: updated });
  });

  app.get('/api/students', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const students = await getRepo(c).listStudents(auth.userId);
    return c.json({ students });
  });

  // ---- KNOWLEDGE SOURCES & LIBRARY ----
  app.get('/api/subjects', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const subjects = await getRepo(c).listSubjects(auth.userId);
    return c.json({ subjects });
  });

  app.get('/api/student-workspace/exam-sources', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const subjectId = c.req.query('subjectId') || undefined;
    const type = (c.req.query('type') || undefined) as SourceType | undefined;
    const q = c.req.query('q') || undefined;
    const sources = await getRepo(c).listAccessibleSources(auth.userId, { subjectId, type, q });
    return c.json({ sources });
  });

  app.get('/api/student-workspace/exam-sources/search', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const q = c.req.query('q') || '';
    const sources = await getRepo(c).listAccessibleSources(auth.userId, { q });
    return c.json({ sources });
  });

  app.get('/api/student-workspace/exam-sources/:id', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const source = await getRepo(c).getAccessibleSourceById(auth.userId, c.req.param('id'));
    if (!source) return c.json({ error: 'Source not found or access denied' }, 404);
    return c.json({ source });
  });

  app.post('/api/student-workspace/exam-sources/coverage', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const body = await c.req.json<Record<string, any>>().catch(() => ({} as Record<string, any>));
    const selections = (body.selections ?? []) as SourceSelectionInput[];
    const accessible = await getRepo(c).listAccessibleSources(auth.userId);
    const preview = computeSourceCoverage(selections, accessible);
    return c.json({ preview });
  });

  app.post('/api/student-workspace/sources', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const schema = z.object({
      subjectId: z.string().min(1),
      sourceType: z.enum(['topic', 'subtopic', 'case', 'statute_section', 'chapter', 'document']).default('document'),
      title: z.string().min(3).max(240),
      citation: z.string().max(160).optional(),
      jurisdiction: z.string().max(100).default('Nigeria'),
      contentFull: z.string().min(30).max(60000),
      keywords: z.array(z.string()).default([]),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Invalid source payload', issues: parsed.error.issues }, 400);

    const created = await getRepo(c).createPersonalSource(auth.userId, {
      ...parsed.data,
      title: sanitizeUntrustedText(parsed.data.title, 240),
      contentFull: sanitizeUntrustedText(parsed.data.contentFull, 60000),
    });
    return c.json({ source: created }, 201);
  });

  // ---- DIRECT SHARING ----
  app.get('/api/shared-materials', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const shares = await getRepo(c).listDirectShares(auth.userId);
    return c.json(shares);
  });

  app.post('/api/shared-materials', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const schema = z.object({
      sourceId: z.string().min(1),
      recipientUserId: z.string().min(1),
      permission: z.enum(['read', 'examine']).default('read'),
      note: z.string().max(400).optional(),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Invalid share payload' }, 400);

    const repo = getRepo(c);
    const env = getEnv(c);
    const item = await repo.shareDirectMaterial(auth.userId, parsed.data);
    await notifyUser(
      repo,
      env,
      {
        userId: parsed.data.recipientUserId,
        type: 'material_shared',
        title: `${item.ownerName} shared a study material with you`,
        body: `"${item.title}" is now available in Shared with Me.`,
        targetType: 'shared_material',
        targetId: item.id,
        idempotencyKey: `share_${item.id}`,
        sendEmailIfEnabled: true,
      },
      realtime.pushUserNotification
    );
    return c.json({ share: item }, 201);
  });

  app.delete('/api/shared-materials/:shareId', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const ok = await getRepo(c).revokeDirectShare(auth.userId, c.req.param('shareId'));
    if (!ok) return c.json({ error: 'Share record not found' }, 404);
    return c.json({ revoked: true });
  });

  // ---- EXAMINATIONS ----
  app.get('/api/exams', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const exams = await getRepo(c).listExamsForUser(auth.userId);
    return c.json({ exams });
  });

  app.post('/api/exams', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const schema = z.object({
      title: z.string().min(3).max(200),
      subjectId: z.string().optional(),
      customCourseName: z.string().max(120).optional(),
      customCourseCode: z.string().max(24).optional(),
      customTopics: z.string().max(1000).optional(),
      customAuthorities: z.string().max(4000).optional(),
      customStudyNotes: z.string().max(40000).optional(),
      academicLevel: z.string().default('200 Level'),
      jurisdiction: z.string().default('Nigeria'),
      description: z.string().default(''),
      instructions: z.string().default('Answer clearly, citing relevant authorities and statutory provisions.'),
      durationMinutes: z.number().int().min(5).max(360).default(60),
      totalMarks: z.number().min(10).max(500).default(100),
      passMark: z.number().min(1).max(500).default(50),
      difficulty: z.enum(['introductory', 'intermediate', 'advanced', 'mixed']).default('mixed'),
      questionFormats: z.array(z.string()).min(1).default(['problem', 'essay']),
      markingMode: z.enum(['database', 'user_rubric', 'combined', 'ai_drafted']).default('database'),
      customRubricText: z.string().nullable().optional(),
      customRubricFilename: z.string().nullable().optional(),
      aiProviderPreference: z.enum(['auto', 'gemini', 'openai', 'cloudflare']).default('auto'),
      allowHints: z.boolean().default(false),
      randomizeQuestions: z.boolean().default(false),
      freeNavigation: z.boolean().default(true),
      scheduledStart: z.string().nullable().optional(),
      availabilityEnd: z.string().nullable().optional(),
      selections: z.array(
        z.object({
          sourceId: z.string(),
          sourceType: z.enum(['topic', 'subtopic', 'case', 'statute_section', 'chapter', 'document']),
          label: z.string(),
          assessmentFocus: z.string().optional(),
        })
      ).default([]),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Invalid exam settings', issues: parsed.error.issues }, 400);

    const customTopics = parsed.data.customTopics ? sanitizeUntrustedText(parsed.data.customTopics, 1000) : '';
    const customAuthorities = parsed.data.customAuthorities ? sanitizeUntrustedText(parsed.data.customAuthorities, 4000) : '';
    const customStudyNotes = parsed.data.customStudyNotes ? sanitizeUntrustedText(parsed.data.customStudyNotes, 40000) : '';
    const customCourseName = parsed.data.customCourseName ? sanitizeUntrustedText(parsed.data.customCourseName, 120) : '';
    const customCourseCode = parsed.data.customCourseCode ? sanitizeUntrustedText(parsed.data.customCourseCode, 24) : '';

    if (parsed.data.selections.length === 0 && !customTopics && customStudyNotes.length < 10) {
      return c.json({ error: 'Provide at least one database source, custom topic name, or study scope note.' }, 400);
    }

    const repo = getRepo(c);
    const existingSubjects = await repo.listSubjects(auth.userId);

    let resolvedSubjectId = parsed.data.subjectId?.trim() || existingSubjects[0]?.id || 'contract-law';
    let resolvedCourseName = existingSubjects.find((s) => s.id === resolvedSubjectId)?.name ?? 'Law';

    if (customCourseName.length >= 2) {
      const matched = existingSubjects.find((s) => s.name.toLowerCase() === customCourseName.toLowerCase());
      if (matched) {
        resolvedSubjectId = matched.id;
        resolvedCourseName = matched.name;
      } else {
        const slug = customCourseName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'custom';
        resolvedSubjectId = `custom-${slug}`;
        const code = customCourseCode || customCourseName.slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'CUSTOM';
        const ensured = await repo.ensureSubjectExists({
          id: resolvedSubjectId,
          code,
          name: customCourseName,
          jurisdiction: sanitizeUntrustedText(parsed.data.jurisdiction, 80) || 'Nigeria',
          description: `Student-defined examination course: ${customCourseName}`,
        });
        resolvedSubjectId = ensured.id;
        resolvedCourseName = ensured.name;
      }
    } else if (!existingSubjects.some((s) => s.id === resolvedSubjectId)) {
      await repo.ensureSubjectExists({
        id: resolvedSubjectId,
        code: resolvedSubjectId.slice(0, 8).toUpperCase(),
        name: resolvedSubjectId,
        jurisdiction: sanitizeUntrustedText(parsed.data.jurisdiction, 80) || 'Nigeria',
      });
    }

    const examSelections: SourceSelectionInput[] = [...parsed.data.selections];
    // Verify user can access every selected source
    for (const sel of examSelections) {
      const src = await repo.getAccessibleSourceById(auth.userId, sel.sourceId);
      if (!src) return c.json({ error: `Source "${sel.label}" is not accessible` }, 403);
    }

    // Create grounded syllabus source if user wrote custom topics / authorities / notes
    if (customTopics || customAuthorities || customStudyNotes) {
      const topicHeading = customTopics || `${resolvedCourseName} Custom Syllabus Scope`;
      const parts = [
        `Course / Subject: ${resolvedCourseName}`,
        `Academic Level: ${sanitizeUntrustedText(parsed.data.academicLevel, 60)}`,
        `Jurisdiction: ${sanitizeUntrustedText(parsed.data.jurisdiction, 80)}`,
        customTopics ? `Topics to Examine: ${customTopics}` : '',
        customAuthorities ? `Authorities, Cases & Statutes Specified by Candidate:\n${customAuthorities}` : '',
        customStudyNotes ? `Candidate Syllabus Notes & Assessment Scope:\n${customStudyNotes}` : '',
        !customStudyNotes && customTopics
          ? `Assessment Mandate: Examine the candidate thoroughly on "${topicHeading}" within ${resolvedCourseName} (${parsed.data.jurisdiction}), testing legal principles, ratio decidendi, statutory provisions, and practical problem-solving.`
          : '',
      ].filter(Boolean);

      const keywords = [
        ...topicHeading.split(/[,;]+/).map((k) => k.trim()).filter(Boolean),
        resolvedCourseName,
      ].slice(0, 10);

      const customSrc = await repo.createPersonalSource(auth.userId, {
        subjectId: resolvedSubjectId,
        sourceType: 'topic',
        title: topicHeading.slice(0, 200),
        citation: customAuthorities ? customAuthorities.slice(0, 140) : 'Custom Examination Topic',
        jurisdiction: sanitizeUntrustedText(parsed.data.jurisdiction, 80) || 'Nigeria',
        contentFull: parts.join('\n\n'),
        keywords,
      });

      examSelections.unshift({
        sourceId: customSrc.id,
        sourceType: 'topic',
        label: customSrc.title,
      });
    }

    const nowIso = new Date().toISOString();
    const exam: ExamRecord = {
      id: generateId('exam'),
      ownerId: auth.userId,
      title: sanitizeUntrustedText(parsed.data.title, 200),
      subjectId: resolvedSubjectId,
      subjectName: resolvedCourseName,
      academicLevel: sanitizeUntrustedText(parsed.data.academicLevel, 60),
      jurisdiction: sanitizeUntrustedText(parsed.data.jurisdiction, 80),
      description: sanitizeUntrustedText(parsed.data.description, 1000),
      instructions: sanitizeUntrustedText(parsed.data.instructions, 2000),
      status: 'draft',
      durationMinutes: parsed.data.durationMinutes,
      totalMarks: parsed.data.totalMarks,
      passMark: parsed.data.passMark,
      difficulty: parsed.data.difficulty,
      questionFormats: parsed.data.questionFormats,
      markingMode: parsed.data.markingMode,
      customRubricText: parsed.data.customRubricText ? sanitizeUntrustedText(parsed.data.customRubricText, 12000) : null,
      customRubricFilename: parsed.data.customRubricFilename ?? null,
      aiProviderPreference: parsed.data.aiProviderPreference,
      allowHints: parsed.data.allowHints,
      randomizeQuestions: parsed.data.randomizeQuestions,
      freeNavigation: parsed.data.freeNavigation,
      scheduledStart: parsed.data.scheduledStart ?? null,
      availabilityEnd: parsed.data.availabilityEnd ?? null,
      selections: examSelections,
      questions: [],
      coverageWarnings: [],
      latestAttempt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const created = await repo.createExam(auth.userId, exam);
    await repo.logAudit(auth.userId, 'exam.created', 'exam', created.id);
    return c.json({ exam: created }, 201);
  });

  app.get('/api/exams/:examId', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const exam = await getRepo(c).getExamById(c.req.param('examId'), auth.userId);
    if (!exam) return c.json({ error: 'Examination not found' }, 404);
    return c.json({ exam });
  });

  app.post('/api/exams/:examId/generate', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    if (!checkRateLimit(`gen:${auth.userId}`, 15, 60_000)) {
      return c.json({ error: 'Rate limit exceeded for AI exam generation. Please wait a minute.' }, 429);
    }

    const env = getEnv(c);
    const repo = getRepo(c);
    const exam = await repo.getExamById(c.req.param('examId'), auth.userId);
    if (!exam) return c.json({ error: 'Examination not found' }, 404);

    const body = await c.req.json<Record<string, any>>().catch(() => ({} as Record<string, any>));
    const questionCount = Math.min(12, Math.max(1, Number(body.questionCount ?? 3)));
    const assessmentFocus = typeof body.assessmentFocus === 'string' ? body.assessmentFocus : undefined;

    const topic = [exam.title, ...exam.selections.map((s) => s.label), assessmentFocus ?? ''].join(' ');
    const retrieved = await repo.getSourcesForAi(auth.userId, exam.selections.map((s) => s.sourceId), topic);

    if (retrieved.length === 0) {
      return c.json({
        error: 'Insufficient source material',
        message: 'Select another source or upload your own study material.',
      }, 422);
    }

    try {
      const aiConfig = await repo.getPublishedAiSetup();
      const studentBackground = await studentBrief(env.DB ?? null, auth.userId, exam.subjectName ?? '', exam.selections[0]?.label ?? exam.title);
      const generated = await withAiAllowance(env.DB ?? null, auth.userId, auth.role === 'admin', 'questions', env, () =>
        generateGroundedExam(env, { exam, questionCount, sources: retrieved, assessmentFocus, studentBackground, aiConfig })
      );
      const updated = await repo.saveExamQuestionsAndRubrics(exam.id, auth.userId, generated.questions, 'awaiting_approval');
      if (updated) {
        updated.coverageWarnings = generated.coverageWarnings;
      }
      return c.json({
        status: 'awaiting_approval',
        exam: updated,
      });
    } catch (err) {
      return aiFailure(c, err, 'The examination paper could not be prepared. Try again.');
    }
  });

  app.put('/api/exams/:examId/paper', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    if (!body || !Array.isArray(body.questions)) return c.json({ error: 'Invalid questions payload' }, 400);

    const repo = getRepo(c);
    const exam = await repo.getExamById(c.req.param('examId'), auth.userId);
    if (!exam) return c.json({ error: 'Examination not found' }, 404);

    if (typeof body.title === 'string' && body.title.trim()) {
      await repo.updateExamMeta(exam.id, auth.userId, { title: sanitizeUntrustedText(body.title, 200) });
    }

    const questions: ExamQuestion[] = body.questions.map((q: ExamQuestion, idx: number) => ({
      ...q,
      examId: exam.id,
      questionOrder: idx + 1,
      rubric: q.rubric
        ? { ...q.rubric, examId: exam.id, questionId: q.id, status: 'approved' }
        : undefined,
    }));

    const nextStatus = body.publishImmediate ? 'open' : body.scheduledStart ? 'scheduled' : 'awaiting_approval';
    if (body.scheduledStart) {
      await repo.updateExamMeta(exam.id, auth.userId, {
        scheduledStart: body.scheduledStart,
        availabilityEnd: body.availabilityEnd ?? null,
      });
    }

    const updated = await repo.saveExamQuestionsAndRubrics(exam.id, auth.userId, questions, nextStatus);
    if (body.publishImmediate || body.scheduledStart) {
      await repo.freezeExamSnapshot(exam.id, auth.userId);
      await notifyUser(
        repo,
        getEnv(c),
        {
          userId: auth.userId,
          type: 'exam_scheduled',
          title: body.publishImmediate ? `Examination open: ${exam.title}` : `Examination scheduled: ${exam.title}`,
          body: body.publishImmediate
            ? 'Your examination paper and marking rubric are locked and ready to start.'
            : `Scheduled to open at ${new Date(body.scheduledStart).toLocaleString()}.`,
          targetType: 'exam',
          targetId: exam.id,
          idempotencyKey: `exam_pub_${exam.id}_${nextStatus}`,
          sendEmailIfEnabled: true,
        },
        realtime.pushUserNotification
      );
    }
    return c.json({ exam: updated });
  });

  app.post('/api/exams/:examId/schedule', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const body = await c.req.json<Record<string, any>>().catch(() => ({} as Record<string, any>));
    const repo = getRepo(c);
    const updated = await repo.updateExamMeta(c.req.param('examId'), auth.userId, {
      status: body.openImmediately ? 'open' : 'scheduled',
      scheduledStart: body.scheduledStart ?? new Date().toISOString(),
      availabilityEnd: body.availabilityEnd ?? null,
    });
    if (!updated) return c.json({ error: 'Examination not found' }, 404);
    await repo.freezeExamSnapshot(updated.id, auth.userId);
    return c.json({ exam: updated });
  });

  // ---- EXAM ATTEMPTS, AUTOSAVE & MARKING ----
  app.get('/api/exam-attempts', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const attempts = await getRepo(c).listAttemptsForUser(auth.userId);
    return c.json({ attempts });
  });

  app.post('/api/exams/:examId/attempts', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    try {
      const attempt = await getRepo(c).createOrResumeAttempt(c.req.param('examId'), auth.userId);
      return c.json({ attempt }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Unable to start attempt' }, 400);
    }
  });

  app.get('/api/exam-attempts/:attemptId', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const attempt = await getRepo(c).getAttemptById(c.req.param('attemptId'), auth.userId);
    if (!attempt) return c.json({ error: 'Attempt not found' }, 404);
    return c.json({ attempt });
  });

  app.put('/api/exam-attempts/:attemptId/answers/:questionId', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const body = await c.req.json<Record<string, any>>().catch(() => ({} as Record<string, any>));
    try {
      const answer = await getRepo(c).upsertAnswer(c.req.param('attemptId'), auth.userId, c.req.param('questionId'), {
        answerText: sanitizeUntrustedText(String(body.answerText ?? ''), 25000),
        flaggedForReview: Boolean(body.flaggedForReview),
        revision: Number(body.revision ?? 1),
      });
      return c.json({ answer, serverTime: new Date().toISOString() });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Autosave failed' }, 400);
    }
  });

  app.post('/api/exam-attempts/:attemptId/files', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const schema = z.object({
      questionId: z.string().min(1),
      filename: z.string().min(1).max(160),
      mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']),
      sizeBytes: z.number().int().min(1).max(5_000_000),
      dataUrl: z.string().min(10).max(7_000_000),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Attach a photo (PNG, JPG or WEBP) of up to 5 MB.' }, 400);
    if (parsed.data.mimeType === 'application/pdf' && !canReadPdfScripts(getEnv(c), await getRepo(c).getPublishedAiSetup())) {
      return c.json({ error: 'PDF scripts cannot be read here. Take a clear photo of each page and upload the photos.' }, 400);
    }

    try {
      const file = await getRepo(c).addAnswerFile(c.req.param('attemptId'), auth.userId, {
        ...parsed.data,
        transcriptionText: null,
        transcriptionConfidence: null,
        lowConfidenceFlagged: false,
      });
      return c.json({ file }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'File upload failed' }, 400);
    }
  });

  async function transcribeAttemptFiles(env: AppEnv, repo: FireCounselRepository, attempt: ExamAttempt) {
    const aiConfig = await repo.getPublishedAiSetup();
    for (const f of attempt.files) {
      if (f.transcriptionText) continue;
      let ocr: Awaited<ReturnType<typeof transcribeHandwrittenScript>>;
      try {
        ocr = await transcribeHandwrittenScript(env, {
          mimeType: f.mimeType,
          base64Data: f.dataUrl.includes(',') ? f.dataUrl.split(',')[1] : f.dataUrl,
          filename: f.filename,
          aiConfig,
        });
      } catch (err) {
        // Never mark a page nobody could read: it would score as a wrong answer.
        console.error('Handwriting not read:', err);
        throw new Error(`"${f.filename}" could not be read, so marking stopped. Your script is saved. Choose Retry Marking in My Results.`);
      }
      await repo.updateFileTranscription(f.id, attempt.id, ocr.text, ocr.confidence, ocr.lowConfidenceFlagged);
      Object.assign(f, { transcriptionText: ocr.text, transcriptionConfidence: ocr.confidence, lowConfidenceFlagged: ocr.lowConfidenceFlagged });
    }
  }

  app.post('/api/exam-attempts/:attemptId/transcribe', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    if (!checkRateLimit(`ocr:${auth.userId}`, 6, 60_000)) return c.json({ error: 'Please wait a minute before trying again.' }, 429);
    const env = getEnv(c);
    const repo = getRepo(c);
    const attempt = await repo.getAttemptById(c.req.param('attemptId'), auth.userId);
    if (!attempt) return c.json({ error: 'Attempt not found' }, 404);
    try {
      await withAiAllowance(env.DB ?? null, auth.userId, auth.role === 'admin', 'extract', env, () => transcribeAttemptFiles(env, repo, attempt));
      return c.json({ files: attempt.files });
    } catch (err) {
      return aiFailure(c, err, 'The page could not be read. Try again.');
    }
  });

  async function executeGradingPipeline(env: AppEnv, repo: FireCounselRepository, attemptId: string, userId: string) {
    const attempt = await repo.getAttemptById(attemptId, userId);
    if (!attempt) throw new Error('Attempt not found');
    const exam = await repo.getExamById(attempt.examId, userId);
    if (!exam) throw new Error('Exam not found');

    const topic = [exam.title, ...exam.questions.map((q) => q.questionText)].join(' ');
    const sources = await repo.getSourcesForAi(userId, exam.selections.map((s) => s.sourceId), topic);
    const aiConfig = await repo.getPublishedAiSetup();

    // 1. Read any handwritten pages first
    await transcribeAttemptFiles(env, repo, attempt);

    // 2. Grade each question against its frozen rubric. Questions are marked side
    // by side, so a full paper takes about as long as its slowest question.
    const results: QuestionGradingResult[] = await Promise.all(
      exam.questions.map(async (q) => {
        const typedAns = attempt.answers.find((a) => a.questionId === q.id)?.answerText ?? '';
        const fileTranscripts = attempt.files
          .filter((f) => f.questionId === q.id && f.transcriptionText)
          .map((f) => `[Handwritten Script: ${f.filename}]\n${f.transcriptionText}`)
          .join('\n\n');
        const graded = await gradeQuestionWithRubric(env, {
          provider: exam.aiProviderPreference,
          question: q,
          studentAnswer: [typedAns, fileTranscripts].filter(Boolean).join('\n\n'),
          sources,
          customRubricText: exam.customRubricText,
          markingMode: exam.markingMode,
          aiConfig,
        });
        return { ...graded, attemptId };
      })
    );
    const totalAwarded = results.reduce((sum, r) => sum + r.awardedMarks, 0);
    const totalMax = exam.questions.reduce((sum, q) => sum + q.marks, 0);

    const percentage = totalMax > 0 ? Math.round((totalAwarded / totalMax) * 1000) / 10 : 0;
    const gradeLabel =
      percentage >= 70
        ? 'First Class / Distinction'
        : percentage >= 60
        ? 'Second Class Upper (Credit)'
        : percentage >= 50
        ? 'Second Class Lower (Pass)'
        : percentage >= 45
        ? 'Third Class'
        : 'Fail';
    const passed = totalAwarded >= exam.passMark || percentage >= 50;

    const updatedAttempt = await repo.saveGradingResults(attemptId, userId, {
      status: 'results_ready',
      totalAwardedMarks: Math.round(totalAwarded * 100) / 100,
      percentage,
      gradeLabel,
      passed,
      results,
    });

    if (updatedAttempt) await recordMarkedExam(env.DB ?? null, userId, exam, updatedAttempt);

    await notifyUser(
      repo,
      env,
      {
        userId,
        type: 'exam_results_ready',
        title: `Results ready: ${exam.title}`,
        body: `Your examination has been marked (${Math.round(totalAwarded)}/${totalMax} · ${percentage}%).`,
        targetType: 'exam_attempt',
        targetId: attemptId,
        idempotencyKey: `exam_results_ready_${attemptId}`,
        sendEmailIfEnabled: true,
      },
      realtime.pushUserNotification
    );

    return updatedAttempt;
  }

  const gradeWithinAllowance = (env: AppEnv, repo: FireCounselRepository, attemptId: string, auth: { userId: string; role: string }) =>
    withAiAllowance(env.DB ?? null, auth.userId, auth.role === 'admin', 'extract', env, () => executeGradingPipeline(env, repo, attemptId, auth.userId));

  app.post('/api/exam-attempts/:attemptId/submit', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const env = getEnv(c);
    const repo = getRepo(c);
    const attemptId = c.req.param('attemptId');

    const { attempt, newlySubmitted } = await repo.submitAttemptIdempotent(attemptId, auth.userId);
    if (!newlySubmitted && attempt.status === 'results_ready') {
      return c.json({ attempt, idempotentReplay: true });
    }

    if (newlySubmitted) {
      await notifyUser(
        repo,
        env,
        {
          userId: auth.userId,
          type: 'exam_submitted',
          title: `Examination submitted: ${attempt.examTitle ?? 'Assessment'}`,
          body: 'Your script has been frozen and queued for rubric-grounded marking.',
          targetType: 'exam_attempt',
          targetId: attemptId,
          idempotencyKey: `exam_sub_${attemptId}`,
        },
        realtime.pushUserNotification
      );
    }

    try {
      const graded = await gradeWithinAllowance(env, repo, attemptId, auth);
      return c.json({ attempt: graded });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Grading service error';
      const failed = await repo.saveGradingResults(attemptId, auth.userId, {
        status: 'grading_failed',
        totalAwardedMarks: 0,
        percentage: 0,
        gradeLabel: 'Pending Review',
        passed: false,
        results: [],
        error: errMsg,
      });
      return c.json({ attempt: failed, gradingError: errMsg }, 202);
    }
  });

  app.post('/api/exam-attempts/:attemptId/regrade', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    if (!checkRateLimit(`regrade:${auth.userId}`, 4, 60_000)) return c.json({ error: 'Please wait a minute before marking again.' }, 429);
    const env = getEnv(c);
    const repo = getRepo(c);
    const attempt = await repo.getAttemptById(c.req.param('attemptId'), auth.userId);
    if (!attempt) return c.json({ error: 'Attempt not found' }, 404);
    if (!attempt.submittedAt) return c.json({ error: 'Submit this examination before it can be marked.' }, 409);
    try {
      return c.json({ attempt: await gradeWithinAllowance(env, repo, attempt.id, auth) });
    } catch (err) {
      return aiFailure(c, err, 'Marking did not finish. Your script is saved. Try again.');
    }
  });

  // ---- STUDY COACH: Fire Counsel's memory, mastery, reviews, planner and tutor ----
  const requireStudent = async (c: any) => {
    const auth = await requireAuth(c);
    if (!auth) throw new SignInError(401, 'Authentication required');
    return auth;
  };
  /** Study data lives only in the shared database, so it needs one. */
  const studentDatabase = async (c: any) => {
    const auth = await requireStudent(c);
    const db = getEnv(c).DB;
    if (!db) throw new SignInError(503, 'This needs the Fire Counsel database, which is not connected on this server.');
    return { auth, db };
  };
  const readBody = async <T,>(c: any, schema: z.ZodType<T>, message: string): Promise<T> => {
    const parsed = schema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw new SignInError(400, message);
    return parsed.data;
  };
  const uuidParam = (c: any) => {
    const id = z.uuid().safeParse(c.req.param('id'));
    if (!id.success) throw new SignInError(404, 'Not found');
    return id.data;
  };
  const DateOnly = z.iso.date().nullable();
  const CardSchema = z.object({ front: z.string().trim().min(2).max(300), back: z.string().trim().min(1).max(8000) });

  app.get('/api/study', async (c) => {
    const auth = await requireStudent(c);
    const env = getEnv(c);
    return c.json(await studyOverview(env.DB ?? null, auth.userId, auth.role === 'admin', env));
  });

  app.put('/api/study/memory/:key', async (c) => {
    const { auth, db } = await studentDatabase(c);
    const { value } = await readBody(c, z.object({ value: z.string().trim().min(1).max(200) }), 'Write something short to remember.');
    if (!(await rememberFact(db, auth.userId, c.req.param('key'), value))) {
      return c.json({ error: 'That could not be saved. Write a plain fact about yourself or your studies.' }, 400);
    }
    return c.json({ ok: true });
  });

  app.delete('/api/study/memory/:key', async (c) => {
    const { auth, db } = await studentDatabase(c);
    await forgetFact(db, auth.userId, c.req.param('key'));
    return c.json({ ok: true });
  });

  app.post('/api/study/cards', async (c) => {
    const { auth, db } = await studentDatabase(c);
    const { front, back } = await readBody(c, CardSchema, 'Write both sides of the card.');
    await addCard(db, auth.userId, front, back);
    return c.json({ ok: true });
  });

  app.post('/api/study/reviews/:id', async (c) => {
    const { auth, db } = await studentDatabase(c);
    const { rating } = await readBody(c, z.object({ rating: z.enum(['again', 'hard', 'good', 'easy']) }), 'Choose how well you remembered it.');
    if (!(await rateReview(db, auth.userId, uuidParam(c), rating))) return c.json({ error: 'Card not found' }, 404);
    return c.json({ ok: true });
  });

  app.post('/api/study/recommendations/:id', async (c) => {
    const { auth, db } = await studentDatabase(c);
    const { status } = await readBody(c, z.object({ status: z.enum(['done', 'dismissed']) }), 'Choose done or dismissed.');
    await setRecommendation(db, auth.userId, uuidParam(c), status);
    return c.json({ ok: true });
  });

  app.post('/api/study/tasks', async (c) => {
    const { auth, db } = await studentDatabase(c);
    const { title, dueOn } = await readBody(c, z.object({ title: z.string().trim().min(1).max(300), dueOn: DateOnly }), 'Write the task and, if you want, a date.');
    await addTask(db, auth.userId, generateId('task'), title, dueOn);
    return c.json({ ok: true });
  });

  app.patch('/api/study/tasks/:id', async (c) => {
    const { auth, db } = await studentDatabase(c);
    const { done } = await readBody(c, z.object({ done: z.boolean() }), 'Invalid task update.');
    if (!(await setTaskDone(db, auth.userId, c.req.param('id'), done))) return c.json({ error: 'Task not found' }, 404);
    return c.json({ ok: true });
  });

  app.delete('/api/study/tasks/:id', async (c) => {
    const { auth, db } = await studentDatabase(c);
    if (!(await removeTask(db, auth.userId, c.req.param('id')))) return c.json({ error: 'Task not found' }, 404);
    return c.json({ ok: true });
  });

  // Flashcards and plans that the old workspace kept only in the browser.
  app.post('/api/study/import', async (c) => {
    const { auth, db } = await studentDatabase(c);
    if (!checkRateLimit(`import:${auth.userId}`, 60, 60_000)) return c.json({ error: 'Please wait a minute and try again.' }, 429);
    const items = await readBody(c, z.object({
      cards: z.array(CardSchema).max(50),
      tasks: z.array(z.object({ id: z.string().min(1).max(100), title: z.string().trim().min(1).max(300), dueOn: DateOnly, done: z.boolean() })).max(200),
    }), 'These items could not be read.');
    for (const card of items.cards) await addCard(db, auth.userId, card.front, card.back);
    // The old id is kept, so moving the same plan twice adds it once.
    for (const task of items.tasks) await addTask(db, auth.userId, `old-${auth.userId}-${task.id}`, task.title, task.dueOn, task.done);
    return c.json({ ok: true });
  });

  app.post('/api/study/tutor', async (c) => {
    const auth = await requireStudent(c);
    if (!checkRateLimit(`tutor:${auth.userId}`, 10, 60_000)) return c.json({ error: 'Please wait a minute before asking again.' }, 429);
    const env = getEnv(c);
    const repo = getRepo(c);
    const body = await readBody(c, z.object({
      question: z.string().trim().min(2).max(3000),
      sourceId: z.string().max(200).nullable(),
      history: z.array(z.object({ role: z.enum(['student', 'tutor']), text: z.string().max(12_000) })).max(8),
    }), 'Write your question, up to 3,000 characters.');
    const sources = body.sourceId ? await repo.getSourcesForAi(auth.userId, [body.sourceId], body.question) : [];
    if (body.sourceId && !sources.length) return c.json({ error: 'That library item is no longer available to you.' }, 404);
    try {
      const reply = await withAiAllowance(env.DB ?? null, auth.userId, auth.role === 'admin', 'chat', env, async () => {
        const [aiConfig, studentBackground] = await Promise.all([
          repo.getPublishedAiSetup(),
          studentBrief(env.DB ?? null, auth.userId, '', body.question),
        ]);
        return runStudyTutor(env, { ...body, sources, studentBackground, aiConfig });
      });
      const remembered = await rememberFromMessage(env.DB ?? null, auth.userId, body.question);
      return c.json({ reply, remembered });
    } catch (err) {
      return aiFailure(c, err, 'The tutor could not answer. Try again.');
    }
  });

  // ---- READING GROUPS ----
  app.get('/api/reading-groups', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const groups = await getRepo(c).listGroupsForUser(auth.userId);
    return c.json({ groups });
  });

  app.post('/api/reading-groups', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const schema = z.object({
      name: z.string().min(3).max(140),
      description: z.string().max(800).default(''),
      subjectId: z.string().optional(),
      topics: z.array(z.string()).default([]),
      institution: z.string().max(120).default(''),
      academicLevel: z.string().max(40).default('200 Level'),
      privacy: z.enum(['private', 'discoverable']).default('private'),
      joinPolicy: z.enum(['invitation_only', 'request', 'open']).default('invitation_only'),
      rules: z.string().max(1000).default('Keep discussions grounded in verified legal authorities.'),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Invalid reading group payload' }, 400);

    const group = await getRepo(c).createReadingGroup(auth.userId, {
      ...parsed.data,
      name: sanitizeUntrustedText(parsed.data.name, 140),
      description: sanitizeUntrustedText(parsed.data.description, 800),
      rules: sanitizeUntrustedText(parsed.data.rules, 1000),
    });
    return c.json({ group }, 201);
  });

  app.get('/api/reading-groups/:groupId', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const detail = await getRepo(c).getGroupDetail(c.req.param('groupId'), auth.userId);
    if (!detail) return c.json({ error: 'Reading group not found or membership required' }, 403);
    return c.json(detail);
  });

  app.post('/api/reading-groups/:groupId/join', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const groups = await repo.listGroupsForUser(auth.userId);
    const target = groups.find((g) => g.id === groupId);
    if (!target) return c.json({ error: 'Group not found' }, 404);
    if (target.joinPolicy !== 'open') {
      return c.json({ error: 'This group requires an invitation or join request approval' }, 403);
    }
    await repo.addGroupMember(groupId, auth.userId, 'member');
    return c.json({ joined: true });
  });

  app.post('/api/reading-groups/:groupId/join-requests', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const body = await c.req.json<Record<string, any>>().catch(() => ({} as Record<string, any>));
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const req = await repo.createJoinRequest(groupId, auth.userId, sanitizeUntrustedText(String(body.message ?? ''), 400));
    const groups = await repo.listGroupsForUser(auth.userId);
    const g = groups.find((x) => x.id === groupId);
    if (g) {
      await notifyUser(
        repo,
        getEnv(c),
        {
          userId: g.ownerId,
          type: 'group_join_request',
          title: `New join request for ${g.name}`,
          body: `${req.userName} requested to join your reading group.`,
          targetType: 'reading_group',
          targetId: groupId,
          idempotencyKey: `jreq_${req.id}`,
        },
        realtime.pushUserNotification
      );
    }
    return c.json({ joinRequest: req }, 201);
  });

  app.post('/api/reading-groups/:groupId/join-requests/:requestId', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me || !['owner', 'admin'].includes(me.role)) {
      return c.json({ error: 'Admin or owner permission required' }, 403);
    }
    const body = await c.req.json<Record<string, any>>().catch(() => ({} as Record<string, any>));
    const decision = body.decision === 'declined' ? 'declined' : 'approved';
    const targetUserId = await repo.reviewJoinRequest(groupId, c.req.param('requestId'), auth.userId, decision);
    if (!targetUserId) return c.json({ error: 'Join request not found' }, 404);
    if (decision === 'approved') {
      await notifyUser(
        repo,
        getEnv(c),
        {
          userId: targetUserId,
          type: 'group_join_approved',
          title: 'Reading group join request approved',
          body: 'You now have access to group discussions, chat, and shared materials.',
          targetType: 'reading_group',
          targetId: groupId,
          idempotencyKey: `jreq_acc_${c.req.param('requestId')}`,
          sendEmailIfEnabled: true,
        },
        realtime.pushUserNotification
      );
    }
    return c.json({ decision });
  });

  app.post('/api/reading-groups/:groupId/invitations', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me || !['owner', 'admin'].includes(me.role)) {
      return c.json({ error: 'Only group owners or admins can create invitations' }, 403);
    }
    const body = await c.req.json<Record<string, any>>().catch(() => ({} as Record<string, any>));
    const inv = await repo.createInvitation(groupId, auth.userId, {
      inviteeEmail: typeof body.inviteeEmail === 'string' && body.inviteeEmail.trim() ? body.inviteeEmail.trim() : undefined,
      maxUses: Number(body.maxUses ?? 10),
      expiresInDays: Number(body.expiresInDays ?? 7),
    });
    return c.json({ invitation: inv }, 201);
  });

  app.delete('/api/reading-groups/:groupId/invitations/:invitationId', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me || !['owner', 'admin'].includes(me.role)) {
      return c.json({ error: 'Permission denied' }, 403);
    }
    await repo.revokeInvitation(groupId, c.req.param('invitationId'));
    return c.json({ revoked: true });
  });

  app.post('/api/reading-groups/join-by-token', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const body = await c.req.json<Record<string, any>>().catch(() => ({} as Record<string, any>));
    const token = String(body.token ?? '').trim();
    if (!token) return c.json({ error: 'Invitation token is required' }, 400);
    const group = await getRepo(c).joinViaToken(token, auth.userId);
    if (!group) return c.json({ error: 'Invitation link is invalid, expired, or revoked' }, 404);
    return c.json({ group });
  });

  app.delete('/api/reading-groups/:groupId/members/:userId', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const targetId = c.req.param('userId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me || (!['owner', 'admin'].includes(me.role) && auth.userId !== targetId)) {
      return c.json({ error: 'Permission denied' }, 403);
    }
    await repo.removeGroupMember(groupId, targetId);
    await repo.logAudit(auth.userId, 'group.member_removed', 'reading_group', groupId, { targetId });
    return c.json({ removed: true });
  });

  app.post('/api/reading-groups/:groupId/messages', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    if (!checkRateLimit(`chat:${auth.userId}`, 30, 60_000)) {
      return c.json({ error: 'Message rate limit exceeded' }, 429);
    }
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me) return c.json({ error: 'Group membership required' }, 403);

    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const text = sanitizeUntrustedText(String(body?.body ?? ''), 4000);
    if (!text) return c.json({ error: 'Message cannot be empty' }, 400);

    let attachmentTitle: string | null = null;
    const attachmentSourceId = typeof body?.attachmentSourceId === 'string' && body.attachmentSourceId ? body.attachmentSourceId : null;
    if (attachmentSourceId) {
      const src = await repo.getAccessibleSourceById(auth.userId, attachmentSourceId);
      if (!src) return c.json({ error: 'Referenced source not accessible' }, 403);
      attachmentTitle = src.title;
    }

    const msg = await repo.addGroupMessage({
      groupId,
      senderId: auth.userId,
      senderName: me.fullName,
      senderRole: me.role,
      body: text,
      replyToId: typeof body?.replyToId === 'string' ? body.replyToId : null,
      attachmentSourceId,
      attachmentTitle,
      isAiAssistant: false,
    });

    if (realtime.broadcastGroupMessage) {
      realtime.broadcastGroupMessage(groupId, msg);
    }

    const detail = await repo.getGroupDetail(groupId, auth.userId);
    if (detail) {
      const env = getEnv(c);
      for (const m of detail.members) {
        if (m.userId !== auth.userId && !m.muted) {
          await notifyUser(
            repo,
            env,
            {
              userId: m.userId,
              type: 'group_message',
              title: `${me.fullName} in ${detail.group.name}`,
              body: text.slice(0, 140),
              targetType: 'reading_group',
              targetId: groupId,
              idempotencyKey: `gmsg_${msg.id}_${m.userId}`,
              sendEmailIfEnabled: false,
            },
            realtime.pushUserNotification
          );
        }
      }
    }

    return c.json({ message: msg }, 201);
  });

  app.post('/api/reading-groups/:groupId/ai-assistant', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const env = getEnv(c);
    if (!checkRateLimit(`groupai:${auth.userId}`, 10, 60_000)) return c.json({ error: 'Please wait a minute before asking again.' }, 429);
    const groupId = c.req.param('groupId');
    const detail = await repo.getGroupDetail(groupId, auth.userId);
    if (!detail) return c.json({ error: 'Group membership required' }, 403);

    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const schema = z.object({
      action: z.enum(['explain_passage', 'discussion_questions', 'revision_quiz', 'summarise_discussion']),
      prompt: z.string().min(2).max(1200),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Invalid AI request' }, 400);

    // Scoped strictly to group-shared materials (never private personal docs)
    const sharedSources: KnowledgeSource[] = [];
    for (const mat of detail.materials) {
      const s = await repo.getAccessibleSourceById(auth.userId, mat.sourceId);
      if (s) sharedSources.push(s);
    }

    try {
      const aiConfig = await repo.getPublishedAiSetup();
      const { reply } = await withAiAllowance(env.DB ?? null, auth.userId, auth.role === 'admin', 'chat', env, () => runGroupScopedAiAssistant(env, {
        action: parsed.data.action,
        prompt: parsed.data.prompt,
        sharedMaterials: sharedSources,
        recentMessages: detail.messages.slice(-12).map((m) => `${m.senderName}: ${m.body}`),
        aiConfig,
      }));

      const aiMsg = await repo.addGroupMessage({
        groupId,
        senderId: 'ai-group-assistant',
        senderName: 'Fire Counsel Study Assistant',
        body: reply,
        isAiAssistant: true,
      });

      if (realtime.broadcastGroupMessage) {
        realtime.broadcastGroupMessage(groupId, aiMsg);
      }

      return c.json({ message: aiMsg }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Group study synthesis failed' }, 502);
    }
  });

  // WhatsApp-style instant document share + message/post in one action
  app.post('/api/reading-groups/:groupId/share-document', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me) return c.json({ error: 'Group membership required' }, 403);

    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const existingSourceId = typeof body?.existingSourceId === 'string' && body.existingSourceId ? body.existingSourceId : null;
    const caption = sanitizeUntrustedText(String(body?.caption ?? ''), 2000);
    const createPost = Boolean(body?.createPost);

    let source: KnowledgeSource | null = null;
    if (existingSourceId) {
      source = await repo.getAccessibleSourceById(auth.userId, existingSourceId);
      if (!source) return c.json({ error: 'Selected material not accessible' }, 403);
    } else {
      const title = sanitizeUntrustedText(String(body?.title ?? ''), 240);
      const contentFull = sanitizeUntrustedText(String(body?.contentFull ?? ''), 60000);
      const subjectId = sanitizeUntrustedText(String(body?.subjectId ?? 'contract-law'), 80) || 'contract-law';
      if (!title || contentFull.length < 15) {
        return c.json({ error: 'Document title and content (at least 15 characters) are required' }, 400);
      }
      source = await repo.createPersonalSource(auth.userId, {
        subjectId,
        sourceType: 'document',
        title,
        jurisdiction: 'Nigeria',
        contentFull,
        keywords: ['group-shared', 'study-document'],
      });
    }

    const material = await repo.shareMaterialToGroup(groupId, auth.userId, source.id, caption || 'Shared in group chat');
    const messageBody = caption || `Shared document: ${source.title}`;
    const msg = await repo.addGroupMessage({
      groupId,
      senderId: auth.userId,
      senderName: me.fullName,
      senderRole: me.role,
      body: messageBody,
      attachmentSourceId: source.id,
      attachmentTitle: source.title,
      isAiAssistant: false,
    });

    if (realtime.broadcastGroupMessage) {
      realtime.broadcastGroupMessage(groupId, msg);
    }

    let post = null;
    if (createPost) {
      post = await repo.addGroupPost(groupId, auth.userId, {
        title: source.title,
        body: caption || source.contentSummary,
        sourceId: source.id,
      });
    }

    return c.json({ material, message: msg, post, source }, 201);
  });

  // 10 MB temporary file upload stored in PostgreSQL database for group chat
  app.post('/api/reading-groups/:groupId/files', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    if (!checkRateLimit(`gfile:${auth.userId}`, 15, 60_000)) {
      return c.json({ error: 'Upload rate limit exceeded. Please wait a minute.' }, 429);
    }

    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me) return c.json({ error: 'Group membership required' }, 403);

    const form = await c.req.formData().catch(() => null);
    const rawFile = form?.get('file');
    if (!rawFile || typeof rawFile === 'string' || typeof (rawFile as File).arrayBuffer !== 'function') {
      return c.json({ error: 'Please select a file to upload' }, 400);
    }
    const file = rawFile as File;
    const MAX_BYTES = 10 * 1024 * 1024; // 10 MB
    if (file.size <= 0) {
      return c.json({ error: 'Uploaded file is empty' }, 400);
    }
    if (file.size > MAX_BYTES) {
      return c.json({ error: 'File exceeds the 10 MB group chat upload limit' }, 413);
    }

    const buffer = new Uint8Array(await file.arrayBuffer());
    if (buffer.byteLength > MAX_BYTES) {
      return c.json({ error: 'File exceeds the 10 MB group chat upload limit' }, 413);
    }

    const safeFilename =
      (file.name || 'study-file')
        .replace(/[\r\n\\/:*?"<>|]/g, '_')
        .trim()
        .slice(0, 180) || 'study-file';
    const mimeType = (file.type || 'application/octet-stream').slice(0, 120);
    const caption = sanitizeUntrustedText(String(form?.get('caption') ?? ''), 2000);
    const retentionHours = Number(form?.get('retentionHours') ?? 168) || 168;
    const createPost = String(form?.get('createPost') ?? '') === 'true';
    const replyToRaw = form?.get('replyToId');
    const replyToId = typeof replyToRaw === 'string' && replyToRaw.trim() ? replyToRaw.trim() : null;

    const savedFile = await repo.saveGroupChatFile({
      groupId,
      uploadedBy: auth.userId,
      filename: safeFilename,
      mimeType,
      data: buffer,
      retentionHours,
    });

    const msg = await repo.addGroupMessage({
      groupId,
      senderId: auth.userId,
      senderName: me.fullName,
      senderRole: me.role,
      body: caption || `Shared file: ${safeFilename}`,
      replyToId,
      attachmentFileId: savedFile.id,
      attachmentFileName: savedFile.filename,
      attachmentFileMimeType: savedFile.mimeType,
      attachmentFileSizeBytes: savedFile.sizeBytes,
      attachmentFileExpiresAt: savedFile.expiresAt,
      isAiAssistant: false,
    });

    if (realtime.broadcastGroupMessage) {
      realtime.broadcastGroupMessage(groupId, msg);
    }

    let post = null;
    if (createPost) {
      post = await repo.addGroupPost(groupId, auth.userId, {
        title: `File shared: ${savedFile.filename}`,
        body: caption || `Temporary database file (${(savedFile.sizeBytes / (1024 * 1024)).toFixed(2)} MB) available in group chat until ${new Date(savedFile.expiresAt).toLocaleString()}.`,
      });
    }

    const detail = await repo.getGroupDetail(groupId, auth.userId);
    if (detail) {
      const env = getEnv(c);
      for (const m of detail.members) {
        if (m.userId !== auth.userId && !m.muted) {
          await notifyUser(
            repo,
            env,
            {
              userId: m.userId,
              type: 'group_message',
              title: `${me.fullName} uploaded a file in ${detail.group.name}`,
              body: `${savedFile.filename} (${Math.max(1, Math.round(savedFile.sizeBytes / 1024))} KB)`,
              targetType: 'reading_group',
              targetId: groupId,
              idempotencyKey: `gfile_${savedFile.id}_${m.userId}`,
              sendEmailIfEnabled: false,
            },
            realtime.pushUserNotification
          );
        }
      }
    }

    return c.json({ file: savedFile, message: msg, post }, 201);
  });

  app.get('/api/reading-groups/:groupId/files/:fileId', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me) return c.json({ error: 'Group membership required' }, 403);

    const file = await repo.getGroupChatFile(groupId, c.req.param('fileId'));
    if (!file) return c.json({ error: 'Temporary file has expired or does not exist' }, 404);

    const safeName = file.filename.replace(/["\\\r\n]/g, '_');
    const safeBody = new Uint8Array(file.data.byteLength);
    safeBody.set(file.data);
    return new Response(safeBody, {
      status: 200,
      headers: {
        'Content-Type': file.mimeType || 'application/octet-stream',
        'Content-Length': String(file.sizeBytes),
        'Content-Disposition': `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  });

  app.post('/api/reading-groups/:groupId/materials', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me) return c.json({ error: 'Group membership required' }, 403);

    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const sourceId = String(body?.sourceId ?? '');
    const description = sanitizeUntrustedText(String(body?.description ?? ''), 400);
    if (!sourceId) return c.json({ error: 'sourceId is required' }, 400);

    try {
      const material = await repo.shareMaterialToGroup(groupId, auth.userId, sourceId, description);
      return c.json({ material }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Unable to share material' }, 403);
    }
  });

  app.post('/api/reading-groups/:groupId/posts', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me) return c.json({ error: 'Group membership required' }, 403);

    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const title = sanitizeUntrustedText(String(body?.title ?? ''), 200);
    const postBody = sanitizeUntrustedText(String(body?.body ?? ''), 6000);
    if (!title || !postBody) return c.json({ error: 'Post title and content required' }, 400);

    const post = await repo.addGroupPost(groupId, auth.userId, {
      title,
      body: postBody,
      sourceId: typeof body?.sourceId === 'string' ? body.sourceId : null,
    });
    return c.json({ post }, 201);
  });

  app.post('/api/reading-groups/:groupId/posts/:postId/replies', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me) return c.json({ error: 'Group membership required' }, 403);

    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const replyBody = sanitizeUntrustedText(String(body?.body ?? ''), 3000);
    if (!replyBody) return c.json({ error: 'Reply cannot be empty' }, 400);
    const reply = await repo.addPostReply(c.req.param('postId'), auth.userId, replyBody);
    return c.json({ reply }, 201);
  });

  app.post('/api/reading-groups/:groupId/topics', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me) return c.json({ error: 'Group membership required' }, 403);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const title = sanitizeUntrustedText(String(body?.title ?? ''), 200);
    if (!title) return c.json({ error: 'Topic title required' }, 400);
    const topic = await repo.addGroupTopic(groupId, auth.userId, title, body?.targetDate);
    return c.json({ topic }, 201);
  });

  app.post('/api/reading-groups/:groupId/topics/:topicId/toggle', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me) return c.json({ error: 'Group membership required' }, 403);
    const topic = await repo.toggleGroupTopicComplete(groupId, c.req.param('topicId'), auth.userId);
    return c.json({ topic });
  });

  app.post('/api/reading-groups/:groupId/events', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me) return c.json({ error: 'Group membership required' }, 403);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const schema = z.object({
      title: z.string().min(3).max(200),
      description: z.string().max(800).default(''),
      eventType: z.enum(['reading_session', 'revision', 'group_exam']).default('reading_session'),
      startsAt: z.string(),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Invalid event payload' }, 400);
    const event = await repo.addGroupEvent(groupId, auth.userId, parsed.data);
    return c.json({ event }, 201);
  });

  app.post('/api/reading-groups/:groupId/reports', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const repo = getRepo(c);
    const groupId = c.req.param('groupId');
    const me = await repo.getGroupMembership(groupId, auth.userId);
    if (!me) return c.json({ error: 'Group membership required' }, 403);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    await repo.reportGroupContent(
      groupId,
      auth.userId,
      String(body?.targetType ?? 'message'),
      String(body?.targetId ?? ''),
      sanitizeUntrustedText(String(body?.reason ?? 'Inappropriate content'), 400)
    );
    return c.json({ reported: true }, 201);
  });

  // ---- NOTIFICATIONS ----
  app.get('/api/notifications', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const notifications = await getRepo(c).listNotifications(auth.userId);
    return c.json({ notifications });
  });

  app.get('/api/notifications/unread-count', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const notifications = await getRepo(c).listNotifications(auth.userId);
    return c.json({ unreadCount: notifications.filter((n) => !n.readAt).length });
  });

  app.patch('/api/notifications/:notificationId/read', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    await getRepo(c).markNotificationRead(auth.userId, c.req.param('notificationId'));
    return c.json({ ok: true });
  });

  app.post('/api/notifications/:notificationId/read', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    await getRepo(c).markNotificationRead(auth.userId, c.req.param('notificationId'));
    return c.json({ ok: true });
  });

  app.post('/api/notifications/read-all', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    await getRepo(c).markAllNotificationsRead(auth.userId);
    return c.json({ ok: true });
  });

  app.get('/api/notification-preferences', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const preferences = await getRepo(c).getNotificationPreferences(auth.userId);
    return c.json({ preferences });
  });

  app.patch('/api/notification-preferences', async (c) => {
    const auth = await requireAuth(c);
    if (!auth) return c.json({ error: 'Authentication required' }, 401);
    const body = await c.req.json<Record<string, any>>().catch(() => ({} as Record<string, any>));
    const preferences = await getRepo(c).updateNotificationPreferences(auth.userId, body);
    return c.json({ preferences });
  });

  // ---- ADMIN STUDIO (ISOLATED GOVERNANCE & CMS) ----
  app.get('/api/admin/config', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const env = getEnv(c);
    const repo = getRepo(c);
    const bundle = await repo.getAdminConfigBundle();
    return c.json({
      bundle,
      databaseMode: repo.mode,
      providers: getProviderAvailability(env),
      emailConfigured: Boolean(env.RESEND_API_KEY && env.RESEND_API_KEY.trim()),
      serverTime: new Date().toISOString(),
    });
  });

  app.put('/api/admin/config/draft', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    if (!body || !body.draft) return c.json({ error: 'Draft configuration payload required' }, 400);
    const bundle = await getRepo(c).saveDraftWorkspaceConfig(admin.userId, body.draft as PublishedWorkspaceConfig);
    return c.json({ bundle });
  });

  app.post('/api/admin/config/publish', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const bundle = await getRepo(c).publishWorkspaceConfig(admin.userId, body?.config as PublishedWorkspaceConfig | undefined);
    return c.json({ bundle });
  });

  app.post('/api/admin/config/reset', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const body = await c.req.json<Record<string, any>>().catch(() => ({} as Record<string, any>));
    const bundle = await getRepo(c).resetWorkspaceConfigToDefaults(admin.userId, Boolean(body.publishNow));
    return c.json({ bundle });
  });

  app.post('/api/admin/ai/test', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const body = await c.req.json<Record<string, any>>().catch(() => ({} as Record<string, any>));
    const repo = getRepo(c);
    const bundle = await repo.getAdminConfigBundle();
    const aiConfig = body.aiConfig ?? bundle.draft.ai;
    try {
      const result = await testAiRouterConnection(getEnv(c), aiConfig, body.providerOverride);
      return c.json(result);
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : 'AI connection test failed' }, 502);
    }
  });

  app.get('/api/admin/subjects', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const subjects = await getRepo(c).listSubjects();
    return c.json({ subjects });
  });

  app.post('/api/admin/subjects', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const schema = z.object({
      id: z.string().min(2).max(80),
      code: z.string().min(2).max(24),
      name: z.string().min(2).max(120),
      jurisdiction: z.string().min(2).max(80).default('Nigeria'),
      description: z.string().max(1000).default(''),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Invalid subject payload' }, 400);
    const subject = await getRepo(c).adminUpsertSubject(parsed.data);
    await getRepo(c).logAudit(admin.userId, 'admin.subject_saved', 'subject', subject.id);
    return c.json({ subject }, 201);
  });

  app.delete('/api/admin/subjects/:subjectId', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const ok = await getRepo(c).adminDeleteSubject(c.req.param('subjectId'));
    if (!ok) return c.json({ error: 'Subject not found' }, 404);
    await getRepo(c).logAudit(admin.userId, 'admin.subject_deleted', 'subject', c.req.param('subjectId'));
    return c.json({ deleted: true });
  });

  app.get('/api/admin/sources', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const sources = await getRepo(c).adminListAllSources();
    return c.json({ sources });
  });

  app.post('/api/admin/sources', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    const schema = z.object({
      id: z.string().optional(),
      subjectId: z.string().min(1),
      parentId: z.string().nullable().optional(),
      sourceType: z.enum(['topic', 'subtopic', 'case', 'statute_section', 'chapter', 'document']),
      title: z.string().min(2).max(240),
      citation: z.string().nullable().optional(),
      court: z.string().nullable().optional(),
      year: z.number().int().nullable().optional(),
      jurisdiction: z.string().default('Nigeria'),
      contentFull: z.string().min(10).max(80000),
      contentSummary: z.string().max(1000).default(''),
      coverageCompleteness: z.enum(['full', 'partial', 'excerpt']).default('full'),
      verificationStatus: z.enum(['verified', 'partial', 'user_uploaded']).default('verified'),
      visibility: z.enum(['public', 'private', 'shared']).default('public'),
      keywords: z.array(z.string()).default([]),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Invalid knowledge source payload' }, 400);
    const repo = getRepo(c);
    const source = await repo.adminUpsertSource({
      ...parsed.data,
      title: sanitizeUntrustedText(parsed.data.title, 240),
      contentFull: sanitizeUntrustedText(parsed.data.contentFull, 80000),
      contentSummary: sanitizeUntrustedText(parsed.data.contentSummary, 1000),
      ownerId: null,
    });
    await repo.logAudit(admin.userId, 'admin.source_saved', 'knowledge_source', source.id);
    return c.json({ source }, 201);
  });

  app.delete('/api/admin/sources/:sourceId', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const ok = await getRepo(c).adminDeleteSource(c.req.param('sourceId'));
    if (!ok) return c.json({ error: 'Source not found' }, 404);
    await getRepo(c).logAudit(admin.userId, 'admin.source_deleted', 'knowledge_source', c.req.param('sourceId'));
    return c.json({ deleted: true });
  });

  app.get('/api/admin/exams', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const exams = await getRepo(c).adminListAllExams();
    return c.json({ exams });
  });

  app.patch('/api/admin/exams/:examId', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    if (!body) return c.json({ error: 'Payload required' }, 400);
    const updated = await getRepo(c).adminUpdateExam(c.req.param('examId'), {
      title: typeof body.title === 'string' ? sanitizeUntrustedText(body.title, 200) : undefined,
      description: typeof body.description === 'string' ? sanitizeUntrustedText(body.description, 1000) : undefined,
      instructions: typeof body.instructions === 'string' ? sanitizeUntrustedText(body.instructions, 2000) : undefined,
      status: body.status,
      durationMinutes: typeof body.durationMinutes === 'number' ? body.durationMinutes : undefined,
      totalMarks: typeof body.totalMarks === 'number' ? body.totalMarks : undefined,
      passMark: typeof body.passMark === 'number' ? body.passMark : undefined,
    });
    if (!updated) return c.json({ error: 'Examination not found' }, 404);
    await getRepo(c).logAudit(admin.userId, 'admin.exam_updated', 'exam', updated.id);
    return c.json({ exam: updated });
  });

  app.delete('/api/admin/exams/:examId', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const ok = await getRepo(c).adminDeleteExam(c.req.param('examId'));
    if (!ok) return c.json({ error: 'Examination not found' }, 404);
    await getRepo(c).logAudit(admin.userId, 'admin.exam_deleted', 'exam', c.req.param('examId'));
    return c.json({ deleted: true });
  });

  app.get('/api/admin/groups', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const groups = await getRepo(c).adminListAllGroups();
    return c.json({ groups });
  });

  app.patch('/api/admin/groups/:groupId', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    if (!body) return c.json({ error: 'Payload required' }, 400);
    const updated = await getRepo(c).adminUpdateGroup(c.req.param('groupId'), {
      name: typeof body.name === 'string' ? sanitizeUntrustedText(body.name, 140) : undefined,
      description: typeof body.description === 'string' ? sanitizeUntrustedText(body.description, 800) : undefined,
      privacy: body.privacy,
      joinPolicy: body.joinPolicy,
      rules: typeof body.rules === 'string' ? sanitizeUntrustedText(body.rules, 1000) : undefined,
    });
    if (!updated) return c.json({ error: 'Reading group not found' }, 404);
    await getRepo(c).logAudit(admin.userId, 'admin.group_updated', 'reading_group', updated.id);
    return c.json({ group: updated });
  });

  app.delete('/api/admin/groups/:groupId', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const ok = await getRepo(c).adminDeleteGroup(c.req.param('groupId'));
    if (!ok) return c.json({ error: 'Reading group not found' }, 404);
    await getRepo(c).logAudit(admin.userId, 'admin.group_deleted', 'reading_group', c.req.param('groupId'));
    return c.json({ deleted: true });
  });

  app.get('/api/admin/users', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const users = await getRepo(c).adminListUsers();
    return c.json({ users });
  });

  app.patch('/api/admin/users/:userId', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const body = await c.req.json<Record<string, any> | null>().catch(() => null);
    if (!body) return c.json({ error: 'Payload required' }, 400);
    const updated = await getRepo(c).adminUpdateUser(c.req.param('userId'), {
      fullName: typeof body.fullName === 'string' ? sanitizeUntrustedText(body.fullName, 100) : undefined,
      institution: typeof body.institution === 'string' ? sanitizeUntrustedText(body.institution, 120) : undefined,
      academicLevel: typeof body.academicLevel === 'string' ? sanitizeUntrustedText(body.academicLevel, 40) : undefined,
      // Administrators are named in Firebase (`admin: true`), never here.
      role: body.role === 'student' || body.role === 'lecturer' ? body.role : undefined,
    });
    if (!updated) return c.json({ error: 'User not found' }, 404);
    await getRepo(c).logAudit(admin.userId, 'admin.user_updated', 'user', updated.id, { role: updated.role });
    return c.json({ user: updated });
  });

  app.delete('/api/admin/users/:userId', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const targetId = c.req.param('userId');
    if (targetId === admin.userId) return c.json({ error: 'Cannot delete currently signed-in administrator' }, 400);
    const ok = await getRepo(c).adminDeleteUser(targetId);
    if (!ok) return c.json({ error: 'User not found' }, 404);
    await getRepo(c).logAudit(admin.userId, 'admin.user_deleted', 'user', targetId);
    return c.json({ deleted: true });
  });

  app.get('/api/admin/audit-logs', async (c) => {
    const admin = await requireAdmin(c);
    if (!admin) return c.json({ error: 'Administrator privileges required' }, 403);
    const logs = await getRepo(c).listAuditLogs(80);
    return c.json({ logs });
  });

  return app;
}
