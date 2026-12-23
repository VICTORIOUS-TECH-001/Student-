// Fire Counsel's published library, read live from the shared database. A
// student sees exactly the materials Fire Counsel lets that student see.
import type { DatabaseDriver } from './database.ts';
import { materialAccessSql } from './firecounsel/materialAccess.js';
import type { KnowledgeSource, SourceType } from '../shared/types.ts';

export const LIBRARY_PREFIX = 'fc-';
const READER_LIMIT = 60_000;
const AI_LIMIT = 9_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const MATERIAL_TYPES: Record<string, string> = {
  lecture_note: 'Lecture note', textbook: 'Textbook', handout: 'Handout', case_material: 'Case material',
  statute: 'Statute', past_question: 'Past question', marking_scheme: 'Marking scheme',
  course_outline: 'Course outline', model_answer: 'Model answer',
};

// $1 is always the student's Firebase UID.
const ACCOUNT = `JOIN app_users account ON account.firebase_uid = $1 AND account.account_status = 'active'`;
const LATEST = `LEFT JOIN LATERAL (
  SELECT v.id, v.extracted_text FROM material_versions v WHERE v.material_id = m.id ORDER BY v.version_number DESC LIMIT 1
) latest ON TRUE`;
const readableSource = (column: string) =>
  `(${column} IS NULL OR EXISTS (SELECT 1 FROM materials m WHERE m.id = ${column} AND ${materialAccessSql('m', 'account')}))`;
const CASE_TEXT = `concat_ws(E'\\n\\n', 'Facts: ' || NULLIF(k.material_facts, ''), 'Issues: ' || NULLIF(k.legal_issues, ''),
  'Decision: ' || NULLIF(k.decision, ''), 'Ratio decidendi: ' || NULLIF(k.ratio_decidendi, ''), 'Obiter dicta: ' || NULLIF(k.obiter_dicta, ''))`;
const STATUTE_TEXT = `concat_ws(E'\\n\\n', section.full_text, 'Legal effect: ' || NULLIF(section.legal_effect, ''), 'Amendment: ' || NULLIF(section.amendment_note, ''))`;

const MATERIALS = `
  SELECT 'fc-material-' || m.id AS id, m.title, m.material_type, m.access_scope, m.description, m.created_at,
    CASE WHEN course.is_published THEN 'course-' || course.id ELSE 'law-library' END AS subject_id,
    latest.id AS version_id, latest.extracted_text, first_chunk.content AS excerpt
  FROM materials m ${ACCOUNT} ${LATEST}
  LEFT JOIN courses course ON course.id = m.course_id
  LEFT JOIN LATERAL (
    SELECT mc.content FROM material_chunks mc WHERE mc.material_id = m.id
      AND (mc.version_id IS NULL OR mc.version_id = latest.id) ORDER BY mc.chunk_number LIMIT 1
  ) first_chunk ON TRUE
  WHERE ${materialAccessSql('m', 'account')} AND (first_chunk.content IS NOT NULL OR latest.extracted_text <> '')`;
const CASES = `
  SELECT 'fc-case-' || k.id AS id, k.case_name AS title, k.citation, k.court, k.year, k.jurisdiction, k.created_at,
    ${CASE_TEXT} AS body,
    COALESCE((SELECT s.id FROM student_workspace.subjects s
      WHERE lower(s.name) = lower(k.subject_area) AND s.id NOT LIKE 'custom-%' ORDER BY s.id LIMIT 1), 'law-library') AS subject_id
  FROM legal_cases k ${ACCOUNT}
  WHERE k.verification_status = 'verified' AND ${readableSource('k.source_material_id')}`;
const STATUTES = `
  SELECT 'fc-statute-' || section.id AS id, statute.title || ', s ' || section.section_number AS title, section.heading,
    statute.jurisdiction, statute.year, section.created_at, ${STATUTE_TEXT} AS body
  FROM statute_sections section JOIN statutes statute ON statute.id = section.statute_id ${ACCOUNT}
  WHERE statute.verification_status = 'verified' AND ${readableSource('statute.source_material_id')}`;

const shorten = (value: unknown, max: number) => {
  const text = String(value ?? '').trim();
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
};

function base(row: Record<string, any>, sourceType: SourceType, body: string, limit: number): KnowledgeSource {
  return {
    id: String(row.id), subjectId: String(row.subject_id ?? 'law-library'), parentId: null, sourceType, title: String(row.title),
    citation: row.citation ?? null, court: row.court ?? null, year: row.year == null ? null : Number(row.year),
    jurisdiction: String(row.jurisdiction ?? 'Nigeria'), contentFull: shorten(body, limit), contentSummary: shorten(body, 260),
    coverageCompleteness: 'full', verificationStatus: 'verified', visibility: 'public', ownerId: null, keywords: [],
    createdAt: new Date(row.created_at ?? 0).toISOString(),
  };
}

