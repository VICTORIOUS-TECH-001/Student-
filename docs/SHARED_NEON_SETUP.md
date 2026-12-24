# Sharing Fire Counsel's Neon data with the Student Workspace

The workspace is the same site to a student as Fire Counsel: the same Google
account, the same Firebase project (`fire-counsel`), the same Neon database.
This page lists exactly what the Worker needs for that to be true, where each
value comes from, and how to prove it afterwards.

Nothing here is a secret value. `DATABASE_URL`, `FIREBASE_SERVICE_ACCOUNT_JSON`
and `AI_API_KEY` are marked `sync: false` in Fire Counsel's `render.yaml`, which
means they were typed into the Render dashboard and exist nowhere in Git. They
have to be copied from that dashboard by the owner; this repository must never
contain them.

## 1. What each value is, and where it comes from

| Worker variable | Same value as on Fire Counsel (Render) | Needed here? | Notes |
| --- | --- | --- | --- |
| `DATABASE_URL` | `DATABASE_URL` | **Yes** | The pooled Neon string of the Fire Counsel database. `database.ts` refuses anything that is not a `*.neon.tech` host. Without it, sign-in returns 503 and the login wall stays. |
| `SESSION_SECRET` | — (new) | **Yes** | 32+ random characters, e.g. `openssl rand -hex 32`. Signs this app's one-hour sessions. Deliberately *not* shared with Render. |
| `AI_API_KEY` | `AI_API_KEY` (or `VICTORIOUS_API_KEY`) | For student AI | Either name works: `resolveAppEnv` in `src/server/env.ts` falls back from `AI_API_KEY` to `VICTORIOUS_API_KEY`. |
| `AI_BASE_URL` | `AI_BASE_URL` | Optional | Defaults to `https://new-engine.victorioustechaistudio.workers.dev/v1`, the same value `render.yaml` sets. |
| `AI_DEFAULT_MODEL` | `AI_DEFAULT_MODEL` (`auto`) | Optional | Same default is applied. |
| `AI_TIMEZONE` | `AI_TIMEZONE` | Optional | Set to `Africa/Lagos` in `wrangler.toml` `[vars]`. |
| `RESEND_API_KEY`, `EMAIL_FROM`, `APP_URL` | same names | Optional | Only for email notifications. **Set these only if Fire Counsel uses them**: `EMAIL_FROM` is a verified sender, and email from an unverified domain is dropped. |

Three Render variables are **not** used by this Worker, and setting them changes
nothing:

- `FIREBASE_SERVICE_ACCOUNT_JSON` — this Worker never holds an Admin key. It
  checks the browser's Firebase ID token against Google's public signing keys
  and Firebase's account lookup (`src/server/firebaseToken.ts`), so there is no
  credential here to leak or rotate.
- `FIREBASE_PROJECT_ID` — fixed to `fire-counsel` in code and reported by
  `/api/health`. One less thing to get wrong on deploy.
- `STUDENT_PROFILES_ENABLED` — that flag belongs to Fire Counsel's own
  `/api/v1/profile` routes. This workspace keeps its profiles in its own
  `student_workspace` schema, so the flag has nothing to switch here.

## 2. Set the two required secrets on the Worker

Run from the repository root, once per Worker:

```bash
npx wrangler secret put DATABASE_URL      # paste Fire Counsel's pooled Neon string
npx wrangler secret put SESSION_SECRET    # openssl rand -hex 32
npx wrangler secret put AI_API_KEY        # optional: Fire Counsel's AI key
```

For local work, put the same values in `.env` (git-ignored) and check them with:

```bash
npm run preflight
```

## 3. The Worker and its address

The deployed address is **https://student.fire-counsel-student-workspace.workers.dev**:
a Worker named `student` on the account whose workers.dev subdomain is
`fire-counsel-student-workspace`. `wrangler.toml` uses `name = "student"` to
match, so a plain `npx wrangler deploy` updates that deployment instead of
creating a second Worker with a different name.

