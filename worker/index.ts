import { createApiApp, type AppEnv } from '../src/server/apiApp.ts';
import { createNeonDriver } from '../src/server/database.ts';
import { resolveAppEnv } from '../src/server/env.ts';

interface WorkerEnv extends AppEnv {
  ASSETS: { fetch: (req: Request) => Promise<Response> };
}

// Same names and defaults as the Fire Counsel Render service, including the
// VICTORIOUS_API_KEY alias for the AI key.
const api = createApiApp((c) => resolveAppEnv(c.env as WorkerEnv), { realtimeMode: 'polling' });

export default {
  // Only /api/* reaches this code (run_worker_first in wrangler.toml). Pages and
  // images are served as free static files.
  async fetch(request: Request, env: WorkerEnv, ctx: { waitUntil: (p: Promise<unknown>) => void }): Promise<Response> {
    if (!new URL(request.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const resolved = resolveAppEnv(env);
    // A Worker cannot share a database socket between requests.
    const DB = createNeonDriver(resolved.DATABASE_URL);
    try {
      return await api.fetch(request, { ...resolved, DB }, ctx as never);
    } finally {
      if (DB) ctx.waitUntil(DB.end());
    }
  },
};
