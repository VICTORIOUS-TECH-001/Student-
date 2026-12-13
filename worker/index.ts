import { createApiApp, type AppEnv } from '../src/server/apiApp.ts';

interface WorkerEnv extends AppEnv {
  ASSETS?: { fetch: (req: Request) => Promise<Response> };
}

const api = createApiApp((c) => c.env as WorkerEnv, {
  realtimeMode: 'polling',
});

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: { waitUntil: (p: Promise<unknown>) => void; passThroughOnException?: () => void }): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      return api.fetch(request, env, ctx as never);
    }

    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status !== 404) {
        return assetRes;
      }
      // SPA fallback to index.html
      return env.ASSETS.fetch(new Request(new URL('/index.html', url.origin), request));
    }

    return new Response('Fire Counsel API Worker active. Configure static assets in wrangler.toml.', { status: 200 });
  },
};
