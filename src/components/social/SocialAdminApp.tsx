import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity, ArrowRight, CheckCircle2, Database, FileText, Flag, MessageCircle,
  ShieldCheck, Sparkles, Trash2, Users, AlertCircle, RotateCcw, ExternalLink,
} from 'lucide-react';
import { FireCounselLogo } from '../FireCounselLogo.tsx';
import { SignInPage } from '../SignInPage.tsx';
import { apiFetch, closeSession, openSession } from '../../lib/api.ts';
import type { UserProfile } from '../../shared/types.ts';

interface Overview {
  mode: 'neon_new' | 'preview_local';
  counts: Record<string, number>;
  pseudoUsers: Array<{ id: string; username: string; displayName: string; headline: string; institution: string; isPseudo: boolean; postCount: number; commentCount: number }>;
  users: Array<{ id: string; username: string; displayName: string; headline: string; institution: string; isPseudo: boolean; role: string; verified: boolean; postCount: number }>;
  reports: Array<{ id: string; reporterId: string; reporterName: string; targetType: string; targetId: string; targetSummary: string; reason: string; details: string; status: string; createdAt: string; resolutionNote?: string }>;
  auditLogs: Array<{ id: string; actorName: string; action: string; target: string; detail: string; createdAt: string }>;
}

/**
 * Fire Counsel Social Admin — the SEPARATE admin.html page linked from the
 * main Fire Counsel Admin Studio (/admin-studio). It manages only Social:
 * pseudo demo profiles (delete them here), the moderation/report queue, and
 * the audit trail. Server-side it requires an admin session (local preview
 * with sample sign-in is the documented exception so the manager can be tried).
 */
