import crypto from 'node:crypto';
import express, { type Express } from 'express';
import {
  AdminClaimBodySchema,
  AskBodySchema,
  ChatBodySchema,
  LoginBodySchema,
  PredictionBodySchema,
  SignupBodySchema,
  SimulateBodySchema,
  type ChatMessage,
  type MatchSummaryInfo,
} from '../shared/schemas.ts';
import { getPredictableTarget, toStateSnapshot } from '../shared/scoring.ts';
import { MONSOON_XI, TIDAL_SURGE, VENUE_NAME } from '../shared/teams.ts';
import { answerMatchQuestion } from './ask.ts';
import {
  attachOptionalAuth,
  hashPassword,
  requireAuth,
  requireRole,
  signJwt,
  verifyPassword,
  type AuthedRequest,
} from './auth.ts';
import type { LlmProvider } from './llm.ts';
import { moderateChatMessage } from './moderation.ts';
import type { SlidingWindowRateLimiter } from './pubsub.ts';
import type { MatchSimulator } from './simulator.ts';
import {
  DuplicateError,
  LockedError,
  NotFoundError,
  type KrikbuzzStore,
} from './storage.ts';
import type { MatchWsHub } from './ws.ts';

export interface AppDeps {
  store: KrikbuzzStore;
  hub: MatchWsHub;
  simulator: MatchSimulator;
  llm: LlmProvider;
  rateLimiter: SlidingWindowRateLimiter;
}

function buildMatchSummary(store: KrikbuzzStore, matchId: string): MatchSummaryInfo {
  const state = store.getMatchState(matchId);
  const snap = toStateSnapshot(state);
  const scorecards = store.getScorecardsForCurrentCycle(matchId);
  const summaries = store.getSummariesForCycle(matchId, state.cycle);
  return {
    id: matchId,
    title: `${MONSOON_XI.name} vs ${TIDAL_SURGE.name}`,
    format: 'T20',
    venue: VENUE_NAME,
    teams: [MONSOON_XI, TIDAL_SURGE],
    state: snap,
    lastSeq: store.getLastSeq(matchId),
    scorecards,
    summaries,
    paused: state.paused,
    updatedAt: new Date().toISOString(),
  };
}

function clientIpKey(req: express.Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const ip =
    typeof forwarded === 'string'
      ? forwarded.split(',')[0].trim()
      : req.socket.remoteAddress ?? 'unknown';
  return ip;
}

