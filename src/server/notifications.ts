import type { FireCounselRepository } from './db.ts';
import type { NotificationRecord } from '../shared/types.ts';

export interface NotificationEnv {
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
}

export async function notifyUser(
  repo: FireCounselRepository,
  env: NotificationEnv,
  input: {
    userId: string;
    type: string;
    title: string;
    body: string;
    targetType?: string;
    targetId?: string;
    idempotencyKey: string;
    sendEmailIfEnabled?: boolean;
    isSecurityCritical?: boolean;
  },
  onRealtimePush?: (userId: string, notification: NotificationRecord) => void
): Promise<NotificationRecord | null> {
  const prefs = await repo.getNotificationPreferences(input.userId);

  // Respect non-critical user preferences
  if (!input.isSecurityCritical) {
    if (input.type.startsWith('exam_reminder') && !prefs.examReminders) return null;
    if (input.type === 'group_message' && prefs.groupChatMode === 'muted') return null;
    if (input.type === 'group_discussion' && !prefs.groupDiscussions) return null;
    if (input.type === 'material_shared' && !prefs.sharedMaterials) return null;
  }

  const created = await repo.createNotification({
    userId: input.userId,
    type: input.type,
    title: input.title,
    body: input.body,
    targetType: input.targetType,
    targetId: input.targetId,
    idempotencyKey: input.idempotencyKey,
  });

  if (!created) return null;

  if (onRealtimePush) {
    onRealtimePush(input.userId, created);
  }

  // Never email every group chat message when mode is digest/muted
  const shouldEmail =
    Boolean(input.sendEmailIfEnabled) &&
    (input.isSecurityCritical ||
      (prefs.emailEnabled &&
        !(input.type === 'group_message' && prefs.groupChatMode !== 'immediate') &&
        !(input.type === 'exam_results_ready' && !prefs.resultsReady)));

  if (shouldEmail && env.RESEND_API_KEY && env.RESEND_API_KEY.trim()) {
    const user = await repo.findUserById(input.userId);
    if (user?.email) {
      // Non-blocking background email dispatch
      void dispatchResendEmail(env.RESEND_API_KEY, env.EMAIL_FROM || 'Fire Counsel <notifications@firecounsel.app>', {
        to: user.email,
        subject: input.title,
        text: `${input.body}\n\nOpen Fire Counsel Student Workspace to view details.`,
      }).catch((err) => {
        console.error('[Notification Email Dispatch Error]', err);
      });
    }
  }

  return created;
}

async function dispatchResendEmail(
  apiKey: string,
  from: string,
  payload: { to: string; subject: string; text: string }
): Promise<void> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      from,
      to: [payload.to],
      subject: payload.subject,
      text: payload.text,
    }),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Resend API ${res.status}: ${txt.slice(0, 200)}`);
  }
}
