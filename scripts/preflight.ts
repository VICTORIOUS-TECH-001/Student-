// Checks that this deployment is wired to the same Neon database and Firebase
// project as the Fire Counsel service, before students are sent here.
//
//   npm run preflight                     # reads .env, or the environment
//   npm run preflight -- --uid=<firebase uid>
//
// It prints no secrets: the connection string appears as host and database name
// only, and keys are reported as present or missing. Exit code 1 means sign-in
// would show the login wall, so fix the failures before deploying.
import 'dotenv/config';
import process from 'node:process';
import { neon } from '@neondatabase/serverless';
import { FIREBASE_PROJECT_ID } from '../src/server/firebaseToken.ts';
import { FIRE_COUNSEL_AI_BASE_URL, SESSION_SECRET_MIN_LENGTH, resolveNodeEnv } from '../src/server/env.ts';

type Level = 'pass' | 'warn' | 'fail' | 'info';
const results: Array<{ level: Level; title: string; detail?: string }> = [];

function record(level: Level, title: string, detail?: string) {
  results.push({ level, title, detail });
  const mark = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', info: 'INFO' }[level];
  console.log(`${mark}  ${title}${detail ? `\n      ${detail}` : ''}`);
}

/** Host and database name only: no user, password or query parameters. */
function describeDatabase(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname}${parsed.pathname}`;
  } catch {
    return '(unparseable DATABASE_URL)';
  }
}

/** a***@example.com: enough to recognise a student, not enough to leak one. */
function maskEmail(email: unknown): string {
  const text = String(email ?? '');
  const at = text.indexOf('@');
  if (at < 1) return '(none)';
  return `${text[0]}***${text.slice(at)}`;
}

const REQUIRED_WORKSPACE_TABLES = [
  'users',
  'subjects',
  'knowledge_sources',
  'exams',
  'exam_attempts',
  'reading_groups',
  'notifications',
  'notification_preferences',
  'workspace_config',
  'audit_logs',
];

/** Tables of Fire Counsel itself that signing a student in has to read. */
const REQUIRED_FIRE_COUNSEL_TABLES = ['app_users', 'courses', 'universities', 'institution_memberships'];

/** Written by later Fire Counsel migrations; only a warning when absent. */
const OPTIONAL_FIRE_COUNSEL_TABLES = ['ai_learner_memory', 'learning_events'];

async function main() {
  const env = resolveNodeEnv(process.env);
  const uidArg = process.argv.find((arg) => arg.startsWith('--uid='))?.slice('--uid='.length).trim();

  // ---- Configuration ----
  record('info', `Firebase project that ID tokens are checked against: ${FIREBASE_PROJECT_ID}`);
  record(
    'info',
    `AI engine: ${env.AI_BASE_URL ?? FIRE_COUNSEL_AI_BASE_URL} (model ${env.AI_DEFAULT_MODEL ?? 'auto'}), key ${
      env.AI_API_KEY ? 'present' : 'missing'
    }`
  );
  console.log('');

  if (!env.DATABASE_URL) {
    record(
      'fail',
      'DATABASE_URL is not set',
      'Students cannot sign in: the server refuses to open a session without the shared Fire Counsel database.'
    );
  } else if (!/^postgres(ql)?:\/\//.test(env.DATABASE_URL) || !new URL(env.DATABASE_URL).hostname.endsWith('.neon.tech')) {
    record('fail', 'DATABASE_URL is not a Neon connection string', `Read: ${describeDatabase(env.DATABASE_URL)}`);
  } else {
    record('pass', `DATABASE_URL reads ${describeDatabase(env.DATABASE_URL)}`);
    if (!new URL(env.DATABASE_URL).hostname.includes('-pooler')) {
      record('warn', 'DATABASE_URL is the direct Neon host, not the pooled one', 'Render uses the pooled string; a Worker should too.');
    }
  }

  const secretLength = (env.SESSION_SECRET ?? '').length;
  if (secretLength === 0) {
    record('fail', 'SESSION_SECRET is not set', `Sign-in is refused until it holds ${SESSION_SECRET_MIN_LENGTH}+ characters.`);
  } else if (secretLength < SESSION_SECRET_MIN_LENGTH) {
    record('fail', `SESSION_SECRET is too short (${secretLength} characters)`, `Use at least ${SESSION_SECRET_MIN_LENGTH}.`);
  } else {
    record('pass', 'SESSION_SECRET is set and long enough');
  }

  if (!env.AI_API_KEY) {
    record('warn', 'No AI key', 'Set AI_API_KEY (or the VICTORIOUS_API_KEY alias) to match the Fire Counsel service.');
  }

  console.log('');

  // ---- The shared database ----
  let uidFound: { inFireCounsel: boolean; inWorkspace: boolean; email?: unknown } | null = null;
  if (env.DATABASE_URL) {
    const sql = neon(env.DATABASE_URL);
    try {
      const [version] = await sql`SELECT current_database() AS database, version() AS version`;
      record('pass', 'Connected to Neon', String(version?.version ?? '').split(' ').slice(0, 2).join(' '));

      const schemas = await sql`SELECT schema_name FROM information_schema.schemata WHERE schema_name = 'student_workspace'`;
      if (schemas.length === 0) {
        record('fail', 'The student_workspace schema is missing', 'Run db/schema.sql once in the Neon SQL editor for this database.');
      } else {
        record('pass', 'student_workspace schema is present');
        const tables = new Set(
          (await sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'student_workspace'`).map((row) =>
            String(row.table_name)
          )
        );
        const missing = REQUIRED_WORKSPACE_TABLES.filter((name) => !tables.has(name));
        if (missing.length) {
          record('fail', `student_workspace is missing ${missing.length} table(s)`, `Missing: ${missing.join(', ')}. Run db/schema.sql again.`);
        } else {
          record('pass', `student_workspace has all ${REQUIRED_WORKSPACE_TABLES.length} tables this app writes to`);
        }
      }

      const publicTables = new Set(
        (await sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`).map((row) =>
          String(row.table_name)
        )
      );
      const missingFireCounsel = REQUIRED_FIRE_COUNSEL_TABLES.filter((name) => !publicTables.has(name));
      if (missingFireCounsel.length) {
        record(
          'fail',
          'This is not the Fire Counsel database',
          `Missing Fire Counsel tables: ${missingFireCounsel.join(', ')}. Point DATABASE_URL at the same Neon database fire-counsel-2 uses.`
        );
      } else {
        record('pass', 'Fire Counsel tables (app_users, courses, universities) are in the same database');
        const missingOptional = OPTIONAL_FIRE_COUNSEL_TABLES.filter((name) => !publicTables.has(name));
        if (missingOptional.length) {
          record('warn', `Fire Counsel tables not found: ${missingOptional.join(', ')}`, 'Later Fire Counsel migrations are probably not applied; study memory features stay empty.');
        }
      }

      if (publicTables.has('app_users')) {
        const [accounts] = await sql`SELECT count(*)::int AS n FROM app_users`;
        const [profiles] = await sql`SELECT count(*)::int AS n FROM student_workspace.users`;
        record('info', `Fire Counsel accounts: ${accounts?.n ?? 0}; workspace profiles: ${profiles?.n ?? 0}`);
        const [linked] = await sql`
          SELECT count(*)::int AS n
          FROM student_workspace.users u JOIN app_users a ON a.firebase_uid = u.id
        `;
        record(
          (linked?.n ?? 0) > 0 ? 'pass' : 'warn',
          `${linked?.n ?? 0} workspace profile(s) share their Firebase UID with a Fire Counsel account`,
          (linked?.n ?? 0) > 0
            ? 'Same Google account gives the same UID, so the same student data.'
            : 'No student has opened the workspace yet; the first Google sign-in should create the link.'
        );
      }

      if (uidArg) {
        const [account] = await sql`SELECT firebase_uid, email FROM app_users WHERE firebase_uid = ${uidArg} LIMIT 1`;
        const [profile] = await sql`SELECT id FROM student_workspace.users WHERE id = ${uidArg} LIMIT 1`;
        uidFound = { inFireCounsel: Boolean(account), inWorkspace: Boolean(profile), email: account?.email };
        if (!account) {
          record('warn', `No Fire Counsel account for UID ${uidArg}`, 'The first sign-in creates it; run this again after signing in once.');
        } else {
          record('pass', `Fire Counsel account for UID ${uidArg} (${maskEmail(account.email)})`);
          record(
            profile ? 'pass' : 'warn',
            profile ? 'The workspace profile for this student is present' : 'No workspace profile yet for this student',
            profile ? 'Their exams, groups and materials are keyed by this UID.' : 'It is created the first time they open the workspace.'
          );
        }
      }
    } catch (error) {
      record('fail', 'Could not query the database', error instanceof Error ? error.message : String(error));
    }
  }

  // ---- Summary ----
  const failed = results.filter((r) => r.level === 'fail');
  const warned = results.filter((r) => r.level === 'warn');
  console.log('');
  if (failed.length) {
    console.log(`${failed.length} failure(s), ${warned.length} warning(s): students would still see the sign-in wall.`);
    console.log('Fix the failures above, then deploy again.');
    process.exitCode = 1;
    return;
  }
  console.log(`No failures${warned.length ? `, ${warned.length} warning(s)` : ''}.`);
  console.log('Next: /api/health must show databaseMode "neon_postgres", signIn.ready true and firebaseProjectId "fire-counsel".');
}

await main();
