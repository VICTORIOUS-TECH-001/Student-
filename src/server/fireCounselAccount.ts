// The student's own Fire Counsel account (app_users). This app keeps a small
// row in student_workspace.users, refreshed at every sign-in, so its exams and
// reading groups can point at a student; app_users stays the source of truth.
import type { DatabaseDriver } from './database.ts';
import { SignInError, type FirebaseIdentity } from './firebaseToken.ts';
import type { UserProfile } from '../shared/types.ts';

export const ACADEMIC_LEVELS = ['100 Level', '200 Level', '300 Level', '400 Level', '500 Level', '600 Level', 'Other'];

export async function signInFireCounselAccount(driver: DatabaseDriver, identity: FirebaseIdentity): Promise<UserProfile> {
  const { sql } = driver;
  const seedName = (identity.name || identity.email.split('@')[0]).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120) || 'Student';
  await sql`
    INSERT INTO app_users (firebase_uid, email, full_name, account_status)
    VALUES (${identity.uid}, ${identity.email}, ${seedName}, 'active') ON CONFLICT DO NOTHING
  `;
  const [account] = await sql`
    SELECT au.full_name, au.account_status, au.username, au.profile_photo_url,
      COALESCE(au.academic_level, m.academic_level, '') AS academic_level,
      COALESCE(m.university, au.institution_request, '') AS institution
    FROM app_users au
    LEFT JOIN LATERAL (
      SELECT im.academic_level, u.name AS university
      FROM institution_memberships im JOIN universities u ON u.id = im.university_id
      WHERE im.user_id = au.id ORDER BY (im.membership_status = 'active') DESC, im.joined_at DESC LIMIT 1
    ) m ON TRUE
    WHERE au.firebase_uid = ${identity.uid}
  `;
  if (!account) {
    throw new SignInError(409, 'This email already belongs to another Fire Counsel account. Ask the administrator to link it.');
  }
  if (account.account_status !== 'active') {
    throw new SignInError(403, 'This student account is not active. Contact the Fire Counsel administrator.');
  }

  const profile = {
    username: String(account.username || `student-${identity.uid.slice(0, 6).toLowerCase()}`),
    avatar: identity.picture ?? account.profile_photo_url ?? null,
  };
  const [saved] = await sql`
    INSERT INTO student_workspace.users AS u (id, email, username, full_name, institution, academic_level, avatar_url, role)
    VALUES (${identity.uid}, ${identity.email}, ${profile.username}, ${account.full_name}, ${account.institution},
      ${account.academic_level}, ${profile.avatar}, ${identity.admin ? 'admin' : 'student'})
    ON CONFLICT (id) DO UPDATE SET
      email = EXCLUDED.email, username = EXCLUDED.username, full_name = EXCLUDED.full_name,
      institution = EXCLUDED.institution, academic_level = EXCLUDED.academic_level, avatar_url = EXCLUDED.avatar_url,
      role = CASE WHEN EXCLUDED.role = 'admin' THEN 'admin' WHEN u.role = 'admin' THEN 'student' ELSE u.role END,
      last_seen_at = now()
    RETURNING *
  `;
  await sql`INSERT INTO student_workspace.notification_preferences (user_id) VALUES (${identity.uid}) ON CONFLICT DO NOTHING`;
  await syncCourses(driver);

  return {
    id: identity.uid,
    email: identity.email,
    username: profile.username,
    fullName: String(account.full_name),
    institution: String(account.institution),
    academicLevel: String(account.academic_level),
    avatarUrl: profile.avatar ? String(profile.avatar) : undefined,
    role: saved.role as UserProfile['role'],
  };
}

/** Published Fire Counsel courses appear as subjects here. */
async function syncCourses({ sql }: DatabaseDriver): Promise<void> {
  await sql`
    INSERT INTO student_workspace.subjects AS s (id, code, name, jurisdiction, description, is_active)
    SELECT 'course-' || c.id, COALESCE(NULLIF(c.course_code, ''), 'LAW'), c.title, COALESCE(u.country, 'Nigeria'),
      LEFT(COALESCE(c.description, ''), 600), c.is_published IS TRUE AND COALESCE(u.is_active, TRUE)
    FROM courses c JOIN universities u ON u.id = c.university_id
    ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name = EXCLUDED.name, jurisdiction = EXCLUDED.jurisdiction,
      description = EXCLUDED.description, is_active = EXCLUDED.is_active
    WHERE (s.code, s.name, s.jurisdiction, s.description, s.is_active)
      IS DISTINCT FROM (EXCLUDED.code, EXCLUDED.name, EXCLUDED.jurisdiction, EXCLUDED.description, EXCLUDED.is_active)
  `;
}

export async function updateFireCounselProfile(
  { sql }: DatabaseDriver,
  uid: string,
  patch: { fullName?: string; academicLevel?: string }
): Promise<void> {
  if (patch.academicLevel && !ACADEMIC_LEVELS.includes(patch.academicLevel)) throw new Error('Choose a level from the list.');
  await sql`
    WITH account AS (
      UPDATE app_users SET full_name = COALESCE(${patch.fullName ?? null}::text, full_name),
        academic_level = COALESCE(${patch.academicLevel ?? null}::text, academic_level), updated_at = NOW()
      WHERE firebase_uid = ${uid} RETURNING id
    )
    UPDATE institution_memberships SET academic_level = COALESCE(${patch.academicLevel ?? null}::text, academic_level)
    WHERE user_id = (SELECT id FROM account)
  `;
}
