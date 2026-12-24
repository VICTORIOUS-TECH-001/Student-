import React from 'react';
import {
  FileText,
  Users,
  BookOpen,
  Calendar,
  Scale,
  BarChart3,
  Clock,
  CheckCircle2,
  Play,
  ArrowRight,
  Bell,
  Trophy,
  Zap,
  Flame,
} from 'lucide-react';
import { FireCounselLogo } from './FireCounselLogo.tsx';
import { useWorkspaceConfig } from '../lib/workspaceConfig.tsx';
import type {
  ExamAttempt,
  ExamRecord,
  NotificationRecord,
  ReadingGroup,
  StudyOverview,
  UserProfile,
  WorkspaceTab,
} from '../shared/types.ts';

interface OverviewPageProps {
  user: UserProfile;
  exams: ExamRecord[];
  attempts: ExamAttempt[];
  groups: ReadingGroup[];
  notifications: NotificationRecord[];
  study: StudyOverview;
  onNavigate: (tab: WorkspaceTab) => void;
  onOpenCreateExam: () => void;
  onStartOrResumeExam: (examId: string) => void;
  onViewAttemptResult: (attemptId: string) => void;
  onOpenGroup: (groupId: string) => void;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  user,
  exams,
  attempts,
  groups,
  notifications,
  study,
  onNavigate,
  onOpenCreateExam,
  onStartOrResumeExam,
  onViewAttemptResult,
  onOpenGroup,
}) => {
  const { copy } = useWorkspaceConfig();
  const upcomingExams = exams.filter((e) => e.status === 'scheduled' || e.status === 'open');
  const inProgressCount = attempts.filter((a) => a.status === 'in_progress').length;
  const completedAttempts = attempts.filter((a) => a.status === 'results_ready' || a.status === 'reviewed');

  // Fire Counsel's mastery record, averaged per course. Nothing is shown until something is marked.
  const byCourse = new Map<string, number[]>();
  for (const m of study.mastery) byCourse.set(m.course || m.topic, [...(byCourse.get(m.course || m.topic) ?? []), m.score]);
  const mean = (values: number[]) => Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  const subjectStats = [...byCourse].map(([name, scores]) => ({ id: name, name, pct: mean(scores) })).slice(0, 5);
  const overallPct = subjectStats.length ? mean(subjectStats.map((s) => s.pct)) : 0;
  const ringRadius = 42;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc - (overallPct / 100) * ringCirc;

  return (
    <div className="space-y-6">
      {/* Hero Banner — Desktop matches screenshot with gavel & library backdrop; Mobile adapts cleanly */}
      <section className="relative overflow-hidden rounded-2xl border border-neutral-200 dark:border-white/[0.08] bg-white dark:bg-[#0D0E13] glass-tile">
        <img
          src="/src/assets/images/hero_law_library_1797122510121.jpg"
          alt="Law library desk"
          referrerPolicy="no-referrer"
          className="hidden md:block absolute right-0 top-0 h-full w-2/3 object-cover opacity-55 dark:opacity-45 pointer-events-none"
        />
        <div className="hidden md:block absolute inset-0 bg-gradient-to-r from-white via-white/95 to-white/30 dark:from-[#08090C] dark:via-[#08090C]/90 dark:to-[#08090C]/35 pointer-events-none" />

        <div className="relative z-10 p-5 sm:p-7 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-neutral-900 dark:text-white text-balance">
                {copy.overviewGreetingPrefix} <span className="text-[#EA580C] dark:text-[#FB923C] uppercase">{user.fullName}</span>
              </h1>
              <p className="text-sm text-neutral-600 dark:text-neutral-300 mt-1">
                {copy.overviewSubtitle}
              </p>
            </div>
          </div>

          {/* 4 Quick Action Tiles */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={onOpenCreateExam}
              className="group flex items-center justify-between gap-3 rounded-xl border border-neutral-200 dark:border-white/[0.1] bg-white/90 dark:bg-[#12141B]/90 glass-tile-inner hover:border-[#F97316]/60 px-4 py-3.5 text-left transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#EA580C]/15 text-[#F97316] flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-neutral-900 dark:text-white leading-snug">
                    {copy.quickActionCreateExamTitle}
                  </div>
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">{copy.quickActionCreateExamSubtitle}</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-neutral-400 group-hover:text-[#F97316] shrink-0 transition-transform group-hover:translate-x-0.5" />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('groups')}
              className="group flex items-center justify-between gap-3 rounded-xl border border-neutral-200 dark:border-white/[0.1] bg-white/90 dark:bg-[#12141B]/90 glass-tile-inner hover:border-[#F97316]/60 px-4 py-3.5 text-left transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#EA580C]/15 text-[#F97316] flex items-center justify-center shrink-0">
                  <Users className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-neutral-900 dark:text-white leading-snug">
                    {copy.quickActionJoinGroupTitle}
                  </div>
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">{copy.quickActionJoinGroupSubtitle}</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-neutral-400 group-hover:text-[#F97316] shrink-0 transition-transform group-hover:translate-x-0.5" />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('library')}
              className="group flex items-center justify-between gap-3 rounded-xl border border-neutral-200 dark:border-white/[0.1] bg-white/90 dark:bg-[#12141B]/90 glass-tile-inner hover:border-[#F97316]/60 px-4 py-3.5 text-left transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#EA580C]/15 text-[#F97316] flex items-center justify-center shrink-0">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-neutral-900 dark:text-white leading-snug">
                    {copy.quickActionBrowseLibraryTitle}
                  </div>
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">{copy.quickActionBrowseLibrarySubtitle}</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-neutral-400 group-hover:text-[#F97316] shrink-0 transition-transform group-hover:translate-x-0.5" />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('schedule')}
              className="group flex items-center justify-between gap-3 rounded-xl border border-neutral-200 dark:border-white/[0.1] bg-white/90 dark:bg-[#12141B]/90 glass-tile-inner hover:border-[#F97316]/60 px-4 py-3.5 text-left transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#EA580C]/15 text-[#F97316] flex items-center justify-center shrink-0">
                  <Calendar className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-neutral-900 dark:text-white leading-snug">
                    {copy.quickActionViewScheduleTitle}
                  </div>
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">{copy.quickActionViewScheduleSubtitle}</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-neutral-400 group-hover:text-[#F97316] shrink-0 transition-transform group-hover:translate-x-0.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Fire Counsel Social — direct entry from the student home page */}
      <section className="relative overflow-hidden rounded-2xl border border-[#EA580C]/40 bg-[#0B0B0D] text-white">
        <img
          src="/src/assets/images/fire-counsel-justice-bg.png"
          alt=""
          aria-hidden
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-[78%_center] opacity-90 pointer-events-none"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-black/92 via-black/72 to-black/15 pointer-events-none" aria-hidden />
        <div className="relative p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6">
          <FireCounselLogo className="w-14 h-14 shrink-0 drop-shadow-[0_2px_10px_rgba(234,88,12,0.45)]" />
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-[#FB923C]">Fire Counsel Social</p>
            <h2 className="font-display text-xl sm:text-2xl font-semibold mt-1">Your student community, in Fire Counsel orange</h2>
            <p className="text-sm text-white/75 mt-1 leading-relaxed max-w-xl">
              Short-video lessons, student profiles, long-form articles, groups and messages — with Fire Counsel AI beside you as you write.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('social')}
            className="inline-flex items-center justify-center gap-2 shrink-0 rounded-xl bg-[#EA580C] hover:bg-[#C2410C] px-5 py-3 text-sm font-bold text-white transition-colors"
          >
            <Flame className="w-4 h-4" />
            Open Social
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </section>

      {/* Main 2-Column Workspace Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left Column (8 cols) */}
        <div className="xl:col-span-8 space-y-6">
          {/* Examination Centre Card */}
          <section className="rounded-2xl border border-neutral-200 dark:border-white/[0.08] bg-white dark:bg-[#14151A] glass-tile p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <Scale className="w-5 h-5 text-[#F97316]" />
                <h2 className="font-display text-lg font-semibold text-neutral-900 dark:text-white">
                  {copy.examCentreHeading}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('exams')}
                className="text-xs font-medium text-[#EA580C] dark:text-[#60A5FA] hover:underline flex items-center gap-1 whitespace-nowrap"
              >
                <span>View All Examinations</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 3 KPI Tiles */}
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-xl border border-neutral-200 dark:border-white/[0.08] bg-neutral-50 dark:bg-[#191B21] glass-tile-inner p-3.5 flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#EA580C]/15 text-[#F97316] flex items-center justify-center shrink-0">
                  <Calendar className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-mono-tabular text-2xl font-bold text-neutral-900 dark:text-white leading-none">
                    {upcomingExams.length}
                  </div>
                  <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Upcoming</div>
                </div>
              </div>

              <div className="rounded-xl border border-neutral-200 dark:border-white/[0.08] bg-neutral-50 dark:bg-[#191B21] glass-tile-inner p-3.5 flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                  <Play className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-mono-tabular text-2xl font-bold text-neutral-900 dark:text-white leading-none">
                    {inProgressCount}
                  </div>
                  <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">In Progress</div>
                </div>
              </div>

              <div className="rounded-xl border border-neutral-200 dark:border-white/[0.08] bg-neutral-50 dark:bg-[#191B21] glass-tile-inner p-3.5 flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-mono-tabular text-2xl font-bold text-neutral-900 dark:text-white leading-none">
                    {completedAttempts.length}
                  </div>
                  <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Completed</div>
                </div>
              </div>
            </div>

            {/* Upcoming Examinations List */}
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-3">
                Upcoming Examinations
              </h3>
              {upcomingExams.length === 0 ? (
                <div className="rounded-xl border border-dashed border-neutral-200 dark:border-white/10 p-5 text-center">
                  <p className="text-sm text-neutral-600 dark:text-neutral-400 mb-3">
                    No scheduled examinations yet. Create one directly from Fire Counsel database sources.
                  </p>
                  <button
                    type="button"
                    onClick={onOpenCreateExam}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#EA580C] hover:bg-[#F97316] px-4 py-2 text-xs font-semibold text-white"
                  >
                    Create Examination
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-neutral-200 dark:divide-white/[0.06] rounded-xl border border-neutral-200 dark:border-white/[0.08] bg-neutral-50/70 dark:bg-[#181920]">
                  {upcomingExams.slice(0, 3).map((ex) => (
                    <div
                      key={ex.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-white dark:bg-white/[0.05] border border-neutral-200 dark:border-white/10 flex items-center justify-center shrink-0 mt-0.5">
                          <Scale className="w-4 h-4 text-neutral-500 dark:text-neutral-300" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-neutral-900 dark:text-white truncate">
                            {ex.title}
                          </div>
                          <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span>{ex.selections.length} database sources</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular">
                              {ex.scheduledStart
                                ? new Date(ex.scheduledStart).toLocaleDateString('en-GB', {
                                    day: '2-digit',
                                    month: 'short',
                                    year: 'numeric',
                                  })
                                : 'Open now'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular">{ex.durationMinutes} mins</span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onStartOrResumeExam(ex.id)}
                        className="self-start sm:self-center inline-flex items-center gap-1.5 rounded-xl border border-[#F97316]/40 bg-[#EA580C]/10 hover:bg-[#EA580C] text-[#EA580C] dark:text-[#FB923C] hover:text-white px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                      >
                        <span>Start Exam</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {(study.reviewLoad.due > 0 || study.recommendations.length > 0) && (
            <button
              type="button"
              onClick={() => onNavigate('coach')}
              className="w-full text-left rounded-2xl border border-[#F97316]/40 bg-[#EA580C]/10 px-5 py-4 flex items-center justify-between gap-3"
            >
              <span className="text-sm text-neutral-900 dark:text-white">
                <strong>Next for you: </strong>
                {study.recommendations[0]?.title ?? `${study.reviewLoad.due} revision cards are due`}
              </span>
              <ArrowRight className="w-4 h-4 shrink-0 text-[#F97316]" />
            </button>
          )}

          {/* Learning Progress Card */}
          <section className="rounded-2xl border border-neutral-200 dark:border-white/[0.08] bg-white dark:bg-[#14151A] glass-tile p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3 mb-5">
              <div className="flex items-center gap-2.5">
                <BarChart3 className="w-5 h-5 text-[#F97316]" />
                <h2 className="font-display text-lg font-semibold text-neutral-900 dark:text-white">
                  {copy.learningProgressHeading}
                </h2>
              </div>
              <span className="text-xs text-neutral-500 dark:text-neutral-400">
                {copy.learningProgressSubtext}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
              {/* Circular Ring */}
              <div className="md:col-span-3 flex flex-col items-center justify-center">
                <div className="relative w-28 h-28 flex items-center justify-center">
                  <svg className="w-28 h-28 -rotate-90" viewBox="0 0 100 100">
                    <circle
                      cx="50"
                      cy="50"
                      r={ringRadius}
                      stroke="currentColor"
                      strokeWidth="9"
                      fill="none"
                      className="text-neutral-200 dark:text-white/10"
                    />
                    <circle
                      cx="50"
                      cy="50"
                      r={ringRadius}
                      stroke="#22C55E"
                      strokeWidth="9"
                      strokeLinecap="round"
                      fill="none"
                      strokeDasharray={ringCirc}
                      strokeDashoffset={ringOffset}
                    />
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="font-mono-tabular text-2xl font-bold text-neutral-900 dark:text-white">
                      {subjectStats.length ? `${overallPct}%` : '–'}
                    </span>
                  </div>
                </div>
                <span className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Overall Progress</span>
              </div>

              {/* Subject Bars */}
              <div className="md:col-span-6 space-y-3.5">
                {subjectStats.length === 0 && (
                  <p className="text-sm text-neutral-600 dark:text-neutral-400">Your progress appears here after your first marked examination.</p>
                )}
                {subjectStats.map((subj, idx) => (
                  <div key={subj.id}>
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-neutral-800 dark:text-neutral-200">{subj.name}</span>
                      <span className="font-mono-tabular text-neutral-600 dark:text-neutral-300">{subj.pct}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-neutral-200 dark:bg-white/10 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${idx === 0 ? 'bg-[#F97316]' : 'bg-slate-400 dark:bg-slate-500'}`}
                        style={{ width: `${subj.pct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Motivation Summary */}
              <div className="md:col-span-3 flex flex-col items-center text-center md:border-l border-neutral-200 dark:border-white/[0.08] md:pl-5">
                <div className="w-10 h-10 rounded-xl bg-[#EA580C]/15 text-[#F97316] flex items-center justify-center mb-2">
                  <Trophy className="w-5 h-5" />
                </div>
                <div className="text-sm font-semibold text-[#EA580C] dark:text-[#FB923C]">{copy.motivationHeading}</div>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 mb-3">
                  {copy.motivationBody}
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('coach')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 dark:border-white/15 hover:border-[#F97316]/50 px-3.5 py-2 text-xs font-medium text-neutral-800 dark:text-neutral-200 whitespace-nowrap"
                >
                  <span>View Progress</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* Right Column (4 cols) */}
        <div className="xl:col-span-4 space-y-6">
          {/* Reading Groups Card */}
          <section className="rounded-2xl border border-neutral-200 dark:border-white/[0.08] bg-white dark:bg-[#14151A] glass-tile p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#F97316]" />
                <h2 className="font-display text-base font-semibold text-neutral-900 dark:text-white">
                  {copy.readingGroupsHeading}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('groups')}
                className="text-xs font-medium text-[#EA580C] dark:text-[#60A5FA] hover:underline flex items-center gap-1 whitespace-nowrap"
              >
                <span>View All</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="rounded-xl border border-neutral-200 dark:border-white/[0.08] bg-neutral-50 dark:bg-[#181920] glass-tile-inner overflow-hidden flex items-stretch">
              <img
                src="/src/assets/images/reading_group_books_1797122510453.jpg"
                alt="Law reports stack"
                referrerPolicy="no-referrer"
                className="w-24 sm:w-28 object-cover shrink-0"
              />
              <div className="p-3.5 flex flex-col justify-between min-w-0">
                <div>
                  <div className="text-sm font-semibold text-neutral-900 dark:text-white">
                    {groups.length > 0 ? groups[0].name : 'Join a Reading Group'}
                  </div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 line-clamp-2">
                    Discuss cases, share notes, and learn together.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => (groups[0] ? onOpenGroup(groups[0].id) : onNavigate('groups'))}
                  className="mt-3 self-start inline-flex items-center gap-1.5 rounded-lg border border-[#F97316]/40 bg-[#EA580C]/10 hover:bg-[#EA580C] text-[#EA580C] dark:text-[#FB923C] hover:text-white px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  <span>{groups[0] ? 'Open Group' : 'Find Groups'}</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          </section>

          {/* Recent Activity */}
          <section className="rounded-2xl border border-neutral-200 dark:border-white/[0.08] bg-white dark:bg-[#14151A] glass-tile p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-[#F97316]" />
                <h2 className="font-display text-base font-semibold text-neutral-900 dark:text-white">
                  {copy.recentActivityHeading}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('notifications')}
                className="text-xs font-medium text-[#EA580C] dark:text-[#60A5FA] hover:underline flex items-center gap-1 whitespace-nowrap"
              >
                <span>View All</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="space-y-3">
              {completedAttempts.slice(0, 1).map((att) => (
                <button
                  key={att.id}
                  type="button"
                  onClick={() => onViewAttemptResult(att.id)}
                  className="w-full text-left flex items-start gap-3 rounded-xl p-2 hover:bg-neutral-50 dark:hover:bg-white/[0.03] transition-colors"
                >
                  <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0 mt-0.5">
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-neutral-900 dark:text-white truncate">
                      Completed: {att.examTitle}
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 font-mono-tabular">
                      Score: {att.percentage ?? 0}% · View marking breakdown
                    </div>
                  </div>
                </button>
              ))}

              {notifications.slice(0, 3).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => onNavigate('notifications')}
                  className="w-full text-left flex items-start gap-3 rounded-xl p-2 hover:bg-neutral-50 dark:hover:bg-white/[0.03] transition-colors"
                >
                  <div className="w-8 h-8 rounded-lg bg-[#EA580C]/15 text-[#F97316] flex items-center justify-center shrink-0 mt-0.5">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-neutral-900 dark:text-white line-clamp-1">
                      {n.title}
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 line-clamp-1">
                      {n.body}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* Stay Updated Card */}
          <section className="rounded-2xl border border-neutral-200 dark:border-white/[0.08] bg-white dark:bg-[#14151A] glass-tile p-5 space-y-3.5">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-[#EA580C]/15 text-[#F97316] flex items-center justify-center shrink-0">
                <Bell className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-neutral-900 dark:text-white">
                  {copy.stayUpdatedHeading}
                </h2>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                  {copy.stayUpdatedBody}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#EA580C] hover:bg-[#F97316] px-4 py-2.5 text-xs font-semibold text-white transition-colors"
            >
              <Bell className="w-4 h-4" />
              <span>{copy.stayUpdatedButton}</span>
            </button>
          </section>
        </div>
      </div>
    </div>
  );
};
