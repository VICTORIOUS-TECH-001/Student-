# Fire Counsel Student Workspace

The student app for Fire Counsel. It replaces the old workspace at `study.html`, runs on its own
hosting, and uses the same Neon database, Google sign-in and AI as Fire Counsel.

## Put it online (Cloudflare Workers)

1. In the Neon SQL editor, on the Fire Counsel database, run `db/schema.sql` once. It adds a separate
   `student_workspace` schema and does not change Fire Counsel's own tables. Fire Counsel's migrations
   must already be applied.
2. In Cloudflare, create a Worker from this repository. Deploy command: `npx wrangler deploy`.
   The build uses `bun.lock`; `npm install` does not work with these versions.
3. Add these secrets to the Worker:
   - `DATABASE_URL`: the same value as on the Fire Counsel server
   - `AI_API_KEY`: the same value as on the Fire Counsel server (`VICTORIOUS_API_KEY` works too)
   - `SESSION_SECRET`: a new random value of at least 32 characters
   - `SOCIAL_DATABASE_URL`: a **new** Neon project for Fire Counsel Social (not the shared one above)
   `docs/SHARED_NEON_SETUP.md` lists every variable, which Fire Counsel ones are
   deliberately *not* used here, and how to prove the two apps share one database.
4. In Firebase, open Authentication, Settings, Authorized domains, and add the Worker's address.
5. Open the address, sign in with Google and check your own results and memory.
6. In the Fire Counsel repository, put the address in `STUDENT_WORKSPACE_URL` in `student-workspace.js`.
   That switches students over. Emptying it switches them back.

If Fire Counsel's own address changes, build with `VITE_FIRE_COUNSEL_URL` set to the new one.

### Check the deployment before students see it

```bash
npm run preflight                         # DATABASE_URL, SESSION_SECRET, schema, shared UIDs
npm run preflight -- --uid=<firebase uid> # one real student, by the UID Fire Counsel uses
npm run verify:deployed                   # the live Worker: /api/health, no secrets shown
```

`/api/health` reports the same thing at runtime: `databaseMode`, `signIn.ready`,
`signIn.missing` (the variable names still to be set, never values) and
`firebaseProjectId`. The sign-in page repeats `signIn.missing` in plain words, so
an unfinished deployment tells the owner what to add instead of only refusing. A workspace that can read Neon says
`databaseMode: "neon_postgres"`. A `"preview_local"` there means `DATABASE_URL`
never reached the Worker, which is why students would keep meeting the sign-in
wall.

### Why a student is not asked to sign in again

Firebase keeps a student's Google sign-in per origin, so the workspace origin
starts empty even for a student signed in on the main site. The workspace
therefore finishes that sign-in silently with `prompt: none`
(`silentGoogleSignIn()` in `src/lib/firebase.ts`, decided once per tab in
`src/lib/silentSignIn.ts`) before showing anything. Google answers with the
account already signed in on the browser, so the same Google account gives the
same Firebase UID and the same Neon rows. When Google has to ask the student
something, the visit lands back on the ordinary sign-in page.

## Fire Counsel Social

The student social network lives inside this workspace (sidebar: **Fire
Counsel Social**): short-video Reels, professional student profiles and
long-form articles, with Fire Counsel AI writing help everywhere — grammar
fixes, ideas, outlines, summaries and bio writing, with an offline fallback
when no AI key is set.

Social runs on its **own new Neon database** (`SOCIAL_DATABASE_URL`), *not*
the shared `DATABASE_URL` above — create a new Neon project for it, set the
variable, and the `fc_social` tables + seeded pseudo demo world appear on
first use. Without the variable, Social runs in memory with those same demo
("pseudo") students. An admin deletes pseudo profiles, clears reports and
reads the audit trail on the **separate Social Admin page** (`/admin.html`),
linked from the main Admin Studio header. Full details: `docs/SOCIAL.md`.

## Work on it

```bash
bun install
cp .env.example .env   # leave DATABASE_URL empty to use sample students
bun run dev            # http://localhost:3000
bun run lint
bun run test
```

Most tests need Fire Counsel's migrations. Set `FIRE_COUNSEL_MIGRATIONS` to its `backend/migrations`
folder; without it those tests are skipped.

`src/server/firecounsel/` holds copies of Fire Counsel's memory and mastery code. When those files change
in Fire Counsel, copy them here again.
