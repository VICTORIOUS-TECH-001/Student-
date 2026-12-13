import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, getAuthToken, setAuthToken } from './lib/api.ts';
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
import { AuthModal } from './components/AuthModal.tsx';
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

function StudentWorkspaceApp() {
  const [darkMode, setDarkMode] = useState(true);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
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
  }, []);

  useEffect(() => {
    if (workspaceConfig?.copy.brandName) {
      document.title = `${workspaceConfig.copy.brandName} — ${workspaceConfig.copy.brandTagline}`;
    }
  }, [workspaceConfig]);

  // Bootstrap authenticated student session in memory
  useEffect(() => {
    async function boot() {
      try {
        if (!getAuthToken()) {
          const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/demo', {
            method: 'POST',
            body: JSON.stringify({ userId: 'user-hillary' }),
          });
          setAuthToken(res.token, 'user-hillary');
          setUser(res.user);
        }
        await loadWorkspaceData();
      } catch (err) {
        setBootError(err instanceof Error ? err.message : 'Failed to initialize Fire Counsel workspace');
      }
    }
    void boot();
  }, [loadWorkspaceData]);

  // Listen for real-time notifications over WebSocket when available
  useEffect(() => {
    const token = getAuthToken();
    if (!token || !user) return;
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
  }, [user?.id]);

  async function handleAuthenticatedUser(nextUser: UserProfile) {
    setUser(nextUser);
    setActiveExamForPlayer(null);
    setSelectedGroupId(null);
    setSelectedAttemptId(null);
    await loadWorkspaceData();
  }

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

  if (bootError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#040406] glass-tile-canvas text-white p-6">
        <div className="max-w-md rounded-2xl border border-red-500/30 glass-tile p-6 text-center space-y-3">
          <h1 className="font-display text-xl font-semibold">Workspace Connection Error</h1>
          <p className="text-xs text-neutral-400">{bootError}</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#040406] glass-tile-canvas text-neutral-300 text-sm">
        Loading workspace...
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
        onSelectTab={(t) => {
          setActiveExamForPlayer(null);
          setActiveTab(t);
        }}
        user={user}
        unreadCount={unreadCount}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
        searchQuery={globalSearch}
        onSearchChange={setGlobalSearch}
        onSearchSubmit={() => setActiveTab('library')}
        onOpenAccountModal={() => setAuthModalOpen(true)}
      >
        {workspaceConfig?.workspace.announcementEnabled && workspaceConfig.workspace.announcementBanner.trim() && (
          <div className="mb-5 rounded-xl border border-[#F97316]/35 bg-[#EA580C]/12 px-4 py-2.5 text-xs font-medium text-[#EA580C] dark:text-[#FDBA74]">
            {workspaceConfig.workspace.announcementBanner}
          </div>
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
              health={health}
              onNavigate={setActiveTab}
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
            />
          )}
        </>
      )}

        <AuthModal
          open={authModalOpen}
          onClose={() => setAuthModalOpen(false)}
          onAuthenticated={handleAuthenticatedUser}
        />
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
