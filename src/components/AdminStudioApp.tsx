import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck,
  Sparkles,
  Type,
  Sliders,
  BookOpen,
  Scale,
  Users,
  Activity,
  Save,
  UploadCloud,
  RotateCcw,
  Trash2,
  Plus,
  LogOut,
  CheckCircle2,
  AlertCircle,
  Search,
  ArrowUp,
  Play,
  Edit3,
  X,
} from 'lucide-react';
import { FireCounselLogo } from './FireCounselLogo.tsx';
import { DEFAULT_PUBLISHED_WORKSPACE_CONFIG } from '../shared/defaultConfig.ts';
import type {
  AdminAuditLogRecord,
  AdminWorkspaceConfigBundle,
  AIProviderId,
  ExamRecord,
  KnowledgeSource,
  PublishedWorkspaceConfig,
  ReadingGroup,
  SourceType,
  SubjectRecord,
  UserProfile,
  WorkspaceCopy,
} from '../shared/types.ts';

type AdminTab = 'copy' | 'ai' | 'workspace' | 'content' | 'exams_groups' | 'users_audit';

const COPY_GROUPS: Array<{
  title: string;
  fields: Array<{ key: keyof WorkspaceCopy; label: string; multiline?: boolean }>;
}> = [
  {
    title: 'Brand, Navigation & Search',
    fields: [
      { key: 'brandName', label: 'Brand Name' },
      { key: 'brandTagline', label: 'Brand Tagline' },
      { key: 'sidebarSlogan', label: 'Sidebar Motivational Quote', multiline: true },
      { key: 'searchPlaceholder', label: 'Global Search Placeholder' },
      { key: 'navOverview', label: 'Nav: Overview' },
      { key: 'navLibrary', label: 'Nav: Library' },
      { key: 'navExams', label: 'Nav: Examination Centre' },
      { key: 'navSchedule', label: 'Nav: Schedule' },
      { key: 'navResults', label: 'Nav: Results & Marking' },
      { key: 'navGroups', label: 'Nav: Reading Groups' },
      { key: 'navShared', label: 'Nav: Shared with Me' },
      { key: 'navNotifications', label: 'Nav: Notifications' },
      { key: 'navSettings', label: 'Nav: Settings' },
    ],
  },
  {
    title: 'Overview Hero & Quick Action Tiles',
    fields: [
      { key: 'overviewGreetingPrefix', label: 'Hero Greeting Prefix' },
      { key: 'overviewSubtitle', label: 'Hero Subtitle' },
      { key: 'quickActionCreateExamTitle', label: 'Tile 1 Title' },
      { key: 'quickActionCreateExamSubtitle', label: 'Tile 1 Subtitle' },
      { key: 'quickActionJoinGroupTitle', label: 'Tile 2 Title' },
      { key: 'quickActionJoinGroupSubtitle', label: 'Tile 2 Subtitle' },
      { key: 'quickActionBrowseLibraryTitle', label: 'Tile 3 Title' },
      { key: 'quickActionBrowseLibrarySubtitle', label: 'Tile 3 Subtitle' },
      { key: 'quickActionViewScheduleTitle', label: 'Tile 4 Title' },
      { key: 'quickActionViewScheduleSubtitle', label: 'Tile 4 Subtitle' },
      { key: 'learningProgressHeading', label: 'Learning Progress Heading' },
      { key: 'learningProgressSubtext', label: 'Learning Progress Subtext' },
      { key: 'motivationHeading', label: 'Motivation Card Heading' },
      { key: 'motivationBody', label: 'Motivation Card Body', multiline: true },
      { key: 'recentActivityHeading', label: 'Recent Activity Heading' },
      { key: 'stayUpdatedHeading', label: 'Stay Updated Heading' },
      { key: 'stayUpdatedBody', label: 'Stay Updated Body', multiline: true },
      { key: 'stayUpdatedButton', label: 'Stay Updated Button Label' },
    ],
  },
  {
    title: 'Page Headings, Subtitles & Exam Instructions',
    fields: [
      { key: 'libraryHeading', label: 'Library Heading' },
      { key: 'librarySubtitle', label: 'Library Subtitle', multiline: true },
      { key: 'examCentreHeading', label: 'Examination Centre Heading' },
      { key: 'examCentreSubtitle', label: 'Examination Centre Subtitle', multiline: true },
      { key: 'examDefaultInstructions', label: 'Default Exam Instructions', multiline: true },
      { key: 'scheduleHeading', label: 'Schedule Heading' },
      { key: 'scheduleSubtitle', label: 'Schedule Subtitle', multiline: true },
      { key: 'resultsHeading', label: 'Results & Marking Heading' },
      { key: 'resultsSubtitle', label: 'Results & Marking Subtitle', multiline: true },
      { key: 'readingGroupsHeading', label: 'Reading Groups Heading' },
      { key: 'readingGroupsSubtitle', label: 'Reading Groups Subtitle', multiline: true },
      { key: 'sharedHeading', label: 'Shared with Me Heading' },
      { key: 'sharedSubtitle', label: 'Shared with Me Subtitle', multiline: true },
      { key: 'notificationsHeading', label: 'Notifications Heading' },
      { key: 'notificationsSubtitle', label: 'Notifications Subtitle', multiline: true },
      { key: 'settingsHeading', label: 'Settings Heading' },
      { key: 'settingsSubtitle', label: 'Settings Subtitle', multiline: true },
    ],
  },
];

