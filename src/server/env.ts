// One reading of the environment for both ways this app runs: a Cloudflare
// Worker (bindings) and the local Node server (process.env). The names match the
// Fire Counsel Render service, so the same values configure both, and the AI key
// may be stored under either of the two names that service accepts.
import type { AppEnv } from './apiApp.ts';

/** Fire Counsel's own AI engine, the value render.yaml uses for AI_BASE_URL. */
export const FIRE_COUNSEL_AI_BASE_URL = 'https://new-engine.victorioustechaistudio.workers.dev/v1';
export const DEFAULT_AI_MODEL = 'auto';
export const DEFAULT_AI_TIMEZONE = 'Africa/Lagos';

/** A Worker binding can also be a secret, a KV namespace or an assets fetcher. */
type RawEnv = Record<string, unknown>;

/** Text bindings only, trimmed; an empty value counts as "not set". */
function text(raw: RawEnv, key: string): string | undefined {
  const value = raw[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Fills in the values Fire Counsel's service also sets by default, and accepts
 * VICTORIOUS_API_KEY as the AI key when AI_API_KEY is not present.
 */
export function resolveAppEnv<T extends AppEnv>(binding: T): T & AppEnv {
  // Read through a plain record: a Worker env holds bindings that are not text.
  const raw = binding as unknown as RawEnv;
  return {
    ...binding,
    DATABASE_URL: text(raw, 'DATABASE_URL'),
    // Fire Counsel Social's OWN new Neon database — deliberately separate from
    // the shared DATABASE_URL above (owner correction, Dec 2026).
    SOCIAL_DATABASE_URL: text(raw, 'SOCIAL_DATABASE_URL'),
    SESSION_SECRET: text(raw, 'SESSION_SECRET'),
    APP_URL: text(raw, 'APP_URL'),
    AI_API_KEY: text(raw, 'AI_API_KEY') ?? text(raw, 'VICTORIOUS_API_KEY'),
    AI_BASE_URL: text(raw, 'AI_BASE_URL') ?? FIRE_COUNSEL_AI_BASE_URL,
    AI_DEFAULT_MODEL: text(raw, 'AI_DEFAULT_MODEL') ?? DEFAULT_AI_MODEL,
    AI_TIMEZONE: text(raw, 'AI_TIMEZONE') ?? DEFAULT_AI_TIMEZONE,
  } as T & AppEnv;
}

/** The settings the local Node server reads from process.env, by the same names. */
const NODE_ENV_KEYS = [
  'DATABASE_URL',
  'SOCIAL_DATABASE_URL',
  'SESSION_SECRET',
  'APP_URL',
  'AI_API_KEY',
  'VICTORIOUS_API_KEY',
  'AI_BASE_URL',
  'AI_DEFAULT_MODEL',
  'AI_TIMEZONE',
  'ALLOW_SAMPLE_SIGN_IN',
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'OPENAI_MODEL',
  'CF_ACCOUNT_ID',
  'CF_API_TOKEN',
  'CF_AI_MODEL',
  'RESEND_API_KEY',
  'EMAIL_FROM',
] as const;

/** The Node server's environment, read by the same names and defaults. */
export function resolveNodeEnv(source: Record<string, string | undefined>): AppEnv {
  const raw: RawEnv = {};
  for (const key of NODE_ENV_KEYS) raw[key] = source[key];
  return resolveAppEnv(raw as unknown as AppEnv);
}

/** A setting that stops Google sign-in until the deployment is given it. */
export type SignInSetting = 'DATABASE_URL' | 'SESSION_SECRET';

export interface SignInReadiness {
  /** The Neon database this deployment reads Fire Counsel's tables from. */
  databaseConnected: boolean;
  /** Sessions need a secret of Fire Counsel's own, at least 32 characters. */
  sessionSecretConfigured: boolean;
  /** Google sign-in can only work when both are in place. */
  ready: boolean;
  /** The variable names still to be set, for the owner reading /api/health. */
  missing: SignInSetting[];
}

export const SESSION_SECRET_MIN_LENGTH = 32;

export function signInReadiness(env: Pick<AppEnv, 'DB' | 'SESSION_SECRET'>): SignInReadiness {
  const databaseConnected = Boolean(env.DB);
  const sessionSecretConfigured = (env.SESSION_SECRET ?? '').length >= SESSION_SECRET_MIN_LENGTH;
  const missing: SignInSetting[] = [];
  if (!databaseConnected) missing.push('DATABASE_URL');
  if (!sessionSecretConfigured) missing.push('SESSION_SECRET');
  return {
    databaseConnected,
    sessionSecretConfigured,
    ready: missing.length === 0,
    missing,
  };
}
