-- Fire Counsel Student Workspace — Neon PostgreSQL Schema
-- Optimized with foreign keys, check constraints, and query-plan indexes

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  institution TEXT NOT NULL DEFAULT 'University of Nigeria, Nsukka',
  academic_level TEXT NOT NULL DEFAULT '200 Level',
  avatar_url TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'lecturer', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS subjects (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  jurisdiction TEXT NOT NULL DEFAULT 'Nigeria',
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS knowledge_sources (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES knowledge_sources(id) ON DELETE SET NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('topic', 'subtopic', 'case', 'statute_section', 'chapter', 'document')),
  title TEXT NOT NULL,
  citation TEXT,
  court TEXT,
  year INTEGER,
  jurisdiction TEXT NOT NULL DEFAULT 'Nigeria',
  content_full TEXT NOT NULL,
  content_summary TEXT NOT NULL,
  coverage_completeness TEXT NOT NULL DEFAULT 'full' CHECK (coverage_completeness IN ('full', 'partial', 'excerpt')),
  verification_status TEXT NOT NULL DEFAULT 'verified' CHECK (verification_status IN ('verified', 'partial', 'user_uploaded')),
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private', 'shared')),
  owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  keywords TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_knowledge_subject_type ON knowledge_sources(subject_id, source_type);
CREATE INDEX IF NOT EXISTS idx_knowledge_owner_vis ON knowledge_sources(owner_id, visibility);

CREATE TABLE IF NOT EXISTS shared_materials_direct (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL DEFAULT 'read' CHECK (permission IN ('read', 'examine')),
  note TEXT,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_shared_direct_recipient ON shared_materials_direct(recipient_user_id, revoked_at);

CREATE TABLE IF NOT EXISTS exams (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subject_id TEXT NOT NULL REFERENCES subjects(id),
  academic_level TEXT NOT NULL DEFAULT '200 Level',
  jurisdiction TEXT NOT NULL DEFAULT 'Nigeria',
  description TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft', 'validating_sources', 'generating', 'awaiting_approval',
    'scheduled', 'open', 'in_progress', 'submitted',
    'results_ready', 'cancelled', 'expired', 'archived'
  )),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0 AND duration_minutes <= 360),
  total_marks NUMERIC(8,2) NOT NULL CHECK (total_marks > 0),
  pass_mark NUMERIC(8,2) NOT NULL DEFAULT 50,
  difficulty TEXT NOT NULL DEFAULT 'mixed' CHECK (difficulty IN ('introductory', 'intermediate', 'advanced', 'mixed')),
  question_formats JSONB NOT NULL DEFAULT '["essay","problem"]',
  marking_mode TEXT NOT NULL DEFAULT 'database' CHECK (marking_mode IN ('database', 'user_rubric', 'combined', 'ai_drafted')),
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