export const AdminStudioApp: React.FC = () => {
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminUser, setAdminUser] = useState<UserProfile | null>(null);
  const [hasAdmin, setHasAdmin] = useState<boolean | null>(null);
  const [requiresSetupKey, setRequiresSetupKey] = useState(false);

  // Auth form state
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [setupEmail, setSetupEmail] = useState('');
  const [setupUsername, setSetupUsername] = useState('');
  const [setupFullName, setSetupFullName] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Studio Data
  const [activeTab, setActiveTab] = useState<AdminTab>('copy');
  const [bundle, setBundle] = useState<AdminWorkspaceConfigBundle | null>(null);
  const [draft, setDraft] = useState<PublishedWorkspaceConfig>(DEFAULT_PUBLISHED_WORKSPACE_CONFIG);
  const [dirty, setDirty] = useState(false);
  const [databaseMode, setDatabaseMode] = useState<'supabase_postgres' | 'neon_postgres' | 'preview_local'>('preview_local');
  const [providers, setProviders] = useState({ gemini: false, openaiCompatible: false, cloudflareWorkersAi: false });
  const [emailConfigured, setEmailConfigured] = useState(false);

  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [sources, setSources] = useState<KnowledgeSource[]>([]);
  const [exams, setExams] = useState<ExamRecord[]>([]);
  const [groups, setGroups] = useState<ReadingGroup[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogRecord[]>([]);

  const [copyFilter, setCopyFilter] = useState('');
  const [statusBanner, setStatusBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<{ ok: boolean; providerUsed?: string; sampleReply?: string; error?: string } | null>(null);

  // CMS Modals / Editors
  const [editingSubject, setEditingSubject] = useState<SubjectRecord | null>(null);
  const [editingSource, setEditingSource] = useState<Partial<KnowledgeSource> | null>(null);
  const [sourceKeywordsInput, setSourceKeywordsInput] = useState('');
  const [editingExam, setEditingExam] = useState<ExamRecord | null>(null);
  const [editingGroup, setEditingGroup] = useState<ReadingGroup | null>(null);

  const adminFetch = useCallback(
    async <T = any>(path: string, options: RequestInit = {}): Promise<T> => {
      const headers = new Headers(options.headers || {});
      if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
        headers.set('Content-Type', 'application/json');
      }
      if (adminToken) {
        headers.set('Authorization', `Bearer ${adminToken}`);
      }
      const res = await fetch(path, { ...options, headers });
      const text = await res.text();
      let data: any = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { error: text || `HTTP ${res.status}` };
      }
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      return data as T;
    },
    [adminToken]
  );

  useEffect(() => {
    document.documentElement.classList.add('dark');
    void fetch('/api/admin/auth/status')
      .then((r) => r.json())
      .then((data) => {
        setHasAdmin(Boolean(data.hasAdmin));
        setRequiresSetupKey(Boolean(data.requiresSetupKey));
      })
      .catch(() => setHasAdmin(false));
  }, []);

  const loadStudioData = useCallback(async () => {
    if (!adminToken) return;
    try {
      const [cfgRes, subjRes, srcRes, examRes, grpRes, usrRes, audRes] = await Promise.all([
        adminFetch<{
          bundle: AdminWorkspaceConfigBundle;
          databaseMode: 'supabase_postgres' | 'neon_postgres' | 'preview_local';
          providers: { gemini: boolean; openaiCompatible: boolean; cloudflareWorkersAi: boolean };
          emailConfigured: boolean;
        }>('/api/admin/config'),
        adminFetch<{ subjects: SubjectRecord[] }>('/api/admin/subjects'),
        adminFetch<{ sources: KnowledgeSource[] }>('/api/admin/sources'),
        adminFetch<{ exams: ExamRecord[] }>('/api/admin/exams'),
        adminFetch<{ groups: ReadingGroup[] }>('/api/admin/groups'),
        adminFetch<{ users: UserProfile[] }>('/api/admin/users'),
        adminFetch<{ logs: AdminAuditLogRecord[] }>('/api/admin/audit-logs'),
      ]);
      setBundle(cfgRes.bundle);
      setDraft(cfgRes.bundle.draft);
      setDirty(false);
      setDatabaseMode(cfgRes.databaseMode);
      setProviders(cfgRes.providers);
      setEmailConfigured(cfgRes.emailConfigured);
      setSubjects(subjRes.subjects);
      setSources(srcRes.sources);
      setExams(examRes.exams);
      setGroups(grpRes.groups);
      setUsers(usrRes.users);
      setAuditLogs(audRes.logs);
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to load Admin Studio data' });
    }
  }, [adminToken, adminFetch]);

  useEffect(() => {
    if (adminToken) {
      void loadStudioData();
    }
  }, [adminToken, loadStudioData]);

  async function handleAdminSetup(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await adminFetch<{ token: string; user: UserProfile }>('/api/admin/auth/setup', {
        method: 'POST',
        body: JSON.stringify({
          email: setupEmail,
          username: setupUsername,
          fullName: setupFullName,
          password,
          setupKey: setupKey || undefined,
        }),
      });
      setHasAdmin(true);
      setAdminToken(res.token);
      setAdminUser(res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to initialize administrator account');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleAdminLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await adminFetch<{ token: string; user: UserProfile }>('/api/admin/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      setAdminToken(res.token);
      setAdminUser(res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setAuthBusy(false);
    }
  }

  function updateCopyField(key: keyof WorkspaceCopy, value: string) {
    setDraft((prev) => ({ ...prev, copy: { ...prev.copy, [key]: value } }));
    setDirty(true);
  }

  async function handleSaveDraft() {
    setBusyAction(true);
    setStatusBanner(null);
    try {
      const res = await adminFetch<{ bundle: AdminWorkspaceConfigBundle }>('/api/admin/config/draft', {
        method: 'PUT',
        body: JSON.stringify({ draft }),
      });
      setBundle(res.bundle);
      setDirty(false);
      setStatusBanner({ kind: 'ok', text: 'Draft configuration saved to database.' });
      await loadStudioData();
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save draft' });
    } finally {
      setBusyAction(false);
    }
  }

  async function handlePublishAll() {
    setBusyAction(true);
    setStatusBanner(null);
    try {
      const res = await adminFetch<{ bundle: AdminWorkspaceConfigBundle }>('/api/admin/config/publish', {
        method: 'POST',
        body: JSON.stringify({ config: draft }),
      });
      setBundle(res.bundle);
      setDraft(res.bundle.published);
      setDirty(false);
      setStatusBanner({ kind: 'ok', text: `Published version ${res.bundle.version} live to Student Workspace & database.` });
      await loadStudioData();
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Publish failed' });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleResetDefaults() {
    setBusyAction(true);
    setStatusBanner(null);
    try {
      const res = await adminFetch<{ bundle: AdminWorkspaceConfigBundle }>('/api/admin/config/reset', {
        method: 'POST',
        body: JSON.stringify({ publishNow: false }),
      });
      setBundle(res.bundle);
      setDraft(res.bundle.draft);
      setDirty(true);
      setStatusBanner({ kind: 'ok', text: 'Draft reset to defaults. Click Publish to push live.' });
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Reset failed' });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleTestAi(providerOverride?: AIProviderId) {
    setAiTestResult(null);
    setBusyAction(true);
    try {
      const res = await adminFetch<{ ok: boolean; providerUsed?: string; sampleReply?: string; error?: string }>(
        '/api/admin/ai/test',
        {
          method: 'POST',
          body: JSON.stringify({ aiConfig: draft.ai, providerOverride }),
        }
      );
      setAiTestResult(res);
    } catch (err) {
      setAiTestResult({ ok: false, error: err instanceof Error ? err.message : 'AI test failed' });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSaveSubject(e: React.FormEvent) {
    e.preventDefault();
    if (!editingSubject) return;
    setBusyAction(true);
    try {
      await adminFetch('/api/admin/subjects', {
        method: 'POST',
        body: JSON.stringify(editingSubject),
      });
      setEditingSubject(null);
      setStatusBanner({ kind: 'ok', text: 'Subject saved and published to database.' });
      await loadStudioData();
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save subject' });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDeleteSubject(id: string) {
    setBusyAction(true);
    try {
      await adminFetch(`/api/admin/subjects/${id}`, { method: 'DELETE' });
      setStatusBanner({ kind: 'ok', text: 'Subject deleted from database.' });
      await loadStudioData();
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Delete failed' });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSaveSource(e: React.FormEvent) {
    e.preventDefault();
    if (!editingSource) return;
    setBusyAction(true);
    try {
      await adminFetch('/api/admin/sources', {
        method: 'POST',
        body: JSON.stringify({
          ...editingSource,
          keywords: sourceKeywordsInput
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
        }),
      });
      setEditingSource(null);
      setStatusBanner({ kind: 'ok', text: 'Knowledge source published to database.' });
      await loadStudioData();
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save source' });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleToggleSourceVisibility(src: KnowledgeSource) {
    const nextVis = src.visibility === 'public' ? 'private' : 'public';
    setBusyAction(true);
    try {
      await adminFetch('/api/admin/sources', {
        method: 'POST',
        body: JSON.stringify({ ...src, visibility: nextVis }),
      });
      setStatusBanner({ kind: 'ok', text: `Source "${src.title}" set to ${nextVis}.` });
      await loadStudioData();
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to update visibility' });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDeleteSource(id: string) {
    setBusyAction(true);
    try {
      await adminFetch(`/api/admin/sources/${id}`, { method: 'DELETE' });
      setStatusBanner({ kind: 'ok', text: 'Knowledge source deleted from database.' });
      await loadStudioData();
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Delete failed' });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSaveExam(e: React.FormEvent) {
    e.preventDefault();
    if (!editingExam) return;
    setBusyAction(true);
    try {
      await adminFetch(`/api/admin/exams/${editingExam.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editingExam.title,
          description: editingExam.description,
          instructions: editingExam.instructions,
          status: editingExam.status,
          durationMinutes: Number(editingExam.durationMinutes),
          totalMarks: Number(editingExam.totalMarks),
          passMark: Number(editingExam.passMark),
        }),
      });
      setEditingExam(null);
      setStatusBanner({ kind: 'ok', text: 'Examination updated in database.' });
      await loadStudioData();
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Update failed' });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDeleteExam(id: string) {
    setBusyAction(true);
    try {
      await adminFetch(`/api/admin/exams/${id}`, { method: 'DELETE' });
      setStatusBanner({ kind: 'ok', text: 'Examination deleted from database.' });
      await loadStudioData();
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Delete failed' });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSaveGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!editingGroup) return;
    setBusyAction(true);
    try {
      await adminFetch(`/api/admin/groups/${editingGroup.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editingGroup.name,
          description: editingGroup.description,
          privacy: editingGroup.privacy,
          joinPolicy: editingGroup.joinPolicy,
          rules: editingGroup.rules,
        }),
      });
      setEditingGroup(null);
      setStatusBanner({ kind: 'ok', text: 'Reading group updated in database.' });
      await loadStudioData();
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Update failed' });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDeleteGroup(id: string) {
    setBusyAction(true);
    try {
      await adminFetch(`/api/admin/groups/${id}`, { method: 'DELETE' });
      setStatusBanner({ kind: 'ok', text: 'Reading group deleted from database.' });
      await loadStudioData();
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Delete failed' });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleRoleChange(userId: string, role: UserProfile['role']) {
    setBusyAction(true);
    try {
      await adminFetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      setStatusBanner({ kind: 'ok', text: 'User role updated in database.' });
      await loadStudioData();
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Role update failed' });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDeleteUser(userId: string) {
    setBusyAction(true);
    try {
      await adminFetch(`/api/admin/users/${userId}`, { method: 'DELETE' });
      setStatusBanner({ kind: 'ok', text: 'User removed from database.' });
      await loadStudioData();
    } catch (err) {
      setStatusBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Delete failed' });
    } finally {
      setBusyAction(false);
    }
  }

  const filteredCopyGroups = useMemo(() => {
    const q = copyFilter.trim().toLowerCase();
    if (!q) return COPY_GROUPS;
    return COPY_GROUPS.map((g) => ({
      ...g,
      fields: g.fields.filter(
        (f) =>
          f.label.toLowerCase().includes(q) ||
          f.key.toLowerCase().includes(q) ||
          String(draft.copy[f.key]).toLowerCase().includes(q)
      ),
    })).filter((g) => g.fields.length > 0);
  }, [copyFilter, draft.copy]);

  // Isolated Admin Studio Auth Screen
  if (!adminToken || !adminUser) {
    return (
      <div className="min-h-screen glass-tile-canvas text-white flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border glass-tile p-7 space-y-6">
          <div className="flex items-center gap-3">
            <FireCounselLogo className="w-11 h-11" />
            <div>
              <h1 className="font-display text-xl font-semibold text-white">Fire Counsel Admin Studio</h1>
              <p className="text-xs text-neutral-400">
                Dedicated governance console · Route <span className="font-mono-tabular text-[#FB923C]">/admin-studio</span>
              </p>
            </div>
          </div>

          {hasAdmin === null ? (
            <div className="text-xs text-neutral-400 py-6 text-center">Checking studio initialization...</div>
          ) : !hasAdmin ? (
            <form onSubmit={handleAdminSetup} className="space-y-3.5">
              <div className="rounded-xl border border-[#F97316]/30 bg-[#EA580C]/10 p-3 text-xs text-neutral-200 leading-relaxed">
                No administrator exists yet. Create the master Admin Studio account to manage workspace copy, AI routing, and database publishing.
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-300 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={setupFullName}
                  onChange={(e) => setSetupFullName(e.target.value)}
                  placeholder="e.g. Studio Administrator"
                  className="w-full rounded-xl border border-white/10 bg-[#07080B] px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1">Admin Email</label>
                  <input
                    type="email"
                    required
                    value={setupEmail}
                    onChange={(e) => setSetupEmail(e.target.value)}
                    placeholder="admin@domain.com"
                    className="w-full rounded-xl border border-white/10 bg-[#07080B] px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1">Username</label>
                  <input
                    type="text"
                    required
                    value={setupUsername}
                    onChange={(e) => setSetupUsername(e.target.value)}
                    placeholder="masteradmin"
                    className="w-full rounded-xl border border-white/10 bg-[#07080B] px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-300 mb-1">Password (min 10 chars)</label>
                <input
                  type="password"
                  required
                  minLength={10}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#07080B] px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              {requiresSetupKey && (
                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1">ADMIN_SETUP_KEY</label>
                  <input
                    type="password"
                    required
                    value={setupKey}
                    onChange={(e) => setSetupKey(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#07080B] px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
              )}
              {authError && <div className="text-xs text-red-400">{authError}</div>}
              <button
                type="submit"
                disabled={authBusy}
                className="w-full rounded-xl bg-[#EA580C] hover:bg-[#F97316] py-2.5 text-sm font-semibold text-white transition-colors"
              >
                {authBusy ? 'Initializing Studio...' : 'Create Master Admin & Enter Studio'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleAdminLogin} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-neutral-300 mb-1">Admin Email or Username</label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#07080B] px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-300 mb-1">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#07080B] px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              {authError && <div className="text-xs text-red-400">{authError}</div>}
              <button
                type="submit"
                disabled={authBusy}
                className="w-full rounded-xl bg-[#EA580C] hover:bg-[#F97316] py-2.5 text-sm font-semibold text-white transition-colors"
              >
                {authBusy ? 'Authenticating...' : 'Sign In to Admin Studio'}
              </button>
            </form>
          )}

          <div className="pt-3 border-t border-white/[0.08] flex items-center gap-2 text-[11px] text-neutral-500">
            <ShieldCheck className="w-4 h-4 text-[#F97316] shrink-0" />
            <span>Isolated governance origin path. Student workspace contains zero links to Admin Studio.</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen glass-tile-canvas text-white flex flex-col">
      {/* Sticky Studio Control Bar */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#07080B]/90 backdrop-blur-xl px-4 lg:px-8 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <FireCounselLogo className="w-9 h-9 shrink-0" />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-display text-lg font-semibold text-white">Fire Counsel Admin Studio</span>
              <span className="text-[11px] font-mono-tabular px-2 py-0.5 rounded-md border border-white/10 bg-white/[0.04] text-neutral-300">
                v{bundle?.version ?? 1} · {databaseMode === 'supabase_postgres' ? 'Supabase DB' : databaseMode === 'neon_postgres' ? 'Neon DB' : 'Preview DB'}
              </span>
              {dirty && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  Unpublished Draft Changes
                </span>
              )}
            </div>
            <p className="text-[11px] text-neutral-400">
              Signed in as {adminUser.fullName} ({adminUser.email})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyAction}
            onClick={handleResetDefaults}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.07] px-3 py-2 text-xs font-medium text-neutral-300"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Draft</span>
          </button>
          <button
            type="button"
            disabled={busyAction}
            onClick={handleSaveDraft}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] hover:bg-white/[0.1] px-3.5 py-2 text-xs font-semibold text-white"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Draft</span>
          </button>
          <button
            type="button"
            disabled={busyAction}
            onClick={handlePublishAll}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#EA580C] hover:bg-[#F97316] px-4 py-2 text-xs font-semibold text-white"
          >
            <UploadCloud className="w-3.5 h-3.5" />
            <span>Publish Live</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setAdminToken(null);
              setAdminUser(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 px-3 py-2 text-xs text-neutral-400 hover:text-white"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <div className="max-w-[1440px] w-full mx-auto px-4 lg:px-8 py-6 space-y-6 flex-1">
        {statusBanner && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
              statusBanner.kind === 'ok'
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                : 'border-red-500/35 bg-red-500/10 text-red-300'
            }`}
          >
            <span>{statusBanner.text}</span>
            <button type="button" onClick={() => setStatusBanner(null)} aria-label="Dismiss status">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Studio Navigation Tabs */}
        <nav className="flex flex-wrap gap-2 border-b border-white/[0.08] pb-3">
          {[
            { id: 'copy' as AdminTab, label: 'All Copy & Text Editor', icon: Type },
            { id: 'ai' as AdminTab, label: 'AI Setup & Prompts', icon: Sparkles },
            { id: 'workspace' as AdminTab, label: 'Workspace Settings & Banners', icon: Sliders },
            { id: 'content' as AdminTab, label: `Subjects & Knowledge Base (${sources.length})`, icon: BookOpen },
            { id: 'exams_groups' as AdminTab, label: `Exams & Groups (${exams.length}/${groups.length})`, icon: Scale },
            { id: 'users_audit' as AdminTab, label: `Users & Audit Logs (${users.length})`, icon: Activity },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#EA580C] text-white'
                    : 'border border-white/10 bg-white/[0.03] text-neutral-300 hover:bg-white/[0.07]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* TAB 1: COPY & EVERY WORD EDITOR */}
        {activeTab === 'copy' && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-semibold text-white">Universal Copy & Label Studio</h2>
                <p className="text-xs text-neutral-400 mt-0.5">
                  Edit every heading, navigation item, button, card subtitle, slogan, and instruction across the Student Workspace, then click Publish Live.
                </p>
              </div>
              <div className="relative w-full sm:w-80">
                <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={copyFilter}
                  onChange={(e) => setCopyFilter(e.target.value)}
                  placeholder="Filter any word or field..."
                  className="w-full rounded-xl border border-white/10 bg-[#0A0B0F] pl-9 pr-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div className="space-y-6">
              {filteredCopyGroups.map((group) => (
                <section key={group.title} className="rounded-2xl border glass-tile p-5 space-y-4">
                  <h3 className="font-display text-base font-semibold text-[#FB923C]">{group.title}</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {group.fields.map((field) => (
                      <div key={field.key} className={field.multiline ? 'md:col-span-2' : ''}>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-xs font-medium text-neutral-300">{field.label}</label>
                          <span className="text-[10px] font-mono-tabular text-neutral-500">{field.key}</span>
                        </div>
                        {field.multiline ? (
                          <textarea
                            rows={2}
                            value={draft.copy[field.key]}
                            onChange={(e) => updateCopyField(field.key, e.target.value)}
                            className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3.5 py-2 text-xs text-white focus:border-[#F97316] focus:outline-none"
                          />
                        ) : (
                          <input
                            type="text"
                            value={draft.copy[field.key]}
                            onChange={(e) => updateCopyField(field.key, e.target.value)}
                            className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3.5 py-2 text-xs text-white focus:border-[#F97316] focus:outline-none"
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
        )}

        {/* TAB 2: FULL AI ORCHESTRATION & PROMPTS */}
        {activeTab === 'ai' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 space-y-5">
              <section className="rounded-2xl border glass-tile p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-semibold text-white">AI Provider Routing</h2>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => handleTestAi()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#EA580C] hover:bg-[#F97316] px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Test AI Pipeline</span>
                  </button>
                </div>
                <p className="text-xs text-neutral-400">
                  Students only experience seamless Fire Counsel intelligence. Vendor priority, failover order, models, and prompts are governed exclusively here.
                </p>

                {aiTestResult && (
                  <div
                    className={`rounded-xl border p-3 text-xs ${
                      aiTestResult.ok
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                        : 'border-red-500/30 bg-red-500/10 text-red-300'
                    }`}
                  >
                    {aiTestResult.ok ? (
                      <>
                        <div className="font-semibold">Live test succeeded via {aiTestResult.providerUsed}</div>
                        <div className="mt-1 text-neutral-200">{aiTestResult.sampleReply}</div>
                      </>
                    ) : (
                      <div>{aiTestResult.error}</div>
                    )}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1">Primary Routing Strategy</label>
                  <select
                    value={draft.ai.defaultProvider}
                    onChange={(e) => {
                      setDraft((p) => ({ ...p, ai: { ...p.ai, defaultProvider: e.target.value as AIProviderId } }));
                      setDirty(true);
                    }}
                    className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                  >
                    <option value="auto">Automatic Failover Chain (Recommended)</option>
                    <option value="gemini">Google Gemini Primary</option>
                    <option value="cloudflare">Cloudflare Workers AI Primary</option>
                    <option value="openai">OpenAI-Compatible Primary</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1.5">Failover Chain Priority</label>
                  <div className="space-y-2">
                    {draft.ai.fallbackOrder.map((prov, idx) => (
                      <div
                        key={prov}
                        className="flex items-center justify-between rounded-xl border border-white/10 bg-[#08090D] px-3 py-2 text-xs"
                      >
                        <span className="font-semibold capitalize">
                          {idx + 1}. {prov === 'openai' ? 'OpenAI-Compatible' : prov === 'cloudflare' ? 'Cloudflare Workers AI' : 'Google Gemini'}
                        </span>
                        <div className="flex items-center gap-2">
                          <label className="flex items-center gap-1.5 text-[11px] text-neutral-400">
                            <input
                              type="checkbox"
                              checked={draft.ai.enabledProviders[prov]}
                              onChange={(e) => {
                                setDraft((p) => ({
                                  ...p,
                                  ai: {
                                    ...p.ai,
                                    enabledProviders: { ...p.ai.enabledProviders, [prov]: e.target.checked },
                                  },
                                }));
                                setDirty(true);
                              }}
                              className="accent-[#EA580C]"
                            />
                            <span>Enabled</span>
                          </label>
                          {idx > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const next = [...draft.ai.fallbackOrder];
                                const [item] = next.splice(idx, 1);
                                next.splice(idx - 1, 0, item);
                                setDraft((p) => ({ ...p, ai: { ...p.ai, fallbackOrder: next } }));
                                setDirty(true);
                              }}
                              className="p-1 rounded border border-white/10 text-neutral-300 hover:text-white"
                              title="Move higher in priority"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 pt-2 border-t border-white/[0.06]">
                  <div>
                    <label className="block text-xs font-medium text-neutral-300 mb-1">Gemini Model ID</label>
                    <input
                      type="text"
                      value={draft.ai.models.gemini}
                      onChange={(e) => {
                        setDraft((p) => ({ ...p, ai: { ...p.ai, models: { ...p.ai.models, gemini: e.target.value } } }));
                        setDirty(true);
                      }}
                      className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs font-mono-tabular text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-300 mb-1">Cloudflare Workers AI Model</label>
                    <input
                      type="text"
                      value={draft.ai.models.cloudflare}
                      onChange={(e) => {
                        setDraft((p) => ({ ...p, ai: { ...p.ai, models: { ...p.ai.models, cloudflare: e.target.value } } }));
                        setDirty(true);
                      }}
                      className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs font-mono-tabular text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-300 mb-1">OpenAI-Compatible Model</label>
                    <input
                      type="text"
                      value={draft.ai.models.openai}
                      onChange={(e) => {
                        setDraft((p) => ({ ...p, ai: { ...p.ai, models: { ...p.ai.models, openai: e.target.value } } }));
                        setDirty(true);
                      }}
                      className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs font-mono-tabular text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-300 mb-1">
                      OpenAI-Compatible Base URL (optional override)
                    </label>
                    <input
                      type="text"
                      placeholder="https://api.openai.com/v1"
                      value={draft.ai.models.openaiBaseUrl}
                      onChange={(e) => {
                        setDraft((p) => ({ ...p, ai: { ...p.ai, models: { ...p.ai.models, openaiBaseUrl: e.target.value } } }));
                        setDirty(true);
                      }}
                      className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs font-mono-tabular text-white"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-medium text-neutral-300">Temperature</span>
                      <span className="font-mono-tabular text-[#FB923C]">{draft.ai.temperature.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={draft.ai.temperature}
                      onChange={(e) => {
                        setDraft((p) => ({ ...p, ai: { ...p.ai, temperature: Number(e.target.value) } }));
                        setDirty(true);
                      }}
                      className="w-full accent-[#EA580C]"
                    />
                  </div>
                </div>

                {/* Live Server Secrets Status (Read-Only Indicators) */}
                <div className="pt-3 border-t border-white/[0.06] space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                    Cloudflare Secrets / Environment Status
                  </div>
                  {[
                    { label: 'GEMINI_API_KEY', ok: providers.gemini },
                    { label: 'Cloudflare AI Binding / Token', ok: providers.cloudflareWorkersAi },
                    { label: 'OPENAI_API_KEY', ok: providers.openaiCompatible },
                    { label: 'DATABASE_URL (Supabase / PostgreSQL)', ok: databaseMode === 'supabase_postgres' || databaseMode === 'neon_postgres' },
                    { label: 'RESEND_API_KEY', ok: emailConfigured },
                  ].map((s) => (
                    <div key={s.label} className="flex items-center justify-between text-xs">
                      <span className="text-neutral-300">{s.label}</span>
                      {s.ok ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Configured
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-400">
                          <AlertCircle className="w-3.5 h-3.5" /> Not set in Secrets
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            </div>

            <div className="lg:col-span-7 space-y-4">
              <section className="rounded-2xl border glass-tile p-5 space-y-4">
                <h2 className="font-display text-lg font-semibold text-white">Core AI System Instructions</h2>
                <p className="text-xs text-neutral-400">
                  Control how Fire Counsel drafts grounded legal examinations, evaluates answers against rubrics, transcribes handwritten scripts, and assists reading groups.
                </p>

                {[
                  { key: 'examGeneration' as const, label: 'Examination Generation Prompt' },
                  { key: 'marking' as const, label: 'Rubric Grading & Citation Verification Prompt' },
                  { key: 'transcription' as const, label: 'Handwritten Script OCR Prompt' },
                  { key: 'groupAssistant' as const, label: 'Reading Group Study Assistant Prompt' },
                ].map((item) => (
                  <div key={item.key}>
                    <label className="block text-xs font-medium text-neutral-300 mb-1.5">{item.label}</label>
                    <textarea
                      rows={4}
                      value={draft.ai.systemPrompts[item.key]}
                      onChange={(e) => {
                        setDraft((p) => ({
                          ...p,
                          ai: {
                            ...p.ai,
                            systemPrompts: { ...p.ai.systemPrompts, [item.key]: e.target.value },
                          },
                        }));
                        setDirty(true);
                      }}
                      className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3.5 py-2.5 text-xs text-neutral-100 leading-relaxed focus:border-[#F97316] focus:outline-none"
                    />
                  </div>
                ))}
              </section>
            </div>
          </div>
        )}

        {/* TAB 3: WORKSPACE SETTINGS & BANNERS */}
        {activeTab === 'workspace' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="rounded-2xl border glass-tile p-5 space-y-4">
              <h2 className="font-display text-lg font-semibold text-white">Student Capability Controls</h2>
              <div className="space-y-3 text-xs">
                {[
                  { key: 'allowStudentUploads' as const, label: 'Allow students to upload personal study materials' },
                  { key: 'allowDirectSharing' as const, label: 'Allow direct peer-to-peer material sharing' },
                  { key: 'allowReadingGroupCreation' as const, label: 'Allow students to create new Reading Groups' },
                  { key: 'allowGroupAiAssistant' as const, label: 'Enable Fire Counsel Study Assistant inside Reading Groups' },
                ].map((item) => (
                  <label key={item.key} className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#08090D] px-4 py-3">
                    <span className="text-neutral-200">{item.label}</span>
                    <input
                      type="checkbox"
                      checked={draft.workspace[item.key]}
                      onChange={(e) => {
                        setDraft((p) => ({ ...p, workspace: { ...p.workspace, [item.key]: e.target.checked } }));
                        setDirty(true);
                      }}
                      className="accent-[#EA580C]"
                    />
                  </label>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1">Default Exam Duration (mins)</label>
                  <input
                    type="number"
                    min={10}
                    max={360}
                    value={draft.workspace.defaultExamDurationMinutes}
                    onChange={(e) => {
                      setDraft((p) => ({
                        ...p,
                        workspace: { ...p.workspace, defaultExamDurationMinutes: Number(e.target.value) || 60 },
                      }));
                      setDirty(true);
                    }}
                    className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1">Default Pass Mark</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={draft.workspace.defaultPassMark}
                    onChange={(e) => {
                      setDraft((p) => ({
                        ...p,
                        workspace: { ...p.workspace, defaultPassMark: Number(e.target.value) || 50 },
                      }));
                      setDirty(true);
                    }}
                    className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                  />
                </div>
              </div>
            </section>

            <section className="rounded-2xl border glass-tile p-5 space-y-4">
              <h2 className="font-display text-lg font-semibold text-white">Announcements & Maintenance Mode</h2>
              <label className="flex items-center justify-between rounded-xl border border-white/10 bg-[#08090D] px-4 py-3 text-xs">
                <span className="text-neutral-200">Show global top announcement banner across workspace</span>
                <input
                  type="checkbox"
                  checked={draft.workspace.announcementEnabled}
                  onChange={(e) => {
                    setDraft((p) => ({ ...p, workspace: { ...p.workspace, announcementEnabled: e.target.checked } }));
                    setDirty(true);
                  }}
                  className="accent-[#EA580C]"
                />
              </label>
              <div>
                <label className="block text-xs font-medium text-neutral-300 mb-1">Announcement Banner Text</label>
                <textarea
                  rows={2}
                  value={draft.workspace.announcementBanner}
                  onChange={(e) => {
                    setDraft((p) => ({ ...p, workspace: { ...p.workspace, announcementBanner: e.target.value } }));
                    setDirty(true);
                  }}
                  placeholder="e.g. Constitutional Law Mock Exam opens Friday at 9:00 AM."
                  className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                />
              </div>

              <label className="flex items-center justify-between rounded-xl border border-red-500/25 bg-red-500/5 px-4 py-3 text-xs">
                <span className="text-red-300 font-medium">Maintenance Mode (Locks student portal with notice)</span>
                <input
                  type="checkbox"
                  checked={draft.workspace.maintenanceMode}
                  onChange={(e) => {
                    setDraft((p) => ({ ...p, workspace: { ...p.workspace, maintenanceMode: e.target.checked } }));
                    setDirty(true);
                  }}
                  className="accent-red-500"
                />
              </label>
              <div>
                <label className="block text-xs font-medium text-neutral-300 mb-1">Maintenance Message</label>
                <textarea
                  rows={3}
                  value={draft.workspace.maintenanceMessage}
                  onChange={(e) => {
                    setDraft((p) => ({ ...p, workspace: { ...p.workspace, maintenanceMessage: e.target.value } }));
                    setDirty(true);
                  }}
                  className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                />
              </div>
            </section>
          </div>
        )}

        {/* TAB 4: SUBJECTS & KNOWLEDGE SOURCES CMS */}
        {activeTab === 'content' && (
          <div className="space-y-6">
            {/* Subjects Bar */}
            <section className="rounded-2xl border glass-tile p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-semibold text-white">Courses & Subjects ({subjects.length})</h2>
                <button
                  type="button"
                  onClick={() =>
                    setEditingSubject({ id: `subj-${Date.now()}`, code: 'LAW', name: '', jurisdiction: 'Nigeria', description: '' })
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#EA580C] hover:bg-[#F97316] px-3.5 py-2 text-xs font-semibold text-white"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Subject</span>
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                {subjects.map((s) => (
                  <div key={s.id} className="rounded-xl border border-white/10 bg-[#08090D] p-3.5 flex flex-col justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-mono-tabular text-[#FB923C]">{s.code} · {s.jurisdiction}</div>
                      <div className="text-sm font-semibold text-white mt-0.5">{s.name}</div>
                      <p className="text-[11px] text-neutral-400 mt-1 line-clamp-2">{s.description}</p>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setEditingSubject(s)}
                        className="text-[11px] font-medium text-neutral-300 hover:text-white inline-flex items-center gap-1"
                      >
                        <Edit3 className="w-3 h-3" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSubject(s.id)}
                        className="text-[11px] font-medium text-red-400 hover:text-red-300 inline-flex items-center gap-1 ml-auto"
                      >
                        <Trash2 className="w-3 h-3" /> Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Knowledge Sources Table */}
            <section className="rounded-2xl border glass-tile p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-lg font-semibold text-white">Knowledge Base & Authorities ({sources.length})</h2>
                  <p className="text-xs text-neutral-400">Create, edit, publish/unpublish, and delete any case, statute, topic, or document in the database.</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSourceKeywordsInput('legal-principle');
                    setEditingSource({
                      subjectId: subjects[0]?.id ?? 'contract-law',
                      sourceType: 'case',
                      title: '',
                      citation: '',
                      jurisdiction: 'Nigeria',
                      contentFull: '',
                      contentSummary: '',
                      coverageCompleteness: 'full',
                      verificationStatus: 'verified',
                      visibility: 'public',
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#EA580C] hover:bg-[#F97316] px-3.5 py-2 text-xs font-semibold text-white"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Knowledge Source</span>
                </button>
              </div>

              <div className="space-y-2">
                {sources.map((src) => (
                  <div
                    key={src.id}
                    className="rounded-xl border border-white/[0.08] bg-[#08090D] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-neutral-400">
                        <span className="text-[#FB923C] font-semibold capitalize">{src.sourceType.replace('_', ' ')}</span>
                        <span>·</span>
                        <span>{subjects.find((s) => s.id === src.subjectId)?.name ?? src.subjectId}</span>
                        <span>·</span>
                        <span className={src.visibility === 'public' ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
                          {src.visibility === 'public' ? 'Published' : 'Unpublished (' + src.visibility + ')'}
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-white truncate mt-0.5">{src.title}</div>
                      {src.citation && <div className="text-[11px] font-mono-tabular text-neutral-400">{src.citation}</div>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleSourceVisibility(src)}
                        className="rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] font-medium text-neutral-200 hover:border-[#F97316]/50"
                      >
                        {src.visibility === 'public' ? 'Unpublish' : 'Publish'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSourceKeywordsInput(src.keywords.join(', '));
                          setEditingSource(src);
                        }}
                        className="rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] font-medium text-neutral-200 hover:border-white/30"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSource(src.id)}
                        className="rounded-lg border border-red-500/30 px-2.5 py-1.5 text-[11px] font-medium text-red-400 hover:bg-red-500/10"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* TAB 5: EXAMS & READING GROUPS */}
        {activeTab === 'exams_groups' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="rounded-2xl border glass-tile p-5 space-y-4">
              <h2 className="font-display text-lg font-semibold text-white">Examinations ({exams.length})</h2>
              <div className="space-y-2.5">
                {exams.map((ex) => (
                  <div key={ex.id} className="rounded-xl border border-white/[0.08] bg-[#08090D] p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-white">{ex.title}</div>
                        <div className="text-[11px] text-neutral-400">
                          Status: <span className="text-[#FB923C] font-semibold uppercase">{ex.status}</span> · {ex.durationMinutes} mins · {ex.totalMarks} marks
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingExam(ex)}
                          className="rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-neutral-200"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteExam(ex.id)}
                          className="rounded-lg border border-red-500/30 px-2.5 py-1 text-[11px] text-red-400"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border glass-tile p-5 space-y-4">
              <h2 className="font-display text-lg font-semibold text-white">Reading Groups ({groups.length})</h2>
              <div className="space-y-2.5">
                {groups.map((g) => (
                  <div key={g.id} className="rounded-xl border border-white/[0.08] bg-[#08090D] p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-white">{g.name}</div>
                        <div className="text-[11px] text-neutral-400">
                          {g.memberCount} members · {g.privacy} · {g.joinPolicy.replace('_', ' ')}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingGroup(g)}
                          className="rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-neutral-200"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteGroup(g.id)}
                          className="rounded-lg border border-red-500/30 px-2.5 py-1 text-[11px] text-red-400"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* TAB 6: USERS & AUDIT LOGS */}
        {activeTab === 'users_audit' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <section className="lg:col-span-6 rounded-2xl border glass-tile p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#F97316]" />
                <h2 className="font-display text-lg font-semibold text-white">Workspace Accounts ({users.length})</h2>
              </div>
              <div className="space-y-2.5">
                {users.map((u) => (
                  <div key={u.id} className="rounded-xl border border-white/[0.08] bg-[#08090D] p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-white">{u.fullName}</div>
                      <div className="text-[11px] text-neutral-400">{u.email} · @{u.username}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={u.role}
                        onChange={(e) => handleRoleChange(u.id, e.target.value as UserProfile['role'])}
                        className="rounded-lg border border-white/10 bg-[#050608] px-2.5 py-1 text-xs text-white"
                      >
                        <option value="student">Student</option>
                        <option value="lecturer">Lecturer</option>
                        <option value="admin">Admin</option>
                      </select>
                      {u.id !== adminUser.id && (
                        <button
                          type="button"
                          onClick={() => handleDeleteUser(u.id)}
                          className="rounded-lg border border-red-500/30 px-2.5 py-1 text-[11px] text-red-400"
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="lg:col-span-6 rounded-2xl border glass-tile p-5 space-y-4">
              <h2 className="font-display text-lg font-semibold text-white">Database Audit Trail</h2>
              <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
                {auditLogs.length === 0 ? (
                  <p className="text-xs text-neutral-500">No audit entries recorded yet.</p>
                ) : (
                  auditLogs.map((log) => (
                    <div key={log.id} className="rounded-xl border border-white/[0.06] bg-[#08090D] p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-mono-tabular font-semibold text-[#FB923C]">{log.action}</span>
                        <span className="text-[10px] font-mono-tabular text-neutral-500">
                          {new Date(log.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <div className="text-[11px] text-neutral-400 mt-0.5">
                        Resource: {log.resourceType} ({log.resourceId}) · Actor: {log.actorId}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        )}
      </div>

      {/* Edit Subject Modal */}
      {editingSubject && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleSaveSubject} className="w-full max-w-md rounded-2xl border glass-tile p-6 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-white">Edit Subject</h3>
              <button type="button" onClick={() => setEditingSubject(null)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs text-neutral-300 mb-1">Course Code</label>
                <input
                  type="text"
                  required
                  value={editingSubject.code}
                  onChange={(e) => setEditingSubject({ ...editingSubject, code: e.target.value })}
                  className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-neutral-300 mb-1">Jurisdiction</label>
                <input
                  type="text"
                  required
                  value={editingSubject.jurisdiction}
                  onChange={(e) => setEditingSubject({ ...editingSubject, jurisdiction: e.target.value })}
                  className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-neutral-300 mb-1">Subject Name</label>
              <input
                type="text"
                required
                value={editingSubject.name}
                onChange={(e) => setEditingSubject({ ...editingSubject, name: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-300 mb-1">Description</label>
              <textarea
                rows={3}
                value={editingSubject.description}
                onChange={(e) => setEditingSubject({ ...editingSubject, description: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
              />
            </div>
            <button type="submit" className="w-full rounded-xl bg-[#EA580C] py-2.5 text-xs font-semibold text-white">
              Save Subject to Database
            </button>
          </form>
        </div>
      )}

      {/* Edit Source Modal */}
      {editingSource && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleSaveSource} className="w-full max-w-2xl rounded-2xl border glass-tile p-6 space-y-3.5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-white">
                {editingSource.id ? 'Edit Knowledge Source' : 'Create Knowledge Source'}
              </h3>
              <button type="button" onClick={() => setEditingSource(null)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-neutral-300 mb-1">Subject</label>
                <select
                  value={editingSource.subjectId}
                  onChange={(e) => setEditingSource({ ...editingSource, subjectId: e.target.value })}
                  className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-neutral-300 mb-1">Type</label>
                <select
                  value={editingSource.sourceType}
                  onChange={(e) => setEditingSource({ ...editingSource, sourceType: e.target.value as SourceType })}
                  className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                >
                  <option value="topic">Topic</option>
                  <option value="case">Case Law</option>
                  <option value="statute_section">Statute Section</option>
                  <option value="document">Study Document</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-neutral-300 mb-1">Visibility</label>
                <select
                  value={editingSource.visibility ?? 'public'}
                  onChange={(e) => setEditingSource({ ...editingSource, visibility: e.target.value as KnowledgeSource['visibility'] })}
                  className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                >
                  <option value="public">Published (Public)</option>
                  <option value="private">Draft / Private</option>
                  <option value="shared">Shared Only</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-neutral-300 mb-1">Title</label>
                <input
                  type="text"
                  required
                  value={editingSource.title ?? ''}
                  onChange={(e) => setEditingSource({ ...editingSource, title: e.target.value })}
                  className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-neutral-300 mb-1">Citation</label>
                <input
                  type="text"
                  value={editingSource.citation ?? ''}
                  onChange={(e) => setEditingSource({ ...editingSource, citation: e.target.value })}
                  className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-neutral-300 mb-1">Full Source Content</label>
              <textarea
                rows={7}
                required
                value={editingSource.contentFull ?? ''}
                onChange={(e) => setEditingSource({ ...editingSource, contentFull: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-300 mb-1">Keywords (comma-separated)</label>
              <input
                type="text"
                value={sourceKeywordsInput}
                onChange={(e) => setSourceKeywordsInput(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
              />
            </div>
            <button type="submit" className="w-full rounded-xl bg-[#EA580C] py-2.5 text-xs font-semibold text-white">
              Save & Publish Source
            </button>
          </form>
        </div>
      )}

      {/* Edit Exam Modal */}
      {editingExam && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleSaveExam} className="w-full max-w-lg rounded-2xl border glass-tile p-6 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-white">Edit Examination</h3>
              <button type="button" onClick={() => setEditingExam(null)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>
            <div>
              <label className="block text-xs text-neutral-300 mb-1">Title</label>
              <input
                type="text"
                required
                value={editingExam.title}
                onChange={(e) => setEditingExam({ ...editingExam, title: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs text-neutral-300 mb-1">Status</label>
                <select
                  value={editingExam.status}
                  onChange={(e) => setEditingExam({ ...editingExam, status: e.target.value as ExamRecord['status'] })}
                  className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                >
                  <option value="open">Open</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="draft">Draft</option>
                  <option value="archived">Archived</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-neutral-300 mb-1">Duration (m)</label>
                <input
                  type="number"
                  value={editingExam.durationMinutes}
                  onChange={(e) => setEditingExam({ ...editingExam, durationMinutes: Number(e.target.value) })}
                  className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-neutral-300 mb-1">Total Marks</label>
                <input
                  type="number"
                  value={editingExam.totalMarks}
                  onChange={(e) => setEditingExam({ ...editingExam, totalMarks: Number(e.target.value) })}
                  className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-neutral-300 mb-1">Instructions</label>
              <textarea
                rows={3}
                value={editingExam.instructions}
                onChange={(e) => setEditingExam({ ...editingExam, instructions: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
              />
            </div>
            <button type="submit" className="w-full rounded-xl bg-[#EA580C] py-2.5 text-xs font-semibold text-white">
              Update Examination
            </button>
          </form>
        </div>
      )}

      {/* Edit Group Modal */}
      {editingGroup && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleSaveGroup} className="w-full max-w-lg rounded-2xl border glass-tile p-6 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-white">Edit Reading Group</h3>
              <button type="button" onClick={() => setEditingGroup(null)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>
            <div>
              <label className="block text-xs text-neutral-300 mb-1">Group Name</label>
              <input
                type="text"
                required
                value={editingGroup.name}
                onChange={(e) => setEditingGroup({ ...editingGroup, name: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs text-neutral-300 mb-1">Privacy</label>
                <select
                  value={editingGroup.privacy}
                  onChange={(e) => setEditingGroup({ ...editingGroup, privacy: e.target.value as ReadingGroup['privacy'] })}
                  className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                >
                  <option value="private">Private</option>
                  <option value="discoverable">Discoverable</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-neutral-300 mb-1">Join Policy</label>
                <select
                  value={editingGroup.joinPolicy}
                  onChange={(e) => setEditingGroup({ ...editingGroup, joinPolicy: e.target.value as ReadingGroup['joinPolicy'] })}
                  className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
                >
                  <option value="invitation_only">Invitation Only</option>
                  <option value="request">Approval Required</option>
                  <option value="open">Open Join</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs text-neutral-300 mb-1">Rules</label>
              <textarea
                rows={3}
                value={editingGroup.rules}
                onChange={(e) => setEditingGroup({ ...editingGroup, rules: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#06070A] px-3 py-2 text-xs text-white"
              />
            </div>
            <button type="submit" className="w-full rounded-xl bg-[#EA580C] py-2.5 text-xs font-semibold text-white">
              Save Reading Group
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
