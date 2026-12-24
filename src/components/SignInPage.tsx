import React, { useState } from 'react';
import { Flame } from 'lucide-react';
import { FireCounselLogo } from './FireCounselLogo.tsx';
import { openSampleSession, openSession } from '../lib/api.ts';
import { confirmAuthenticatorCode, signInWithGoogle } from '../lib/firebase.ts';
import type { UserProfile } from '../shared/types.ts';

interface SignInPageProps {
  title: string;
  intro: string;
  /** Local server with sample data only. */
  sampleAvailable?: boolean;
  initialError?: string | null;
  onSignedIn: (user: UserProfile) => void;
}

export const SignInPage: React.FC<SignInPageProps> = ({ title, intro, sampleAvailable, initialError, onSignedIn }) => {
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);

  async function run(work: () => Promise<UserProfile | null>) {
    setBusy(true);
    setError(null);
    try {
      const user = await work();
      if (user) onSignedIn(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in did not finish. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const google = () =>
    run(async () => {
      if ((await signInWithGoogle()) === 'signed-in') return openSession();
      setNeedsCode(true);
      return null;
    });

  return (
    <main className="min-h-screen flex items-center justify-center bg-[#F6F5F2] dark:bg-[#040406] glass-tile-canvas p-4 text-neutral-900 dark:text-white">
      <div className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-white/10 bg-white dark:bg-[#14151A] glass-tile p-7 space-y-5">
        <div className="flex items-center gap-3">
          <FireCounselLogo className="w-11 h-11 shrink-0" />
          <h1 className="font-display text-xl font-semibold">{title}</h1>
        </div>
        <p className="text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">{intro}</p>
        {error && (
          <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        )}
        {needsCode ? (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await confirmAuthenticatorCode(code);
                return openSession();
              });
            }}
          >
            <label className="block text-sm font-medium">
              Code from your authenticator app
              <input
                autoFocus
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9 ]{6,7}"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-neutral-200 dark:border-white/10 bg-neutral-50 dark:bg-[#0D0E11] px-3.5 py-2.5 font-mono-tabular"
              />
            </label>
            <button type="submit" disabled={busy} className="w-full rounded-xl bg-[#C2410C] hover:bg-[#EA580C] disabled:opacity-60 px-4 py-3 text-sm font-semibold text-white">
              {busy ? 'Checking...' : 'Continue'}
            </button>
          </form>
        ) : (
          <button type="button" disabled={busy} onClick={google} className="w-full rounded-xl bg-[#C2410C] hover:bg-[#EA580C] disabled:opacity-60 px-4 py-3 text-sm font-semibold text-white">
            {busy ? 'Signing in...' : 'Continue with Google'}
          </button>
        )}
        {sampleAvailable && (
          <button type="button" disabled={busy} onClick={() => run(openSampleSession)} className="w-full rounded-xl border border-neutral-300 dark:border-white/15 px-4 py-2.5 text-sm">
            Open with sample data
          </button>
        )}
        <a
          href="/?tab=social"
          className="flex items-center justify-center gap-2 w-full rounded-xl border-2 border-[#EA580C] px-4 py-3 text-sm font-bold text-[#C2410C] dark:text-[#FB923C] hover:bg-[#EA580C] hover:text-white transition-colors"
        >
          <Flame className="w-4 h-4 shrink-0" />
          Open Fire Counsel Social
        </a>
        <p className="-mt-3 text-center text-xs text-neutral-500 dark:text-neutral-400">
          Sign in first — you will land straight in Social.
        </p>
      </div>
    </main>
  );
};
