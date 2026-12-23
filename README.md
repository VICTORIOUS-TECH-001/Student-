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
   - `AI_API_KEY`: the same value as on the Fire Counsel server
   - `SESSION_SECRET`: a new random value of at least 32 characters
4. In Firebase, open Authentication, Settings, Authorized domains, and add the Worker's address.
5. Open the address, sign in with Google and check your own results and memory.
6. In the Fire Counsel repository, put the address in `STUDENT_WORKSPACE_URL` in `student-workspace.js`.
   That switches students over. Emptying it switches them back.

If Fire Counsel's own address changes, build with `VITE_FIRE_COUNSEL_URL` set to the new one.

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
