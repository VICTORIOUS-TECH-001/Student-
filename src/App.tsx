import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, closeSession, getAuthToken, openSession } from './lib/api.ts';
import { finishRedirectSignIn, silentGoogleSignIn } from './lib/firebase.ts';
import { describeSignInSetup } from './lib/setupMessage.ts';
import { describeSignInError, isSignInSetupError } from './lib/signInErrors.ts';
import {
  browserAttemptStore,
  markSilentSignInAttempt,
  shouldAttemptSilentSignIn,
} from './lib/silentSignIn.ts';
import { useOldData } from './lib/moveOldData.ts';
import { WorkspaceShell } from './components/WorkspaceShell.tsx';
import { OverviewPage } from './components/OverviewPage.tsx';
import { LibraryPage } from './components/LibraryPage.tsx';
import { ExamCentrePage } from './components/ExamCentrePage.tsx';
import { ExamPlayerPage } from './components/ExamPlayerPage.tsx';
import { ResultsMarkingPage } from './components/ResultsMarkingPage.tsx';
import { ReadingGroupsPage } from './components/ReadingGroupsPage.tsx';
import { SchedulePage } from './components/SchedulePage.tsx';
import { SharedWithMePage } from './components/SharedWithMePage.tsx';
import { NotificationsPage } from './components/NotificationsPage.tsx';
import { SettingsPage } from './components/SettingsPage.tsx';
import { AdminStudioApp } from './components/AdminStudioApp.tsx';
import { SignInPage } from './components/SignInPage.tsx';
import { StudyCoachPage } from './components/StudyCoachPage.tsx';
import { SocialPage } from './components/social/SocialPage.tsx';
import { WorkspaceConfigProvider } from './lib/workspaceConfig.tsx';
import type {
  DirectSharedMaterial,
  ExamAttempt,
  ExamRecord,
  KnowledgeSource,
  NotificationPreferences,
  NotificationRecord,
  PublicWorkspaceConfig,
  ReadingGroup,
  StudyOverview,
  SubjectRecord,
  SystemHealthStatus,
  UserProfile,
  WorkspaceTab,
} from './shared/types.ts';

function isAdminStudioRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const p = window.location.pathname.replace(/\/+$/, '') || '/';
  return p === '/admin-studio' || p.startsWith('/admin-studio/') || p === '/admin' || p.startsWith('/admin/');
}

/** One silent attempt per page load, however many times boot runs. */
let silentAttemptStarted = false;

const WORKSPACE_TABS: WorkspaceTab[] = [
  'overview', 'social', 'library', 'coach', 'exams', 'schedule',
  'results', 'groups', 'shared', 'notifications', 'settings',
];

/** Direct links into a tab: /?tab=social (or /social) opens Fire Counsel Social. */
function tabFromUrl(): WorkspaceTab {
  if (typeof window === 'undefined') return 'overview';
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path === '/social') return 'social';
  const q = new URLSearchParams(window.location.search).get('tab');
  return q && (WORKSPACE_TABS as string[]).includes(q) ? (q as WorkspaceTab) : 'overview';
}

function syncTabToUrl(tab: WorkspaceTab) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (tab === 'overview') url.searchParams.delete('tab');
  else url.searchParams.set('tab', tab);
  if (url.pathname === '/social' && tab !== 'social') url.pathname = '/';
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}