export function createApiApp(deps: AppDeps): Express {
  const { store, hub, simulator, llm, rateLimiter } = deps;
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Baseline safe headers compatible with iframe previews
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Handle malformed JSON cleanly
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && typeof err === 'object' && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    next(err);
  });

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // --- Auth ---
  app.post('/api/auth/signup', async (req, res) => {
    const parsed = SignupBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid signup details.',
      });
      return;
    }

    const { email, password, name } = parsed.data;
    try {
      const passwordHash = await hashPassword(password);
      // Signup ALWAYS creates a 'fan' and ignores any role in request body
      const stored = store.createUser({ email, name, passwordHash, role: 'fan' });
      const user = store.toPublicUser(stored);
      const token = signJwt(user);
      res.status(201).json({ token, user });
    } catch (err) {
      if (err instanceof DuplicateError) {
        res.status(409).json({ error: err.message });
        return;
      }
      console.error('[auth] signup error:', err);
      res.status(500).json({ error: 'Could not create account. Please try again.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const rl = rateLimiter.check(`login:${clientIpKey(req)}`, 15, 60_000);
    if (!rl.allowed) {
      res.status(429).json({
        error: `Too many sign-in attempts. Try again in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      });
      return;
    }

    const parsed = LoginBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid login details.',
      });
      return;
    }

    const { email, password } = parsed.data;
    const stored = store.getUserByEmail(email);
    // Generic error message so emails cannot be enumerated
    if (!stored) {
      res.status(401).json({ error: 'wrong email or password' });
      return;
    }

    const ok = await verifyPassword(password, stored.passwordHash);
    if (!ok) {
      res.status(401).json({ error: 'wrong email or password' });
      return;
    }

    const user = store.toPublicUser(stored);
    const token = signJwt(user);
    res.json({ token, user });
  });

  app.get('/api/auth/me', requireAuth(store), (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  // One-time admin claim helper when ADMIN_PASSWORD is not configured via env
  app.get('/api/auth/admin-status', (_req, res) => {
    res.json({
      envConfigured: Boolean(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD),
      claimed: store.hasAdminAccount(),
    });
  });

  app.post('/api/auth/claim-admin', async (req, res) => {
    if (process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0) {
      res.status(403).json({ error: 'Admin account is managed by server environment.' });
      return;
    }
    if (store.hasAdminAccount()) {
      res.status(403).json({ error: 'Admin account has already been claimed.' });
      return;
    }
    const parsed = AdminClaimBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid admin details.' });
      return;
    }
    const passwordHash = await hashPassword(parsed.data.password);
    const stored = store.upsertAdminUser({
      email: parsed.data.email,
      name: parsed.data.name || 'Match Referee',
      passwordHash,
    });
    const user = store.toPublicUser(stored);
    const token = signJwt(user);
    res.status(201).json({ token, user });
  });

  // --- Matches ---
  app.get('/api/matches', (_req, res) => {
    const matches = store.listMatchIds().map((id) => buildMatchSummary(store, id));
    res.json({ matches });
  });

  app.get('/api/matches/:id', (req, res) => {
    const matchId = req.params.id;
    if (!store.hasMatch(matchId)) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }
    res.json(buildMatchSummary(store, matchId));
  });

  app.get('/api/matches/:id/balls', (req, res) => {
    const matchId = req.params.id;
    if (!store.hasMatch(matchId)) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }
    const sinceRaw = req.query.since;
    const since = typeof sinceRaw === 'string' ? Number.parseInt(sinceRaw, 10) : 0;
    const balls = store.getBallsSince(matchId, Number.isFinite(since) ? since : 0);
    res.json({ balls });
  });

  // --- Predictions & Leaderboard ---
  app.get('/api/matches/:id/predictions', attachOptionalAuth(store), (req: AuthedRequest, res) => {
    const matchId = req.params.id;
    if (!store.hasMatch(matchId)) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }
    const state = store.getMatchState(matchId);
    const openSlot = getPredictableTarget(state);
    const predictions = req.user ? store.getUserPredictions(matchId, req.user.id, state.cycle) : [];
    res.json({
      matchId,
      cycle: state.cycle,
      openSlot,
      predictions,
    });
  });

  app.post('/api/matches/:id/predictions', requireAuth(store), async (req: AuthedRequest, res) => {
    const matchId = req.params.id;
    if (!store.hasMatch(matchId)) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }

    const parsed = PredictionBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid prediction body.',
      });
      return;
    }

    try {
      const prediction = store.createPrediction({
        userId: req.user!.id,
        userName: req.user!.name,
        matchId,
        innings: parsed.data.innings,
        over: parsed.data.over,
        bucket: parsed.data.bucket,
      });

      const lb = store.getLeaderboard(matchId, req.user!.id);
      await hub.broadcast(matchId, {
        type: 'leaderboard',
        matchId,
        cycle: lb.cycle,
        entries: lb.entries,
        updatedAt: lb.updatedAt,
      });

      res.status(201).json({ prediction });
    } catch (err) {
      if (err instanceof LockedError || err instanceof DuplicateError) {
        res.status(409).json({ error: err.message });
        return;
      }
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      console.error('[predictions] error:', err);
      res.status(500).json({ error: 'Could not record prediction.' });
    }
  });

  app.get('/api/matches/:id/leaderboard', attachOptionalAuth(store), (req: AuthedRequest, res) => {
    const matchId = req.params.id;
    if (!store.hasMatch(matchId)) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }
    const lb = store.getLeaderboard(matchId, req.user?.id);
    res.json({
      matchId,
      cycle: lb.cycle,
      entries: lb.entries,
      me: lb.me,
      updatedAt: lb.updatedAt,
    });
  });

  // --- Chat ---
  app.get('/api/matches/:id/chat', (req, res) => {
    const matchId = req.params.id;
    if (!store.hasMatch(matchId)) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }
    res.json({ messages: store.getChatMessages(matchId) });
  });

  app.post('/api/matches/:id/chat', requireAuth(store), async (req: AuthedRequest, res) => {
    const matchId = req.params.id;
    if (!store.hasMatch(matchId)) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }

    // 5 messages per 10 seconds sliding window per user
    const rl = rateLimiter.check(`chat:${req.user!.id}`, 5, 10_000);
    if (!rl.allowed) {
      res.status(429).json({
        error: `Slow down — you can send up to 5 messages every 10 seconds. Try again in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      });
      return;
    }

    const parsed = ChatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid chat message.',
      });
      return;
    }

    const moderation = await moderateChatMessage(parsed.data.text, llm);
    if (!moderation.allowed) {
      res.status(422).json({
        error: moderation.reason ?? 'Message blocked by chat moderation.',
      });
      return;
    }

    const message: ChatMessage = {
      id: `msg_${crypto.randomUUID()}`,
      matchId,
      userId: req.user!.id,
      userName: req.user!.name,
      userRole: req.user!.role,
      text: parsed.data.text,
      createdAt: new Date().toISOString(),
    };

    store.addChatMessage(message);
    await hub.broadcast(matchId, {
      type: 'chat',
      matchId,
      message,
    });

    res.status(201).json({ message });
  });

  // --- Ask the match ---
  app.post('/api/matches/:id/ask', attachOptionalAuth(store), async (req: AuthedRequest, res) => {
    const matchId = req.params.id;
    if (!store.hasMatch(matchId)) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }

    const rlKey = req.user ? `ask:user:${req.user.id}` : `ask:ip:${clientIpKey(req)}`;
    const rl = rateLimiter.check(rlKey, 20, 60_000);
    if (!rl.allowed) {
      res.status(429).json({
        error: `Too many questions right now. Try again in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      });
      return;
    }

    const parsed = AskBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid question.',
      });
      return;
    }

    try {
      const response = await answerMatchQuestion(parsed.data.question, matchId, store, llm);
      res.json(response);
    } catch (err) {
      console.error('[ask] error:', err);
      res.status(500).json({ error: 'Could not check match stats right now.' });
    }
  });

  // --- Admin simulate control ---
  app.post(
    '/api/matches/:id/simulate',
    requireAuth(store),
    requireRole('admin'),
    async (req: AuthedRequest, res) => {
      const matchId = req.params.id;
      if (!store.hasMatch(matchId)) {
        res.status(404).json({ error: `Match '${matchId}' not found.` });
        return;
      }

      const parsed = SimulateBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Action must be one of pause, resume, step, or restart.',
        });
        return;
      }

      const action = parsed.data.action;
      if (action === 'pause') {
        const state = await simulator.pause();
        res.json({ action, state });
        return;
      }
      if (action === 'resume') {
        const state = await simulator.resume();
        res.json({ action, state });
        return;
      }
      if (action === 'restart') {
        const state = await simulator.restart();
        res.json({ action, state });
        return;
      }

      const ball = await simulator.step();
      res.json({
        action,
        ball,
        state: toStateSnapshot(store.getMatchState(matchId)),
      });
    },
  );

  // Unknown API route → 404 JSON
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  return app;
}
