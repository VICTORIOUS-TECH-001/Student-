import React, { useState } from 'react';
import { CheckCircle2, Lock, ShieldCheck, BookOpen } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { FIRE_COUNSEL_URL } from '../lib/fireCounselSite.ts';
import { useWorkspaceConfig } from '../lib/workspaceConfig.tsx';
import type { SystemHealthStatus, UserProfile } from '../shared/types.ts';

interface SettingsPageProps {
  user: UserProfile;
  health: SystemHealthStatus | null;
  onUserUpdated: (user: UserProfile) => void;
  onSignOut: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({ user, health: _health, onUserUpdated, onSignOut }) => {
  const { copy, workspace } = useWorkspaceConfig();
  const [fullName, setFullName] = useState(user.fullName);
  const [academicLevel, setAcademicLevel] = useState(user.academicLevel);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({ fullName, academicLevel: academicLevel || undefined }),
      });
      onUserUpdated(res.user);
      setSavedMsg('Profile updated.');
    } catch (err) {
      setSavedMsg(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-semibold text-neutral-900 dark:text-white">
          {copy.settingsHeading}
        </h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
          {copy.settingsSubtitle}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleSaveProfile}
          className="lg:col-span-7 rounded-2xl border border-neutral-200 dark:border-white/[0.08] bg-white dark:bg-[#14151A] glass-tile p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-neutral-900 dark:text-white">Student Profile</h2>
          <div>
            <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">Full Name</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-xl border border-neutral-200 dark:border-white/10 bg-neutral-50 dark:bg-[#0B0C10] px-3.5 py-2 text-sm text-neutral-900 dark:text-white"
            />
          </div>
          <div>
            <label htmlFor="academic-level" className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">Academic Level</label>
            <select
              id="academic-level"
              value={academicLevel}
              onChange={(e) => setAcademicLevel(e.target.value)}
              className="w-full rounded-xl border border-neutral-200 dark:border-white/10 bg-neutral-50 dark:bg-[#0B0C10] px-3.5 py-2 text-sm text-neutral-900 dark:text-white"
            >
              {!academicLevel && <option value="">Choose your level</option>}
              {['100 Level', '200 Level', '300 Level', '400 Level', '500 Level', '600 Level', 'Other'].map((level) => (
                <option key={level}>{level}</option>
              ))}
            </select>
          </div>
          <p className="text-sm text-neutral-700 dark:text-neutral-300">
            Institution: {user.institution || 'not set'}. Institution, registration details and photo are changed in{' '}
            <a href={`${FIRE_COUNSEL_URL}/study.html#profile`} className="font-medium text-[#C2410C] dark:text-[#FB923C] underline">your Fire Counsel account</a>.
            Files from the old workspace are in{' '}
            <a href={`${FIRE_COUNSEL_URL}/moved.html?show`} className="font-medium text-[#C2410C] dark:text-[#FB923C] underline">the browser you used for it</a>.
          </p>
          <div className="text-xs text-neutral-500">
            Account Email: <span className="font-mono-tabular">{user.email}</span> · Username: @{user.username}
          </div>
          {savedMsg && <div className="text-xs text-emerald-500 font-medium">{savedMsg}</div>}
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[#EA580C] hover:bg-[#F97316] px-5 py-2.5 text-xs font-semibold text-white"
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
          <button type="button" onClick={onSignOut} className="ml-3 rounded-xl border border-neutral-300 dark:border-white/15 px-5 py-2.5 text-xs font-semibold text-neutral-800 dark:text-neutral-200">
            Sign out
          </button>
        </form>

        {/* Student Study Governance & Account Security (No backend/AI vendor internals exposed) */}
        <div className="lg:col-span-5 rounded-2xl border border-neutral-200 dark:border-white/[0.08] bg-white dark:bg-[#14151A] glass-tile p-6 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#F97316]" />
            <h2 className="font-display text-base font-semibold text-neutral-900 dark:text-white">
              Workspace Governance & Security
            </h2>
          </div>

          <div className="space-y-2.5 text-xs">
            {[
              {
                label: 'Exam Paper & Script Autosave',
                detail: 'Answers and handwritten uploads are preserved continuously with server-enforced timers.',
              },
              {
                label: 'Default Examination Rules',
                detail: `${workspace.defaultExamDurationMinutes} minutes · Pass mark ${workspace.defaultPassMark}%`,
              },
              {
                label: 'Personal Study Uploads',
                detail: workspace.allowStudentUploads
                  ? 'Enabled for private library documents and study notes'
                  : 'Managed by faculty administrators',
              },
              {
                label: 'Peer Sharing & Reading Groups',
                detail: workspace.allowDirectSharing
                  ? 'Direct peer sharing and WhatsApp-style group document sharing enabled'
                  : 'Group sharing only',
              },
            ].map((row) => (
              <div
                key={row.label}
                className="rounded-xl border border-neutral-200 dark:border-white/[0.06] bg-neutral-50 dark:bg-[#14161D] glass-tile-inner p-3 flex items-start justify-between gap-2"
              >
                <div>
                  <div className="font-semibold text-neutral-900 dark:text-white">{row.label}</div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">{row.detail}</div>
                </div>
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              </div>
            ))}
          </div>

          <div className="rounded-xl bg-neutral-50 dark:bg-[#0D0E12] border border-neutral-200 dark:border-white/[0.06] p-3 text-[11px] text-neutral-500 leading-relaxed flex items-start gap-2">
            <Lock className="w-4 h-4 text-[#F97316] shrink-0 mt-0.5" />
            <span>
              Your private uploads, examination attempts, and reading group messages remain scoped to your authenticated session and authorised peer circles.
            </span>
          </div>

          <div className="rounded-xl bg-neutral-50 dark:bg-[#0D0E12] border border-neutral-200 dark:border-white/[0.06] p-3 text-[11px] text-neutral-500 leading-relaxed flex items-start gap-2">
            <BookOpen className="w-4 h-4 text-[#F97316] shrink-0 mt-0.5" />
            <span>
              Authorities are verified strictly against indexed curriculum sources and lecturer rubrics.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