function fromMaterial(row: Record<string, any>, body: string, limit: number): KnowledgeSource {
  const source = base(row, 'document', body, limit);
  source.citation = `Fire Counsel library · ${MATERIAL_TYPES[row.material_type] ?? 'Material'}`;
  if (row.description) source.contentSummary = shorten(row.description, 260);
  // Institution and private items may be read, but not passed on to a group.
  if (row.access_scope !== 'platform') source.keywords = ['members-only'];
  return source;
}

const fromStatute = (row: Record<string, any>, limit: number): KnowledgeSource => {
  const source = base(row, 'statute_section', row.body, limit);
  source.citation = row.heading || null;
  return source;
};

export class SharedLibrary {
  constructor(private readonly driver: DatabaseDriver) {}

  private async rows(text: string, values: unknown[]): Promise<Record<string, any>[]> {
    return (await this.driver.pool.query(text, values)).rows;
  }

  /** Everything the student may read, as short excerpts. */
  async list(uid: string): Promise<KnowledgeSource[]> {
    const [materials, cases, statutes] = await Promise.all([
      this.rows(`SELECT id, title, material_type, access_scope, description, created_at, subject_id,
        LEFT(COALESCE(excerpt, extracted_text), 700) AS excerpt FROM (${MATERIALS}) x ORDER BY created_at DESC LIMIT 400`, [uid]),
      this.rows(`SELECT id, title, citation, court, year, jurisdiction, created_at, subject_id, LEFT(body, 700) AS body FROM (${CASES}) x WHERE body <> '' ORDER BY title LIMIT 400`, [uid]),
      this.rows(`SELECT id, title, heading, jurisdiction, year, created_at, LEFT(body, 700) AS body FROM (${STATUTES}) x ORDER BY title LIMIT 400`, [uid]),
    ]);
    return [
      ...materials.map((r) => fromMaterial(r, r.excerpt, 600)),
      ...cases.map((r) => base(r, 'case', r.body, 600)),
      ...statutes.map((r) => fromStatute(r, 600)),
    ];
  }

  /** One item with its full reading text. */
  async open(uid: string, id: string): Promise<KnowledgeSource | null> {
    const [, kind, key] = /^fc-(material|case|statute)-(.+)$/.exec(id) ?? [];
    if (!key || !UUID.test(key)) return null;
    if (kind === 'case') {
      const [row] = await this.rows(`${CASES} AND k.id = $2`, [uid, key]);
      return row ? base(row, 'case', row.body, READER_LIMIT) : null;
    }
    if (kind === 'statute') {
      const [row] = await this.rows(`${STATUTES} AND section.id = $2`, [uid, key]);
      return row ? fromStatute(row, READER_LIMIT) : null;
    }
    const [row] = await this.rows(`${MATERIALS} AND m.id = $2`, [uid, key]);
    if (!row) return null;
    let text = String(row.extracted_text ?? '').trim();
    if (!text) {
      const chunks = await this.rows(
        `SELECT content FROM material_chunks WHERE material_id = $1 AND (version_id IS NULL OR version_id = $2) ORDER BY chunk_number LIMIT 200`,
        [key, row.version_id]);
      text = chunks.map((c) => c.content).join('\n\n');
    }
    const source = fromMaterial(row, text, READER_LIMIT);
    if (text.length > READER_LIMIT) source.coverageCompleteness = 'partial';
    return source;
  }

  /** The passages of one listed item that best match an examination topic, for the AI. */
  async passages(uid: string, listed: KnowledgeSource, topic: string): Promise<KnowledgeSource> {
    const full = await this.open(uid, listed.id);
    if (!full) return listed;
    if (full.contentFull.length <= AI_LIMIT || !listed.id.startsWith('fc-material-')) {
      return { ...full, contentFull: full.contentFull.slice(0, AI_LIMIT) };
    }
    // "offer or acceptance" finds a passage on either topic, not only on both.
    const query = [...new Set(topic.toLowerCase().match(/[a-z]{4,}/g) ?? [])].slice(0, 24).join(' or ');
    const chunks = await this.rows(
      `SELECT mc.chunk_number, mc.content, ts_rank_cd(to_tsvector('english', mc.content), websearch_to_tsquery('english', $3)) AS score
         FROM material_chunks mc
        WHERE mc.material_id = $1 AND (mc.version_id IS NULL OR mc.version_id =
          (SELECT id FROM material_versions WHERE material_id = $1 ORDER BY version_number DESC LIMIT 1)) AND $2::text IS NOT NULL
        ORDER BY score DESC, mc.chunk_number LIMIT 12`,
      [listed.id.slice('fc-material-'.length), uid, query]);
    const picked: typeof chunks = [];
    let used = 0;
    for (const chunk of chunks) {
      if (picked.length && used + chunk.content.length > AI_LIMIT) continue;
      picked.push(chunk);
      used += chunk.content.length;
    }
    picked.sort((a, b) => a.chunk_number - b.chunk_number);
    const text = picked.map((c) => c.content).join('\n\n[…]\n\n');
    return { ...full, contentFull: (text || full.contentFull).slice(0, AI_LIMIT), coverageCompleteness: 'partial' };
  }
}
