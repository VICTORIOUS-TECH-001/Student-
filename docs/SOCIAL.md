# Fire Counsel Social — build notes

Fire Counsel Social is the student social network inside the Student workspace:
Short-video **Reels**, professional **profiles**, long-form **articles**,
plus feeds, groups, messages, stories and notifications — with Fire Counsel AI
sitting beside the writer everywhere.

## Owner correction applied: a NEW Neon database

The original build prompt (`docs/original-social-build-prompt.txt`, §2A5/§4)
said to reuse the existing shared Neon database. **That instruction was
superseded by the owner on 24 Dec 2026: Social has its own new Neon database.**

| Setting | Student workspace (unchanged) | Fire Counsel Social (new) |
| --- | --- | --- |
| Variable | `DATABASE_URL` | `SOCIAL_DATABASE_URL` |
| Database | Existing shared Fire Counsel Neon | **New Neon project created for Social** |
| Schema | `student_workspace` (+ reads Fire Counsel tables) | `fc_social` |
| Schema file | `db/schema.sql` | `db/social-schema.sql` (or auto-created) |
| Empty value behaviour | Sample students locally | Seeded pseudo-world in memory (`preview_local`) |

Nothing in Social reads or writes the shared database's tables, and nothing in
the workspace reads `fc_social`. `/api/health` reports `social.mode`
(`neon_new` when `SOCIAL_DATABASE_URL` is connected, otherwise
`preview_local`) so a deployment can be checked at a glance — values, never
connection strings.

### Put Social on its new Neon database

1. In Neon, create a **new project** for Fire Counsel Social.
2. (Optional) Run `db/social-schema.sql` once in its SQL Editor. The server
   creates the same `fc_social` tables itself on first use, so this step can
   be skipped — the SQL file is the canonical, inspectable DDL.
3. Set `SOCIAL_DATABASE_URL` to the new project's connection string:
   - Local/Node: in `.env` (see `.env.example`).
   - Cloudflare Worker: `npx wrangler secret put SOCIAL_DATABASE_URL`
     (never commit the value).
4. Restart/redeploy. On first load the empty tables are seeded with the
   pseudo demo world (below). `GET /api/health` should then say
   `"social": { "mode": "neon_new", "configured": true }`.

Until step 3 is done, Social runs **in memory** with the same seeded world.
On the Node server that state survives until restart; on Cloudflare each
isolate has its own copy and resets — which is exactly why production needs
the new Neon database.

## The seeded pseudo-world (“create a great world”)

A fresh Social database starts alive: **8 pseudo demo students** from Nigerian
universities (UNN, UNILAG, UI, ABU, YabaTech, UNILORIN, Oxford), a featured
long-form article, discussion/question/poll/achievement posts, two reels,
stories, four groups (one private), events, follows/friendships and a
conversation. Seeded profiles carry `isPseudo: true`, ids `pseudo-*`, and a
**Demo** badge in the UI — they can never sign in.

**An admin deletes them in Social Admin** (`/admin.html`, below): delete one
profile (its posts, comments, messages, follows, stories and notifications
cascade away, with an audit record), purge all pseudo profiles at once, or
restore the demo world if you want it back. Real students are never seeded.

## Social Admin — a separate HTML page

- **Page:** `/admin.html` (standalone Vite entry `src/admin-social/main.tsx`,
  built by the multi-page config in `vite.config.ts`).
- **Linked from the main Fire Counsel admin:** the Admin Studio header
  (`/admin-studio`) has a **Social Admin ↗** button, and Social's own
  Quick Links point back to both admin pages.
- **What it does:** counts (profiles, pseudo vs real, posts, articles,
  reports…), pseudo-profile deletion/purge/restore, the moderation queue
  (resolve / dismiss / remove content, with a note), the full profile list,
  and the audit trail.
- **Security:** every `/api/social/admin/*` route is checked on the server
  from the session role (`admin`). Clients cannot grant themselves admin by
  sending a flag. The one documented exception is local preview with sample
  sign-in (`ALLOW_SAMPLE_SIGN_IN=true` and no database), so the manager can
  be tried before real admin accounts exist.

## Identity (no second account system)

Social reuses the workspace's existing Google/Firebase sign-in and session.
The social profile id **is** the Firebase UID the workspace already uses;
`ensureSocialProfile` creates the social profile from the signed-in student
on first visit. Protected fields (role, `isPseudo`, identity) are never
client-editable — `PATCH /api/social/profile` silently ignores them.

## AI beside the user, everywhere

One endpoint powers all of it: `POST /api/social/ai`
(`src/server/socialAi.ts`). With `AI_API_KEY`/`VICTORIOUS_API_KEY` set it
calls the same Fire Counsel AI engine as the rest of the workspace; without a
key (or if the engine fails) it falls back to deterministic local helpers in
`src/shared/socialLogic.ts`, so writing help **always** works. The response
states `mode: 'ai' | 'local'`, and local grammar fixes list what they changed.

Where it appears:

| Surface | AI help |
| --- | --- |
| Composer (post/article/question/poll/reel) | Fix grammar, improve, shorten, expand, title ideas, article outline, hashtags, topic idea generator, “draft it for me” |
| Comment & article-response boxes | AI polish (grammar) button |
| Long posts & articles | One-tap AI TL;DR summary |
| Profile editor | “AI write my bio” from role + institution + interests |
| Messages | AI polish button on any draft |
| Floating “AI writing desk” panel | Ideas, outlines, drafts, plain-English explanations, grammar fixes and reply drafts — with “Use in composer” / copy |

