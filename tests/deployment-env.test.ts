// The deployment's environment and its silent sign-in decision, checked without
// a database, a browser or Google: names, defaults and the one-attempt rule.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApiApp } from '../src/server/apiApp.ts';
import {
  DEFAULT_AI_MODEL,
  DEFAULT_AI_TIMEZONE,
  FIRE_COUNSEL_AI_BASE_URL,
  resolveAppEnv,
  resolveNodeEnv,
  signInReadiness,
} from '../src/server/env.ts';
import { describeSignInSetup } from '../src/lib/setupMessage.ts';
import {
  UNAUTHORIZED_DOMAIN_MESSAGE,
  UNKNOWN_SIGN_IN_MESSAGE,
  describeSignInError,
  isSignInSetupError,
  signInErrorCode,
} from '../src/lib/signInErrors.ts';
import {
  SILENT_SIGN_IN_FLAG,
  clearSilentSignInAttempt,
  markSilentSignInAttempt,
  shouldAttemptSilentSignIn,
  type AttemptStore,
} from '../src/lib/silentSignIn.ts';

function memoryStore(): AttemptStore & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
  };
}

test('the AI key is accepted under either name the Fire Counsel service uses', () => {
  const aliasOnly = resolveAppEnv({ VICTORIOUS_API_KEY: 'from-alias' });
  assert.equal(aliasOnly.AI_API_KEY, 'from-alias');

  const both = resolveAppEnv({ AI_API_KEY: 'primary', VICTORIOUS_API_KEY: 'from-alias' });
  assert.equal(both.AI_API_KEY, 'primary');

  const padded = resolveAppEnv({ VICTORIOUS_API_KEY: '  spaced  ' });
  assert.equal(padded.AI_API_KEY, 'spaced');
});

test('empty and blank bindings count as unset', () => {
  const env = resolveAppEnv({ AI_API_KEY: '   ', VICTORIOUS_API_KEY: '', DATABASE_URL: '  ', SESSION_SECRET: '' });
  assert.equal(env.AI_API_KEY, undefined);
  assert.equal(env.DATABASE_URL, undefined);
  assert.equal(env.SESSION_SECRET, undefined);
});

test('AI defaults match the Fire Counsel Render service', () => {
  const env = resolveAppEnv({});
  assert.equal(env.AI_BASE_URL, FIRE_COUNSEL_AI_BASE_URL);
  assert.equal(env.AI_BASE_URL, 'https://new-engine.victorioustechaistudio.workers.dev/v1');
  assert.equal(env.AI_DEFAULT_MODEL, DEFAULT_AI_MODEL);
  assert.equal(env.AI_TIMEZONE, DEFAULT_AI_TIMEZONE);

  const custom = resolveAppEnv({ AI_BASE_URL: 'https://engine.example/v1', AI_DEFAULT_MODEL: 'auto-fast' });
  assert.equal(custom.AI_BASE_URL, 'https://engine.example/v1');
  assert.equal(custom.AI_DEFAULT_MODEL, 'auto-fast');
});

test('the Node server reads the same names and ignores unrelated variables', () => {
  const env = resolveNodeEnv({
    DATABASE_URL: 'postgresql://user:secret@ep-x-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require',
    SESSION_SECRET: 'x'.repeat(40),
    VICTORIOUS_API_KEY: 'alias-key',
    UNRELATED_SETTING: 'ignored',
  });
  assert.equal(env.DATABASE_URL, 'postgresql://user:secret@ep-x-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require');
  assert.equal(env.AI_API_KEY, 'alias-key');
  assert.equal((env as Record<string, unknown>).UNRELATED_SETTING, undefined);
});

test('a session needs both the shared database and a long enough secret', () => {
  const driver = {} as never;
  assert.deepEqual(signInReadiness({ DB: driver, SESSION_SECRET: 'x'.repeat(32) }), {
    databaseConnected: true,
    sessionSecretConfigured: true,
    ready: true,
    missing: [],
  });
  assert.deepEqual(signInReadiness({ DB: null, SESSION_SECRET: 'x'.repeat(32) }).missing, ['DATABASE_URL']);
  assert.deepEqual(signInReadiness({ DB: driver, SESSION_SECRET: 'short' }).missing, ['SESSION_SECRET']);
  assert.deepEqual(signInReadiness({ DB: driver, SESSION_SECRET: undefined }).missing, ['SESSION_SECRET']);
  assert.deepEqual(signInReadiness({ DB: null, SESSION_SECRET: undefined }).missing, ['DATABASE_URL', 'SESSION_SECRET']);
  assert.equal(signInReadiness({ DB: null, SESSION_SECRET: 'x'.repeat(32) }).ready, false);
  assert.equal(signInReadiness({ DB: driver, SESSION_SECRET: 'short' }).ready, false);
});

