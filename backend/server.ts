import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createApiApp } from './server/app.ts';
import { seedAdminFromEnv } from './server/auth.ts';
import { createDefaultLlmProvider } from './server/llm.ts';
import {
  InMemoryPubSub,
  RedisPubSub,
  RedisSimulatorLease,
  SlidingWindowRateLimiter,
} from './server/pubsub.ts';
import { MatchSimulator } from './server/simulator.ts';
import { KrikbuzzStore } from './server/storage.ts';
import { MatchWsHub } from './server/ws.ts';
import { MATCH_ID_DEMO } from './shared/teams.ts';

async function main() {
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  const redisUrl = process.env.REDIS_URL?.trim();
  const redisLease = redisUrl ? new RedisSimulatorLease(redisUrl) : null;
  if (redisLease) await redisLease.connect();

  const store = new KrikbuzzStore({
    mongoUri: process.env.MONGODB_URI?.trim() || process.env.DATABASE_URL?.trim(),
    mongoDb: process.env.MONGODB_DB?.trim() || 'krikbuzz',
    mongoRequired: process.env.MONGODB_REQUIRED === 'true',
    simulatorLease: redisLease ?? undefined,
  });
  await store.initialize();
  await seedAdminFromEnv(store);

  const pubsub = redisUrl ? new RedisPubSub(redisUrl) : new InMemoryPubSub();
  if (pubsub instanceof RedisPubSub) await pubsub.connect();
  const rateLimiter = new SlidingWindowRateLimiter();
  const llm = createDefaultLlmProvider();

  const httpServer = http.createServer();
  const hub = new MatchWsHub(httpServer, store, pubsub);
  const simulator = new MatchSimulator(store, hub, llm, MATCH_ID_DEMO);

  const app = createApiApp({ store, hub, simulator, llm, rateLimiter });

  if (!isProd) {
    const backendDir = path.dirname(fileURLToPath(import.meta.url));
    const frontendDir = path.resolve(backendDir, '../frontend');
    const vite = await createViteServer({
      root: frontendDir,
      configFile: path.join(frontendDir, 'vite.config.ts'),
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const backendDir = path.dirname(fileURLToPath(import.meta.url));
    const distDir = path.resolve(backendDir, '../frontend/dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(503).send('Build output not found. Run npm run build.');
      }
    });
  }

  httpServer.on('request', app);

  simulator.start();

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`[server] Krikbuzz Live listening on http://0.0.0.0:${port} (llm=${llm.name}, live=${llm.isLive})`);
  });

  const shutdown = async () => {
    console.log('[server] Shutting down cleanly...');
    await simulator.stop();
    hub.close();
    await store.close();
    await pubsub.close();
    if (redisLease) await redisLease.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

main().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
