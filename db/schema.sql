-- FIRE COUNSEL STUDENT WORKSPACE: tables for the separate student app.
--
-- Run once on the SAME Neon database Fire Counsel uses (Neon -> SQL Editor),
-- after Fire Counsel migrations 000-020. Safe to run again.
--
-- Everything is created in its own schema, student_workspace. Nothing in the
-- public schema is created, altered or deleted: Fire Counsel's own exams,
-- exam_questions and exam_answers tables have a different layout and are only
-- read by this app. users.id is the Firebase UID, the same key Fire Counsel
-- uses in app_users.firebase_uid, ai_learner_memory and learning_events.
BEGIN;

CREATE SCHEMA IF NOT EXISTS student_workspace;

CREATE TABLE IF NOT EXISTS student_workspace.users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  username TEXT NOT NULL,
  full_name TEXT NOT NULL,
  institution TEXT NOT NULL DEFAULT '',
  academic_level TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'student',
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.subjects (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  jurisdiction TEXT NOT NULL DEFAULT 'Nigeria',
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS student_workspace.knowledge_sources (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES student_workspace.subjects(id) ON DELETE CASCADE,
  parent_id TEXT,
  source_type TEXT NOT NULL,
  title TEXT NOT NULL,
  citation TEXT,
  court TEXT,
  year INTEGER,
  jurisdiction TEXT NOT NULL DEFAULT 'Nigeria',
  content_full TEXT NOT NULL,
  content_summary TEXT NOT NULL,
  coverage_completeness TEXT NOT NULL DEFAULT 'full',
  verification_status TEXT NOT NULL DEFAULT 'verified',
  visibility TEXT NOT NULL DEFAULT 'public',
  owner_id TEXT,
  keywords TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.shared_materials_direct (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES student_workspace.knowledge_sources(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES student_workspace.users(id) ON DELETE CASCADE,
  recipient_user_id TEXT NOT NULL REFERENCES student_workspace.users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL DEFAULT 'read',
  note TEXT,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.exams (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES student_workspace.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subject_id TEXT NOT NULL REFERENCES student_workspace.subjects(id),
  academic_level TEXT NOT NULL DEFAULT '200 Level',
  jurisdiction TEXT NOT NULL DEFAULT 'Nigeria',
  description TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  duration_minutes INTEGER NOT NULL,
  total_marks NUMERIC(8,2) NOT NULL,
  pass_mark NUMERIC(8,2) NOT NULL DEFAULT 50,
  difficulty TEXT NOT NULL DEFAULT 'mixed',
  question_formats JSONB NOT NULL DEFAULT '["essay","problem"]',
  marking_mode TEXT NOT NULL DEFAULT 'database',
  custom_rubric_text TEXT,
  custom_rubric_filename TEXT,
  ai_provider_preference TEXT NOT NULL DEFAULT 'auto',
  allow_hints BOOLEAN NOT NULL DEFAULT false,
  randomize_questions BOOLEAN NOT NULL DEFAULT false,
  free_navigation BOOLEAN NOT NULL DEFAULT true,
  scheduled_start TIMESTAMPTZ,
  availability_end TIMESTAMPTZ,
  frozen_snapshot JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.exam_source_selections (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES student_workspace.exams(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  source_type TEXT NOT NULL,
  label TEXT NOT NULL,
  assessment_focus TEXT,
  content_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.exam_questions (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES student_workspace.exams(id) ON DELETE CASCADE,
  question_order INTEGER NOT NULL,
  question_type TEXT NOT NULL,
  question_text TEXT NOT NULL,
  marks NUMERIC(8,2) NOT NULL,
  expected_outcomes JSONB NOT NULL DEFAULT '[]',
  source_references JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.exam_rubrics (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES student_workspace.exams(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES student_workspace.exam_questions(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  rubric_json JSONB NOT NULL,
  source_references JSONB NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.exam_attempts (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES student_workspace.exams(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES student_workspace.users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'not_started',
  started_at TIMESTAMPTZ,
  deadline_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  submitted_snapshot JSONB,
  total_awarded_marks NUMERIC(8,2),
  percentage NUMERIC(5,2),
  grade_label TEXT,
  passed BOOLEAN,
  grading_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.exam_answers (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES student_workspace.exam_attempts(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES student_workspace.exam_questions(id) ON DELETE CASCADE,
  answer_text TEXT NOT NULL DEFAULT '',
  flagged_for_review BOOLEAN NOT NULL DEFAULT false,
  answer_revision INTEGER NOT NULL DEFAULT 1,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, question_id)
);

CREATE TABLE IF NOT EXISTS student_workspace.exam_answer_files (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES student_workspace.exam_attempts(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES student_workspace.exam_questions(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  data_url TEXT NOT NULL,
  transcription_text TEXT,
  transcription_confidence NUMERIC(5,2),
  low_confidence_flagged BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.exam_grading_jobs (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES student_workspace.exam_attempts(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.exam_grading_results (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES student_workspace.exam_attempts(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES student_workspace.exam_questions(id) ON DELETE CASCADE,
  awarded_marks NUMERIC(8,2) NOT NULL,
  maximum_marks NUMERIC(8,2) NOT NULL,
  feedback_json JSONB NOT NULL,
  confidence NUMERIC(5,2) NOT NULL,
  review_required BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.reading_groups (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES student_workspace.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  subject_id TEXT,
  topics JSONB NOT NULL DEFAULT '[]',
  institution TEXT NOT NULL DEFAULT '',
  academic_level TEXT NOT NULL DEFAULT '',
  privacy TEXT NOT NULL DEFAULT 'private',
  join_policy TEXT NOT NULL DEFAULT 'invitation_only',
  rules TEXT NOT NULL DEFAULT '',
  cover_image TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.reading_group_members (
  group_id TEXT NOT NULL REFERENCES student_workspace.reading_groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES student_workspace.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  muted BOOLEAN NOT NULL DEFAULT false,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE IF NOT EXISTS student_workspace.reading_group_invitations (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES student_workspace.reading_groups(id) ON DELETE CASCADE,
  invited_by TEXT NOT NULL,
  invitee_email TEXT,
  invitee_user_id TEXT,
  token TEXT NOT NULL UNIQUE,
  max_uses INTEGER NOT NULL DEFAULT 10,
  uses_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.reading_group_join_requests (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES student_workspace.reading_groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES student_workspace.users(id) ON DELETE CASCADE,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.reading_group_posts (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES student_workspace.reading_groups(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES student_workspace.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  pinned BOOLEAN NOT NULL DEFAULT false,
  source_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.reading_group_post_replies (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES student_workspace.reading_group_posts(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES student_workspace.users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.reading_group_chat_files (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES student_workspace.reading_groups(id) ON DELETE CASCADE,
  uploaded_by TEXT NOT NULL REFERENCES student_workspace.users(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  file_data BYTEA NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_group_chat_files_group_exp ON student_workspace.reading_group_chat_files(group_id, expires_at);

CREATE TABLE IF NOT EXISTS student_workspace.reading_group_messages (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES student_workspace.reading_groups(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL,
  body TEXT NOT NULL,
  reply_to_id TEXT,
  attachment_source_id TEXT,
  attachment_file_id TEXT,
  attachment_file_name TEXT,
  attachment_file_mime_type TEXT,
  attachment_file_size_bytes INTEGER,
  attachment_file_expires_at TIMESTAMPTZ,
  is_ai_assistant BOOLEAN NOT NULL DEFAULT false,
  edited_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.reading_group_shared_materials (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES student_workspace.reading_groups(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES student_workspace.knowledge_sources(id) ON DELETE CASCADE,
  shared_by TEXT NOT NULL REFERENCES student_workspace.users(id) ON DELETE CASCADE,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.reading_group_topics (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES student_workspace.reading_groups(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  target_date TIMESTAMPTZ,
  completed_by_users JSONB NOT NULL DEFAULT '[]',
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.reading_group_events (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES student_workspace.reading_groups(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL DEFAULT 'reading_session',
  starts_at TIMESTAMPTZ NOT NULL,
  exam_id TEXT,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.reading_group_reports (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES student_workspace.reading_groups(id) ON DELETE CASCADE,
  reporter_id TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES student_workspace.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  read_at TIMESTAMPTZ,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.notification_preferences (
  user_id TEXT PRIMARY KEY REFERENCES student_workspace.users(id) ON DELETE CASCADE,
  email_enabled BOOLEAN NOT NULL DEFAULT true,
  exam_reminders BOOLEAN NOT NULL DEFAULT true,
  results_ready BOOLEAN NOT NULL DEFAULT true,
  group_chat_mode TEXT NOT NULL DEFAULT 'digest',
  group_discussions BOOLEAN NOT NULL DEFAULT true,
  shared_materials BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.notification_delivery_jobs (
  id TEXT PRIMARY KEY,
  notification_id TEXT NOT NULL REFERENCES student_workspace.notifications(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS student_workspace.workspace_config (
  id TEXT PRIMARY KEY DEFAULT 'global',
  version INTEGER NOT NULL DEFAULT 1,
  draft_config JSONB NOT NULL,
  published_config JSONB NOT NULL,
  published_at TIMESTAMPTZ,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Planner tasks (replaces the old workspace's browser-only planner).
CREATE TABLE IF NOT EXISTS student_workspace.study_tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES student_workspace.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 300),
  due_on DATE,
  done_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sw_tasks_user ON student_workspace.study_tasks (user_id, due_on);

CREATE INDEX IF NOT EXISTS sw_sources_owner ON student_workspace.knowledge_sources (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sw_exams_owner ON student_workspace.exams (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sw_questions_exam ON student_workspace.exam_questions (exam_id, question_order);
CREATE INDEX IF NOT EXISTS sw_rubrics_exam ON student_workspace.exam_rubrics (exam_id);
CREATE INDEX IF NOT EXISTS sw_selections_exam ON student_workspace.exam_source_selections (exam_id);
CREATE INDEX IF NOT EXISTS sw_attempts_student ON student_workspace.exam_attempts (student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sw_answer_files_attempt ON student_workspace.exam_answer_files (attempt_id);
CREATE INDEX IF NOT EXISTS sw_results_attempt ON student_workspace.exam_grading_results (attempt_id);
CREATE INDEX IF NOT EXISTS sw_members_user ON student_workspace.reading_group_members (user_id);
CREATE INDEX IF NOT EXISTS sw_messages_group ON student_workspace.reading_group_messages (group_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sw_shares_recipient ON student_workspace.shared_materials_direct (recipient_user_id);
CREATE INDEX IF NOT EXISTS sw_notifications_user ON student_workspace.notifications (user_id, created_at DESC);

-- General law subjects. Published Fire Counsel courses are added automatically.
INSERT INTO student_workspace.subjects (id, code, name, jurisdiction, description) VALUES
  ('law-library','LIB','Fire Counsel Law Library','Nigeria','Cases and statutes from the Fire Counsel library that are not tied to one course.'),
  ('contract-law','LAW 201','Contract Law','Nigeria','Formation of contracts, offer and acceptance, consideration, intention to create legal relations, capacity, terms, vitiating factors, and remedies.'),
  ('constitutional-law','LAW 203','Constitutional Law','Nigeria','Supremacy of the Constitution, federalism, separation of powers, rule of law, and fundamental rights under Chapter IV of the 1999 Constitution.'),
  ('criminal-law','LAW 205','Criminal Law','Nigeria','Elements of criminal liability (actus reus and mens rea), Criminal Code and Penal Code principles, parties to offences, and general defences.'),
  ('evidence-law','LAW 401','Law of Evidence','Nigeria','Relevance and admissibility, burden and standard of proof, documentary and electronically generated evidence under the Evidence Act 2011.')
ON CONFLICT (id) DO NOTHING;

COMMIT;
