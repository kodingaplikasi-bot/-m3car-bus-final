import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request as ExpressRequest, type Response as ExpressResponse } from 'express';
import { handleApiRequest } from './src/backend/apiHandler.ts';
import { type AppEnv, readProcessEnv } from './src/backend/env.ts';
import { createStoreFromEnv } from './src/backend/store.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

function withLocalFirebaseIds(env: AppEnv): AppEnv {
  const next: AppEnv = { ...env };
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
      if (!next.FIREBASE_PROJECT_ID && cfg.projectId) {
        next.FIREBASE_PROJECT_ID = cfg.projectId;
      }
      if (!next.FIREBASE_DATABASE_ID && cfg.firestoreDatabaseId) {
        next.FIREBASE_DATABASE_ID = cfg.firestoreDatabaseId;
      }
    } catch {
      // Ignore malformed optional local fallback file
    }
  }
  return next;
}

function toWebRequest(req: ExpressRequest): Request {
  const protocol = req.protocol || 'http';
  const host = req.get('host') || `localhost:${PORT}`;
  const fullUrl = `${protocol}://${host}${req.originalUrl}`;

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') {
      headers.set(key, value);
    } else if (Array.isArray(value)) {
      headers.set(key, value.join(', '));
    }
  }

  const method = req.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  let body: BodyInit | undefined;
  if (hasBody && req.body !== undefined) {
    if (Buffer.isBuffer(req.body)) {
      body = req.body.length > 0 ? new Uint8Array(req.body) : undefined;
    } else if (typeof req.body === 'string') {
      body = req.body.length > 0 ? req.body : undefined;
    } else {
      body = JSON.stringify(req.body);
    }
  }

  return new Request(fullUrl, {
    method,
    headers,
    body,
  });
}

async function sendWebResponse(res: ExpressResponse, webRes: Response): Promise<void> {
  res.status(webRes.status);
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  const buf = Buffer.from(await webRes.arrayBuffer());
  res.send(buf);
}

async function startServer() {
  const env = withLocalFirebaseIds(readProcessEnv());
  const store = createStoreFromEnv(env);
  const app = express();

  app.use('/api', express.raw({ type: '*/*', limit: '4mb' }));

  app.all('/api/*', async (req, res) => {
    try {
      const webReq = toWebRequest(req);
      const webRes = await handleApiRequest(webReq, store, env);
      await sendWebResponse(res, webRes);
    } catch (err) {
      console.error('Unhandled /api error:', err);
      res.status(500).json({ error: 'Terjadi kesalahan internal pada server.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`M3CAR BUS dev/preview server running on http://localhost:${PORT} (storage: ${store.mode})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