export const SocialAdminApp: React.FC = () => {
  const [adminUser, setAdminUser] = useState<UserProfile | null>(null);
  const [checking, setChecking] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [data, setData] = useState<Overview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [reportNote, setReportNote] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<Overview>('/api/social/admin/overview');
      setData(res);
    } catch (e) {
      setBanner({ kind: 'error', text: e instanceof Error ? e.message : 'Could not load Social Admin.' });
    }
  }, []);

  const enter = useCallback(async (user: UserProfile) => {
    setAdminUser(user);
    setAuthError(null);
    await load();
  }, [load]);

  useEffect(() => {
    (async () => {
      try {
        const known = await openSession();
        if (known) await enter(known);
      } catch { /* sign-in page below handles it */ }
      finally { setChecking(false); }
    })();
  }, [enter]);

  async function act(key: string, fn: () => Promise<void>, okText: string) {
    setBusy(key);
    setBanner(null);
    try { await fn(); setBanner({ kind: 'ok', text: okText }); await load(); }
    catch (e) { setBanner({ kind: 'error', text: e instanceof Error ? e.message : 'That action failed.' }); }
    finally { setBusy(null); setConfirmDeleteId(null); setConfirmPurge(false); }
  }

  if (!adminUser) {
    if (checking) return <div className="min-h-screen bg-[#07080B] text-white flex items-center justify-center text-sm" role="status">Checking your sign-in…</div>;
    return (
      <SignInPage
        title="Fire Counsel Social Admin"
        intro="Sign in with your Fire Counsel administrator account to manage Social — pseudo demo profiles, reports and the audit trail."
        initialError={authError}
        onSignedIn={(u) => void enter(u)}
      />
    );
  }

  const stats: Array<{ label: string; value: number; icon: React.ReactNode }> = data ? [
    { label: 'Profiles', value: data.counts.profiles, icon: <Users className="w-5 h-5" /> },
    { label: 'Pseudo (demo)', value: data.counts.pseudoProfiles, icon: <Sparkles className="w-5 h-5" /> },
    { label: 'Real students', value: data.counts.realProfiles, icon: <CheckCircle2 className="w-5 h-5" /> },
    { label: 'Published posts', value: data.counts.posts, icon: <FileText className="w-5 h-5" /> },
    { label: 'Articles', value: data.counts.articles, icon: <FileText className="w-5 h-5" /> },
    { label: 'Open reports', value: data.counts.openReports, icon: <Flag className="w-5 h-5" /> },
    { label: 'Groups', value: data.counts.groups, icon: <Users className="w-5 h-5" /> },
    { label: 'Messages', value: data.counts.messages, icon: <MessageCircle className="w-5 h-5" /> },
  ] : [];

  return (
    <div className="min-h-screen bg-[#07080B] text-white">
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#07080B]/92 backdrop-blur-xl px-4 lg:px-8 py-3.5 flex flex-wrap items-center gap-3">
        <FireCounselLogo className="w-9 h-9 shrink-0" />
        <div className="min-w-0">
          <h1 className="font-display text-lg font-semibold leading-tight">Fire Counsel Social Admin</h1>
          <p className="text-[11px] text-neutral-400">
            Separate page · linked from the main Admin Studio · Signed in as {adminUser.fullName} ({adminUser.email})
            {data && <span className="ml-2 inline-flex items-center gap-1 rounded-full border border-white/15 px-2 py-px font-mono-tabular"><Database className="w-3 h-3" />{data.mode === 'neon_new' ? 'New Neon (SOCIAL_*)' : 'Preview in-memory'}</span>}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <a href="/admin-studio" className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3.5 min-h-[38px] text-xs font-bold hover:bg-white/[0.06]">
            <ArrowRight className="w-3.5 h-3.5 rotate-180" /> Main Fire Counsel Admin
          </a>
          <a href="/" className="inline-flex items-center gap-1.5 rounded-full bg-[#EA580C] hover:bg-[#F97316] px-3.5 min-h-[38px] text-xs font-bold">
            Open Student Social <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button type="button" onClick={() => { void closeSession(); window.location.assign('/admin.html'); }} className="rounded-full border border-white/15 px-3.5 min-h-[38px] text-xs font-bold hover:bg-white/[0.06]">Sign out</button>
        </div>
      </header>

      <main className="max-w-[1200px] mx-auto px-4 lg:px-8 py-6 space-y-6">
        {banner && (
          <div role="status" className={`rounded-xl border px-4 py-3 text-sm flex gap-2 items-center ${banner.kind === 'ok' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-red-500/40 bg-red-500/10 text-red-200'}`}>
            {banner.kind === 'ok' ? <CheckCircle2 className="w-5 h-5 shrink-0" /> : <AlertCircle className="w-5 h-5 shrink-0" />}{banner.text}
          </div>
        )}

        {data?.mode === 'preview_local' && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
            <strong>Preview mode:</strong> SOCIAL_DATABASE_URL is not set on this deployment, so Social is running the seeded pseudo-world in memory. Set the new Neon connection string (see <code className="font-mono-tabular">docs/SOCIAL.md</code>) and this page manages the real database.
          </div>
        )}

        {!data ? (
          <p className="text-sm text-neutral-400" role="status">Loading Social Admin… If this says “administrators only”, sign in with an admin account from the main Fire Counsel Admin Studio.</p>
        ) : (
          <>
            <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {stats.map((s) => (
                <div key={s.label} className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
                  <div className="text-[#F97316]">{s.icon}</div>
                  <p className="font-display text-2xl font-semibold mt-1.5 font-mono-tabular">{s.value}</p>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-400">{s.label}</p>
                </div>
              ))}
            </section>

            {/* Pseudo users */}
            <section className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-3 mb-1">
                <h2 className="font-display text-lg font-semibold flex items-center gap-2"><Sparkles className="w-5 h-5 text-[#F97316]" /> Pseudo demo profiles ({data.pseudoUsers.length})</h2>
                <div className="ml-auto flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy !== null || data.pseudoUsers.length === 0}
                    onClick={() => void act('reseed', async () => { await apiFetch('/api/social/admin/reseed-pseudo', { method: 'POST' }); }, 'Pseudo demo world restored.')}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3.5 min-h-[38px] text-xs font-bold hover:bg-white/[0.06] disabled:opacity-40"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Restore demo world
                  </button>
                  {confirmPurge ? (
                    <button type="button" disabled={busy !== null} onClick={() => void act('purge', async () => { await apiFetch('/api/social/admin/purge-pseudo', { method: 'POST' }); }, 'All pseudo profiles and their content were deleted.')} className="rounded-full bg-red-600 hover:bg-red-500 px-3.5 min-h-[38px] text-xs font-bold disabled:opacity-40">
                      {busy === 'purge' ? 'Deleting…' : 'Confirm — delete ALL pseudo profiles'}
                    </button>
                  ) : (
                    <button type="button" disabled={busy !== null || data.pseudoUsers.length === 0} onClick={() => setConfirmPurge(true)} className="inline-flex items-center gap-1.5 rounded-full bg-red-500/15 border border-red-500/40 text-red-200 px-3.5 min-h-[38px] text-xs font-bold hover:bg-red-500/25 disabled:opacity-40">
                      <Trash2 className="w-3.5 h-3.5" /> Delete all pseudo profiles
                    </button>
                  )}
                </div>
              </div>
              <p className="text-sm text-neutral-400 mb-4">These demo students were seeded into a fresh Social database so the network feels alive on day one. Deleting one removes their posts, comments, messages, follows and stories — permanently, with an audit record.</p>
              <div className="space-y-2">
                {data.pseudoUsers.map((u) => (
                  <div key={u.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.07] bg-black/25 px-3.5 py-3">
                    <span className="w-10 h-10 rounded-full bg-gradient-to-br from-[#EA580C] to-violet-600 flex items-center justify-center font-bold text-sm shrink-0">
                      {u.displayName.split(' ').map((w) => w[0]).slice(0, 2).join('')}
                    </span>
                    <div className="flex-1 min-w-[180px]">
                      <p className="font-bold text-sm flex items-center gap-2 flex-wrap">{u.displayName}<span className="rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-200 px-1.5 py-px text-[9px] font-bold uppercase">Pseudo · Demo</span></p>
                      <p className="text-xs text-neutral-400 truncate">@{u.username} · {u.institution} · {u.postCount} posts · {u.commentCount} comments</p>
                    </div>
                    {confirmDeleteId === u.id ? (
                      <span className="flex items-center gap-2">
                        <span className="text-xs font-bold text-red-300">Delete forever?</span>
                        <button type="button" disabled={busy !== null} onClick={() => void act(`del-${u.id}`, async () => { await apiFetch(`/api/social/admin/users/${u.id}`, { method: 'DELETE' }); }, `${u.displayName} deleted from Social.`)} className="rounded-full bg-red-600 hover:bg-red-500 px-3 min-h-[36px] text-xs font-bold disabled:opacity-40">{busy === `del-${u.id}` ? 'Deleting…' : 'Yes, delete'}</button>
                        <button type="button" onClick={() => setConfirmDeleteId(null)} className="rounded-full border border-white/15 px-3 min-h-[36px] text-xs font-bold">Keep</button>
                      </span>
                    ) : (
                      <button type="button" disabled={busy !== null} onClick={() => setConfirmDeleteId(u.id)} className="inline-flex items-center gap-1.5 rounded-full border border-red-500/40 text-red-200 px-3.5 min-h-[38px] text-xs font-bold hover:bg-red-500/15 disabled:opacity-40">
                        <Trash2 className="w-3.5 h-3.5" /> Delete
                      </button>
                    )}
                  </div>
                ))}
                {data.pseudoUsers.length === 0 && <p className="text-sm text-neutral-400 rounded-xl border border-dashed border-white/12 px-4 py-6 text-center">No pseudo profiles remain — this world is all real students. 🎉</p>}
              </div>
            </section>

            {/* Reports */}
            <section className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4 sm:p-5">
              <h2 className="font-display text-lg font-semibold flex items-center gap-2 mb-1"><Flag className="w-5 h-5 text-[#F97316]" /> Moderation queue ({data.reports.filter((r) => r.status === 'open').length} open)</h2>
              <p className="text-sm text-neutral-400 mb-4">Resolve with a note, dismiss, or remove the reported content as well. Every action lands in the audit log below.</p>
              <div className="space-y-2.5">
                {data.reports.map((r) => (
                  <div key={r.id} className={`rounded-xl border px-3.5 py-3 ${r.status === 'open' ? 'border-white/[0.09] bg-black/25' : 'border-white/[0.05] bg-black/10 opacity-70'}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${r.status === 'open' ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40' : 'bg-white/[0.06] text-neutral-300 border border-white/10'}`}>{r.status}</span>
                      <span className="text-xs font-bold text-neutral-300">{r.targetType}: {r.targetSummary}</span>
                      <span className="text-xs text-neutral-500">reported by {r.reporterName} · {new Date(r.createdAt).toLocaleString()}</span>
                    </div>
                    <p className="text-sm mt-1.5"><span className="font-bold">{r.reason}</span>{r.details && r.details !== r.reason ? <span className="text-neutral-400"> — {r.details}</span> : null}</p>
                    {r.resolutionNote && <p className="text-xs text-neutral-400 mt-1">Resolution: {r.resolutionNote}</p>}
                    {r.status === 'open' && (
                      <div className="flex flex-wrap items-center gap-2 mt-2.5">
                        <input value={reportNote[r.id] ?? ''} onChange={(e) => setReportNote({ ...reportNote, [r.id]: e.target.value })} placeholder="Resolution note (optional)" className="flex-1 min-w-[180px] rounded-lg border border-white/12 bg-black/30 px-3 py-2 text-sm focus:outline-none focus:border-[#F97316]" maxLength={400} />
                        <button type="button" disabled={busy !== null} onClick={() => void act(`rep-${r.id}`, async () => { await apiFetch(`/api/social/admin/reports/${r.id}/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'resolve', note: reportNote[r.id] ?? '' }) }); }, 'Report resolved.')} className="rounded-full bg-[#EA580C] hover:bg-[#F97316] px-3.5 min-h-[38px] text-xs font-bold disabled:opacity-40">Resolve</button>
                        <button type="button" disabled={busy !== null} onClick={() => void act(`rep-${r.id}`, async () => { await apiFetch(`/api/social/admin/reports/${r.id}/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'resolve', note: reportNote[r.id] ?? '', removeContent: true }) }); }, 'Content removed and report resolved.')} className="rounded-full border border-red-500/40 text-red-200 px-3.5 min-h-[38px] text-xs font-bold hover:bg-red-500/15 disabled:opacity-40">Remove content</button>
                        <button type="button" disabled={busy !== null} onClick={() => void act(`rep-${r.id}`, async () => { await apiFetch(`/api/social/admin/reports/${r.id}/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'dismiss', note: reportNote[r.id] ?? '' }) }); }, 'Report dismissed.')} className="rounded-full border border-white/15 px-3.5 min-h-[38px] text-xs font-bold disabled:opacity-40">Dismiss</button>
                      </div>
                    )}
                  </div>
                ))}
                {data.reports.length === 0 && <p className="text-sm text-neutral-400 rounded-xl border border-dashed border-white/12 px-4 py-6 text-center">No reports yet. Students report harmful posts, comments, users, groups and messages from inside Social.</p>}
              </div>
            </section>

            {/* All users */}
            <section className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4 sm:p-5">
              <h2 className="font-display text-lg font-semibold flex items-center gap-2 mb-4"><Users className="w-5 h-5 text-[#F97316]" /> All Social profiles ({data.users.length})</h2>
              <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
                {data.users.map((u) => (
                  <div key={u.id} className="flex flex-wrap items-center gap-2.5 rounded-lg px-3 py-2 hover:bg-white/[0.03]">
                    <span className="text-sm font-bold flex-1 min-w-[140px] truncate">{u.displayName} <span className="font-normal text-neutral-400">@{u.username}</span></span>
                    <span className="text-xs text-neutral-400 truncate max-w-[260px] hidden md:block">{u.institution}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${u.isPseudo ? 'bg-amber-500/20 text-amber-200' : 'bg-emerald-500/15 text-emerald-200'}`}>{u.isPseudo ? 'PSEUDO' : 'REAL'}</span>
                    <span className="text-xs text-neutral-400 font-mono-tabular">{u.postCount} posts</span>
                    {!u.isPseudo && u.id !== adminUser.id && (
                      confirmDeleteId === u.id ? (
                        <span className="flex items-center gap-1.5">
                          <button type="button" disabled={busy !== null} onClick={() => void act(`del-${u.id}`, async () => { await apiFetch(`/api/social/admin/users/${u.id}`, { method: 'DELETE' }); }, `${u.displayName} deleted from Social.`)} className="rounded-full bg-red-600 px-2.5 min-h-[32px] text-[11px] font-bold disabled:opacity-40">Confirm delete</button>
                          <button type="button" onClick={() => setConfirmDeleteId(null)} className="rounded-full border border-white/15 px-2.5 min-h-[32px] text-[11px] font-bold">Keep</button>
                        </span>
                      ) : (
                        <button type="button" disabled={busy !== null} onClick={() => setConfirmDeleteId(u.id)} className="text-red-300 hover:text-red-200 text-xs font-bold inline-flex items-center gap-1"><Trash2 className="w-3.5 h-3.5" />Delete</button>
                      )
                    )}
                  </div>
                ))}
              </div>
            </section>

            {/* Audit */}
            <section className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4 sm:p-5">
              <h2 className="font-display text-lg font-semibold flex items-center gap-2 mb-4"><Activity className="w-5 h-5 text-[#F97316]" /> Audit trail</h2>
              <div className="space-y-1.5">
                {data.auditLogs.slice(0, 20).map((a) => (
                  <div key={a.id} className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm rounded-lg px-3 py-2 hover:bg-white/[0.03]">
                    <span className="font-mono-tabular text-xs text-neutral-500">{new Date(a.createdAt).toLocaleString()}</span>
                    <span className="font-bold text-[#FB923C]">{a.action}</span>
                    <span className="text-neutral-300 flex-1 min-w-[200px]">{a.detail || a.target}</span>
                    <span className="text-xs text-neutral-500">by {a.actorName}</span>
                  </div>
                ))}
                {data.auditLogs.length === 0 && <p className="text-sm text-neutral-400">No admin actions recorded yet.</p>}
              </div>
              <p className="flex items-center gap-1.5 text-xs text-neutral-500 mt-4"><ShieldCheck className="w-4 h-4 text-emerald-400" /> Admin actions are checked on the server from your session role — never from a browser-supplied flag.</p>
            </section>
          </>
        )}
      </main>
    </div>
  );
};
