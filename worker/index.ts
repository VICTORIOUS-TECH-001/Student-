import { createApiApp, type AppEnv } from '../src/server/apiApp.ts';
import { createNeonDriver } from '../src/server/database.ts';

interface WorkerEnv extends AppEnv {
  ASSETS: { fetch: (req: Request) => Promise<Response> };
}

const api = createApiApp((c) => c.env as WorkerEnv, { realtimeMode: 'polling' });

export default {
  // Only /api/* reaches this code (run_worker_first in wrangler.toml). Pages and
  // images are served as free static files.
  async fetch(request: Request, env: WorkerEnv, ctx: { waitUntil: (p: Promise<unknown>) => void }): Promise<Response> {
    if (!new URL(request.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    // A Worker cannot share a database socket between requests.
    const DB = createNeonDriver(env.DATABASE_URL);
    try {
      return await api.fetch(request, { ...env, DB }, ctx as never);
    } finally {
      if (DB) ctx.waitUntil(DB.end());
    }
  },
};
