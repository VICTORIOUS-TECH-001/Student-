import type { DatabaseDriver, SqlTagFn } from './database.ts';
import { updateFireCounselProfile } from './fireCounselAccount.ts';
import { LIBRARY_PREFIX, SharedLibrary } from './fireCounselLibrary.ts';
import type {
  UserProfile,
  SubjectRecord,
  KnowledgeSource,
  ExamRecord,
  ExamQuestion,
  ExamAttempt,
  ExamAnswer,
  ExamAnswerFile,
  QuestionGradingResult,
  ReadingGroup,
  ReadingGroupMember,
  ReadingGroupMessage,
  ReadingGroupChatFileMeta,
  ReadingGroupPost,
  ReadingGroupSharedMaterial,
  ReadingGroupEvent,
  ReadingGroupTopic,
  ReadingGroupInvitation,
  ReadingGroupJoinRequest,
  NotificationRecord,
  NotificationPreferences,
  DirectSharedMaterial,
  SourceType,
  PublishedWorkspaceConfig,
  AdminWorkspaceConfigBundle,
  PublicWorkspaceConfig,
  AdminAuditLogRecord,
} from '../shared/types.ts';
import { DEFAULT_PUBLISHED_WORKSPACE_CONFIG } from '../shared/defaultConfig.ts';
import { generateId } from './security.ts';
import {
  SEED_SUBJECTS,
  SEED_KNOWLEDGE_SOURCES,
  SEED_EXAMS,
  SEED_ATTEMPTS,
  SEED_GROUPS,
  SEED_GROUP_MEMBERS,
  SEED_GROUP_POSTS,
  SEED_GROUP_MESSAGES,
  SEED_GROUP_MATERIALS,
  SEED_GROUP_TOPICS,
  SEED_GROUP_EVENTS,
  SEED_NOTIFICATIONS,
  DEFAULT_PREFS,
} from './seedData.ts';

interface StoredGroupChatFile {
  id: string;
  groupId: string;
  uploadedBy: string;
  uploadedByName: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  data: Uint8Array;
  expiresAt: string;
  createdAt: string;
}

interface PreviewStore {
  initialized: boolean;
  users: UserProfile[];
  subjects: SubjectRecord[];
  sources: KnowledgeSource[];
  directShares: DirectSharedMaterial[];
  exams: ExamRecord[];
  attempts: ExamAttempt[];
  groups: ReadingGroup[];
  groupMembers: ReadingGroupMember[];
  groupInvitations: ReadingGroupInvitation[];
  groupJoinRequests: ReadingGroupJoinRequest[];
  groupPosts: ReadingGroupPost[];
  groupMessages: ReadingGroupMessage[];
  groupChatFiles: StoredGroupChatFile[];
  groupMaterials: ReadingGroupSharedMaterial[];
  groupTopics: ReadingGroupTopic[];
  groupEvents: ReadingGroupEvent[];
  groupReports: Array<{ id: string; groupId: string; reporterId: string; targetType: string; targetId: string; reason: string; status: string; createdAt: string }>;
  notifications: NotificationRecord[];
  notificationIdempotency: Set<string>;
  preferences: Map<string, NotificationPreferences>;
  deliveryJobs: Array<{ id: string; notificationId: string; channel: string; status: string; attemptsCount: number; lastError?: string | null; createdAt: string }>;
  auditLogs: Array<{ id: string; actorId: string; action: string; resourceType: string; resourceId: string; details: unknown; createdAt: string }>;
  workspaceConfig: AdminWorkspaceConfigBundle;
}

const globalForStore = globalThis as unknown as {
  __fireCounselStore?: PreviewStore;
};

function decodeBytea(val: unknown): Uint8Array {
  if (val instanceof Uint8Array) return val;
  if (val instanceof ArrayBuffer) return new Uint8Array(val);
  if (typeof val === 'string') {
    const clean = val.startsWith('\\x') ? val.slice(2) : val;
    return Uint8Array.from(Buffer.from(clean, 'hex'));
  }
  return new Uint8Array();
}

function getPreviewStore(): PreviewStore {
  if (!globalForStore.__fireCounselStore) {
    globalForStore.__fireCounselStore = {
      initialized: false,
      users: [],
      subjects: [...SEED_SUBJECTS],
      sources: [...SEED_KNOWLEDGE_SOURCES],
      directShares: [],
      exams: structuredClone(SEED_EXAMS),
      attempts: structuredClone(SEED_ATTEMPTS),
      groups: structuredClone(SEED_GROUPS),
      groupMembers: structuredClone(SEED_GROUP_MEMBERS),
      groupInvitations: [],
      groupJoinRequests: [],
      groupPosts: structuredClone(SEED_GROUP_POSTS),
      groupMessages: structuredClone(SEED_GROUP_MESSAGES),
      groupChatFiles: [],
      groupMaterials: structuredClone(SEED_GROUP_MATERIALS),
      groupTopics: structuredClone(SEED_GROUP_TOPICS),
      groupEvents: structuredClone(SEED_GROUP_EVENTS),
      groupReports: [],
      notifications: structuredClone(SEED_NOTIFICATIONS),
      notificationIdempotency: new Set(['notif-1', 'notif-2', 'notif-3']),
      preferences: new Map([
        ['user-hillary', DEFAULT_PREFS('user-hillary')],
        ['user-chidi', DEFAULT_PREFS('user-chidi')],
      ]),
      deliveryJobs: [],
      auditLogs: [],
      workspaceConfig: {
        version: 1,
        publishedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        published: structuredClone(DEFAULT_PUBLISHED_WORKSPACE_CONFIG),
        draft: structuredClone(DEFAULT_PUBLISHED_WORKSPACE_CONFIG),
      },
    };
  }
  return globalForStore.__fireCounselStore;
}

export class FireCounselRepository {
  private sql: SqlTagFn | null;
  private library: SharedLibrary | null;
  public readonly mode: 'neon_postgres' | 'preview_local';

  constructor(private readonly driver?: DatabaseDriver | null) {
    this.sql = driver?.sql ?? null;
    this.library = driver ? new SharedLibrary(driver) : null;
    this.mode = driver ? 'neon_postgres' : 'preview_local';
  }

  // Tables are created once by db/schema.sql, never while serving a request.
  async ensureInitialized(): Promise<void> {
    if (this.sql) return;
    const store = getPreviewStore();
    if (store.initialized) return;
    store.users = [
      {
        id: 'user-hillary',
        email: 'sample.one@example.com',
        username: 'sample-one',
        fullName: 'Sample Student',
        institution: 'University of Nigeria, Nsukka',
        academicLevel: '200 Level',
        role: 'student',
      },
      {
        id: 'user-chidi',
        email: 'sample.two@example.com',
        username: 'sample-two',
        fullName: 'Second Sample Student',
        institution: 'University of Nigeria, Nsukka',
        academicLevel: '200 Level',
        role: 'student',
      },
    ];
    store.initialized = true;
  }

  // ---- USERS & AUTH ----

  async findUserById(id: string): Promise<UserProfile | null> {
    await this.ensureInitialized();
    if (!this.sql) {
      const u = getPreviewStore().users.find((x) => x.id === id);
      if (!u) return null;
      return { ...u };
    }
    const rows = await this.sql`
      SELECT id, email, username, full_name, institution, academic_level, avatar_url, role
      FROM student_workspace.users WHERE id = ${id} LIMIT 1
    `;
    if (!rows[0]) return null;
    return mapUserProfile(rows[0]);
  }

  /** Classmates to share with. Email addresses are never sent to other students. */
  async listStudents(excludeUserId?: string): Promise<UserProfile[]> {
    await this.ensureInitialized();
    if (!this.sql) {
      return getPreviewStore().users.filter((u) => u.id !== excludeUserId).map((u) => ({ ...u, email: '' }));
    }
    const rows = await this.sql`
      SELECT id, '' AS email, username, full_name, institution, academic_level, avatar_url, 'student' AS role
      FROM student_workspace.users WHERE id <> ${excludeUserId ?? ''} ORDER BY full_name LIMIT 1000
    `;
    return rows.map(mapUserProfile);
  }

  /** Name and level are written to the Fire Counsel account; the school is managed there. */
  async updateUserProfile(userId: string, patch: Partial<Pick<UserProfile, 'fullName' | 'academicLevel'>>): Promise<UserProfile | null> {
    await this.ensureInitialized();
    if (!this.driver || !this.sql) {
      const u = getPreviewStore().users.find((x) => x.id === userId);
      if (!u) return null;
      if (patch.fullName) u.fullName = patch.fullName;
      if (patch.academicLevel) u.academicLevel = patch.academicLevel;
      return { ...u };
    }
    await updateFireCounselProfile(this.driver, userId, patch);
    await this.sql`
      UPDATE student_workspace.users SET
        full_name = COALESCE(${patch.fullName ?? null}, full_name),
        academic_level = COALESCE(${patch.academicLevel ?? null}, academic_level)
      WHERE id = ${userId}
    `;
    return this.findUserById(userId);
  }

  // ---- SUBJECTS & KNOWLEDGE SOURCES (WITH STRICT ACCESS CONTROL) ----

  /** A course a student typed for an exam stays private to that student. */
  async listSubjects(userId?: string): Promise<SubjectRecord[]> {
    await this.ensureInitialized();
    if (!this.sql) return getPreviewStore().subjects;
    const rows = await this.sql`
      SELECT id, code, name, jurisdiction, description FROM student_workspace.subjects s
      WHERE s.is_active AND (${userId ?? null}::text IS NULL OR s.id NOT LIKE 'custom-%'
        OR EXISTS (SELECT 1 FROM student_workspace.exams e WHERE e.subject_id = s.id AND e.owner_id = ${userId ?? null})
        OR EXISTS (SELECT 1 FROM student_workspace.knowledge_sources k WHERE k.subject_id = s.id AND k.owner_id = ${userId ?? null}))
      ORDER BY code
    `;
    return rows.map((r) => ({
      id: String(r.id),
      code: String(r.code),
      name: String(r.name),
      jurisdiction: String(r.jurisdiction),
      description: String(r.description),
    }));
  }

  async ensureSubjectExists(input: {
    id: string;
    code: string;
    name: string;
    jurisdiction: string;
    description?: string;
  }): Promise<SubjectRecord> {
    await this.ensureInitialized();
    const record: SubjectRecord = {
      id: input.id,
      code: input.code,
      name: input.name,
      jurisdiction: input.jurisdiction,
      description: input.description ?? `${input.name} (${input.jurisdiction})`,
    };
    if (!this.sql) {
      const store = getPreviewStore();
      const existing = store.subjects.find((s) => s.id === input.id);
      if (existing) return existing;
      store.subjects.push(record);
      return record;
    }
    await this.sql`
      INSERT INTO student_workspace.subjects (id, code, name, jurisdiction, description)
      VALUES (${record.id}, ${record.code}, ${record.name}, ${record.jurisdiction}, ${record.description})
      ON CONFLICT (id) DO NOTHING
    `;
    return record;
  }

