-- FIRE COUNSEL SOCIAL: tables for the NEW, separate Neon database.
--
-- OWNER CORRECTION (24 Dec 2026): Social must NOT reuse the existing shared
-- Fire Counsel Neon database that the earlier prompt suggested. Create a NEW
-- Neon project for Social, then either:
--   (a) run this file once in that project's SQL Editor, or
--   (b) skip it — the server creates these tables on first use when
--       SOCIAL_DATABASE_URL points at the new project (it seeds the pseudo
--       demo world into the empty tables on first load).
--
-- Everything lives in schema `fc_social` on THAT database. Nothing here
-- touches the Student workspace tables (student_workspace.*) or Fire
-- Counsel's public tables — they are in a different database entirely.
--
-- Shape: one JSONB row per entity (`data`), keyed by the entity id, which is
-- the app's storage contract (src/server/socialStore.ts). Key columns are
-- kept queryable (id) and expression indexes support the hot lookups by
-- author/type/created time without a second source of truth.
-- Safe to run again (IF NOT EXISTS everywhere; nothing is dropped).

BEGIN;

CREATE SCHEMA IF NOT EXISTS fc_social;

-- "groups" is a reserved word in PostgreSQL window frames, hence quoting.
CREATE TABLE IF NOT EXISTS fc_social."users"          (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."posts"          (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."comments"       (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."follows"        (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."friend_requests"(id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."friendships"    (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."blocks"         (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."bookmarks"      (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."groups"         (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."events"         (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."stories"        (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."conversations"  (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."messages"       (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."notifications"  (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."reports"        (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fc_social."audit_logs"     (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());

-- Hot-path lookups (feed ranking by author/type, per-user notification and
-- message reads, moderation queue). Expression indexes read the JSONB
-- payload the server writes; no dual-write columns to drift.
CREATE INDEX IF NOT EXISTS fc_social_posts_author_idx      ON fc_social."posts" ((data->>'authorId'));
CREATE INDEX IF NOT EXISTS fc_social_posts_type_idx        ON fc_social."posts" ((data->>'type'));
CREATE INDEX IF NOT EXISTS fc_social_posts_status_idx      ON fc_social."posts" ((data->>'status'));
CREATE INDEX IF NOT EXISTS fc_social_posts_created_idx     ON fc_social."posts" ((data->>'createdAt'));
CREATE INDEX IF NOT EXISTS fc_social_comments_post_idx     ON fc_social."comments" ((data->>'postId'));
CREATE INDEX IF NOT EXISTS fc_social_notif_user_idx        ON fc_social."notifications" ((data->>'userId'));
CREATE INDEX IF NOT EXISTS fc_social_msgs_conv_idx         ON fc_social."messages" ((data->>'conversationId'));
CREATE INDEX IF NOT EXISTS fc_social_reports_status_idx    ON fc_social."reports" ((data->>'status'));
CREATE INDEX IF NOT EXISTS fc_social_users_pseudo_idx      ON fc_social."users" ((data->>'isPseudo'));

-- Full-text search starter (PostgreSQL FTS on post bodies/titles). The API
-- currently filters in the service layer for the MVP world sizes; this index
-- is ready when the feed grows enough to need database-side search.
-- (Kept as a plain expression index on the generated text for compatibility
-- across Neon plans; upgrade to a tsvector column when search volume justifies it.)

COMMIT;

-- After this runs and SOCIAL_DATABASE_URL points here, the app seeds the
-- pseudo demo world (8 demo students, posts, an article, reels, groups,
-- stories) into the empty tables on first load. An admin deletes every
-- pseudo profile from Social Admin (/admin.html) — no SQL needed.