test('/api/health says why sign-in cannot open, and names the Firebase project', async () => {
  const app = createApiApp(() => ({ DATABASE_URL: undefined, DB: null, SESSION_SECRET: undefined }), { realtimeMode: 'polling' });
  const res = await app.request('/api/health');
  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.equal(body.ok, true);
  assert.equal(body.databaseMode, 'preview_local');
  assert.equal(body.firebaseProjectId, 'fire-counsel');
  assert.deepEqual(body.signIn, {
    databaseConnected: false,
    sessionSecretConfigured: false,
    ready: false,
    missing: ['DATABASE_URL', 'SESSION_SECRET'],
  });
});

test('/api/health shows a configured deployment as ready', async () => {
  const app = createApiApp(
    () => ({ DATABASE_URL: 'postgresql://db', DB: {} as never, SESSION_SECRET: 's'.repeat(32), AI_API_KEY: 'key' }),
    { realtimeMode: 'polling' }
  );
  const body = (await (await app.request('/api/health')).json()) as any;
  assert.equal(body.databaseMode, 'neon_postgres');
  assert.deepEqual(body.signIn, { databaseConnected: true, sessionSecretConfigured: true, ready: true, missing: [] });
});

test('silent sign-in is attempted once per tab, and never without storage', () => {
  const store = memoryStore();
  assert.equal(shouldAttemptSilentSignIn(store), true);
  markSilentSignInAttempt(store);
  assert.equal(store.entries.get(SILENT_SIGN_IN_FLAG), '1');
  assert.equal(shouldAttemptSilentSignIn(store), false);
  clearSilentSignInAttempt(store);
  assert.equal(shouldAttemptSilentSignIn(store), true);
});

test('a blocked or missing storage skips the silent attempt instead of looping', () => {
  assert.equal(shouldAttemptSilentSignIn(null), false);
  assert.equal(shouldAttemptSilentSignIn(undefined), false);
  const throwing: AttemptStore = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  assert.equal(shouldAttemptSilentSignIn(throwing), false);
  // Marking must not throw either: the sign-in page simply stays.
  assert.doesNotThrow(() => markSilentSignInAttempt(throwing));
  assert.doesNotThrow(() => clearSilentSignInAttempt(throwing));
});

test('the sign-in page names the setting the server is missing', () => {
  // Ready: nothing to say.
  assert.equal(
    describeSignInSetup({ signIn: { databaseConnected: true, sessionSecretConfigured: true, ready: true, missing: [] } }),
    null
  );

  // The live deployment's case: database fine, secret missing.
  const secretMissing = describeSignInSetup({
    signIn: { databaseConnected: true, sessionSecretConfigured: false, ready: false, missing: ['SESSION_SECRET'] },
  });
  assert.match(String(secretMissing), /SESSION_SECRET/);
  assert.match(String(secretMissing), /sign-in secret/);
  assert.doesNotMatch(String(secretMissing), /DATABASE_URL/);

  // Older builds report the booleans but no list.
  const noList = describeSignInSetup({
    signIn: { databaseConnected: false, sessionSecretConfigured: false, ready: false } as never,
  });
  assert.match(String(noList), /DATABASE_URL/);
  assert.match(String(noList), /SESSION_SECRET/);

  // A local server on sample data is meant to have no database.
  assert.equal(
    describeSignInSetup({
      sampleSignIn: true,
      signIn: { databaseConnected: false, sessionSecretConfigured: false, ready: false, missing: ['DATABASE_URL'] },
    }),
    null
  );

  // A build from before any of this reports nothing: say nothing.
  assert.equal(describeSignInSetup({}), null);
  assert.equal(describeSignInSetup(null), null);
});

test('an address Firebase does not know is reported as the owner\'s job, at once', () => {
  const error = Object.assign(new Error('Firebase: Error (auth/unauthorized-domain).'), { code: 'auth/unauthorized-domain' });
  assert.equal(signInErrorCode(error), 'auth/unauthorized-domain');
  assert.equal(describeSignInError(error), UNAUTHORIZED_DOMAIN_MESSAGE);
  // The silent attempt must stop and say so, not fail silently on every load.
  assert.equal(isSignInSetupError(error), true);
  assert.equal(isSignInSetupError({ code: 'auth/operation-not-allowed' }), true);

  // Ordinary Google refusals belong to the student, not the console.
  assert.equal(isSignInSetupError({ code: 'auth/popup-closed-by-user' }), false);
  assert.match(describeSignInError({ code: 'auth/popup-closed-by-user' }), /Google window was closed/);

  // Anything unrecognised stays vague and safe.
  assert.equal(describeSignInError(undefined), UNKNOWN_SIGN_IN_MESSAGE);
  assert.equal(describeSignInError(new Error('boom')), UNKNOWN_SIGN_IN_MESSAGE);
  assert.equal(isSignInSetupError(null), false);
});