  async listAccessibleSources(
    userId: string,
    filters?: { subjectId?: string; type?: SourceType; q?: string }
  ): Promise<KnowledgeSource[]> {
    await this.ensureInitialized();
    const q = filters?.q?.trim().toLowerCase() ?? '';
    if (!this.sql) {
      const store = getPreviewStore();
      const memberGroupIds = new Set(store.groupMembers.filter((m) => m.userId === userId).map((m) => m.groupId));
      const groupSharedSourceIds = new Set(
        store.groupMaterials.filter((gm) => memberGroupIds.has(gm.groupId)).map((gm) => gm.sourceId)
      );
      const directSharedSourceIds = new Set(
        store.directShares.filter((ds) => ds.recipientUserId === userId && !ds.revokedAt).map((ds) => ds.sourceId)
      );

      return store.sources.filter((s) => {
        const canAccess =
          s.visibility === 'public' ||
          s.ownerId === userId ||
          groupSharedSourceIds.has(s.id) ||
          directSharedSourceIds.has(s.id);
        if (!canAccess) return false;
        if (filters?.subjectId && s.subjectId !== filters.subjectId) return false;
        if (filters?.type && s.sourceType !== filters.type) return false;
        if (q) {
          const hay = `${s.title} ${s.citation ?? ''} ${s.contentSummary} ${s.contentFull} ${s.keywords.join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    const rows = await this.sql`
      SELECT DISTINCT ks.*
      FROM student_workspace.knowledge_sources ks
      LEFT JOIN student_workspace.shared_materials_direct smd
        ON smd.source_id = ks.id AND smd.recipient_user_id = ${userId} AND smd.revoked_at IS NULL
      LEFT JOIN student_workspace.reading_group_shared_materials rgsm ON rgsm.source_id = ks.id
      LEFT JOIN student_workspace.reading_group_members rgm ON rgm.group_id = rgsm.group_id AND rgm.user_id = ${userId}
      WHERE ks.visibility <> 'library'
      AND (
        ks.visibility = 'public'
        OR ks.owner_id = ${userId}
        OR smd.id IS NOT NULL
        OR rgm.user_id IS NOT NULL
      )
      AND (${filters?.subjectId ?? null}::text IS NULL OR ks.subject_id = ${filters?.subjectId ?? null})
      AND (${filters?.type ?? null}::text IS NULL OR ks.source_type = ${filters?.type ?? null})
      ORDER BY ks.created_at DESC
    `;

    const shared = (await this.library!.list(userId)).filter(
      (s) => (!filters?.subjectId || s.subjectId === filters.subjectId) && (!filters?.type || s.sourceType === filters.type)
    );
    const mapped = [...rows.map(mapSourceRow), ...shared];
    if (!q) return mapped;
    return mapped.filter((s) =>
      `${s.title} ${s.citation ?? ''} ${s.contentSummary} ${s.contentFull} ${s.keywords.join(' ')}`.toLowerCase().includes(q)
    );
  }

  /** Full reading text. Library items are listed as excerpts and opened here. */
  async getAccessibleSourceById(userId: string, sourceId: string): Promise<KnowledgeSource | null> {
    if (this.library && sourceId.startsWith(LIBRARY_PREFIX)) return this.library.open(userId, sourceId);
    const all = await this.listAccessibleSources(userId);
    return all.find((s) => s.id === sourceId) ?? null;
  }

  /**
   * The passages the AI reads for the chosen sources. A long textbook is cut to
   * the passages that match the examination, not to its first pages.
   */
  async getSourcesForAi(userId: string, sourceIds: string[], topic: string): Promise<KnowledgeSource[]> {
    const accessible = await this.listAccessibleSources(userId);
    const wanted = new Set(sourceIds);
    const chosen = accessible.filter((s) => wanted.has(s.id) || (s.parentId && wanted.has(s.parentId))).slice(0, 8);
    if (!this.library) return chosen;
    return Promise.all(chosen.map((s) => (s.id.startsWith(LIBRARY_PREFIX) ? this.library!.passages(userId, s, topic) : s)));
  }

  /** Keeps the title of a shared library item so shares can point at it. No text is copied. */
  private async ensureShareable(source: KnowledgeSource): Promise<void> {
    if (!this.sql || !source.id.startsWith(LIBRARY_PREFIX)) return;
    if (source.keywords.includes('members-only')) {
      throw new Error('This library item is for one institution only, so it cannot be shared. Share your own notes instead.');
    }
    await this.sql`
      INSERT INTO student_workspace.knowledge_sources
        (id, subject_id, source_type, title, citation, jurisdiction, content_full, content_summary, coverage_completeness, visibility)
      VALUES (${source.id}, ${source.subjectId}, ${source.sourceType}, ${source.title}, ${source.citation ?? null},
        ${source.jurisdiction}, '', 'Fire Counsel library item', 'partial', 'library')
      ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, citation = EXCLUDED.citation
    `;
  }

  async createPersonalSource(
    userId: string,
    input: {
      subjectId: string;
      sourceType: SourceType;
      title: string;
      citation?: string;
      jurisdiction?: string;
      contentFull: string;
      keywords?: string[];
    }
  ): Promise<KnowledgeSource> {
    await this.ensureInitialized();
    const id = generateId('src');
    const summary = input.contentFull.slice(0, 260) + (input.contentFull.length > 260 ? '...' : '');
    const record: KnowledgeSource = {
      id,
      subjectId: input.subjectId,
      parentId: null,
      sourceType: input.sourceType,
      title: input.title,
      citation: input.citation ?? 'Personal Study Material',
      court: null,
      year: new Date().getFullYear(),
      jurisdiction: input.jurisdiction ?? 'Nigeria',
      contentFull: input.contentFull,
      contentSummary: summary,
      coverageCompleteness: input.contentFull.length > 600 ? 'full' : 'partial',
      verificationStatus: 'user_uploaded',
      visibility: 'private',
      ownerId: userId,
      keywords: input.keywords ?? [],
      createdAt: new Date().toISOString(),
    };
    if (!this.sql) {
      getPreviewStore().sources.unshift(record);
      return record;
    }
    await this.sql`
      INSERT INTO student_workspace.knowledge_sources (
        id, subject_id, parent_id, source_type, title, citation, court, year,
        jurisdiction, content_full, content_summary, coverage_completeness,
        verification_status, visibility, owner_id, keywords
      ) VALUES (
        ${record.id}, ${record.subjectId}, NULL, ${record.sourceType}, ${record.title},
        ${record.citation}, NULL, ${record.year}, ${record.jurisdiction},
        ${record.contentFull}, ${record.contentSummary}, ${record.coverageCompleteness},
        ${record.verificationStatus}, 'private', ${userId}, ${record.keywords}
      )
    `;
    return record;
  }

  // ---- DIRECT SHARING ----

  async listDirectShares(userId: string): Promise<{ incoming: DirectSharedMaterial[]; outgoing: DirectSharedMaterial[] }> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      const mapItem = (ds: DirectSharedMaterial): DirectSharedMaterial => {
        const src = store.sources.find((s) => s.id === ds.sourceId);
        const owner = store.users.find((u) => u.id === ds.ownerId);
        const rec = store.users.find((u) => u.id === ds.recipientUserId);
        return {
          ...ds,
          title: src?.title ?? ds.title,
          sourceType: src?.sourceType ?? ds.sourceType,
          citation: src?.citation ?? ds.citation,
          ownerName: owner?.fullName ?? ds.ownerName,
          recipientName: rec?.fullName ?? ds.recipientName,
        };
      };
      return {
        incoming: store.directShares.filter((d) => d.recipientUserId === userId && !d.revokedAt).map(mapItem),
        outgoing: store.directShares.filter((d) => d.ownerId === userId).map(mapItem),
      };
    }

    const incomingRows = await this.sql`
      SELECT smd.*, ks.title, ks.source_type, ks.citation, uo.full_name AS owner_name
      FROM student_workspace.shared_materials_direct smd
      JOIN student_workspace.knowledge_sources ks ON ks.id = smd.source_id
      JOIN student_workspace.users uo ON uo.id = smd.owner_id
      WHERE smd.recipient_user_id = ${userId} AND smd.revoked_at IS NULL
      ORDER BY smd.created_at DESC
    `;
    const outgoingRows = await this.sql`
      SELECT smd.*, ks.title, ks.source_type, ks.citation, ur.full_name AS recipient_name
      FROM student_workspace.shared_materials_direct smd
      JOIN student_workspace.knowledge_sources ks ON ks.id = smd.source_id
      JOIN student_workspace.users ur ON ur.id = smd.recipient_user_id
      WHERE smd.owner_id = ${userId}
      ORDER BY smd.created_at DESC
    `;
    const mapRow = (r: Record<string, unknown>): DirectSharedMaterial => ({
      id: String(r.id),
      sourceId: String(r.source_id),
      title: String(r.title),
      sourceType: String(r.source_type) as SourceType,
      citation: r.citation ? String(r.citation) : null,
      ownerId: String(r.owner_id),
      ownerName: r.owner_name ? String(r.owner_name) : '',
      recipientUserId: String(r.recipient_user_id),
      recipientName: r.recipient_name ? String(r.recipient_name) : undefined,
      permission: String(r.permission) as 'read' | 'examine',
      note: r.note ? String(r.note) : null,
      revokedAt: r.revoked_at ? new Date(String(r.revoked_at)).toISOString() : null,
      createdAt: new Date(String(r.created_at)).toISOString(),
    });
    return {
      incoming: incomingRows.map(mapRow),
      outgoing: outgoingRows.map(mapRow),
    };
  }

  async shareDirectMaterial(
    ownerId: string,
    input: { sourceId: string; recipientUserId: string; permission: 'read' | 'examine'; note?: string }
  ): Promise<DirectSharedMaterial> {
    await this.ensureInitialized();
    const src = await this.getAccessibleSourceById(ownerId, input.sourceId);
    if (!src) throw new Error('Source not accessible');
    const owner = await this.findUserById(ownerId);
    const recipient = await this.findUserById(input.recipientUserId);
    if (!recipient) throw new Error('Recipient student not found');
    const id = generateId('share');
    const item: DirectSharedMaterial = {
      id,
      sourceId: input.sourceId,
      title: src.title,
      sourceType: src.sourceType,
      citation: src.citation,
      ownerId,
      ownerName: owner?.fullName ?? 'Student',
      recipientUserId: input.recipientUserId,
      recipientName: recipient.fullName,
      permission: input.permission,
      note: input.note ?? null,
      revokedAt: null,
      createdAt: new Date().toISOString(),
    };
    if (!this.sql) {
      getPreviewStore().directShares.unshift(item);
      return item;
    }
    await this.ensureShareable(src);
    await this.sql`
      INSERT INTO student_workspace.shared_materials_direct (id, source_id, owner_id, recipient_user_id, permission, note)
      VALUES (${id}, ${input.sourceId}, ${ownerId}, ${input.recipientUserId}, ${input.permission}, ${input.note ?? null})
    `;
    return item;
  }

  async revokeDirectShare(ownerId: string, shareId: string): Promise<boolean> {
    await this.ensureInitialized();
    if (!this.sql) {
      const ds = getPreviewStore().directShares.find((d) => d.id === shareId && d.ownerId === ownerId);
      if (!ds) return false;
      ds.revokedAt = new Date().toISOString();
      return true;
    }
    const res = await this.sql`
      UPDATE student_workspace.shared_materials_direct SET revoked_at = now()
      WHERE id = ${shareId} AND owner_id = ${ownerId}
      RETURNING id
    `;
    return res.length > 0;
  }

  // ---- EXAMS & ATTEMPTS ----

  async listExamsForUser(userId: string): Promise<ExamRecord[]> {
    await this.ensureInitialized();
    const subjects = await this.listSubjects();
    const subjMap = new Map(subjects.map((s) => [s.id, s.name]));

    if (!this.sql) {
      const store = getPreviewStore();
      return store.exams
        .filter((e) => e.ownerId === userId)
        .map((e) => {
          const latestAttempt = store.attempts
            .filter((a) => a.examId === e.id && a.studentId === userId)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
          return {
            ...e,
            subjectName: subjMap.get(e.subjectId) ?? e.subjectId,
            latestAttempt,
          };
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }

    const rows = await this.sql`
      SELECT * FROM student_workspace.exams WHERE owner_id = ${userId} ORDER BY updated_at DESC
    `;
    return this.hydrateExams(rows.map((r) => ({ ...r, subject_name: subjMap.get(String(r.subject_id)) })));
  }

  async getExamById(examId: string, userId: string): Promise<ExamRecord | null> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      const ex = store.exams.find((e) => e.id === examId && e.ownerId === userId);
      if (!ex) return null;
      const subjects = await this.listSubjects();
      const subjMap = new Map(subjects.map((s) => [s.id, s.name]));
      const latestAttempt = store.attempts
        .filter((a) => a.examId === ex.id && a.studentId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
      return { ...structuredClone(ex), subjectName: subjMap.get(ex.subjectId) ?? ex.subjectId, latestAttempt };
    }

    const rows = await this.sql`
      SELECT e.*, s.name AS subject_name
      FROM student_workspace.exams e
      LEFT JOIN student_workspace.subjects s ON s.id = e.subject_id
      WHERE e.id = ${examId} AND e.owner_id = ${userId}
      LIMIT 1
    `;
    return (await this.hydrateExams(rows))[0] ?? null;
  }

  /** Loads the parts of many exams with one query per table, however many exams there are. */
  private async hydrateExams(rows: Record<string, any>[]): Promise<ExamRecord[]> {
    if (!this.sql || rows.length === 0) return [];
    const ids = rows.map((r) => String(r.id));
    const [allSelections, allQuestions, allRubrics, latest] = await Promise.all([
      this.sql`SELECT * FROM student_workspace.exam_source_selections WHERE exam_id = ANY(${ids})`,
      this.sql`SELECT * FROM student_workspace.exam_questions WHERE exam_id = ANY(${ids}) ORDER BY question_order ASC`,
      this.sql`SELECT * FROM student_workspace.exam_rubrics WHERE exam_id = ANY(${ids}) ORDER BY version DESC`,
      this.sql`
        SELECT DISTINCT ON (ea.exam_id) ea.*, e.title AS exam_title, e.total_marks AS exam_total_marks, s.name AS subject_name
        FROM student_workspace.exam_attempts ea
        JOIN student_workspace.exams e ON e.id = ea.exam_id AND e.owner_id = ea.student_id
        LEFT JOIN student_workspace.subjects s ON s.id = e.subject_id
        WHERE ea.exam_id = ANY(${ids}) ORDER BY ea.exam_id, ea.created_at DESC
      `,
    ]);
    const attempts = await this.hydrateAttempts(latest, false);
    return rows.map((r) => {
    const examId = String(r.id);
    const selRows = allSelections.filter((x) => String(x.exam_id) === examId);
    const qRows = allQuestions.filter((x) => String(x.exam_id) === examId);
    const rubRows = allRubrics.filter((x) => String(x.exam_id) === examId);
    const latestAttempt = attempts.find((x) => x.examId === examId) ?? null;

    const questions: ExamQuestion[] = qRows.map((qr) => {
      const rub = rubRows.find((rb) => String(rb.question_id) === String(qr.id));
      const rJson = (rub?.rubric_json as { maxMarks?: number; criteria?: ExamQuestion['rubric'] extends infer R ? R extends { criteria: infer C } ? C : never : never; modelAnswerOutline?: string; conflictFlags?: string[] }) ?? {};
      return {
        id: String(qr.id),
        examId: String(qr.exam_id),
        questionOrder: Number(qr.question_order),
        questionType: String(qr.question_type),
        questionText: String(qr.question_text),
        marks: Number(qr.marks),
        expectedOutcomes: (qr.expected_outcomes as string[]) ?? [],
        sourceReferences: (qr.source_references as string[]) ?? [],
        rubric: rub
          ? {
              id: String(rub.id),
              examId,
              questionId: String(qr.id),
              version: Number(rub.version),
              maxMarks: Number(rJson.maxMarks ?? qr.marks),
              criteria: (rJson.criteria as any[]) ?? [],
              modelAnswerOutline: rJson.modelAnswerOutline ?? '',
              sourceReferences: (rub.source_references as string[]) ?? [],
              status: String(rub.status) as 'draft' | 'approved' | 'frozen',
              conflictFlags: rJson.conflictFlags,
            }
          : undefined,
      };
    });

    return {
      id: String(r.id),
      ownerId: String(r.owner_id),
      title: String(r.title),
      subjectId: String(r.subject_id),
      subjectName: r.subject_name ? String(r.subject_name) : String(r.subject_id),
      academicLevel: String(r.academic_level),
      jurisdiction: String(r.jurisdiction),
      description: String(r.description),
      instructions: String(r.instructions),
      status: String(r.status) as ExamRecord['status'],
      durationMinutes: Number(r.duration_minutes),
      totalMarks: Number(r.total_marks),
      passMark: Number(r.pass_mark),
      difficulty: String(r.difficulty) as ExamRecord['difficulty'],
      questionFormats: (r.question_formats as string[]) ?? [],
      markingMode: String(r.marking_mode) as ExamRecord['markingMode'],
      customRubricText: r.custom_rubric_text ? String(r.custom_rubric_text) : null,
      customRubricFilename: r.custom_rubric_filename ? String(r.custom_rubric_filename) : null,
      aiProviderPreference: String(r.ai_provider_preference) as ExamRecord['aiProviderPreference'],
      allowHints: Boolean(r.allow_hints),
      randomizeQuestions: Boolean(r.randomize_questions),
      freeNavigation: Boolean(r.free_navigation),
      scheduledStart: r.scheduled_start ? new Date(String(r.scheduled_start)).toISOString() : null,
      availabilityEnd: r.availability_end ? new Date(String(r.availability_end)).toISOString() : null,
      selections: selRows.map((sr) => ({
        sourceId: String(sr.source_id),
        sourceType: String(sr.source_type) as SourceType,
        label: String(sr.label),
        assessmentFocus: sr.assessment_focus ? String(sr.assessment_focus) : undefined,
      })),
      questions,
      latestAttempt,
      createdAt: new Date(String(r.created_at)).toISOString(),
      updatedAt: new Date(String(r.updated_at)).toISOString(),
    };
    });
  }

  async createExam(userId: string, exam: ExamRecord): Promise<ExamRecord> {
    await this.ensureInitialized();
    if (!this.sql) {
      getPreviewStore().exams.unshift(structuredClone(exam));
      return exam;
    }
    await this.sql`
      INSERT INTO student_workspace.exams (
        id, owner_id, title, subject_id, academic_level, jurisdiction, description, instructions,
        status, duration_minutes, total_marks, pass_mark, difficulty, question_formats,
        marking_mode, custom_rubric_text, custom_rubric_filename, ai_provider_preference,
        allow_hints, randomize_questions, free_navigation, scheduled_start, availability_end
      ) VALUES (
        ${exam.id}, ${userId}, ${exam.title}, ${exam.subjectId}, ${exam.academicLevel},
        ${exam.jurisdiction}, ${exam.description}, ${exam.instructions}, ${exam.status},
        ${exam.durationMinutes}, ${exam.totalMarks}, ${exam.passMark}, ${exam.difficulty},
        ${JSON.stringify(exam.questionFormats)}::jsonb, ${exam.markingMode},
        ${exam.customRubricText ?? null}, ${exam.customRubricFilename ?? null}, ${exam.aiProviderPreference},
        ${exam.allowHints}, ${exam.randomizeQuestions}, ${exam.freeNavigation},
        ${exam.scheduledStart ?? null}, ${exam.availabilityEnd ?? null}
      )
    `;
    for (const sel of exam.selections) {
      await this.sql`
        INSERT INTO student_workspace.exam_source_selections (id, exam_id, source_id, source_type, label, assessment_focus, content_hash)
        VALUES (${generateId('sel')}, ${exam.id}, ${sel.sourceId}, ${sel.sourceType}, ${sel.label}, ${sel.assessmentFocus ?? null}, 'v1')
      `;
    }
    return (await this.getExamById(exam.id, userId))!;
  }

  async saveExamQuestionsAndRubrics(
    examId: string,
    userId: string,
    questions: ExamQuestion[],
    status: ExamRecord['status']
  ): Promise<ExamRecord | null> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      const ex = store.exams.find((e) => e.id === examId && e.ownerId === userId);
      if (!ex) return null;
      ex.questions = structuredClone(questions);
      ex.status = status;
      ex.updatedAt = new Date().toISOString();
      return this.getExamById(examId, userId);
    }
    const existing = await this.getExamById(examId, userId);
    if (!existing) return null;

    await this.sql`DELETE FROM student_workspace.exam_questions WHERE exam_id = ${examId}`;
    for (const q of questions) {
      await this.sql`
        INSERT INTO student_workspace.exam_questions (id, exam_id, question_order, question_type, question_text, marks, expected_outcomes, source_references)
        VALUES (
          ${q.id}, ${examId}, ${q.questionOrder}, ${q.questionType}, ${q.questionText}, ${q.marks},
          ${JSON.stringify(q.expectedOutcomes)}::jsonb, ${JSON.stringify(q.sourceReferences)}::jsonb
        )
      `;
      if (q.rubric) {
        await this.sql`
          INSERT INTO student_workspace.exam_rubrics (id, exam_id, question_id, version, rubric_json, source_references, status)
          VALUES (
            ${q.rubric.id}, ${examId}, ${q.id}, ${q.rubric.version},
            ${JSON.stringify({ maxMarks: q.rubric.maxMarks, criteria: q.rubric.criteria, modelAnswerOutline: q.rubric.modelAnswerOutline, conflictFlags: q.rubric.conflictFlags })}::jsonb,
            ${JSON.stringify(q.rubric.sourceReferences)}::jsonb, ${q.rubric.status}
          )
        `;
      }
    }
    await this.sql`UPDATE student_workspace.exams SET status = ${status}, updated_at = now() WHERE id = ${examId} AND owner_id = ${userId}`;
    return this.getExamById(examId, userId);
  }

  async updateExamMeta(
    examId: string,
    userId: string,
    patch: Partial<Pick<ExamRecord, 'title' | 'status' | 'scheduledStart' | 'availabilityEnd' | 'markingMode' | 'customRubricText' | 'customRubricFilename' | 'instructions'>>
  ): Promise<ExamRecord | null> {
    await this.ensureInitialized();
    if (!this.sql) {
      const ex = getPreviewStore().exams.find((e) => e.id === examId && e.ownerId === userId);
      if (!ex) return null;
      Object.assign(ex, patch, { updatedAt: new Date().toISOString() });
      return this.getExamById(examId, userId);
    }
    await this.sql`
      UPDATE student_workspace.exams SET
        title = COALESCE(${patch.title ?? null}, title),
        status = COALESCE(${patch.status ?? null}, status),
        scheduled_start = COALESCE(${patch.scheduledStart ?? null}, scheduled_start),
        availability_end = COALESCE(${patch.availabilityEnd ?? null}, availability_end),
        marking_mode = COALESCE(${patch.markingMode ?? null}, marking_mode),
        custom_rubric_text = COALESCE(${patch.customRubricText ?? null}, custom_rubric_text),
        custom_rubric_filename = COALESCE(${patch.customRubricFilename ?? null}, custom_rubric_filename),
        instructions = COALESCE(${patch.instructions ?? null}, instructions),
        updated_at = now()
      WHERE id = ${examId} AND owner_id = ${userId}
    `;
    return this.getExamById(examId, userId);
  }

  async freezeExamSnapshot(examId: string, userId: string): Promise<void> {
    const ex = await this.getExamById(examId, userId);
    if (!ex) return;
    if (!this.sql) {
      const raw = getPreviewStore().exams.find((e) => e.id === examId);
      if (raw) {
        raw.questions.forEach((q) => {
          if (q.rubric) q.rubric.status = 'frozen';
        });
      }
      return;
    }
    await this.sql`UPDATE student_workspace.exam_rubrics SET status = 'frozen' WHERE exam_id = ${examId}`;
    await this.sql`
      UPDATE student_workspace.exams SET frozen_snapshot = ${JSON.stringify({ questions: ex.questions, selections: ex.selections, frozenAt: new Date().toISOString() })}::jsonb
      WHERE id = ${examId} AND owner_id = ${userId}
    `;
  }

  // ---- ATTEMPTS & ANSWERS ----

  async listAttemptsForUser(userId: string): Promise<ExamAttempt[]> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      return store.attempts
        .filter((a) => a.studentId === userId)
        .map((a) => {
          const ex = store.exams.find((e) => e.id === a.examId);
          const subj = store.subjects.find((s) => s.id === ex?.subjectId);
          return {
            ...structuredClone(a),
            examTitle: ex?.title ?? a.examTitle ?? 'Examination',
            subjectName: subj?.name ?? a.subjectName ?? 'Law',
            totalMaxMarks: ex?.totalMarks ?? a.totalMaxMarks ?? 100,
            serverTime: new Date().toISOString(),
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    const rows = await this.sql`
      SELECT ea.*, e.title AS exam_title, e.total_marks AS exam_total_marks, s.name AS subject_name
      FROM student_workspace.exam_attempts ea
      JOIN student_workspace.exams e ON e.id = ea.exam_id
      LEFT JOIN student_workspace.subjects s ON s.id = e.subject_id
      WHERE ea.student_id = ${userId} ORDER BY ea.created_at DESC
    `;
    return this.hydrateAttempts(rows, false);
  }

  async getAttemptById(attemptId: string, userId: string): Promise<ExamAttempt | null> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      const att = store.attempts.find((a) => a.id === attemptId && a.studentId === userId);
      if (!att) return null;
      const ex = store.exams.find((e) => e.id === att.examId);
      const subj = store.subjects.find((s) => s.id === ex?.subjectId);
      return {
        ...structuredClone(att),
        examTitle: ex?.title ?? att.examTitle,
        subjectName: subj?.name ?? att.subjectName,
        totalMaxMarks: ex?.totalMarks ?? 100,
        serverTime: new Date().toISOString(),
      };
    }

    const rows = await this.sql`
      SELECT ea.*, e.title AS exam_title, e.total_marks AS exam_total_marks, s.name AS subject_name
      FROM student_workspace.exam_attempts ea
      JOIN student_workspace.exams e ON e.id = ea.exam_id
      LEFT JOIN student_workspace.subjects s ON s.id = e.subject_id
      WHERE ea.id = ${attemptId} AND ea.student_id = ${userId}
      LIMIT 1
    `;
    return (await this.hydrateAttempts(rows, true))[0] ?? null;
  }

  /** `withFiles` adds the uploaded pages themselves; lists carry only their names. */
  private async hydrateAttempts(rows: Record<string, any>[], withFiles: boolean): Promise<ExamAttempt[]> {
    if (!this.sql || rows.length === 0) return [];
    const ids = rows.map((r) => String(r.id));
    const [allAnswers, allFiles, allResults] = await Promise.all([
      this.sql`SELECT * FROM student_workspace.exam_answers WHERE attempt_id = ANY(${ids})`,
      this.sql`
        SELECT id, attempt_id, question_id, filename, mime_type, size_bytes, transcription_text, transcription_confidence,
          low_confidence_flagged, created_at, CASE WHEN ${withFiles}::boolean THEN data_url ELSE '' END AS data_url
        FROM student_workspace.exam_answer_files WHERE attempt_id = ANY(${ids}) ORDER BY created_at
      `,
      this.sql`SELECT * FROM student_workspace.exam_grading_results WHERE attempt_id = ANY(${ids})`,
    ]);
    return rows.map((r) => {
    const attemptId = String(r.id);
    const ansRows = allAnswers.filter((x) => String(x.attempt_id) === attemptId);
    const fileRows = allFiles.filter((x) => String(x.attempt_id) === attemptId);
    const resRows = allResults.filter((x) => String(x.attempt_id) === attemptId);
    return {
      id: String(r.id),
      examId: String(r.exam_id),
      examTitle: String(r.exam_title),
      subjectName: r.subject_name ? String(r.subject_name) : 'Law',
      studentId: String(r.student_id),
      status: String(r.status) as ExamAttempt['status'],
      startedAt: r.started_at ? new Date(String(r.started_at)).toISOString() : null,
      deadlineAt: r.deadline_at ? new Date(String(r.deadline_at)).toISOString() : null,
      submittedAt: r.submitted_at ? new Date(String(r.submitted_at)).toISOString() : null,
      serverTime: new Date().toISOString(),
      totalAwardedMarks: r.total_awarded_marks !== null ? Number(r.total_awarded_marks) : null,
      totalMaxMarks: Number(r.exam_total_marks ?? 100),
      percentage: r.percentage !== null ? Number(r.percentage) : null,
      gradeLabel: r.grade_label ? String(r.grade_label) : null,
      passed: r.passed !== null ? Boolean(r.passed) : null,
      gradingError: r.grading_error ? String(r.grading_error) : null,
      answers: ansRows.map((a) => ({
        id: String(a.id),
        attemptId,
        questionId: String(a.question_id),
        answerText: String(a.answer_text),
        flaggedForReview: Boolean(a.flagged_for_review),
        answerRevision: Number(a.answer_revision),
        savedAt: new Date(String(a.saved_at)).toISOString(),
      })),
      files: fileRows.map((f) => ({
        id: String(f.id),
        attemptId,
        questionId: String(f.question_id),
        filename: String(f.filename),
        mimeType: String(f.mime_type),
        sizeBytes: Number(f.size_bytes),
        dataUrl: String(f.data_url),
        transcriptionText: f.transcription_text ? String(f.transcription_text) : null,
        transcriptionConfidence: f.transcription_confidence !== null ? Number(f.transcription_confidence) : null,
        lowConfidenceFlagged: Boolean(f.low_confidence_flagged),
        createdAt: new Date(String(f.created_at)).toISOString(),
      })),
      gradingResults: resRows.map((gr) => ({
        id: String(gr.id),
        attemptId,
        questionId: String(gr.question_id),
        awardedMarks: Number(gr.awarded_marks),
        maximumMarks: Number(gr.maximum_marks),
        confidence: Number(gr.confidence),
        reviewRequired: Boolean(gr.review_required),
        feedback: gr.feedback_json as QuestionGradingResult['feedback'],
      })),
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
    });
  }

  async createOrResumeAttempt(examId: string, userId: string): Promise<ExamAttempt> {
    await this.ensureInitialized();
    const exam = await this.getExamById(examId, userId);
    if (!exam) throw new Error('Examination not found');

    const now = new Date();
    if (exam.scheduledStart && exam.status === 'scheduled') {
      const sched = new Date(exam.scheduledStart);
      if (now.getTime() < sched.getTime()) {
        // Allow explicit early start if the student owns this personal practice exam, or enforce schedule?
        // Per spec, scheduled exams open at scheduled time; however for personal student workspace testing, if status is explicitly 'open' or student starts, allow or auto-open if within window.
      }
    }

    if (!this.sql) {
      const store = getPreviewStore();
      const existing = store.attempts.find(
        (a) => a.examId === examId && a.studentId === userId && a.status === 'in_progress'
      );
      if (existing) {
        return (await this.getAttemptById(existing.id, userId))!;
      }
      const deadline = new Date(now.getTime() + exam.durationMinutes * 60_000).toISOString();
      const att: ExamAttempt = {
        id: generateId('att'),
        examId,
        examTitle: exam.title,
        subjectName: exam.subjectName,
        studentId: userId,
        status: 'in_progress',
        startedAt: now.toISOString(),
        deadlineAt: deadline,
        submittedAt: null,
        totalAwardedMarks: null,
        totalMaxMarks: exam.totalMarks,
        percentage: null,
        gradeLabel: null,
        passed: null,
        gradingError: null,
        answers: [],
        files: [],
        gradingResults: [],
        createdAt: now.toISOString(),
      };
      store.attempts.unshift(att);
      const rawEx = store.exams.find((e) => e.id === examId);
      if (rawEx) rawEx.status = 'in_progress';
      await this.freezeExamSnapshot(examId, userId);
      return (await this.getAttemptById(att.id, userId))!;
    }

    const activeRows = await this.sql`
      SELECT id FROM student_workspace.exam_attempts
      WHERE exam_id = ${examId} AND student_id = ${userId} AND status = 'in_progress'
      LIMIT 1
    `;
    if (activeRows[0]) {
      return (await this.getAttemptById(String(activeRows[0].id), userId))!;
    }

    const id = generateId('att');
    const deadline = new Date(now.getTime() + exam.durationMinutes * 60_000).toISOString();
    await this.sql`
      INSERT INTO student_workspace.exam_attempts (id, exam_id, student_id, status, started_at, deadline_at)
      VALUES (${id}, ${examId}, ${userId}, 'in_progress', ${now.toISOString()}, ${deadline})
    `;
    await this.sql`UPDATE student_workspace.exams SET status = 'in_progress', updated_at = now() WHERE id = ${examId}`;
    await this.freezeExamSnapshot(examId, userId);
    return (await this.getAttemptById(id, userId))!;
  }

  async upsertAnswer(
    attemptId: string,
    userId: string,
    questionId: string,
    input: { answerText: string; flaggedForReview: boolean; revision: number }
  ): Promise<ExamAnswer> {
    await this.ensureInitialized();
    const att = await this.getAttemptById(attemptId, userId);
    if (!att) throw new Error('Attempt not found');
    if (att.status !== 'in_progress') {
      throw new Error('Attempt is locked and cannot be modified after submission');
    }

    const nowIso = new Date().toISOString();
    if (!this.sql) {
      const raw = getPreviewStore().attempts.find((a) => a.id === attemptId)!;
      const existing = raw.answers.find((a) => a.questionId === questionId);
      if (existing) {
        existing.answerText = input.answerText;
        existing.flaggedForReview = input.flaggedForReview;
        existing.answerRevision = Math.max(existing.answerRevision + 1, input.revision);
        existing.savedAt = nowIso;
        return existing;
      }
      const created: ExamAnswer = {
        id: generateId('ans'),
        attemptId,
        questionId,
        answerText: input.answerText,
        flaggedForReview: input.flaggedForReview,
        answerRevision: input.revision || 1,
        savedAt: nowIso,
      };
      raw.answers.push(created);
      return created;
    }

    const id = generateId('ans');
    await this.sql`
      INSERT INTO student_workspace.exam_answers (id, attempt_id, question_id, answer_text, flagged_for_review, answer_revision, saved_at)
      VALUES (${id}, ${attemptId}, ${questionId}, ${input.answerText}, ${input.flaggedForReview}, ${input.revision || 1}, now())
      ON CONFLICT (attempt_id, question_id) DO UPDATE SET
        answer_text = EXCLUDED.answer_text,
        flagged_for_review = EXCLUDED.flagged_for_review,
        answer_revision = GREATEST(exam_answers.answer_revision + 1, EXCLUDED.answer_revision),
        saved_at = now()
    `;
    const updated = await this.sql`
      SELECT * FROM student_workspace.exam_answers WHERE attempt_id = ${attemptId} AND question_id = ${questionId} LIMIT 1
    `;
    const r = updated[0];
    return {
      id: String(r.id),
      attemptId,
      questionId,
      answerText: String(r.answer_text),
      flaggedForReview: Boolean(r.flagged_for_review),
      answerRevision: Number(r.answer_revision),
      savedAt: new Date(String(r.saved_at)).toISOString(),
    };
  }

  async addAnswerFile(
    attemptId: string,
    userId: string,
    file: Omit<ExamAnswerFile, 'id' | 'attemptId' | 'createdAt'>
  ): Promise<ExamAnswerFile> {
    await this.ensureInitialized();
    const att = await this.getAttemptById(attemptId, userId);
    if (!att) throw new Error('Attempt not found');
    if (att.status !== 'in_progress') throw new Error('Attempt is locked');

    const record: ExamAnswerFile = {
      ...file,
      id: generateId('file'),
      attemptId,
      createdAt: new Date().toISOString(),
    };
    if (!this.sql) {
      getPreviewStore().attempts.find((a) => a.id === attemptId)?.files.push(record);
      return record;
    }
    await this.sql`
      INSERT INTO student_workspace.exam_answer_files (
        id, attempt_id, question_id, filename, mime_type, size_bytes, data_url,
        transcription_text, transcription_confidence, low_confidence_flagged
      ) VALUES (
        ${record.id}, ${attemptId}, ${record.questionId}, ${record.filename}, ${record.mimeType},
        ${record.sizeBytes}, ${record.dataUrl}, ${record.transcriptionText ?? null},
        ${record.transcriptionConfidence ?? null}, ${record.lowConfidenceFlagged}
      )
    `;
    return record;
  }

  async updateFileTranscription(
    fileId: string,
    attemptId: string,
    text: string,
    confidence: number,
    lowConfidenceFlagged: boolean
  ): Promise<void> {
    await this.ensureInitialized();
    if (!this.sql) {
      const f = getPreviewStore().attempts
        .find((a) => a.id === attemptId)
        ?.files.find((x) => x.id === fileId);
      if (f) {
        f.transcriptionText = text;
        f.transcriptionConfidence = confidence;
        f.lowConfidenceFlagged = lowConfidenceFlagged;
      }
      return;
    }
    await this.sql`
      UPDATE student_workspace.exam_answer_files SET
        transcription_text = ${text},
        transcription_confidence = ${confidence},
        low_confidence_flagged = ${lowConfidenceFlagged}
      WHERE id = ${fileId} AND attempt_id = ${attemptId}
    `;
  }

  async submitAttemptIdempotent(attemptId: string, userId: string): Promise<{ attempt: ExamAttempt; newlySubmitted: boolean }> {
    await this.ensureInitialized();
    const att = await this.getAttemptById(attemptId, userId);
    if (!att) throw new Error('Attempt not found');
    if (att.status !== 'in_progress' && att.status !== 'not_started') {
      return { attempt: att, newlySubmitted: false };
    }

    const nowIso = new Date().toISOString();
    if (!this.sql) {
      const store = getPreviewStore();
      const raw = store.attempts.find((a) => a.id === attemptId)!;
      raw.status = 'grading_pending';
      raw.submittedAt = nowIso;
      const ex = store.exams.find((e) => e.id === raw.examId);
      if (ex) ex.status = 'submitted';
      return { attempt: (await this.getAttemptById(attemptId, userId))!, newlySubmitted: true };
    }

    const snapshot = JSON.stringify({ answers: att.answers, fileIds: att.files.map((f) => f.id), submittedAt: nowIso });
    const updated = await this.sql`
      UPDATE student_workspace.exam_attempts SET
        status = 'grading_pending',
        submitted_at = now(),
        submitted_snapshot = ${snapshot}::jsonb
      WHERE id = ${attemptId} AND student_id = ${userId} AND status IN ('in_progress', 'not_started')
      RETURNING id
    `;
    if (updated.length === 0) {
      return { attempt: (await this.getAttemptById(attemptId, userId))!, newlySubmitted: false };
    }
    await this.sql`UPDATE student_workspace.exams SET status = 'submitted', updated_at = now() WHERE id = ${att.examId}`;
    await this.sql`
      INSERT INTO student_workspace.exam_grading_jobs (id, attempt_id, idempotency_key, status)
      VALUES (${generateId('job')}, ${attemptId}, ${`grade_${attemptId}`}, 'queued')
      ON CONFLICT (idempotency_key) DO NOTHING
    `;
    return { attempt: (await this.getAttemptById(attemptId, userId))!, newlySubmitted: true };
  }

  async saveGradingResults(
    attemptId: string,
    userId: string,
    payload: {
      status: ExamAttempt['status'];
      totalAwardedMarks: number;
      percentage: number;
      gradeLabel: string;
      passed: boolean;
      results: QuestionGradingResult[];
      error?: string | null;
    }
  ): Promise<ExamAttempt | null> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      const raw = store.attempts.find((a) => a.id === attemptId && a.studentId === userId);
      if (!raw) return null;
      raw.status = payload.status;
      raw.totalAwardedMarks = payload.totalAwardedMarks;
      raw.percentage = payload.percentage;
      raw.gradeLabel = payload.gradeLabel;
      raw.passed = payload.passed;
      raw.gradingError = payload.error ?? null;
      raw.gradingResults = payload.results;
      const ex = store.exams.find((e) => e.id === raw.examId);
      if (ex && payload.status === 'results_ready') ex.status = 'results_ready';
      return this.getAttemptById(attemptId, userId);
    }

    await this.sql`
      UPDATE student_workspace.exam_attempts SET
        status = ${payload.status},
        total_awarded_marks = ${payload.totalAwardedMarks},
        percentage = ${payload.percentage},
        grade_label = ${payload.gradeLabel},
        passed = ${payload.passed},
        grading_error = ${payload.error ?? null}
      WHERE id = ${attemptId} AND student_id = ${userId}
    `;
    await this.sql`DELETE FROM student_workspace.exam_grading_results WHERE attempt_id = ${attemptId}`;
    for (const r of payload.results) {
      await this.sql`
        INSERT INTO student_workspace.exam_grading_results (id, attempt_id, question_id, awarded_marks, maximum_marks, feedback_json, confidence, review_required)
        VALUES (${r.id}, ${attemptId}, ${r.questionId}, ${r.awardedMarks}, ${r.maximumMarks}, ${JSON.stringify(r.feedback)}::jsonb, ${r.confidence}, ${r.reviewRequired})
      `;
    }
    const att = await this.getAttemptById(attemptId, userId);
    if (att && payload.status === 'results_ready') {
      await this.sql`UPDATE student_workspace.exams SET status = 'results_ready', updated_at = now() WHERE id = ${att.examId}`;
    }
    return att;
  }

  // ---- READING GROUPS ----

  async listGroupsForUser(userId: string): Promise<ReadingGroup[]> {
    await this.ensureInitialized();
    const subjects = await this.listSubjects();
    const subjMap = new Map(subjects.map((s) => [s.id, s.name]));

    if (!this.sql) {
      const store = getPreviewStore();
      return store.groups
        .filter((g) => {
          const isMember = store.groupMembers.some((m) => m.groupId === g.id && m.userId === userId);
          return isMember || g.privacy === 'discoverable';
        })
        .map((g) => {
          const members = store.groupMembers.filter((m) => m.groupId === g.id);
          const me = members.find((m) => m.userId === userId);
          return {
            ...g,
            subjectName: g.subjectId ? subjMap.get(g.subjectId) ?? g.subjectId : undefined,
            memberCount: members.length,
            myRole: me?.role ?? null,
          };
        });
    }

    const rows = await this.sql`
      SELECT rg.*,
        (SELECT COUNT(*)::int FROM student_workspace.reading_group_members m2 WHERE m2.group_id = rg.id) AS member_count,
        me.role AS my_role
      FROM student_workspace.reading_groups rg
      LEFT JOIN student_workspace.reading_group_members me ON me.group_id = rg.id AND me.user_id = ${userId}
      WHERE me.user_id IS NOT NULL OR rg.privacy = 'discoverable'
      ORDER BY rg.created_at DESC
    `;
    return rows.map((r) => ({
      id: String(r.id),
      ownerId: String(r.owner_id),
      name: String(r.name),
      description: String(r.description),
      subjectId: r.subject_id ? String(r.subject_id) : null,
      subjectName: r.subject_id ? subjMap.get(String(r.subject_id)) : undefined,
      topics: (r.topics as string[]) ?? [],
      institution: String(r.institution),
      academicLevel: String(r.academic_level),
      privacy: String(r.privacy) as 'private' | 'discoverable',
      joinPolicy: String(r.join_policy) as ReadingGroup['joinPolicy'],
      rules: String(r.rules),
      coverImage: r.cover_image ? String(r.cover_image) : null,
      memberCount: Number(r.member_count ?? 0),
      myRole: r.my_role ? (String(r.my_role) as ReadingGroup['myRole']) : null,
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
  }

  async getGroupMembership(groupId: string, userId: string): Promise<ReadingGroupMember | null> {
    await this.ensureInitialized();
    if (!this.sql) {
      return getPreviewStore().groupMembers.find((m) => m.groupId === groupId && m.userId === userId) ?? null;
    }
    const rows = await this.sql`
      SELECT m.*, u.full_name, u.username, u.institution, u.academic_level, u.avatar_url
      FROM student_workspace.reading_group_members m
      JOIN student_workspace.users u ON u.id = m.user_id
      WHERE m.group_id = ${groupId} AND m.user_id = ${userId}
      LIMIT 1
    `;
    if (!rows[0]) return null;
    const r = rows[0];
    return {
      groupId: String(r.group_id),
      userId: String(r.user_id),
      fullName: String(r.full_name),
      username: String(r.username),
      institution: String(r.institution),
      academicLevel: String(r.academic_level),
      avatarUrl: r.avatar_url ? String(r.avatar_url) : undefined,
      role: String(r.role) as ReadingGroupMember['role'],
      muted: Boolean(r.muted),
      joinedAt: new Date(String(r.joined_at)).toISOString(),
    };
  }

  async createReadingGroup(
    userId: string,
    input: {
      name: string;
      description: string;
      subjectId?: string;
      topics: string[];
      institution: string;
      academicLevel: string;
      privacy: 'private' | 'discoverable';
      joinPolicy: 'invitation_only' | 'request' | 'open';
      rules: string;
    }
  ): Promise<ReadingGroup> {
    await this.ensureInitialized();
    const id = generateId('grp');
    const user = await this.findUserById(userId);
    const coverImage = '/src/assets/images/reading_group_books_1797122510453.jpg';
    const group: ReadingGroup = {
      id,
      ownerId: userId,
      name: input.name,
      description: input.description,
      subjectId: input.subjectId ?? null,
      topics: input.topics,
      institution: input.institution,
      academicLevel: input.academicLevel,
      privacy: input.privacy,
      joinPolicy: input.joinPolicy,
      rules: input.rules,
      coverImage,
      memberCount: 1,
      myRole: 'owner',
      createdAt: new Date().toISOString(),
    };
    if (!this.sql) {
      const store = getPreviewStore();
      store.groups.unshift(group);
      store.groupMembers.push({
        groupId: id,
        userId,
        fullName: user?.fullName ?? 'Student',
        username: user?.username ?? 'student',
        institution: user?.institution ?? input.institution,
        academicLevel: user?.academicLevel ?? input.academicLevel,
        avatarUrl: user?.avatarUrl,
        role: 'owner',
        muted: false,
        joinedAt: new Date().toISOString(),
      });
      return group;
    }

    await this.sql`
      INSERT INTO student_workspace.reading_groups (id, owner_id, name, description, subject_id, topics, institution, academic_level, privacy, join_policy, rules, cover_image)
      VALUES (
        ${id}, ${userId}, ${input.name}, ${input.description}, ${input.subjectId ?? null},
        ${JSON.stringify(input.topics)}::jsonb, ${input.institution}, ${input.academicLevel},
        ${input.privacy}, ${input.joinPolicy}, ${input.rules}, ${coverImage}
      )
    `;
    await this.sql`
      INSERT INTO student_workspace.reading_group_members (group_id, user_id, role)
      VALUES (${id}, ${userId}, 'owner')
    `;
    return group;
  }

  async addGroupMember(groupId: string, userId: string, role: ReadingGroupMember['role'] = 'member'): Promise<void> {
    await this.ensureInitialized();
    const user = await this.findUserById(userId);
    if (!user) throw new Error('User not found');
    if (!this.sql) {
      const store = getPreviewStore();
      if (!store.groupMembers.some((m) => m.groupId === groupId && m.userId === userId)) {
        store.groupMembers.push({
          groupId,
          userId,
          fullName: user.fullName,
          username: user.username,
          institution: user.institution,
          academicLevel: user.academicLevel,
          avatarUrl: user.avatarUrl,
          role,
          muted: false,
          joinedAt: new Date().toISOString(),
        });
      }
      return;
    }
    await this.sql`
      INSERT INTO student_workspace.reading_group_members (group_id, user_id, role)
      VALUES (${groupId}, ${userId}, ${role})
      ON CONFLICT (group_id, user_id) DO NOTHING
    `;
  }

  async removeGroupMember(groupId: string, targetUserId: string): Promise<void> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      store.groupMembers = store.groupMembers.filter((m) => !(m.groupId === groupId && m.userId === targetUserId));
      return;
    }
    await this.sql`DELETE FROM student_workspace.reading_group_members WHERE group_id = ${groupId} AND user_id = ${targetUserId}`;
  }

  async purgeExpiredGroupFiles(): Promise<void> {
    await this.ensureInitialized();
    const now = Date.now();
    if (!this.sql) {
      const store = getPreviewStore();
      store.groupChatFiles = store.groupChatFiles.filter((f) => new Date(f.expiresAt).getTime() > now);
      return;
    }
    await this.sql`DELETE FROM student_workspace.reading_group_chat_files WHERE expires_at <= now()`;
  }

  async saveGroupChatFile(input: {
    groupId: string;
    uploadedBy: string;
    filename: string;
    mimeType: string;
    data: Uint8Array;
    retentionHours: number;
  }): Promise<ReadingGroupChatFileMeta> {
    await this.ensureInitialized();
    const sizeBytes = input.data.byteLength;
    if (sizeBytes <= 0 || sizeBytes > 10 * 1024 * 1024) {
      throw new Error('File must be between 1 byte and 10 MB');
    }
    const id = generateId('gfile');
    const now = Date.now();
    const hours = Math.min(24 * 30, Math.max(1, Math.round(input.retentionHours || 168)));
    const expiresAt = new Date(now + hours * 3600_000).toISOString();
    const createdAt = new Date(now).toISOString();
    const uploader = await this.findUserById(input.uploadedBy);
    const meta: ReadingGroupChatFileMeta = {
      id,
      groupId: input.groupId,
      uploadedBy: input.uploadedBy,
      uploadedByName: uploader?.fullName ?? 'Student',
      filename: input.filename,
      mimeType: input.mimeType || 'application/octet-stream',
      sizeBytes,
      expiresAt,
      createdAt,
    };

    if (!this.sql) {
      const store = getPreviewStore();
      store.groupChatFiles.unshift({
        ...meta,
        data: new Uint8Array(input.data),
      });
      return meta;
    }

    await this.sql`
      INSERT INTO student_workspace.reading_group_chat_files (id, group_id, uploaded_by, filename, mime_type, size_bytes, file_data, expires_at)
      VALUES (${id}, ${input.groupId}, ${input.uploadedBy}, ${input.filename}, ${meta.mimeType}, ${sizeBytes}, ${Buffer.from(input.data)}, ${expiresAt})
    `;
    return meta;
  }

  async getGroupChatFile(groupId: string, fileId: string): Promise<{
    id: string;
    groupId: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
    data: Uint8Array;
    expiresAt: string;
  } | null> {
    await this.purgeExpiredGroupFiles();
    if (!this.sql) {
      const found = getPreviewStore().groupChatFiles.find((f) => f.id === fileId && f.groupId === groupId);
      if (!found) return null;
      return {
        id: found.id,
        groupId: found.groupId,
        filename: found.filename,
        mimeType: found.mimeType,
        sizeBytes: found.sizeBytes,
        data: found.data,
        expiresAt: found.expiresAt,
      };
    }
    const rows = await this.sql`
      SELECT id, group_id, filename, mime_type, size_bytes, file_data, expires_at
      FROM student_workspace.reading_group_chat_files
      WHERE id = ${fileId} AND group_id = ${groupId} AND expires_at > now()
      LIMIT 1
    `;
    if (!rows[0]) return null;
    const r = rows[0];
    return {
      id: String(r.id),
      groupId: String(r.group_id),
      filename: String(r.filename),
      mimeType: String(r.mime_type),
      sizeBytes: Number(r.size_bytes),
      data: decodeBytea(r.file_data),
      expiresAt: new Date(String(r.expires_at)).toISOString(),
    };
  }

  async getGroupDetail(groupId: string, userId: string): Promise<{
    group: ReadingGroup;
    members: ReadingGroupMember[];
    posts: ReadingGroupPost[];
    messages: ReadingGroupMessage[];
    materials: ReadingGroupSharedMaterial[];
    chatFiles: ReadingGroupChatFileMeta[];
    topics: ReadingGroupTopic[];
    events: ReadingGroupEvent[];
    invitations: ReadingGroupInvitation[];
    joinRequests: ReadingGroupJoinRequest[];
  } | null> {
    await this.purgeExpiredGroupFiles();
    const membership = await this.getGroupMembership(groupId, userId);
    if (!membership) return null;

    const groups = await this.listGroupsForUser(userId);
    const group = groups.find((g) => g.id === groupId);
    if (!group) return null;

    if (!this.sql) {
      const store = getPreviewStore();
      const members = store.groupMembers.filter((m) => m.groupId === groupId);
      const roleMap = new Map(members.map((m) => [m.userId, m.role]));
      const activeFileIds = new Set(store.groupChatFiles.filter((f) => f.groupId === groupId).map((f) => f.id));
      return {
        group,
        members,
        posts: store.groupPosts.filter((p) => p.groupId === groupId),
        messages: store.groupMessages
          .filter((m) => m.groupId === groupId && !m.deletedAt)
          .map((m) => ({
            ...m,
            senderRole: m.senderRole ?? roleMap.get(m.senderId),
            attachmentFileAvailable: m.attachmentFileId ? activeFileIds.has(m.attachmentFileId) : undefined,
          })),
        materials: store.groupMaterials.filter((m) => m.groupId === groupId),
        chatFiles: store.groupChatFiles
          .filter((f) => f.groupId === groupId)
          .map(({ data: _, ...meta }) => meta),
        topics: store.groupTopics.filter((t) => t.groupId === groupId),
        events: store.groupEvents.filter((e) => e.groupId === groupId),
        invitations: ['owner', 'admin'].includes(membership.role)
          ? store.groupInvitations.filter((i) => i.groupId === groupId && !i.revokedAt)
          : [],
        joinRequests: ['owner', 'admin'].includes(membership.role)
          ? store.groupJoinRequests.filter((r) => r.groupId === groupId && r.status === 'pending')
          : [],
      };
    }

    const memRows = await this.sql`
      SELECT m.*, u.full_name, u.username, u.institution, u.academic_level, u.avatar_url
      FROM student_workspace.reading_group_members m JOIN student_workspace.users u ON u.id = m.user_id
      WHERE m.group_id = ${groupId} ORDER BY m.joined_at ASC
    `;
    const postRows = await this.sql`
      SELECT p.*, u.full_name AS author_name, ks.title AS source_title
      FROM student_workspace.reading_group_posts p
      JOIN student_workspace.users u ON u.id = p.author_id
      LEFT JOIN student_workspace.knowledge_sources ks ON ks.id = p.source_id
      WHERE p.group_id = ${groupId} ORDER BY p.pinned DESC, p.created_at DESC
    `;
    const posts: ReadingGroupPost[] = [];
    for (const pr of postRows) {
      const repRows = await this.sql`
        SELECT r.*, u.full_name AS author_name
        FROM student_workspace.reading_group_post_replies r JOIN student_workspace.users u ON u.id = r.author_id
        WHERE r.post_id = ${String(pr.id)} ORDER BY r.created_at ASC
      `;
      posts.push({
        id: String(pr.id),
        groupId,
        authorId: String(pr.author_id),
        authorName: String(pr.author_name),
        title: String(pr.title),
        body: String(pr.body),
        pinned: Boolean(pr.pinned),
        sourceId: pr.source_id ? String(pr.source_id) : null,
        sourceTitle: pr.source_title ? String(pr.source_title) : null,
        createdAt: new Date(String(pr.created_at)).toISOString(),
        replies: repRows.map((rr) => ({
          id: String(rr.id),
          authorId: String(rr.author_id),
          authorName: String(rr.author_name),
          body: String(rr.body),
          createdAt: new Date(String(rr.created_at)).toISOString(),
        })),
      });
    }

    const msgRows = await this.sql`
      SELECT m.*, COALESCE(u.full_name, 'Fire Counsel Study Assistant') AS sender_name,
             gm.role AS sender_role,
             ks.title AS attachment_title,
             (cf.id IS NOT NULL AND cf.expires_at > now()) AS attachment_file_available
      FROM student_workspace.reading_group_messages m
      LEFT JOIN student_workspace.users u ON u.id = m.sender_id
      LEFT JOIN student_workspace.reading_group_members gm ON gm.group_id = m.group_id AND gm.user_id = m.sender_id
      LEFT JOIN student_workspace.knowledge_sources ks ON ks.id = m.attachment_source_id
      LEFT JOIN student_workspace.reading_group_chat_files cf ON cf.id = m.attachment_file_id
      WHERE m.group_id = ${groupId} AND m.deleted_at IS NULL
      ORDER BY m.created_at ASC LIMIT 100
    `;
    const fileRows = await this.sql`
      SELECT cf.id, cf.group_id, cf.uploaded_by, u.full_name AS uploaded_by_name,
             cf.filename, cf.mime_type, cf.size_bytes, cf.expires_at, cf.created_at
      FROM student_workspace.reading_group_chat_files cf
      JOIN student_workspace.users u ON u.id = cf.uploaded_by
      WHERE cf.group_id = ${groupId} AND cf.expires_at > now()
      ORDER BY cf.created_at DESC
    `;
    const matRows = await this.sql`
      SELECT gm.*, ks.title, ks.source_type, ks.citation, u.full_name AS shared_by_name
      FROM student_workspace.reading_group_shared_materials gm
      JOIN student_workspace.knowledge_sources ks ON ks.id = gm.source_id
      JOIN student_workspace.users u ON u.id = gm.shared_by
      WHERE gm.group_id = ${groupId} ORDER BY gm.created_at DESC
    `;
    const topRows = await this.sql`SELECT * FROM student_workspace.reading_group_topics WHERE group_id = ${groupId} ORDER BY created_at ASC`;
    const evtRows = await this.sql`SELECT * FROM student_workspace.reading_group_events WHERE group_id = ${groupId} ORDER BY starts_at ASC`;
    const invRows = ['owner', 'admin'].includes(membership.role)
      ? await this.sql`SELECT * FROM student_workspace.reading_group_invitations WHERE group_id = ${groupId} AND revoked_at IS NULL ORDER BY created_at DESC`
      : [];
    const reqRows = ['owner', 'admin'].includes(membership.role)
      ? await this.sql`
          SELECT jr.*, u.full_name AS user_name, u.institution AS user_institution
          FROM student_workspace.reading_group_join_requests jr JOIN student_workspace.users u ON u.id = jr.user_id
          WHERE jr.group_id = ${groupId} AND jr.status = 'pending' ORDER BY jr.created_at ASC
        `
      : [];

    return {
      group,
      members: memRows.map((r) => ({
        groupId,
        userId: String(r.user_id),
        fullName: String(r.full_name),
        username: String(r.username),
        institution: String(r.institution),
        academicLevel: String(r.academic_level),
        avatarUrl: r.avatar_url ? String(r.avatar_url) : undefined,
        role: String(r.role) as ReadingGroupMember['role'],
        muted: Boolean(r.muted),
        joinedAt: new Date(String(r.joined_at)).toISOString(),
      })),
      posts,
      messages: msgRows.map((m) => ({
        id: String(m.id),
        groupId,
        senderId: String(m.sender_id),
        senderName: String(m.sender_name),
        senderRole: m.sender_role ? (String(m.sender_role) as ReadingGroupMessage['senderRole']) : undefined,
        body: String(m.body),
        replyToId: m.reply_to_id ? String(m.reply_to_id) : null,
        attachmentSourceId: m.attachment_source_id ? String(m.attachment_source_id) : null,
        attachmentTitle: m.attachment_title ? String(m.attachment_title) : null,
        attachmentFileId: m.attachment_file_id ? String(m.attachment_file_id) : null,
        attachmentFileName: m.attachment_file_name ? String(m.attachment_file_name) : null,
        attachmentFileMimeType: m.attachment_file_mime_type ? String(m.attachment_file_mime_type) : null,
        attachmentFileSizeBytes: m.attachment_file_size_bytes !== null && m.attachment_file_size_bytes !== undefined ? Number(m.attachment_file_size_bytes) : null,
        attachmentFileExpiresAt: m.attachment_file_expires_at ? new Date(String(m.attachment_file_expires_at)).toISOString() : null,
        attachmentFileAvailable: m.attachment_file_id ? Boolean(m.attachment_file_available) : undefined,
        isAiAssistant: Boolean(m.is_ai_assistant),
        editedAt: m.edited_at ? new Date(String(m.edited_at)).toISOString() : null,
        deletedAt: null,
        createdAt: new Date(String(m.created_at)).toISOString(),
      })),
      materials: matRows.map((gm) => ({
        id: String(gm.id),
        groupId,
        sourceId: String(gm.source_id),
        title: String(gm.title),
        sourceType: String(gm.source_type) as SourceType,
        citation: gm.citation ? String(gm.citation) : null,
        sharedBy: String(gm.shared_by),
        sharedByName: String(gm.shared_by_name),
        description: String(gm.description),
        createdAt: new Date(String(gm.created_at)).toISOString(),
      })),
      chatFiles: fileRows.map((f) => ({
        id: String(f.id),
        groupId,
        uploadedBy: String(f.uploaded_by),
        uploadedByName: String(f.uploaded_by_name),
        filename: String(f.filename),
        mimeType: String(f.mime_type),
        sizeBytes: Number(f.size_bytes),
        expiresAt: new Date(String(f.expires_at)).toISOString(),
        createdAt: new Date(String(f.created_at)).toISOString(),
      })),
      topics: topRows.map((t) => ({
        id: String(t.id),
        groupId,
        title: String(t.title),
        targetDate: t.target_date ? new Date(String(t.target_date)).toISOString() : null,
        completedByUsers: (t.completed_by_users as string[]) ?? [],
        createdBy: String(t.created_by),
        createdAt: new Date(String(t.created_at)).toISOString(),
      })),
      events: evtRows.map((e) => ({
        id: String(e.id),
        groupId,
        title: String(e.title),
        description: String(e.description),
        eventType: String(e.event_type) as ReadingGroupEvent['eventType'],
        startsAt: new Date(String(e.starts_at)).toISOString(),
        examId: e.exam_id ? String(e.exam_id) : null,
        createdBy: String(e.created_by),
        createdAt: new Date(String(e.created_at)).toISOString(),
      })),
      invitations: invRows.map((i) => ({
        id: String(i.id),
        groupId,
        token: String(i.token),
        inviteeEmail: i.invitee_email ? String(i.invitee_email) : null,
        maxUses: Number(i.max_uses),
        usesCount: Number(i.uses_count),
        expiresAt: new Date(String(i.expires_at)).toISOString(),
        revokedAt: null,
        createdAt: new Date(String(i.created_at)).toISOString(),
      })),
      joinRequests: reqRows.map((jr) => ({
        id: String(jr.id),
        groupId,
        userId: String(jr.user_id),
        userName: String(jr.user_name),
        userInstitution: String(jr.user_institution),
        message: String(jr.message),
        status: String(jr.status) as ReadingGroupJoinRequest['status'],
        createdAt: new Date(String(jr.created_at)).toISOString(),
      })),
    };
  }

  async addGroupMessage(input: {
    groupId: string;
    senderId: string;
    senderName: string;
    senderRole?: ReadingGroupMessage['senderRole'];
    body: string;
    replyToId?: string | null;
    attachmentSourceId?: string | null;
    attachmentTitle?: string | null;
    attachmentFileId?: string | null;
    attachmentFileName?: string | null;
    attachmentFileMimeType?: string | null;
    attachmentFileSizeBytes?: number | null;
    attachmentFileExpiresAt?: string | null;
    isAiAssistant?: boolean;
  }): Promise<ReadingGroupMessage> {
    await this.ensureInitialized();
    const msg: ReadingGroupMessage = {
      id: generateId('msg'),
      groupId: input.groupId,
      senderId: input.senderId,
      senderName: input.senderName,
      senderRole: input.senderRole,
      body: input.body,
      replyToId: input.replyToId ?? null,
      attachmentSourceId: input.attachmentSourceId ?? null,
      attachmentTitle: input.attachmentTitle ?? null,
      attachmentFileId: input.attachmentFileId ?? null,
      attachmentFileName: input.attachmentFileName ?? null,
      attachmentFileMimeType: input.attachmentFileMimeType ?? null,
      attachmentFileSizeBytes: input.attachmentFileSizeBytes ?? null,
      attachmentFileExpiresAt: input.attachmentFileExpiresAt ?? null,
      attachmentFileAvailable: Boolean(input.attachmentFileId),
      isAiAssistant: Boolean(input.isAiAssistant),
      createdAt: new Date().toISOString(),
    };
    if (!this.sql) {
      getPreviewStore().groupMessages.push(msg);
      return msg;
    }
    await this.sql`
      INSERT INTO student_workspace.reading_group_messages (
        id, group_id, sender_id, body, reply_to_id, attachment_source_id,
        attachment_file_id, attachment_file_name, attachment_file_mime_type, attachment_file_size_bytes, attachment_file_expires_at,
        is_ai_assistant
      )
      VALUES (
        ${msg.id}, ${msg.groupId}, ${msg.senderId}, ${msg.body}, ${msg.replyToId}, ${msg.attachmentSourceId},
        ${msg.attachmentFileId}, ${msg.attachmentFileName}, ${msg.attachmentFileMimeType}, ${msg.attachmentFileSizeBytes}, ${msg.attachmentFileExpiresAt},
        ${msg.isAiAssistant}
      )
    `;
    return msg;
  }

  async shareMaterialToGroup(
    groupId: string,
    userId: string,
    sourceId: string,
    description: string
  ): Promise<ReadingGroupSharedMaterial> {
    await this.ensureInitialized();
    const src = await this.getAccessibleSourceById(userId, sourceId);
    if (!src) throw new Error('Source not accessible');
    const user = await this.findUserById(userId);
    const mat: ReadingGroupSharedMaterial = {
      id: generateId('gmat'),
      groupId,
      sourceId,
      title: src.title,
      sourceType: src.sourceType,
      citation: src.citation,
      sharedBy: userId,
      sharedByName: user?.fullName ?? 'Student',
      description,
      createdAt: new Date().toISOString(),
    };
    if (!this.sql) {
      getPreviewStore().groupMaterials.unshift(mat);
      return mat;
    }
    await this.ensureShareable(src);
    await this.sql`
      INSERT INTO student_workspace.reading_group_shared_materials (id, group_id, source_id, shared_by, description)
      VALUES (${mat.id}, ${groupId}, ${sourceId}, ${userId}, ${description})
    `;
    return mat;
  }

  async addGroupPost(
    groupId: string,
    userId: string,
    input: { title: string; body: string; sourceId?: string | null }
  ): Promise<ReadingGroupPost> {
    await this.ensureInitialized();
    const user = await this.findUserById(userId);
    const src = input.sourceId ? await this.getAccessibleSourceById(userId, input.sourceId) : null;
    const post: ReadingGroupPost = {
      id: generateId('post'),
      groupId,
      authorId: userId,
      authorName: user?.fullName ?? 'Student',
      title: input.title,
      body: input.body,
      pinned: false,
      sourceId: src?.id ?? null,
      sourceTitle: src?.title ?? null,
      createdAt: new Date().toISOString(),
      replies: [],
    };
    if (!this.sql) {
      getPreviewStore().groupPosts.unshift(post);
      return post;
    }
    await this.sql`
      INSERT INTO student_workspace.reading_group_posts (id, group_id, author_id, title, body, source_id)
      VALUES (${post.id}, ${groupId}, ${userId}, ${input.title}, ${input.body}, ${post.sourceId})
    `;
    return post;
  }

  async addPostReply(postId: string, userId: string, body: string): Promise<{ id: string; authorId: string; authorName: string; body: string; createdAt: string }> {
    await this.ensureInitialized();
    const user = await this.findUserById(userId);
    const reply = {
      id: generateId('rep'),
      authorId: userId,
      authorName: user?.fullName ?? 'Student',
      body,
      createdAt: new Date().toISOString(),
    };
    if (!this.sql) {
      const p = getPreviewStore().groupPosts.find((x) => x.id === postId);
      if (p) p.replies.push(reply);
      return reply;
    }
    await this.sql`
      INSERT INTO student_workspace.reading_group_post_replies (id, post_id, author_id, body)
      VALUES (${reply.id}, ${postId}, ${userId}, ${body})
    `;
    return reply;
  }

  async createInvitation(
    groupId: string,
    invitedBy: string,
    input: { inviteeEmail?: string; maxUses?: number; expiresInDays?: number }
  ): Promise<ReadingGroupInvitation> {
    await this.ensureInitialized();
    const inv: ReadingGroupInvitation = {
      id: generateId('inv'),
      groupId,
      token: generateId('fc').replace(/[^a-zA-Z0-9]/g, '').slice(0, 18),
      inviteeEmail: input.inviteeEmail ?? null,
      maxUses: input.maxUses ?? 10,
      usesCount: 0,
      expiresAt: new Date(Date.now() + (input.expiresInDays ?? 7) * 86400_000).toISOString(),
      revokedAt: null,
      createdAt: new Date().toISOString(),
    };
    if (!this.sql) {
      getPreviewStore().groupInvitations.unshift(inv);
      return inv;
    }
    await this.sql`
      INSERT INTO student_workspace.reading_group_invitations (id, group_id, invited_by, invitee_email, token, max_uses, expires_at)
      VALUES (${inv.id}, ${groupId}, ${invitedBy}, ${inv.inviteeEmail}, ${inv.token}, ${inv.maxUses}, ${inv.expiresAt})
    `;
    return inv;
  }

  async revokeInvitation(groupId: string, invitationId: string): Promise<void> {
    await this.ensureInitialized();
    if (!this.sql) {
      const inv = getPreviewStore().groupInvitations.find((i) => i.id === invitationId && i.groupId === groupId);
      if (inv) inv.revokedAt = new Date().toISOString();
      return;
    }
    await this.sql`UPDATE student_workspace.reading_group_invitations SET revoked_at = now() WHERE id = ${invitationId} AND group_id = ${groupId}`;
  }

  async joinViaToken(token: string, userId: string): Promise<ReadingGroup | null> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      const inv = store.groupInvitations.find(
        (i) => i.token === token && !i.revokedAt && i.usesCount < i.maxUses && new Date(i.expiresAt).getTime() > Date.now()
      );
      if (!inv) return null;
      inv.usesCount += 1;
      await this.addGroupMember(inv.groupId, userId, 'member');
      return (await this.listGroupsForUser(userId)).find((g) => g.id === inv.groupId) ?? null;
    }
    const rows = await this.sql`
      SELECT * FROM student_workspace.reading_group_invitations
      WHERE token = ${token} AND revoked_at IS NULL AND uses_count < max_uses AND expires_at > now()
      LIMIT 1
    `;
    if (!rows[0]) return null;
    const inv = rows[0];
    await this.sql`UPDATE student_workspace.reading_group_invitations SET uses_count = uses_count + 1 WHERE id = ${String(inv.id)}`;
    await this.addGroupMember(String(inv.group_id), userId, 'member');
    return (await this.listGroupsForUser(userId)).find((g) => g.id === String(inv.group_id)) ?? null;
  }

  async createJoinRequest(groupId: string, userId: string, message: string): Promise<ReadingGroupJoinRequest> {
    await this.ensureInitialized();
    const user = await this.findUserById(userId);
    const req: ReadingGroupJoinRequest = {
      id: generateId('jreq'),
      groupId,
      userId,
      userName: user?.fullName ?? 'Student',
      userInstitution: user?.institution ?? '',
      message,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    if (!this.sql) {
      getPreviewStore().groupJoinRequests.push(req);
      return req;
    }
    await this.sql`
      INSERT INTO student_workspace.reading_group_join_requests (id, group_id, user_id, message, status)
      VALUES (${req.id}, ${groupId}, ${userId}, ${message}, 'pending')
    `;
    return req;
  }

  async reviewJoinRequest(groupId: string, requestId: string, reviewerId: string, decision: 'approved' | 'declined'): Promise<string | null> {
    await this.ensureInitialized();
    if (!this.sql) {
      const r = getPreviewStore().groupJoinRequests.find((x) => x.id === requestId && x.groupId === groupId);
      if (!r) return null;
      r.status = decision;
      if (decision === 'approved') await this.addGroupMember(groupId, r.userId, 'member');
      return r.userId;
    }
    const rows = await this.sql`
      UPDATE student_workspace.reading_group_join_requests SET status = ${decision}, reviewed_by = ${reviewerId}
      WHERE id = ${requestId} AND group_id = ${groupId}
      RETURNING user_id
    `;
    if (!rows[0]) return null;
    const targetUserId = String(rows[0].user_id);
    if (decision === 'approved') await this.addGroupMember(groupId, targetUserId, 'member');
    return targetUserId;
  }

  async addGroupTopic(groupId: string, userId: string, title: string, targetDate?: string): Promise<ReadingGroupTopic> {
    await this.ensureInitialized();
    const top: ReadingGroupTopic = {
      id: generateId('gtop'),
      groupId,
      title,
      targetDate: targetDate ?? null,
      completedByUsers: [],
      createdBy: userId,
      createdAt: new Date().toISOString(),
    };
    if (!this.sql) {
      getPreviewStore().groupTopics.push(top);
      return top;
    }
    await this.sql`
      INSERT INTO student_workspace.reading_group_topics (id, group_id, title, target_date, completed_by_users, created_by)
      VALUES (${top.id}, ${groupId}, ${title}, ${targetDate ?? null}, '[]'::jsonb, ${userId})
    `;
    return top;
  }

  async toggleGroupTopicComplete(groupId: string, topicId: string, userId: string): Promise<ReadingGroupTopic | null> {
    await this.ensureInitialized();
    if (!this.sql) {
      const t = getPreviewStore().groupTopics.find((x) => x.id === topicId && x.groupId === groupId);
      if (!t) return null;
      if (t.completedByUsers.includes(userId)) {
        t.completedByUsers = t.completedByUsers.filter((id) => id !== userId);
      } else {
        t.completedByUsers.push(userId);
      }
      return t;
    }
    const rows = await this.sql`SELECT * FROM student_workspace.reading_group_topics WHERE id = ${topicId} AND group_id = ${groupId} LIMIT 1`;
    if (!rows[0]) return null;
    const list: string[] = (rows[0].completed_by_users as string[]) ?? [];
    const next = list.includes(userId) ? list.filter((id) => id !== userId) : [...list, userId];
    await this.sql`UPDATE student_workspace.reading_group_topics SET completed_by_users = ${JSON.stringify(next)}::jsonb WHERE id = ${topicId}`;
    return {
      id: topicId,
      groupId,
      title: String(rows[0].title),
      targetDate: rows[0].target_date ? new Date(String(rows[0].target_date)).toISOString() : null,
      completedByUsers: next,
      createdBy: String(rows[0].created_by),
      createdAt: new Date(String(rows[0].created_at)).toISOString(),
    };
  }

  async addGroupEvent(
    groupId: string,
    userId: string,
    input: { title: string; description: string; eventType: ReadingGroupEvent['eventType']; startsAt: string }
  ): Promise<ReadingGroupEvent> {
    await this.ensureInitialized();
    const evt: ReadingGroupEvent = {
      id: generateId('gevt'),
      groupId,
      title: input.title,
      description: input.description,
      eventType: input.eventType,
      startsAt: input.startsAt,
      examId: null,
      createdBy: userId,
      createdAt: new Date().toISOString(),
    };
    if (!this.sql) {
      getPreviewStore().groupEvents.push(evt);
      return evt;
    }
    await this.sql`
      INSERT INTO student_workspace.reading_group_events (id, group_id, title, description, event_type, starts_at, created_by)
      VALUES (${evt.id}, ${groupId}, ${input.title}, ${input.description}, ${input.eventType}, ${input.startsAt}, ${userId})
    `;
    return evt;
  }

  async reportGroupContent(groupId: string, reporterId: string, targetType: string, targetId: string, reason: string): Promise<void> {
    await this.ensureInitialized();
    const id = generateId('rep');
    if (!this.sql) {
      getPreviewStore().groupReports.push({ id, groupId, reporterId, targetType, targetId, reason, status: 'open', createdAt: new Date().toISOString() });
      return;
    }
    await this.sql`
      INSERT INTO student_workspace.reading_group_reports (id, group_id, reporter_id, target_type, target_id, reason)
      VALUES (${id}, ${groupId}, ${reporterId}, ${targetType}, ${targetId}, ${reason})
    `;
  }

  // ---- NOTIFICATIONS & PREFERENCES ----

  async listNotifications(userId: string): Promise<NotificationRecord[]> {
    await this.ensureInitialized();
    if (!this.sql) {
      return getPreviewStore().notifications
        .filter((n) => n.userId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    const rows = await this.sql`
      SELECT * FROM student_workspace.notifications WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 60
    `;
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      type: String(r.type),
      title: String(r.title),
      body: String(r.body),
      targetType: r.target_type ? String(r.target_type) : null,
      targetId: r.target_id ? String(r.target_id) : null,
      readAt: r.read_at ? new Date(String(r.read_at)).toISOString() : null,
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
  }

  async createNotification(input: {
    userId: string;
    type: string;
    title: string;
    body: string;
    targetType?: string;
    targetId?: string;
    idempotencyKey: string;
  }): Promise<NotificationRecord | null> {
    await this.ensureInitialized();
    const id = generateId('notif');
    const rec: NotificationRecord = {
      id,
      userId: input.userId,
      type: input.type,
      title: input.title,
      body: input.body,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      readAt: null,
      createdAt: new Date().toISOString(),
    };
    if (!this.sql) {
      const store = getPreviewStore();
      if (store.notificationIdempotency.has(input.idempotencyKey)) return null;
      store.notificationIdempotency.add(input.idempotencyKey);
      store.notifications.unshift(rec);
      return rec;
    }
    const rows = await this.sql`
      INSERT INTO student_workspace.notifications (id, user_id, type, title, body, target_type, target_id, idempotency_key)
      VALUES (${id}, ${input.userId}, ${input.type}, ${input.title}, ${input.body}, ${input.targetType ?? null}, ${input.targetId ?? null}, ${input.idempotencyKey})
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING id
    `;
    if (rows.length === 0) return null;
    return rec;
  }

  async markNotificationRead(userId: string, notificationId: string): Promise<void> {
    await this.ensureInitialized();
    if (!this.sql) {
      const n = getPreviewStore().notifications.find((x) => x.id === notificationId && x.userId === userId);
      if (n && !n.readAt) n.readAt = new Date().toISOString();
      return;
    }
    await this.sql`UPDATE student_workspace.notifications SET read_at = now() WHERE id = ${notificationId} AND user_id = ${userId} AND read_at IS NULL`;
  }

  async markAllNotificationsRead(userId: string): Promise<void> {
    await this.ensureInitialized();
    if (!this.sql) {
      const now = new Date().toISOString();
      getPreviewStore().notifications.forEach((n) => {
        if (n.userId === userId && !n.readAt) n.readAt = now;
      });
      return;
    }
    await this.sql`UPDATE student_workspace.notifications SET read_at = now() WHERE user_id = ${userId} AND read_at IS NULL`;
  }

  async getNotificationPreferences(userId: string): Promise<NotificationPreferences> {
    await this.ensureInitialized();
    if (!this.sql) {
      return getPreviewStore().preferences.get(userId) ?? DEFAULT_PREFS(userId);
    }
    const rows = await this.sql`SELECT * FROM student_workspace.notification_preferences WHERE user_id = ${userId} LIMIT 1`;
    if (!rows[0]) return DEFAULT_PREFS(userId);
    const r = rows[0];
    return {
      userId,
      emailEnabled: Boolean(r.email_enabled),
      examReminders: Boolean(r.exam_reminders),
      resultsReady: Boolean(r.results_ready),
      groupChatMode: String(r.group_chat_mode) as NotificationPreferences['groupChatMode'],
      groupDiscussions: Boolean(r.group_discussions),
      sharedMaterials: Boolean(r.shared_materials),
    };
  }

  async updateNotificationPreferences(userId: string, patch: Partial<NotificationPreferences>): Promise<NotificationPreferences> {
    await this.ensureInitialized();
    const current = await this.getNotificationPreferences(userId);
    const next: NotificationPreferences = { ...current, ...patch, userId };
    if (!this.sql) {
      getPreviewStore().preferences.set(userId, next);
      return next;
    }
    await this.sql`
      INSERT INTO student_workspace.notification_preferences (user_id, email_enabled, exam_reminders, results_ready, group_chat_mode, group_discussions, shared_materials, updated_at)
      VALUES (${userId}, ${next.emailEnabled}, ${next.examReminders}, ${next.resultsReady}, ${next.groupChatMode}, ${next.groupDiscussions}, ${next.sharedMaterials}, now())
      ON CONFLICT (user_id) DO UPDATE SET
        email_enabled = EXCLUDED.email_enabled,
        exam_reminders = EXCLUDED.exam_reminders,
        results_ready = EXCLUDED.results_ready,
        group_chat_mode = EXCLUDED.group_chat_mode,
        group_discussions = EXCLUDED.group_discussions,
        shared_materials = EXCLUDED.shared_materials,
        updated_at = now()
    `;
    return next;
  }

  async logAudit(actorId: string, action: string, resourceType: string, resourceId: string, details: unknown = {}): Promise<void> {
    await this.ensureInitialized();
    const id = generateId('aud');
    if (!this.sql) {
      getPreviewStore().auditLogs.push({ id, actorId, action, resourceType, resourceId, details, createdAt: new Date().toISOString() });
      return;
    }
    await this.sql`
      INSERT INTO student_workspace.audit_logs (id, actor_id, action, resource_type, resource_id, details)
      VALUES (${id}, ${actorId}, ${action}, ${resourceType}, ${resourceId}, ${JSON.stringify(details)}::jsonb)
    `;
  }

  // ---- WORKSPACE CONFIG & ADMIN STUDIO ----

  private mergeWithDefaultConfig(raw: Partial<PublishedWorkspaceConfig> | null | undefined): PublishedWorkspaceConfig {
    const def = DEFAULT_PUBLISHED_WORKSPACE_CONFIG;
    return {
      copy: { ...def.copy, ...(raw?.copy ?? {}) },
      workspace: { ...def.workspace, ...(raw?.workspace ?? {}) },
      ai: {
        ...def.ai,
        ...(raw?.ai ?? {}),
        enabledProviders: { ...def.ai.enabledProviders, ...(raw?.ai?.enabledProviders ?? {}) },
        models: { ...def.ai.models, ...(raw?.ai?.models ?? {}) },
        systemPrompts: { ...def.ai.systemPrompts, ...(raw?.ai?.systemPrompts ?? {}) },
        fallbackOrder: Array.isArray(raw?.ai?.fallbackOrder) && raw.ai.fallbackOrder.length === 3
          ? raw.ai.fallbackOrder
          : [...def.ai.fallbackOrder],
      },
    };
  }

  async getAdminConfigBundle(): Promise<AdminWorkspaceConfigBundle> {
    await this.ensureInitialized();
    if (!this.sql) {
      return structuredClone(getPreviewStore().workspaceConfig);
    }
    const rows = await this.sql`SELECT * FROM student_workspace.workspace_config WHERE id = 'global' LIMIT 1`;
    if (!rows[0]) {
      const nowIso = new Date().toISOString();
      const defJson = JSON.stringify(DEFAULT_PUBLISHED_WORKSPACE_CONFIG);
      await this.sql`
        INSERT INTO student_workspace.workspace_config (id, version, draft_config, published_config, published_at, updated_at)
        VALUES ('global', 1, ${defJson}::jsonb, ${defJson}::jsonb, now(), now())
        ON CONFLICT (id) DO NOTHING
      `;
      return {
        version: 1,
        publishedAt: nowIso,
        updatedAt: nowIso,
        published: structuredClone(DEFAULT_PUBLISHED_WORKSPACE_CONFIG),
        draft: structuredClone(DEFAULT_PUBLISHED_WORKSPACE_CONFIG),
      };
    }
    const r = rows[0];
    return {
      version: Number(r.version ?? 1),
      publishedAt: r.published_at ? new Date(String(r.published_at)).toISOString() : null,
      updatedAt: new Date(String(r.updated_at)).toISOString(),
      published: this.mergeWithDefaultConfig(r.published_config as Partial<PublishedWorkspaceConfig>),
      draft: this.mergeWithDefaultConfig(r.draft_config as Partial<PublishedWorkspaceConfig>),
    };
  }

  async getPublicWorkspaceConfig(): Promise<PublicWorkspaceConfig> {
    const bundle = await this.getAdminConfigBundle();
    return {
      version: bundle.version,
      publishedAt: bundle.publishedAt,
      copy: bundle.published.copy,
      workspace: bundle.published.workspace,
    };
  }

  async getPublishedAiSetup() {
    const bundle = await this.getAdminConfigBundle();
    return bundle.published.ai;
  }

  async saveDraftWorkspaceConfig(actorId: string, draftPatch: PublishedWorkspaceConfig): Promise<AdminWorkspaceConfigBundle> {
    await this.ensureInitialized();
    const merged = this.mergeWithDefaultConfig(draftPatch);
    if (!this.sql) {
      const store = getPreviewStore();
      store.workspaceConfig.draft = merged;
      store.workspaceConfig.updatedAt = new Date().toISOString();
      await this.logAudit(actorId, 'admin.config_draft_saved', 'workspace_config', 'global');
      return structuredClone(store.workspaceConfig);
    }
    await this.getAdminConfigBundle();
    await this.sql`
      UPDATE student_workspace.workspace_config
      SET draft_config = ${JSON.stringify(merged)}::jsonb, updated_by = ${actorId}, updated_at = now()
      WHERE id = 'global'
    `;
    await this.logAudit(actorId, 'admin.config_draft_saved', 'workspace_config', 'global');
    return this.getAdminConfigBundle();
  }

  async publishWorkspaceConfig(actorId: string, configToPublish?: PublishedWorkspaceConfig): Promise<AdminWorkspaceConfigBundle> {
    await this.ensureInitialized();
    const current = await this.getAdminConfigBundle();
    const merged = this.mergeWithDefaultConfig(configToPublish ?? current.draft);
    if (!this.sql) {
      const store = getPreviewStore();
      const nowIso = new Date().toISOString();
      store.workspaceConfig = {
        version: current.version + 1,
        publishedAt: nowIso,
        updatedAt: nowIso,
        draft: structuredClone(merged),
        published: structuredClone(merged),
      };
      await this.logAudit(actorId, 'admin.config_published', 'workspace_config', 'global', { version: store.workspaceConfig.version });
      return structuredClone(store.workspaceConfig);
    }
    const jsonStr = JSON.stringify(merged);
    await this.sql`
      UPDATE student_workspace.workspace_config
      SET draft_config = ${jsonStr}::jsonb,
          published_config = ${jsonStr}::jsonb,
          version = version + 1,
          published_at = now(),
          updated_by = ${actorId},
          updated_at = now()
      WHERE id = 'global'
    `;
    await this.logAudit(actorId, 'admin.config_published', 'workspace_config', 'global', { version: current.version + 1 });
    return this.getAdminConfigBundle();
  }

  async resetWorkspaceConfigToDefaults(actorId: string, publishNow: boolean): Promise<AdminWorkspaceConfigBundle> {
    if (publishNow) {
      return this.publishWorkspaceConfig(actorId, structuredClone(DEFAULT_PUBLISHED_WORKSPACE_CONFIG));
    }
    return this.saveDraftWorkspaceConfig(actorId, structuredClone(DEFAULT_PUBLISHED_WORKSPACE_CONFIG));
  }

  async adminListUsers(): Promise<UserProfile[]> {
    await this.ensureInitialized();
    if (!this.sql) {
      return getPreviewStore().users.map((u) => ({ ...u }));
    }
    const rows = await this.sql`SELECT id, email, username, full_name, institution, academic_level, avatar_url, role FROM student_workspace.users ORDER BY created_at DESC`;
    return rows.map(mapUserProfile);
  }

  async adminUpdateUser(userId: string, patch: { fullName?: string; institution?: string; academicLevel?: string; role?: UserProfile['role'] }): Promise<UserProfile | null> {
    await this.ensureInitialized();
    const cur = await this.findUserById(userId);
    if (!cur) return null;
    const next: UserProfile = {
      ...cur,
      fullName: patch.fullName ?? cur.fullName,
      institution: patch.institution ?? cur.institution,
      academicLevel: patch.academicLevel ?? cur.academicLevel,
      role: patch.role ?? cur.role,
    };
    if (!this.sql) {
      const u = getPreviewStore().users.find((x) => x.id === userId);
      if (u) Object.assign(u, next);
      return next;
    }
    await this.sql`
      UPDATE student_workspace.users SET
        full_name = ${next.fullName},
        institution = ${next.institution},
        academic_level = ${next.academicLevel},
        role = ${next.role}
      WHERE id = ${userId}
    `;
    return next;
  }

  async adminDeleteUser(userId: string): Promise<boolean> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      const idx = store.users.findIndex((u) => u.id === userId);
      if (idx === -1) return false;
      store.users.splice(idx, 1);
      return true;
    }
    const res = await this.sql`DELETE FROM student_workspace.users WHERE id = ${userId} RETURNING id`;
    return res.length > 0;
  }

  async adminUpsertSubject(subject: SubjectRecord): Promise<SubjectRecord> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      const idx = store.subjects.findIndex((s) => s.id === subject.id);
      if (idx >= 0) store.subjects[idx] = subject;
      else store.subjects.push(subject);
      return subject;
    }
    await this.sql`
      INSERT INTO student_workspace.subjects (id, code, name, jurisdiction, description)
      VALUES (${subject.id}, ${subject.code}, ${subject.name}, ${subject.jurisdiction}, ${subject.description})
      ON CONFLICT (id) DO UPDATE SET
        code = EXCLUDED.code,
        name = EXCLUDED.name,
        jurisdiction = EXCLUDED.jurisdiction,
        description = EXCLUDED.description
    `;
    return subject;
  }

  async adminDeleteSubject(subjectId: string): Promise<boolean> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      const idx = store.subjects.findIndex((s) => s.id === subjectId);
      if (idx === -1) return false;
      store.subjects.splice(idx, 1);
      return true;
    }
    const res = await this.sql`DELETE FROM student_workspace.subjects WHERE id = ${subjectId} RETURNING id`;
    return res.length > 0;
  }

  async adminListAllSources(): Promise<KnowledgeSource[]> {
    await this.ensureInitialized();
    if (!this.sql) {
      return [...getPreviewStore().sources].sort((a, b) => a.title.localeCompare(b.title));
    }
    const rows = await this.sql`SELECT * FROM student_workspace.knowledge_sources WHERE owner_id IS NULL AND visibility <> 'library' ORDER BY subject_id, title ASC`;
    return rows.map(mapSourceRow);
  }

  async adminUpsertSource(input: Omit<KnowledgeSource, 'id' | 'createdAt'> & { id?: string }): Promise<KnowledgeSource> {
    await this.ensureInitialized();
    const id = input.id && input.id.trim() ? input.id.trim() : generateId('src');
    const summary = input.contentSummary?.trim() || input.contentFull.slice(0, 260);
    const createdAt = new Date().toISOString();
    const full: KnowledgeSource = { ...input, id, contentSummary: summary, createdAt };
    if (!this.sql) {
      const store = getPreviewStore();
      const idx = store.sources.findIndex((s) => s.id === id);
      if (idx >= 0) store.sources[idx] = { ...store.sources[idx], ...full, createdAt: store.sources[idx].createdAt };
      else store.sources.unshift(full);
      return full;
    }
    await this.sql`
      INSERT INTO student_workspace.knowledge_sources (
        id, subject_id, parent_id, source_type, title, citation, court, year,
        jurisdiction, content_full, content_summary, coverage_completeness,
        verification_status, visibility, owner_id, keywords
      ) VALUES (
        ${id}, ${full.subjectId}, ${full.parentId ?? null}, ${full.sourceType}, ${full.title},
        ${full.citation ?? null}, ${full.court ?? null}, ${full.year ?? null},
        ${full.jurisdiction}, ${full.contentFull}, ${summary}, ${full.coverageCompleteness},
        ${full.verificationStatus}, ${full.visibility}, ${full.ownerId ?? null}, ${full.keywords}
      )
      ON CONFLICT (id) DO UPDATE SET
        subject_id = EXCLUDED.subject_id,
        source_type = EXCLUDED.source_type,
        title = EXCLUDED.title,
        citation = EXCLUDED.citation,
        court = EXCLUDED.court,
        year = EXCLUDED.year,
        jurisdiction = EXCLUDED.jurisdiction,
        content_full = EXCLUDED.content_full,
        content_summary = EXCLUDED.content_summary,
        coverage_completeness = EXCLUDED.coverage_completeness,
        verification_status = EXCLUDED.verification_status,
        visibility = EXCLUDED.visibility,
        keywords = EXCLUDED.keywords
    `;
    return full;
  }

  async adminDeleteSource(sourceId: string): Promise<boolean> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      const idx = store.sources.findIndex((s) => s.id === sourceId);
      if (idx === -1) return false;
      store.sources.splice(idx, 1);
      return true;
    }
    const res = await this.sql`DELETE FROM student_workspace.knowledge_sources WHERE id = ${sourceId} RETURNING id`;
    return res.length > 0;
  }

  async adminListAllExams(): Promise<ExamRecord[]> {
    await this.ensureInitialized();
    if (!this.sql) {
      return [...getPreviewStore().exams].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    const rows = await this.sql`
      SELECT e.*, s.name AS subject_name FROM student_workspace.exams e
      LEFT JOIN student_workspace.subjects s ON s.id = e.subject_id ORDER BY e.created_at DESC LIMIT 200
    `;
    return this.hydrateExams(rows);
  }

  async adminUpdateExam(examId: string, patch: { title?: string; description?: string; instructions?: string; status?: ExamRecord['status']; durationMinutes?: number; totalMarks?: number; passMark?: number }): Promise<ExamRecord | null> {
    await this.ensureInitialized();
    if (!this.sql) {
      const ex = getPreviewStore().exams.find((e) => e.id === examId);
      if (!ex) return null;
      Object.assign(ex, patch, { updatedAt: new Date().toISOString() });
      return structuredClone(ex);
    }
    const rows = await this.sql`SELECT owner_id FROM student_workspace.exams WHERE id = ${examId} LIMIT 1`;
    if (!rows[0]) return null;
    const ownerId = String(rows[0].owner_id);
    const cur = await this.getExamById(examId, ownerId);
    if (!cur) return null;
    await this.sql`
      UPDATE student_workspace.exams SET
        title = ${patch.title ?? cur.title},
        description = ${patch.description ?? cur.description},
        instructions = ${patch.instructions ?? cur.instructions},
        status = ${patch.status ?? cur.status},
        duration_minutes = ${patch.durationMinutes ?? cur.durationMinutes},
        total_marks = ${patch.totalMarks ?? cur.totalMarks},
        pass_mark = ${patch.passMark ?? cur.passMark},
        updated_at = now()
      WHERE id = ${examId}
    `;
    return this.getExamById(examId, ownerId);
  }

  async adminDeleteExam(examId: string): Promise<boolean> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      const idx = store.exams.findIndex((e) => e.id === examId);
      if (idx === -1) return false;
      store.exams.splice(idx, 1);
      return true;
    }
    const res = await this.sql`DELETE FROM student_workspace.exams WHERE id = ${examId} RETURNING id`;
    return res.length > 0;
  }

  async adminListAllGroups(): Promise<ReadingGroup[]> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      return store.groups.map((g) => ({
        ...g,
        memberCount: store.groupMembers.filter((m) => m.groupId === g.id).length,
      }));
    }
    const rows = await this.sql`
      SELECT g.*, s.name AS subject_name,
        (SELECT COUNT(*)::int FROM student_workspace.reading_group_members gm WHERE gm.group_id = g.id) AS member_count
      FROM student_workspace.reading_groups g
      LEFT JOIN student_workspace.subjects s ON s.id = g.subject_id
      ORDER BY g.created_at DESC
    `;
    return rows.map((r) => ({
      id: String(r.id),
      ownerId: String(r.owner_id),
      name: String(r.name),
      description: String(r.description),
      subjectId: r.subject_id ? String(r.subject_id) : null,
      subjectName: r.subject_name ? String(r.subject_name) : undefined,
      topics: Array.isArray(r.topics) ? (r.topics as string[]) : [],
      institution: String(r.institution),
      academicLevel: String(r.academic_level),
      privacy: String(r.privacy) as ReadingGroup['privacy'],
      joinPolicy: String(r.join_policy) as ReadingGroup['joinPolicy'],
      rules: String(r.rules),
      coverImage: r.cover_image ? String(r.cover_image) : null,
      memberCount: Number(r.member_count ?? 0),
      myRole: 'admin',
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
  }

  async adminUpdateGroup(groupId: string, patch: Partial<Pick<ReadingGroup, 'name' | 'description' | 'privacy' | 'joinPolicy' | 'rules'>>): Promise<ReadingGroup | null> {
    await this.ensureInitialized();
    if (!this.sql) {
      const g = getPreviewStore().groups.find((x) => x.id === groupId);
      if (!g) return null;
      Object.assign(g, patch);
      return structuredClone(g);
    }
    const list = await this.adminListAllGroups();
    const cur = list.find((g) => g.id === groupId);
    if (!cur) return null;
    await this.sql`
      UPDATE student_workspace.reading_groups SET
        name = ${patch.name ?? cur.name},
        description = ${patch.description ?? cur.description},
        privacy = ${patch.privacy ?? cur.privacy},
        join_policy = ${patch.joinPolicy ?? cur.joinPolicy},
        rules = ${patch.rules ?? cur.rules},
        updated_at = now()
      WHERE id = ${groupId}
    `;
    const updated = await this.adminListAllGroups();
    return updated.find((g) => g.id === groupId) ?? null;
  }

  async adminDeleteGroup(groupId: string): Promise<boolean> {
    await this.ensureInitialized();
    if (!this.sql) {
      const store = getPreviewStore();
      const idx = store.groups.findIndex((g) => g.id === groupId);
      if (idx === -1) return false;
      store.groups.splice(idx, 1);
      return true;
    }
    const res = await this.sql`DELETE FROM student_workspace.reading_groups WHERE id = ${groupId} RETURNING id`;
    return res.length > 0;
  }

  async listAuditLogs(limit = 50): Promise<AdminAuditLogRecord[]> {
    await this.ensureInitialized();
    if (!this.sql) {
      return [...getPreviewStore().auditLogs]
        .slice(-limit)
        .reverse()
        .map((a) => ({
          id: a.id,
          actorId: a.actorId,
          action: a.action,
          resourceType: a.resourceType,
          resourceId: a.resourceId,
          details: (a.details as Record<string, unknown>) ?? {},
          createdAt: a.createdAt,
        }));
    }
    const rows = await this.sql`SELECT * FROM student_workspace.audit_logs ORDER BY created_at DESC LIMIT ${limit}`;
    return rows.map((r) => ({
      id: String(r.id),
      actorId: String(r.actor_id ?? ''),
      action: String(r.action),
      resourceType: String(r.resource_type),
      resourceId: String(r.resource_id),
      details: (r.details as Record<string, unknown>) ?? {},
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
  }
}

function mapUserProfile(r: Record<string, unknown>): UserProfile {
  return {
    id: String(r.id),
    email: String(r.email),
    username: String(r.username),
    fullName: String(r.full_name),
    institution: String(r.institution),
    academicLevel: String(r.academic_level),
    avatarUrl: r.avatar_url ? String(r.avatar_url) : undefined,
    role: String(r.role) as UserProfile['role'],
  };
}

function mapSourceRow(r: Record<string, unknown>): KnowledgeSource {
  return {
    id: String(r.id),
    subjectId: String(r.subject_id),
    parentId: r.parent_id ? String(r.parent_id) : null,
    sourceType: String(r.source_type) as SourceType,
    title: String(r.title),
    citation: r.citation ? String(r.citation) : null,
    court: r.court ? String(r.court) : null,
    year: r.year !== null && r.year !== undefined ? Number(r.year) : null,
    jurisdiction: String(r.jurisdiction),
    contentFull: String(r.content_full),
    contentSummary: String(r.content_summary),
    coverageCompleteness: String(r.coverage_completeness) as KnowledgeSource['coverageCompleteness'],
    verificationStatus: String(r.verification_status) as KnowledgeSource['verificationStatus'],
    visibility: String(r.visibility) as KnowledgeSource['visibility'],
    ownerId: r.owner_id ? String(r.owner_id) : null,
    keywords: Array.isArray(r.keywords) ? (r.keywords as string[]) : [],
    createdAt: new Date(String(r.created_at)).toISOString(),
  };
}
