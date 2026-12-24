// Checks a deployed Student Workspace, from outside, for the two settings that
// keep students on the sign-in wall: the shared Neon database and the session
// secret. Reads only /api/health, which carries no secret values.
//
//   npm run verify:deployed
//   npm run verify:deployed -- https://student.fire-counsel-student-workspace.workers.dev
//
// Exit code 1 means a student opening the workspace right now meets the wall.
import process from 'node:process';

const DEFAULT_URL = 'https://student.fire-counsel-student-workspace.workers.dev';
const target = (process.argv[2] || process.env.APP_URL || DEFAULT_URL).replace(/\/+$/, '');

interface Health {
  ok?: boolean;
  databaseMode?: string;
  firebaseProjectId?: string;
  signIn?: {
    databaseConnected?: boolean;
    sessionSecretConfigured?: boolean;
    ready?: boolean;
    missing?: string[];
  };
  sampleSignIn?: boolean;
}

const problems: string[] = [];
const advice: string[] = [];

function say(level: 'PASS' | 'FAIL' | 'WARN' | 'INFO', message: string) {
  console.log(`${level}  ${message}`);
}

console.log(`Checking ${target}/api/health\n`);

let health: Health;
try {
  const res = await fetch(`${target}/api/health`, { headers: { accept: 'application/json' } });
  if (!res.ok) {
    say('FAIL', `The workspace answered ${res.status} instead of a health report.`);
    problems.push('health');
    health = {};
  } else {
    health = (await res.json()) as Health;
    say('PASS', 'The Worker answered /api/health.');
  }
} catch (error) {
  say('FAIL', `Could not reach the workspace: ${error instanceof Error ? error.message : String(error)}`);
  problems.push('unreachable');
  health = {};
}

if (health.ok !== true) {
  problems.push('health.ok');
  say('FAIL', 'Health report is not ok: this is usually the Worker failing before it reads any setting.');
}

if (health.firebaseProjectId === 'fire-counsel') {
  say('PASS', 'ID tokens are checked against Firebase project fire-counsel.');
} else if (health.firebaseProjectId) {
  say('FAIL', `ID tokens are checked against "${health.firebaseProjectId}", not fire-counsel.`);
  problems.push('firebaseProjectId');
} else {
  say('WARN', 'This build does not report its Firebase project: it was not built from the current main branch.');
}

if (health.databaseMode === 'neon_postgres') {
  say('PASS', 'The shared Neon database is connected (databaseMode neon_postgres).');
} else {
  say('FAIL', `databaseMode is "${health.databaseMode ?? 'missing'}", so no Fire Counsel data is read.`);
  problems.push('DATABASE_URL');
  advice.push('npx wrangler secret put DATABASE_URL   # Fire Counsel\'s pooled Neon string');
}

if (health.sampleSignIn === true) {
  say('WARN', 'Sample sign-in is on, which only happens without a database.');
}

const signIn = health.signIn;
if (!signIn) {
  say('WARN', 'This build does not report sign-in readiness; deploy the current main branch to see it.');
} else {
  if (signIn.databaseConnected) {
    say('PASS', 'Sign-in has a database (signIn.databaseConnected).');
  } else {
    say('FAIL', 'Sign-in has no database (signIn.databaseConnected is false).');
    problems.push('DATABASE_URL');
  }

  if (signIn.sessionSecretConfigured) {
    say('PASS', 'SESSION_SECRET is set and at least 32 characters.');
  } else {
    say('FAIL', 'SESSION_SECRET is missing or shorter than 32 characters: students see "Sign-in is not set up".');
    problems.push('SESSION_SECRET');
    advice.push('npx wrangler secret put SESSION_SECRET   # openssl rand -hex 32');
  }

  if (signIn.missing?.length) {
    say('INFO', `The deployment still needs: ${signIn.missing.join(', ')}`);
  }
}

console.log('');
if (problems.length) {
  console.log(`The workspace still shows the sign-in wall (${problems.length} problem(s) found).`);
  for (const line of [...new Set(advice)]) console.log(`  ${line}`);
  console.log('  Then deploy again and run this check once more.');
  process.exitCode = 1;
} else {
  console.log('The workspace can sign students in and read their Fire Counsel data.');
  console.log('Open it in a browser signed into Google for Fire Counsel: it should land in the workspace with no chooser.');
}
