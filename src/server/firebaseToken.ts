// Google sign-in through Fire Counsel's own Firebase project. The browser sends
// its Firebase ID token once; the server checks it here and issues a short
// session. Rules match Fire Counsel's API: Google accounts only, verified email,
// not disabled or revoked, and administrators only by the `admin: true` claim.
export const FIREBASE_PROJECT_ID = 'fire-counsel';
// Public web key: it names the Firebase project and grants no access by itself.
export const FIREBASE_WEB_API_KEY = 'AIzaSyA8dUZ2F2cMVVxN8j9DoplnOqDBaCi0-gg';

const KEYS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const LOOKUP_URL = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_WEB_API_KEY}`;

export interface FirebaseIdentity {
  uid: string;
  email: string;
  name: string;
  picture?: string;
  admin: boolean;
}

export class SignInError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

type Jwk = JsonWebKey & { kid: string };
let cachedKeys: { keys: Jwk[]; expiresAt: number } | null = null;

function decodePart(part: string): Uint8Array<ArrayBuffer> {
  const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')), (ch) => ch.charCodeAt(0));
}

function decodeJson(part: string): Record<string, any> {
  return JSON.parse(new TextDecoder().decode(decodePart(part)));
}

async function publicKey(kid: string, fetcher: typeof fetch): Promise<Jwk | undefined> {
  const known = cachedKeys && cachedKeys.expiresAt > Date.now() ? cachedKeys.keys.find((k) => k.kid === kid) : undefined;
  if (known) return known;
  const res = await fetcher(KEYS_URL);
  if (!res.ok) throw new SignInError(503, 'Google sign-in could not be checked. Try again in a moment.');
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 300);
  cachedKeys = { keys: ((await res.json()) as { keys: Jwk[] }).keys, expiresAt: Date.now() + maxAge * 1000 };
  return cachedKeys.keys.find((k) => k.kid === kid);
}

const expired = () => new SignInError(401, 'Your sign-in has expired. Sign in with Google again.');

export async function verifyFirebaseIdToken(
  idToken: string,
  { fetcher = fetch, now = Date.now() }: { fetcher?: typeof fetch; now?: number } = {}
): Promise<FirebaseIdentity> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw expired();
  let header: Record<string, any>;
  let claims: Record<string, any>;
  let signature: Uint8Array<ArrayBuffer>;
  try {
    header = decodeJson(parts[0]);
    claims = decodeJson(parts[1]);
    signature = decodePart(parts[2]);
  } catch {
    throw expired();
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw expired();
  const jwk = await publicKey(header.kid, fetcher);
  if (!jwk) throw expired();
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, signed))) throw expired();

  const seconds = now / 1000;
  if (
    claims.aud !== FIREBASE_PROJECT_ID ||
    claims.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` ||
    typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 128 ||
    !(claims.exp > seconds) || !(claims.iat <= seconds + 60)
  ) throw expired();
  if (claims.firebase?.sign_in_provider !== 'google.com') throw new SignInError(403, 'Use your Google account to sign in to Fire Counsel.');
  if (claims.email_verified !== true || !claims.email) throw new SignInError(403, 'Verify your Google email address, then sign in again.');

  // A token stays valid for an hour after an account is disabled or signed out
  // everywhere, so ask Firebase for the account's present state too.
  const lookup = await fetcher(LOOKUP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  const body = (await lookup.json().catch(() => ({}))) as { users?: Array<{ localId?: string; disabled?: boolean; validSince?: string }>; error?: { message?: string } };
  if (!lookup.ok) {
    if (/USER_DISABLED|USER_NOT_FOUND|TOKEN_EXPIRED|INVALID_ID_TOKEN/.test(body.error?.message ?? '')) throw expired();
    console.error('Firebase account check failed:', lookup.status, body.error?.message ?? '');
    throw new SignInError(503, 'Google sign-in could not be checked. Try again in a moment.');
  }
  const account = body.users?.[0];
  if (!account || account.localId !== claims.sub || account.disabled) throw expired();
  if (Number(account.validSince ?? 0) > Number(claims.auth_time ?? 0)) throw expired();

  return {
    uid: claims.sub,
    email: String(claims.email).toLowerCase(),
    name: String(claims.name ?? '').trim(),
    picture: typeof claims.picture === 'string' && claims.picture.startsWith('https://') ? claims.picture : undefined,
    admin: claims.admin === true,
  };
}
