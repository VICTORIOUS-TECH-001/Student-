// API client. The session token stays in memory, never in browser storage. When
// it runs out, the Google sign-in Firebase keeps is exchanged for a new one.
import type { UserProfile } from '../shared/types.ts';
import { currentIdToken, signOutOfGoogle } from './firebase.ts';

let sessionToken: string | null = null;
let sampleSession = false;
let renewing: Promise<UserProfile | null> | null = null;

export const getAuthToken = () => sessionToken;

async function readResponse(res: Response): Promise<any> {
  const text = await res.text();
  let data: any;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!res.ok) throw new Error(data.error || (res.status === 413 ? 'That file is too large.' : 'The server did not answer properly. Try again in a moment.'));
  return data;
}

async function requestSession(): Promise<UserProfile | null> {
  const idToken = sampleSession ? null : await currentIdToken();
  if (!idToken && !sampleSession) return null;
  const res = await fetch(sampleSession ? '/api/auth/sample' : '/api/auth/firebase', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  const { token, user } = await readResponse(res);
  sessionToken = token;
  return user;
}

/** Opens a session for the Google account signed in on this browser, if any. */
export function openSession(): Promise<UserProfile | null> {
  renewing ??= requestSession().finally(() => {
    renewing = null;
  });
  return renewing;
}

export function openSampleSession(): Promise<UserProfile | null> {
  sampleSession = true;
  return openSession();
}

export async function closeSession(): Promise<void> {
  sessionToken = null;
  sampleSession = false;
  await signOutOfGoogle();
}

/** fetch with the session, renewed once if it has run out. */
export async function authorizedFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const send = () => {
    const headers = new Headers(options.headers);
    if (typeof options.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);
    return fetch(path, { ...options, headers });
  };
  // Only reads are repeated by themselves: repeating a save or an AI request could do it twice.
  const isRead = !options.method || options.method === 'GET';
  try {
    let res = await send().catch(async (error) => {
      if (!isRead) throw error;
      await new Promise((r) => setTimeout(r, 400));
      return send();
    });
    if (res.status === 401 && (await openSession())) res = await send();
    return res;
  } catch (error) {
    if (error instanceof TypeError) throw new Error('The connection was interrupted. Check your internet and try again.');
    throw error;
  }
}

export async function apiFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  return readResponse(await authorizedFetch(path, options));
}
