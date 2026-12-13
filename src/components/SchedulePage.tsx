import React from 'react';
import { Calendar, Clock, Play, ArrowRight } from 'lucide-react';
import { useWorkspaceConfig } from '../lib/workspaceConfig.tsx';
import type { ExamRecord } from '../shared/types.ts';

interface SchedulePageProps {
  exams: ExamRecord[];
  onStartExam: (examId: string) => void;
  onCreateExam: () => void;
}

export const SchedulePage: React.FC<SchedulePageProps> = ({ exams, onStartExam, onCreateExam }) => {
  const { copy } = useWorkspaceConfig();
  const scheduled = exams
    .filter((e) => e.status === 'scheduled' || e.status === 'open' || e.status === 'in_progress')
    .sort((a, b) => (a.scheduledStart ?? a.createdAt).localeCompare(b.scheduledStart ?? b.createdAt));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-neutral-900 dark:text-white">{copy.scheduleHeading}</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
            {copy.scheduleSubtitle}
          </p>
        </div>
        <button
          type="button"
          onClick={onCreateExam}
          className="self-start sm:self-auto rounded-xl bg-[#EA580C] hover:bg-[#F97316] px-4 py-2.5 text-xs font-semibold text-white"
        >
          Schedule New Examination
        </button>
      </div>

      {scheduled.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-neutral-200 dark:border-white/10 bg-white dark:bg-[#14151A] p-12 text-center">
          <Calendar className="w-8 h-8 text-neutral-400 mx-auto mb-3" />
          <p className="text-sm text-neutral-500 dark:text-neutral-400">No upcoming examinations scheduled.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {scheduled.map((ex) => (
            <div
              key={ex.id}
              className="rounded-2xl border border-neutral-200 dark:border-white/[0.08] bg-white dark:bg-[#14151A] glass-tile p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="text-xs font-semibold text-[#EA580C] dark:text-[#FB923C]">{ex.subjectName}</div>
                <h3 className="text-base font-semibold text-neutral-900 dark:text-white">{ex.title}</h3>
                <div className="text-xs text-neutral-500 dark:text-neutral-400 font-mono-tabular flex flex-wrap items-center gap-2.5">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    {ex.scheduledStart ? new Date(ex.scheduledStart).toLocaleString() : 'Open window'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    {ex.durationMinutes} mins
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize">{ex.status.replace('_', ' ')}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onStartExam(ex.id)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#EA580C] hover:bg-[#F97316] px-4 py-2.5 text-xs font-semibold text-white whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{ex.status === 'in_progress' ? 'Resume' : 'Open Exam'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
