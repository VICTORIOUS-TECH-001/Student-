// Google sign-in with the student's Fire Counsel account. Firebase keeps the
// sign-in in this browser; the app only holds a one-hour session in memory.
import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  TotpMultiFactorGenerator,
  getAuth,
  getMultiFactorResolver,
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  type MultiFactorResolver,
} from 'firebase/auth';
import { describeSignInError, signInErrorCode } from './signInErrors.ts';

// Public web settings of Fire Counsel's Firebase project. They name the project
// and grant no access by themselves.
const auth = getAuth(
  initializeApp({
    apiKey: 'AIzaSyA8dUZ2F2cMVVxN8j9DoplnOqDBaCi0-gg',
    authDomain: 'fire-counsel.firebaseapp.com',
    projectId: 'fire-counsel',
    appId: '1:754484132934:web:d39c2075187f754a195e47',
  })
);

let pendingCode: MultiFactorResolver | null = null;

function readable(error: unknown): Error {
  console.error('Google sign-in failed:', signInErrorCode(error) || error);
  return new Error(describeSignInError(error));
}

/** Returns 'code' when the account also needs its authenticator code. */
export async function signInWithGoogle(): Promise<'signed-in' | 'code'> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    await signInWithPopup(auth, provider);
    return 'signed-in';
  } catch (error) {
    if ((error as { code?: string })?.code !== 'auth/multi-factor-auth-required') throw readable(error);
    const resolver = getMultiFactorResolver(auth, error as Parameters<typeof getMultiFactorResolver>[1]);
    if (!resolver.hints.some((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID)) {
      throw new Error('This account uses a second step that this page cannot check. Contact the Fire Counsel administrator.');
    }
    pendingCode = resolver;
    return 'code';
  }
}

export async function confirmAuthenticatorCode(code: string): Promise<void> {
  const hint = pendingCode?.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
  if (!pendingCode || !hint) throw new Error('Start sign-in again, then enter the code.');
  try {
    await pendingCode.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code.replace(/\s/g, '')));
    pendingCode = null;
  } catch (error) {
    throw readable(error);
  }
}

/**
 * Finishes a Google sign-in this tab left for and came back from. Silent and
 * interactive redirects both land here, so a page load never shows the wall
 * while a sign-in is still completing.
 */
export async function finishRedirectSignIn(): Promise<boolean> {
  try {
    const result = await getRedirectResult(auth);
    return Boolean(result?.user);
  } catch (error) {
    // Google needed something only the student can answer. The sign-in button
    // below the wall takes it from here.
    console.info('No Google sign-in to finish:', (error as { code?: string })?.code ?? error);
    return false;
  }
}

/**
 * Signs in the Google account already signed into this browser, without showing
 * Google's screens. `prompt: none` is the whole point: when Google does need the
 * student to choose or consent, it comes back with an error and the sign-in
 * button stays on screen. Never call this after the student chose to sign out.
 */
export async function silentGoogleSignIn(): Promise<void> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'none' });
  await signInWithRedirect(auth, provider);
}

/** The current Google sign-in, or null when nobody is signed in on this browser. */
export async function currentIdToken(): Promise<string | null> {
  await auth.authStateReady();
  return auth.currentUser ? auth.currentUser.getIdToken() : null;
}

export const signOutOfGoogle = () => firebaseSignOut(auth);