Posts written with AI help carry an **AI-assisted** chip. AI copy never
invents cases or citations in local mode, and the UI reminds students to
verify authorities — the server prompt says the same to the engine.

## What was rebuilt from the downloaded app

Both Drive files were fetched into the workspace and audited: the original
`Fire-Counsel-social` zip (a full standalone app: feed, articles, groups,
messages, exams, admin) and the free-frameworks build prompt (kept at
`docs/original-social-build-prompt.txt`). Social was **rebuilt inside this
repo** rather than pasted in, reusing its proven concepts (post/comment/
reaction/follow/friend/group/message/report shapes, seed world, admin
manager) while:

- keeping the Student workspace's shell, sign-in, exams, library and admin
  untouched (Social is a new tab: **Fire Counsel Social** in the sidebar and
  mobile tab bar);
- adding the short-video layer the original lacked (**Reels** with snap-scroll,
  a right-hand action rail, poster reels that animate without video hosting),
  **stories**, professional skill/achievement profiles, long-form
  article reading (progress, references, responses, read-next), trending and
  suggested-student rails, and the AI writing desk above;
- putting data on the **new Neon database** instead of the original's
  JSON-file/Neon mix, per the owner correction;
- making the admin a **separate `admin.html`** linked from the main Admin
  Studio, with pseudo-user management as its headline job.

## API summary (`/api/social/*`, all require the workspace session)

`GET /bootstrap` (personalised, visibility-filtered world) ·
`GET /search` · posts CRUD + `react`/`repost`/`bookmark`/`vote`/`view` ·
comments + react/delete · `follow`, `friend-request`, `friend-respond`,
`unfriend`, `block` · groups create/join(+approve)/leave · events RSVP ·
stories create/view · conversations + messages + read · `PATCH /profile` ·
notifications read-all · reports · `POST /ai` ·
admin: `GET /admin/overview`, `DELETE /admin/users/:id`,
`POST /admin/purge-pseudo`, `POST /admin/reseed-pseudo`,
`POST /admin/reports/:id/resolve`.

Visibility is enforced server-side (public/followers/friends/group/private
audiences, blocks, profile privacy, group membership). Bodies are validated
with Zod, text is length-capped and tag-stripped, writes are rate-limited,
and the client renders everything as text (no raw HTML injection).

## Known limitations (honest list)

- **Images** are stored as capped data URLs (≈2.5 MB) in v1; the production
  path is Cloudflare R2 object keys per the prompt's stack advice — the
  schema/API already store URLs, so swapping the uploader is contained.
- **Reels** accept a pasted video URL or a poster image; there is no video
  transcoding/hosting yet (deliberately — see the prompt's cost principle).
- **Neon storage** keeps one JSONB row per entity and upserts the touched
  collections per request — right-sized for a student network's first
  release, with expression indexes on the hot fields. Split into fully
  normalised columns when query patterns demand it.
- **Messaging** polls (45s) rather than WebSockets, per the prompt's phase 5
  guidance for free-tier hosting; the conversation model supports a socket
  upgrade later.
- **Search** filters the visible world server-side; Postgres FTS is the
  documented next step (index hook is in `db/social-schema.sql`).

## Tests

`bun run test` includes `tests/social.test.ts`: health reporting, sample
sign-in → bootstrap (pseudo world present, reels/article present), offline
AI grammar fixes, post/react/comment/poll/follow/group/message/report flows,
visibility rules, and the admin pseudo-deletion cascade + purge.

## What remains to get it alive (owner checklist)

The product is built and previewable today. These are the only steps between
this preview and real students on Fire Counsel Social — in order:

1. **Create the new Neon project for Social** (neon.tech → new project,
   separate from the existing shared Fire Counsel database). Copy its
   connection string.
2. **Set the secret** `SOCIAL_DATABASE_URL` to that string:
   Cloudflare → Worker `student` → Settings → Variables and Secrets
   (or `npx wrangler secret put SOCIAL_DATABASE_URL`). Optionally run
   `db/social-schema.sql` in the new project's SQL Editor first — or skip
   it; the server creates the `fc_social` tables and seeds the pseudo demo
   world on first load.
3. **Confirm the other existing secrets are set** on the Worker:
   `DATABASE_URL` (shared student/Fire Counsel DB), `SESSION_SECRET`
   (32+ chars), and `AI_API_KEY` (for full Fire Counsel AI writing help;
   offline grammar/ideas still work without it).
4. **Deploy:** `bun run deploy` (or `npx wrangler deploy`). The build
   produces both pages: `/` (workspace + Social tab) and `/admin.html`.
5. **Verify in 2 minutes:** open `/api/health` → `social.mode` should read
   `"neon_new"`. Open `/admin.html` → it should show the same (never the
   amber “Preview mode” banner), with 8 pseudo profiles listed.
6. **Firebase domain:** if the Worker address changed, add it in Firebase →
   Authentication → Settings → Authorized domains, or Google sign-in will
   refuse on that origin.
7. **Use the demo world, then clear it:** let a few trusted students try the
   seeded pseudo profiles, then in **Social Admin** delete the pseudo
   profiles (individually or “Delete all pseudo profiles”) once real
   students are posting. Real student profiles are never seeded.
8. **Later, when usage grows (not required to launch):** move image uploads
   to Cloudflare R2 object keys, add real video hosting for reels, and
   switch search to PostgreSQL full-text — hooks for all three are noted
   in the limitations above.