The deployment must be built **from this repository** (`npx vite build` +
`worker/index.ts`). `study.html`, `student.html`, `student-profile.mjs` and
`auth-gate.mjs` live in the *Fire-counsel-* repository, not here; a Worker
serving those files is a different build with different settings, and the
instructions on this page do not apply to it.

## 4. Allow the address in Firebase (required, separate from the secrets)

Firebase checks the hostname of the page before it opens any Google window, so a
correct `DATABASE_URL` and `SESSION_SECRET` still leave students on a sign-in page
that says **"Google sign-in is not switched on for this address yet"**. That
sentence is `auth/unauthorized-domain`, and it is fixed here, not in Neon:

1. Firebase Console → project **fire-counsel** → **Authentication**.
2. **Settings** tab → **Authorized domains** → **Add domain**.
3. Enter the hostname exactly, with no scheme and no path:
   `student.fire-counsel-student-workspace.workers.dev`
4. Save, wait a minute, then reload the workspace. A hard refresh helps: the
   first visit in a tab remembers its one silent attempt per tab.

No wildcard is needed or accepted, and `workers.dev` itself must not be entered:
the entry is this one host. Both the silent sign-in and the "Continue with
Google" button fail with the same message until the domain is listed.

## 5. Run `db/schema.sql` once

In the Neon SQL editor, on the Fire Counsel database, run `db/schema.sql`. It
only creates the `student_workspace` schema and leaves Fire Counsel's own tables
alone. Fire Counsel's migrations must already be applied, because signing in
reads `app_users`, `courses`, `universities` and `institution_memberships`.

## 6. Prove it, in this order

```bash
# 1. The deployment can read the shared data at all.
npm run preflight                 # exits 1 if students would still hit the wall
npm run preflight -- --uid=<uid>  # ...and check one real student by Firebase UID
```

```bash
# 2. What the deployed Worker reports (no secrets in the response).
npm run verify:deployed
# or against another address:
npm run verify:deployed -- https://<worker-host>

# expect every line PASS: databaseMode "neon_postgres", signIn.ready true,
#         firebaseProjectId "fire-counsel", sampleSignIn false.
# A FAIL line names the variable to set; exit code 1 means students meet the wall.
```

3. In a browser signed into Google for Fire Counsel, open the workspace. The
   first visit on this origin cannot read the main site's Firebase session, so
   it signs in silently (`prompt: none`) and lands in the workspace with no
   chooser and no password. Their profile, exams, groups and materials come from
   Neon under the same Firebase UID.

If the wall still appears, `/api/health`, `npm run verify:deployed` and
`npm run preflight` name the cause:

- The sign-in page says **"This workspace is not finished being set up:
  SESSION_SECRET (the sign-in secret) is missing on the server"** → exactly
  what it says; the same list is in `/api/health` under `signIn.missing`:
  `npx wrangler secret put SESSION_SECRET`.
- The sign-in page says **"Sign-in is not set up on this server yet"** → an
  older build; the database check runs first in `POST /api/auth/firebase`, so
  that message meant `DATABASE_URL` was already fine and only the secret was
  missing. Deploy the current `main` to get the message that names it.
- `databaseMode: "preview_local"` / `signIn.databaseConnected: false` →
  `DATABASE_URL` is missing or was not set as a Worker secret.
- `signIn.sessionSecretConfigured: false` → `SESSION_SECRET` is missing or
  shorter than 32 characters.
- `firebaseProjectId` not `fire-counsel` → the Worker was built from another
  repository or an older commit.
- The page says **"Google sign-in is not switched on for this address yet"** →
  `auth/unauthorized-domain`: step 4 above. Secrets are already fine; this is
  Firebase's own hostname check.
- `/api/health` is fully green but nothing signs in → the browser blocks session
  storage, so the workspace deliberately stays on the manual "Continue with
  Google" button rather than risking a redirect loop.