function StudentWorkspaceApp() {
  const [darkMode, setDarkMode] = useState(true);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(() => tabFromUrl());
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const [ready, setReady] = useState(false);
  const [study, setStudy] = useState<StudyOverview | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  // Core workspace data
  const [workspaceConfig, setWorkspaceConfig] = useState<PublicWorkspaceConfig | null>(null);
  const [health, setHealth] = useState<SystemHealthStatus | null>(null);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [sources, setSources] = useState<KnowledgeSource[]>([]);
  const [exams, setExams] = useState<ExamRecord[]>([]);
  const [attempts, setAttempts] = useState<ExamAttempt[]>([]);
  const [groups, setGroups] = useState<ReadingGroup[]>([]);
  const [students, setStudents] = useState<UserProfile[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);
  const [sharedData, setSharedData] = useState<{ incoming: DirectSharedMaterial[]; outgoing: DirectSharedMaterial[] }>({
    incoming: [],
    outgoing: [],
  });

  // Cross-view contextual states
  const [globalSearch, setGlobalSearch] = useState('');
  const [wizardOpen, setWizardOpen] = useState(false);
  const [preselectedSource, setPreselectedSource] = useState<KnowledgeSource | null>(null);
  const [activeExamForPlayer, setActiveExamForPlayer] = useState<ExamRecord | null>(null);
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const loadStudy = useCallback(async () => setStudy(await apiFetch<StudyOverview>('/api/study')), []);

  const selectTab = useCallback((t: WorkspaceTab) => {
    setActiveExamForPlayer(null);
    setActiveTab(t);
    syncTabToUrl(t);
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    const [
      cfgRes,
      healthRes,
      subjRes,
      srcRes,
      examsRes,
      attemptsRes,
      groupsRes,
      studentsRes,
      notifRes,
      prefRes,
      sharedRes,
      studyRes,
    ] = await Promise.all([
      apiFetch<PublicWorkspaceConfig>('/api/workspace-config').catch(() => null),
      apiFetch<SystemHealthStatus>('/api/health'),
      apiFetch<{ subjects: SubjectRecord[] }>('/api/subjects'),
      apiFetch<{ sources: KnowledgeSource[] }>('/api/student-workspace/exam-sources'),
      apiFetch<{ exams: ExamRecord[] }>('/api/exams'),
      apiFetch<{ attempts: ExamAttempt[] }>('/api/exam-attempts'),
      apiFetch<{ groups: ReadingGroup[] }>('/api/reading-groups'),
      apiFetch<{ students: UserProfile[] }>('/api/students'),
      apiFetch<{ notifications: NotificationRecord[] }>('/api/notifications'),
      apiFetch<{ preferences: NotificationPreferences }>('/api/notification-preferences'),
      apiFetch<{ incoming: DirectSharedMaterial[]; outgoing: DirectSharedMaterial[] }>('/api/shared-materials'),
      apiFetch<StudyOverview>('/api/study'),
    ]);

    if (cfgRes) setWorkspaceConfig(cfgRes);
    setHealth(healthRes);
    setSubjects(subjRes.subjects);
    setSources(srcRes.sources);
    setExams(examsRes.exams);
    setAttempts(attemptsRes.attempts);
    setGroups(groupsRes.groups);
    setStudents(studentsRes.students);
    setNotifications(notifRes.notifications);
    setPreferences(prefRes.preferences);
    setSharedData(sharedRes);
    setStudy(studyRes);
    setReady(true);
  }, []);

  useEffect(() => {
    if (workspaceConfig?.copy.brandName) {
      document.title = `${workspaceConfig.copy.brandName} — ${workspaceConfig.copy.brandTagline}`;
    }
  }, [workspaceConfig]);

  const handleSignedIn = useCallback(async (nextUser: UserProfile) => {
    setBootError(null);
    setUser(nextUser);
    try {
      await loadWorkspaceData();
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Your workspace could not be loaded.');
    }
  }, [loadWorkspaceData]);

  // Continue with the Google account already signed in on this browser. The
  // workspace has its own origin, so this includes a silent visit to Google for
  // a student who signed in on the main Fire Counsel site.
  useEffect(() => {
    async function boot() {
      try {
        let bootHealth: SystemHealthStatus;
        try {
          bootHealth = await apiFetch<SystemHealthStatus>('/api/health');
        } catch (err) {
          setBootError(err instanceof Error ? err.message : 'Your workspace could not be opened.');
          return;
        }
        setHealth(bootHealth);

        // Back from Google, or opening normally: finish any sign-in in flight.
        // Never let this hang the boot (storage-restricted iframes/previews can
        // stall it): after 3s we simply proceed to our own session/sign-in.
        await Promise.race([
          finishRedirectSignIn().catch(() => false),
          new Promise((resolve) => setTimeout(() => resolve(false), 3000)),
        ]);

        let known: UserProfile | null = null;
        try {
          known = await openSession();
        } catch (err) {
          // The server's own message is something a student can act on.
          setBootError(err instanceof Error ? err.message : 'Your workspace could not be opened.');
          return;
        }
        if (known) {
          await handleSignedIn(known);
          return;
        }

        const setupProblem = describeSignInSetup(bootHealth);
        if (setupProblem) {
          // Never send a student through Google when the server cannot open a
          // session afterwards. The sentence names the missing setting so the
          // owner does not have to guess.
          setBootError(setupProblem);
          return;
        }
        if (bootHealth.databaseMode !== 'neon_postgres') return;

        const store = browserAttemptStore();
        if (silentAttemptStarted || !shouldAttemptSilentSignIn(store)) return;
        // Leaves the page for Google with prompt=none; a student who is not
        // signed into Google comes straight back to the sign-in button.
        silentAttemptStarted = true;
        markSilentSignInAttempt(store);
        try {
          await silentGoogleSignIn();
        } catch (err) {
          if (isSignInSetupError(err)) {
            // This address is not in Firebase's authorized domains. Say so now
            // instead of leaving a bare sign-in page that fails on the next tap.
            setBootError(describeSignInError(err));
            return;
          }
          // Any other refused silent attempt is not a student's problem: the
          // sign-in page is already behind this.
          console.info('Silent sign-in did not start:', err instanceof Error ? err.message : err);
        }
      } finally {
        setBooting(false);
      }
    }
    void boot();
  }, [handleSignedIn]);

  const movedMessage = useOldData(Boolean(user), loadStudy);

  async function handleSignOut() {
    // This tab keeps its record of the silent attempt, so the reload below does
    // not sign the student straight back in.
    markSilentSignInAttempt(browserAttemptStore());
    await closeSession();
    // Start clean, so nothing of this student stays on a shared computer.
    window.location.assign('/');
  }

  // Listen for real-time notifications over WebSocket when available
  useEffect(() => {
    const token = getAuthToken();
    if (!token || !user || !health) return;
    if (health.realtimeMode !== 'websocket') {
      const timer = window.setInterval(() => {
        if (document.hidden) return;
        void apiFetch<{ notifications: NotificationRecord[] }>('/api/notifications').then((r) => setNotifications(r.notifications)).catch(() => {});
      }, 60_000);
      return () => window.clearInterval(timer);
    }
    let ws: WebSocket | null = null;
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      ws.onopen = () => ws?.send(JSON.stringify({ type: 'auth', token }));
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.event === 'notification:new' && msg.notification) {
            setNotifications((prev) =>
              prev.some((n) => n.id === msg.notification.id) ? prev : [msg.notification, ...prev]
            );
          }
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore on Edge polling mode
    }
    return () => ws?.close();
  }, [user?.id, health?.realtimeMode]);

  function handleStartExam(examId: string) {
    const target = exams.find((e) => e.id === examId);
    if (!target) return;
    setActiveExamForPlayer(target);
    setActiveTab('exams');
  }

  async function handleResultsReady(attemptId: string) {
    setActiveExamForPlayer(null);
    await loadWorkspaceData();
    setSelectedAttemptId(attemptId);
    setActiveTab('results');
  }

  function handleNotificationTarget(n: NotificationRecord) {
    if (n.targetType === 'exam_attempt' && n.targetId) {
      setSelectedAttemptId(n.targetId);
      setActiveTab('results');
    } else if (n.targetType === 'exam' && n.targetId) {
      setActiveTab('exams');
    } else if (n.targetType === 'reading_group' && n.targetId) {
      setSelectedGroupId(n.targetId);
      setActiveTab('groups');
    } else if (n.targetType === 'shared_material') {
      setActiveTab('shared');
    }
  }

  if (!booting && !user) {
    return (
      <SignInPage
        title="Fire Counsel Student Workspace"
        intro="Use the Google account you use on Fire Counsel. Your courses, results and AI memory are already here."
        sampleAvailable={health?.sampleSignIn}
        initialError={bootError}
        onSignedIn={(u) => void handleSignedIn(u)}
      />
    );
  }

  if (bootError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F5F2] dark:bg-[#040406] glass-tile-canvas text-neutral-900 dark:text-white p-6">
        <div className="max-w-md rounded-2xl border border-red-500/30 glass-tile p-6 text-center space-y-4">
          <h1 className="font-display text-xl font-semibold">Your workspace did not open</h1>
          <p className="text-sm">{bootError}</p>
          <button type="button" onClick={() => window.location.reload()} className="rounded-xl bg-[#C2410C] px-5 py-2.5 text-sm font-semibold text-white">
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!user || !ready || !study) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F5F2] dark:bg-[#040406] glass-tile-canvas text-neutral-700 dark:text-neutral-300 text-sm" role="status">
        Opening your workspace...
      </div>
    );
  }

  if (workspaceConfig?.workspace.maintenanceMode) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#040406] glass-tile-canvas text-white p-6">
        <div className="max-w-lg rounded-2xl border border-amber-500/30 glass-tile p-8 text-center space-y-3">
          <div className="text-xs font-semibold uppercase tracking-widest text-[#F97316]">
            {workspaceConfig.copy.brandName}
          </div>
          <h1 className="font-display text-2xl font-semibold">Scheduled Maintenance</h1>
          <p className="text-sm text-neutral-300 leading-relaxed">
            {workspaceConfig.workspace.maintenanceMessage}
          </p>
        </div>
      </div>
    );
  }

  const unreadCount = notifications.filter((n) => !n.readAt).length;

  return (
    <WorkspaceConfigProvider config={workspaceConfig}>
      <WorkspaceShell
        activeTab={activeTab}
        onSelectTab={selectTab}
        user={user}
        unreadCount={unreadCount}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
        searchQuery={globalSearch}
        onSearchChange={setGlobalSearch}
        onSearchSubmit={() => selectTab('library')}
        onSignOut={() => void handleSignOut()}
      >
        {workspaceConfig?.workspace.announcementEnabled && workspaceConfig.workspace.announcementBanner.trim() && (
          <div className="mb-5 rounded-xl border border-[#F97316]/35 bg-[#EA580C]/12 px-4 py-2.5 text-xs font-medium text-[#EA580C] dark:text-[#FDBA74]">
            {workspaceConfig.workspace.announcementBanner}
          </div>
        )}
        {movedMessage && (
          <p role="status" className="mb-5 rounded-xl border border-[#F97316]/35 bg-[#EA580C]/10 px-4 py-3 text-sm">{movedMessage}</p>
        )}
      {activeExamForPlayer ? (
        <ExamPlayerPage
          exam={activeExamForPlayer}
          onExit={() => {
            setActiveExamForPlayer(null);
            void loadWorkspaceData();
          }}
          onResultsReady={handleResultsReady}
        />
      ) : (
        <>
          {activeTab === 'overview' && (
            <OverviewPage
              user={user}
              exams={exams}
              attempts={attempts}
              groups={groups}
              notifications={notifications}
              study={study}
              onNavigate={selectTab}
              onOpenCreateExam={() => {
                setPreselectedSource(null);
                setWizardOpen(true);
                setActiveTab('exams');
              }}
              onStartOrResumeExam={handleStartExam}
              onViewAttemptResult={(attemptId) => {
                setSelectedAttemptId(attemptId);
                setActiveTab('results');
              }}
              onOpenGroup={(groupId) => {
                setSelectedGroupId(groupId);
                setActiveTab('groups');
              }}
            />
          )}

          {activeTab === 'social' && <SocialPage user={user} />}

          {activeTab === 'coach' && (
            <StudyCoachPage
              study={study}
              sources={sources}
              onRefresh={loadStudy}
              onPractise={() => {
                setPreselectedSource(null);
                setWizardOpen(true);
                setActiveTab('exams');
              }}
            />
          )}

          {activeTab === 'library' && (
            <LibraryPage
              subjects={subjects}
              sources={sources}
              groups={groups}
              students={students}
              initialSearch={globalSearch}
              onRefreshSources={loadWorkspaceData}
              onCreateExamFromSource={(src) => {
                setPreselectedSource(src);
                setWizardOpen(true);
                setActiveTab('exams');
              }}
            />
          )}

          {activeTab === 'exams' && (
            <ExamCentrePage
              exams={exams}
              subjects={subjects}
              sources={sources}
              health={health}
              wizardOpen={wizardOpen}
              initialPreselectedSource={preselectedSource}
              onOpenWizard={() => {
                setPreselectedSource(null);
                setWizardOpen(true);
              }}
              onCloseWizard={() => {
                setWizardOpen(false);
                setPreselectedSource(null);
              }}
              onRefreshExams={loadWorkspaceData}
              onStartExam={handleStartExam}
              onViewResults={(attemptId) => {
                setSelectedAttemptId(attemptId);
                setActiveTab('results');
              }}
            />
          )}

          {activeTab === 'schedule' && (
            <SchedulePage
              exams={exams}
              tasks={study.tasks}
              onRefreshTasks={loadStudy}
              onStartExam={handleStartExam}
              onCreateExam={() => {
                setPreselectedSource(null);
                setWizardOpen(true);
                setActiveTab('exams');
              }}
            />
          )}

          {activeTab === 'results' && (
            <ResultsMarkingPage
              attempts={attempts}
              exams={exams}
              sources={sources}
              selectedAttemptId={selectedAttemptId}
              onSelectAttempt={setSelectedAttemptId}
              fireCounselResults={study.fireCounselResults}
              onRefreshAttempts={loadWorkspaceData}
              onPracticeFromSource={(src) => {
                setPreselectedSource(src);
                setWizardOpen(true);
                setActiveTab('exams');
              }}
            />
          )}

          {activeTab === 'groups' && (
            <ReadingGroupsPage
              user={user}
              groups={groups}
              subjects={subjects}
              sources={sources}
              selectedGroupId={selectedGroupId}
              onSelectGroup={setSelectedGroupId}
              onRefreshGroups={loadWorkspaceData}
              onOpenSourceInLibrary={(sourceId) => {
                const found = sources.find((s) => s.id === sourceId);
                if (found) setGlobalSearch(found.title);
                setActiveTab('library');
              }}
              onCreateExamFromSource={(src) => {
                setPreselectedSource(src);
                setWizardOpen(true);
                setActiveTab('exams');
              }}
            />
          )}

          {activeTab === 'shared' && (
            <SharedWithMePage
              incoming={sharedData.incoming}
              outgoing={sharedData.outgoing}
              onRefresh={loadWorkspaceData}
              onOpenLibrarySource={(sourceId) => {
                const found = sources.find((s) => s.id === sourceId);
                if (found) setGlobalSearch(found.title);
                setActiveTab('library');
              }}
            />
          )}

          {activeTab === 'notifications' && (
            <NotificationsPage
              notifications={notifications}
              preferences={preferences}
              onRefresh={loadWorkspaceData}
              onOpenTarget={handleNotificationTarget}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsPage
              user={user}
              health={health}
              onUserUpdated={(updated) => setUser(updated)}
              onSignOut={() => void handleSignOut()}
            />
          )}
        </>
      )}
      </WorkspaceShell>
    </WorkspaceConfigProvider>
  );
}

export default function App() {
  useEffect(() => {
    document.documentElement.classList.add('dark');
  }, []);

  if (isAdminStudioRoute()) {
    return <AdminStudioApp />;
  }
  return <StudentWorkspaceApp />;
}