CREATE INDEX IF NOT EXISTS idx_exams_owner_status ON exams(owner_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS exam_source_selections (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES knowledge_sources(id),
  source_type TEXT NOT NULL,
  label TEXT NOT NULL,
  assessment_focus TEXT,
  content_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS exam_questions (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  question_order INTEGER NOT NULL,
  question_type TEXT NOT NULL,
  question_text TEXT NOT NULL,
  marks NUMERIC(8,2) NOT NULL CHECK (marks > 0),
  expected_outcomes JSONB NOT NULL DEFAULT '[]',
  source_references JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (exam_id, question_order)
);

CREATE TABLE IF NOT EXISTS exam_rubrics (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES exam_questions(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  rubric_json JSONB NOT NULL,
  source_references JSONB NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'frozen')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS exam_attempts (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN (
    'not_started', 'in_progress', 'submitted', 'transcription_pending',
    'grading_pending', 'grading', 'results_ready', 'grading_failed', 'reviewed'
  )),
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

CREATE INDEX IF NOT EXISTS idx_attempts_student_exam ON exam_attempts(student_id, exam_id, created_at DESC);

CREATE TABLE IF NOT EXISTS exam_answers (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES exam_questions(id) ON DELETE CASCADE,
  answer_text TEXT NOT NULL DEFAULT '',
  flagged_for_review BOOLEAN NOT NULL DEFAULT false,
  answer_revision INTEGER NOT NULL DEFAULT 1,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, question_id)
);

CREATE TABLE IF NOT EXISTS exam_answer_files (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES exam_questions(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  data_url TEXT NOT NULL,
  transcription_text TEXT,
  transcription_confidence NUMERIC(5,2),
  low_confidence_flagged BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS exam_grading_jobs (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'retrying', 'cancelled')),
  attempts_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS exam_grading_results (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES exam_questions(id) ON DELETE CASCADE,
  awarded_marks NUMERIC(8,2) NOT NULL,
  maximum_marks NUMERIC(8,2) NOT NULL,
  feedback_json JSONB NOT NULL,
  confidence NUMERIC(5,2) NOT NULL,
  review_required BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reading_groups (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  subject_id TEXT REFERENCES subjects(id),
  topics JSONB NOT NULL DEFAULT '[]',
  institution TEXT NOT NULL DEFAULT '',
  academic_level TEXT NOT NULL DEFAULT '',
  privacy TEXT NOT NULL DEFAULT 'private' CHECK (privacy IN ('private', 'discoverable')),
  join_policy TEXT NOT NULL DEFAULT 'invitation_only' CHECK (join_policy IN ('invitation_only', 'request', 'open')),
  rules TEXT NOT NULL DEFAULT '',
  cover_image TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reading_group_members (
  group_id TEXT NOT NULL REFERENCES reading_groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'moderator', 'member')),
  muted BOOLEAN NOT NULL DEFAULT false,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE IF NOT EXISTS reading_group_invitations (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES reading_groups(id) ON DELETE CASCADE,
  invited_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_email TEXT,
  invitee_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  max_uses INTEGER NOT NULL DEFAULT 10,
  uses_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reading_group_join_requests (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES reading_groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  reviewed_by TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reading_group_posts (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES reading_groups(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  pinned BOOLEAN NOT NULL DEFAULT false,
  source_id TEXT REFERENCES knowledge_sources(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reading_group_post_replies (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES reading_group_posts(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reading_group_chat_files (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES reading_groups(id) ON DELETE CASCADE,
  uploaded_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  file_data BYTEA NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_group_chat_files_group_exp ON reading_group_chat_files(group_id, expires_at);

CREATE TABLE IF NOT EXISTS reading_group_messages (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES reading_groups(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  reply_to_id TEXT REFERENCES reading_group_messages(id) ON DELETE SET NULL,
  attachment_source_id TEXT REFERENCES knowledge_sources(id) ON DELETE SET NULL,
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

CREATE INDEX IF NOT EXISTS idx_group_messages_group_created ON reading_group_messages(group_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reading_group_shared_materials (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES reading_groups(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  shared_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reading_group_topics (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES reading_groups(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  target_date TIMESTAMPTZ,
  completed_by_users JSONB NOT NULL DEFAULT '[]',
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reading_group_events (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES reading_groups(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL DEFAULT 'reading_session' CHECK (event_type IN ('reading_session', 'revision', 'group_exam')),
  starts_at TIMESTAMPTZ NOT NULL,
  exam_id TEXT REFERENCES exams(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reading_group_reports (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES reading_groups(id) ON DELETE CASCADE,
  reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  read_at TIMESTAMPTZ,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, created_at DESC) WHERE read_at IS NULL;

CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email_enabled BOOLEAN NOT NULL DEFAULT true,
  exam_reminders BOOLEAN NOT NULL DEFAULT true,
  results_ready BOOLEAN NOT NULL DEFAULT true,
  group_chat_mode TEXT NOT NULL DEFAULT 'digest' CHECK (group_chat_mode IN ('immediate', 'digest', 'muted')),
  group_discussions BOOLEAN NOT NULL DEFAULT true,
  shared_materials BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notification_delivery_jobs (
  id TEXT PRIMARY KEY,
  notification_id TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'in_app')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'retrying')),
  attempts_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workspace_config (
  id TEXT PRIMARY KEY DEFAULT 'global',
  version INTEGER NOT NULL DEFAULT 1,
  draft_config JSONB NOT NULL,
  published_config JSONB NOT NULL,
  published_at TIMESTAMPTZ,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

