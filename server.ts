import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { createApiApp, type AppEnv } from './src/server/apiApp.ts';
import { verifySessionToken, getSigningSecret } from './src/server/security.ts';
import { FireCounselRepository } from './src/server/db.ts';
import { createNeonDriver } from './src/server/database.ts';
import type { NotificationRecord, ReadingGroupMessage } from './src/shared/types.ts';

const PORT = Number(process.env.PORT) || 3000;
const db = createNeonDriver(process.env.DATABASE_URL);

interface AuthedSocket {
  ws: WebSocket;
  userId: string;
  groupIds: Set<string>;
}

const clients = new Set<AuthedSocket>();

function broadcastGroupMessage(groupId: string, message: ReadingGroupMessage) {
  const payload = JSON.stringify({ event: 'group:message', groupId, message });
  for (const client of clients) {
    if (client.groupIds.has(groupId) && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload);
    }
  }
}

function pushUserNotification(userId: string, notification: NotificationRecord) {
  const payload = JSON.stringify({ event: 'notification:new', notification });
  for (const client of clients) {
    if (client.userId === userId && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload);
    }
  }
}

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const getEnv = (): AppEnv => ({
    DATABASE_URL: process.env.DATABASE_URL,
    DB: db,
    AI_API_KEY: process.env.AI_API_KEY,
    AI_BASE_URL: process.env.AI_BASE_URL,
    AI_DEFAULT_MODEL: process.env.AI_DEFAULT_MODEL,
    AI_TIMEZONE: process.env.AI_TIMEZONE,
    ALLOW_SAMPLE_SIGN_IN: process.env.ALLOW_SAMPLE_SIGN_IN,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    OPENAI_BASE_URL: process.env.OPENAI_BASE_URL,
    OPENAI_MODEL: process.env.OPENAI_MODEL,
    CF_ACCOUNT_ID: process.env.CF_ACCOUNT_ID,
    CF_API_TOKEN: process.env.CF_API_TOKEN,
    CF_AI_MODEL: process.env.CF_AI_MODEL,
    SESSION_SECRET: process.env.SESSION_SECRET,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    APP_URL: process.env.APP_URL,
  });

  wss.on('connection', (ws) => {
    let authed: AuthedSocket | null = null;

    ws.on('message', async (raw) => {
      try {
        const data = JSON.parse(raw.toString()) as { type?: string; token?: string; groupId?: string };
        if (data.type === 'auth' && data.token) {
          const payload = await verifySessionToken(data.token, getSigningSecret(process.env.SESSION_SECRET));
          if (!payload) {
            ws.close(4001, 'Unauthorized');
            return;
          }
          authed = { ws, userId: payload.userId, groupIds: new Set() };
          clients.add(authed);
          ws.send(JSON.stringify({ event: 'auth:ok' }));
        } else if (data.type === 'join_group' && data.groupId && authed) {
          const repo = new FireCounselRepository(db);
          const member = await repo.getGroupMembership(data.groupId, authed.userId);
          if (member) {
            authed.groupIds.add(data.groupId);
            ws.send(JSON.stringify({ event: 'group:joined', groupId: data.groupId }));
          }
        }
      } catch {
        // Ignore malformed frame
      }
    });

    ws.on('close', () => {
      if (authed) clients.delete(authed);
    });
  });

  const apiApp = createApiApp(() => getEnv(), {
    broadcastGroupMessage,
    pushUserNotification,
    realtimeMode: 'websocket',
  });

  // Bridge /api/* requests into Hono
  app.use('/api', async (req, res) => {
    try {
      const url = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') headers.set(k, v);
        else if (Array.isArray(v)) headers.set(k, v.join(', '));
      }

      const method = req.method.toUpperCase();
      const canHaveBody = !['GET', 'HEAD', 'OPTIONS'].includes(method);
      const declaredLength = req.headers['content-length'];
      const hasChunked = Boolean(req.headers['transfer-encoding']);
      const shouldReadBody =
        canHaveBody &&
        !req.readableEnded &&
        ((declaredLength !== undefined && Number(declaredLength) > 0) || hasChunked);

      const MAX_BRIDGE_BYTES = 12 * 1024 * 1024;
      if (declaredLength !== undefined && Number(declaredLength) > MAX_BRIDGE_BYTES) {
        res.status(413).json({ error: 'Upload exceeds maximum 10 MB limit' });
        return;
      }

      let abortedTooLarge = false;
      const bodyBuffer = shouldReadBody
        ? await new Promise<Buffer>((resolve, reject) => {
            const chunks: Buffer[] = [];
            let total = 0;
            req.on('data', (c: Buffer) => {
              total += c.length;
              if (total > MAX_BRIDGE_BYTES) {
                abortedTooLarge = true;
                req.destroy();
                resolve(Buffer.alloc(0));
                return;
              }
              chunks.push(c);
            });
            req.on('end', () => resolve(Buffer.concat(chunks)));
            req.on('aborted', () => resolve(Buffer.concat(chunks)));
            req.on('error', reject);
          })
        : undefined;

      if (abortedTooLarge) {
        if (!res.headersSent) {
          res.status(413).json({ error: 'Upload exceeds maximum 10 MB limit' });
        }
        return;
      }

      const webReq = new Request(url, {
        method,
        headers,
        body: shouldReadBody && bodyBuffer && bodyBuffer.length > 0 ? new Uint8Array(bodyBuffer) : undefined,
      });

      const webRes = await apiApp.fetch(webReq);
      res.status(webRes.status);
      const skipHeaders = new Set(['transfer-encoding', 'connection', 'keep-alive', 'content-length']);
      webRes.headers.forEach((value, key) => {
        if (!skipHeaders.has(key.toLowerCase())) {
          res.setHeader(key, value);
        }
      });
      const out = Buffer.from(await webRes.arrayBuffer());
      res.send(out);
    } catch (err) {
      console.error('API bridge error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Something went wrong on our side. Try again in a moment.' });
      }
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Fire Counsel Student Workspace running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
