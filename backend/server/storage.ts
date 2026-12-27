import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { MongoClient, MongoServerSelectionError, type Collection } from 'mongodb';
import type { RedisSimulatorLease } from './pubsub.ts';
import type {
  BallRecord,
  ChatMessage,
  InningsSummaryRecord,
  LeaderboardEntry,
  PredictionBucket,
  PredictionRecord,
  Role,
  UserPublic,
} from '../shared/schemas.ts';
import {
  applyDelivery,
  computeScorecards,
  createInitialMatchState,
  isPredictionOpen,
  scorePrediction,
  startSecondInningsState,
  type EngineMatchState,
} from '../shared/scoring.ts';
import { getScriptForCycle, pickScriptDelivery } from '../shared/scripts.ts';
import { getInningsTeams, MATCH_ID_DEMO } from '../shared/teams.ts';

export interface StoredUser extends UserPublic {
  passwordHash: string;
}

interface PersistedData {
  version: number;
  users: StoredUser[];
  matchSeq: Record<string, number>;
  matchStates: Record<string, EngineMatchState>;
  inningsDeliveryCount: Record<string, number>;
  balls: Record<string, BallRecord[]>;
  predictions: PredictionRecord[];
  chat: Record<string, ChatMessage[]>;
  commentaryCache: Record<string, string>;
  summaries: InningsSummaryRecord[];
  adminClaimed: boolean;
}

interface MongoStateDocument {
  _id?: 'krikbuzz-state';
  state: PersistedData;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'krikbuzz-state.json');
const MAX_CHAT_PER_MATCH = 200;
const MAX_BALLS_RETAINED_PER_MATCH = 3000;

export class DuplicateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DuplicateError';
  }
}

export class LockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LockedError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class KrikbuzzStore {
  private data: PersistedData;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private leaseOwner: string | null = null;
  private leaseExpiresAt = 0;
  private mongoClient: MongoClient | null = null;
  private mongoCollection: Collection<MongoStateDocument> | null = null;

  constructor(options?: {
    persistPath?: string | null;
    seedBalls?: number;
    mongoUri?: string;
    mongoDb?: string;
    mongoCollection?: string;
    mongoRequired?: boolean;
    simulatorLease?: RedisSimulatorLease;
  }) {
    this.persistPath =
      options?.persistPath === undefined ? DATA_FILE : options.persistPath;
    this.mongoUri = options?.mongoUri?.trim() || null;
    this.mongoDb = options?.mongoDb?.trim() || 'krikbuzz';
    this.mongoCollectionName = options?.mongoCollection?.trim() || 'state';
    this.mongoRequired = options?.mongoRequired ?? false;
    this.simulatorLease = options?.simulatorLease ?? null;
    this.data = this.loadOrInitialize(options?.seedBalls ?? 44);
  }

  private readonly persistPath: string | null;
  private readonly mongoUri: string | null;
  private readonly mongoDb: string;
  private readonly mongoCollectionName: string;
  private readonly mongoRequired: boolean;
  private readonly simulatorLease: RedisSimulatorLease | null;

  public async initialize(): Promise<void> {
    if (!this.mongoUri) return;

    this.mongoClient = new MongoClient(this.mongoUri, {
      serverSelectionTimeoutMS: 1500,
    });
    try {
      await this.mongoClient.connect();
    } catch (err) {
      if (!(err instanceof MongoServerSelectionError)) throw err;
      if (this.mongoRequired) throw err;

      console.warn(
        `[store] MongoDB unavailable at ${this.mongoUri}; using local JSON persistence.`,
      );
      await this.mongoClient.close();
      this.mongoClient = null;
      await this.persistNow();
      return;
    }
    this.mongoCollection = this.mongoClient
      .db(this.mongoDb)
      .collection<MongoStateDocument>(this.mongoCollectionName);

    const persisted = await this.mongoCollection.findOne({ _id: 'krikbuzz-state' });
    if (persisted?.state?.version === 1 && persisted.state.matchStates?.[MATCH_ID_DEMO]) {
      this.data = persisted.state;
      return;
    }

    await this.persistNow();
  }

  private loadOrInitialize(seedBalls: number): PersistedData {
    if (this.persistPath && fs.existsSync(this.persistPath)) {
      try {
        const raw = fs.readFileSync(this.persistPath, 'utf8');
        const parsed = JSON.parse(raw) as PersistedData;
        if (parsed && parsed.version === 1 && parsed.matchStates?.[MATCH_ID_DEMO]) {
          return parsed;
        }
      } catch (err) {
        console.warn('[store] Failed to load persisted state, initializing fresh:', err);
      }
    }

    const script = getScriptForCycle(1);
    const initialState = createInitialMatchState(
      MATCH_ID_DEMO,
      1,
      script.index,
      script.batFirstTeamId,
      false,
    );

    const fresh: PersistedData = {
      version: 1,
      users: [],
      matchSeq: { [MATCH_ID_DEMO]: 0 },
      matchStates: { [MATCH_ID_DEMO]: initialState },
      inningsDeliveryCount: { [MATCH_ID_DEMO]: 0 },
      balls: { [MATCH_ID_DEMO]: [] },
      predictions: [],
      chat: { [MATCH_ID_DEMO]: [] },
      commentaryCache: {},
      summaries: [],
      adminClaimed: false,
    };

    this.data = fresh;

    // Warm-seed a realistic chunk of balls so the demo match opens mid-flow with a real scorecard and over chart
    for (let i = 0; i < seedBalls; i++) {
      this.commitNextScriptedBallInternal(MATCH_ID_DEMO, new Date(Date.now() - (seedBalls - i) * 2500).toISOString());
    }

    this.persistNow();
    return this.data;
  }

  private schedulePersist() {
    if (!this.persistPath && !this.mongoCollection) return;
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistNow().catch((err) => {
        console.error('[store] Persist error:', err);
      });
    }, 400);
  }

  public async persistNow(): Promise<void> {
    if (this.mongoCollection) {
      await this.mongoCollection.replaceOne(
        { _id: 'krikbuzz-state' },
        {
          state: this.data,
          updatedAt: new Date().toISOString(),
        },
        { upsert: true },
      );
      return;
    }
    if (!this.persistPath) return;
    try {
      fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
      const tmp = `${this.persistPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data), 'utf8');
      fs.renameSync(tmp, this.persistPath);
    } catch (err) {
      console.error('[store] Persist error:', err);
      throw err;
    }
  }

  public async close(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    await this.persistNow();
    await this.mongoClient?.close();
    this.mongoClient = null;
    this.mongoCollection = null;
  }

  // Advisory single-flight lease for the simulator (prevents duplicate simulators)
  public async acquireSimulatorLease(instanceId: string, ttlMs = 15000): Promise<boolean> {
    if (this.simulatorLease) {
      const acquired = await this.simulatorLease.acquire(instanceId, ttlMs);
      if (acquired) return true;
      return this.simulatorLease.renew(instanceId, ttlMs);
    }
    const now = Date.now();
    if (!this.leaseOwner || this.leaseOwner === instanceId || now > this.leaseExpiresAt) {
      this.leaseOwner = instanceId;
      this.leaseExpiresAt = now + ttlMs;
      return true;
    }
    return false;
  }

  public async releaseSimulatorLease(instanceId: string): Promise<void> {
    if (this.simulatorLease) {
      await this.simulatorLease.release(instanceId);
      return;
    }
    if (this.leaseOwner === instanceId) {
      this.leaseOwner = null;
      this.leaseExpiresAt = 0;
    }
  }

  // Users
  public getUserByEmail(email: string): StoredUser | null {
    const normalized = email.trim().toLowerCase();
    return this.data.users.find((u) => u.email === normalized) ?? null;
  }

  public getUserById(id: string): StoredUser | null {
    return this.data.users.find((u) => u.id === id) ?? null;
  }

  public hasAdminAccount(): boolean {
    return this.data.adminClaimed || this.data.users.some((u) => u.role === 'admin');
  }

  public createUser(params: {
    email: string;
    name: string;
    passwordHash: string;
    role: Role;
  }): StoredUser {
    const normalized = params.email.trim().toLowerCase();
    if (this.getUserByEmail(normalized)) {
      throw new DuplicateError('An account with this email already exists.');
    }
    const user: StoredUser = {
      id: `usr_${crypto.randomUUID()}`,
      email: normalized,
      name: params.name.trim(),
      role: params.role,
      passwordHash: params.passwordHash,
      createdAt: new Date().toISOString(),
    };
    this.data.users.push(user);
    if (params.role === 'admin') {
      this.data.adminClaimed = true;
    }
    this.persistNow();
    return user;
  }

  public upsertAdminUser(params: { email: string; name: string; passwordHash: string }): StoredUser {
    const normalized = params.email.trim().toLowerCase();
    const existing = this.getUserByEmail(normalized);
    if (existing) {
      existing.role = 'admin';
      existing.passwordHash = params.passwordHash;
      existing.name = params.name.trim();
      this.data.adminClaimed = true;
      this.persistNow();
      return existing;
    }
    return this.createUser({ ...params, role: 'admin' });
  }

  public toPublicUser(user: StoredUser): UserPublic {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      createdAt: user.createdAt,
    };
  }

  // Matches
  public hasMatch(matchId: string): boolean {
    return Boolean(this.data.matchStates[matchId]);
  }

  public listMatchIds(): string[] {
    return Object.keys(this.data.matchStates);
  }

  public getMatchState(matchId: string): EngineMatchState {
    const s = this.data.matchStates[matchId];
    if (!s) throw new NotFoundError(`Match '${matchId}' not found.`);
    return s;
  }

  public setMatchPaused(matchId: string, paused: boolean): EngineMatchState {
    const s = this.getMatchState(matchId);
    s.paused = paused;
    this.schedulePersist();
    return s;
  }

  public getLastSeq(matchId: string): number {
    return this.data.matchSeq[matchId] ?? 0;
  }

  public getBallsSince(matchId: string, sinceSeq: number): BallRecord[] {
    if (!this.hasMatch(matchId)) throw new NotFoundError(`Match '${matchId}' not found.`);
    const balls = this.data.balls[matchId] ?? [];
    const safeSince = Number.isFinite(sinceSeq) ? Math.max(0, Math.floor(sinceSeq)) : 0;
    // Ascending order, never silently truncated
    return balls.filter((b) => b.seq > safeSince).sort((a, b) => a.seq - b.seq);
  }

  public getCycleBalls(matchId: string, cycle: number, innings?: 1 | 2): BallRecord[] {
    const balls = this.data.balls[matchId] ?? [];
    return balls.filter((b) => b.cycle === cycle && (innings === undefined || b.innings === innings));
  }

  public getScorecardsForCurrentCycle(matchId: string) {
    const state = this.getMatchState(matchId);
    const cycleBalls = this.getCycleBalls(matchId, state.cycle);
    return computeScorecards(cycleBalls, state.batFirstTeamId);
  }

  public updateBallCommentary(
    matchId: string,
    ballSeq: number,
    text: string,
    source: 'llm' | 'cache',
  ): BallRecord | null {
    const balls = this.data.balls[matchId];
    if (!balls) return null;
    const found = balls.find((b) => b.seq === ballSeq);
    if (!found) return null;
    found.commentary = text;
    found.commentarySource = source;
    this.data.commentaryCache[found.factHash] = text;
    this.schedulePersist();
    return found;
  }

  public getCachedCommentary(factHash: string): string | null {
    return this.data.commentaryCache[factHash] ?? null;
  }

  public restartMatchCycle(matchId: string): EngineMatchState {
    const prev = this.getMatchState(matchId);
    const nextCycle = prev.cycle + 1;
    const script = getScriptForCycle(nextCycle);
    const nextState = createInitialMatchState(
      matchId,
      nextCycle,
      script.index,
      script.batFirstTeamId,
      prev.paused,
    );
    this.data.matchStates[matchId] = nextState;
    this.data.inningsDeliveryCount[matchId] = 0;
    // Void any pending predictions from previous cycle
    const now = new Date().toISOString();
    for (const p of this.data.predictions) {
      if (p.matchId === matchId && p.cycle === prev.cycle && p.status === 'pending') {
        p.status = 'void';
        p.points = 0;
        p.scoredAt = now;
      }
    }
    this.persistNow();
    return nextState;
  }

  private commitNextScriptedBallInternal(
    matchId: string,
    timestampIso: string,
  ): {
    ballRecord: BallRecord;
    completedOver: { innings: 1 | 2; over: number } | null;
    inningsEnded: boolean;
    matchEnded: boolean;
    scoredPredictions: PredictionRecord[];
    voidedPredictions: PredictionRecord[];
    previousCycle: number;
    previousInnings: 1 | 2;
  } {
    let state = this.getMatchState(matchId);
    const previousCycle = state.cycle;

    // Seamless transition between innings or match cycles with NO long pause
    if (state.status === 'innings_break') {
      state = startSecondInningsState(state);
      this.data.matchStates[matchId] = state;
      this.data.inningsDeliveryCount[matchId] = 0;
    } else if (state.status === 'complete') {
      const nextCycle = state.cycle + 1;
      const script = getScriptForCycle(nextCycle);
      state = createInitialMatchState(matchId, nextCycle, script.index, script.batFirstTeamId, state.paused);
      this.data.matchStates[matchId] = state;
      this.data.inningsDeliveryCount[matchId] = 0;
    }

    const previousInnings = state.innings;
    const script = getScriptForCycle(state.cycle);
    const deliveryIdx = this.data.inningsDeliveryCount[matchId] ?? 0;
    const { bowling } = getInningsTeams(state.innings, state.batFirstTeamId);
    const fielderNames = bowling.players.map((p) => p.name);

    const delivery = pickScriptDelivery(
      script.seed,
      state.innings,
      deliveryIdx,
      state.currentOverNumber,
      state.wickets,
      fielderNames,
    );

    const nextSeq = (this.data.matchSeq[matchId] ?? 0) + 1;
    const result = applyDelivery(state, nextSeq, delivery, timestampIso);

    // Apply commentary cache if previously generated for this exact ball fact hash
    const cached = this.data.commentaryCache[result.ballRecord.factHash];
    if (cached) {
      result.ballRecord.commentary = cached;
      result.ballRecord.commentarySource = 'cache';
    }

    // Commit to store BEFORE returning for broadcast
    this.data.matchSeq[matchId] = nextSeq;
    this.data.matchStates[matchId] = result.nextState;
    this.data.inningsDeliveryCount[matchId] = deliveryIdx + 1;

    const matchBalls = this.data.balls[matchId] ?? [];
    matchBalls.push(result.ballRecord);
    if (matchBalls.length > MAX_BALLS_RETAINED_PER_MATCH) {
      matchBalls.splice(0, matchBalls.length - MAX_BALLS_RETAINED_PER_MATCH);
    }
    this.data.balls[matchId] = matchBalls;

    // Score completed over predictions & void unstarted future-over predictions on innings end
    const scoredPredictions: PredictionRecord[] = [];
    const voidedPredictions: PredictionRecord[] = [];

    if (result.completedOver) {
      const { innings, over } = result.completedOver;
      const scored = this.scoreOverPredictionsIdempotent(matchId, result.ballRecord.cycle, innings, over, timestampIso);
      scoredPredictions.push(...scored);
    }

    if (result.inningsEnded) {
      const voided = this.voidUnstartedPredictions(
        matchId,
        result.ballRecord.cycle,
        result.ballRecord.innings,
        result.ballRecord.over,
        timestampIso,
      );
      voidedPredictions.push(...voided);
    }

    this.schedulePersist();
    return {
      ballRecord: result.ballRecord,
      completedOver: result.completedOver,
      inningsEnded: result.inningsEnded,
      matchEnded: result.matchEnded,
      scoredPredictions,
      voidedPredictions,
      previousCycle,
      previousInnings,
    };
  }

  public commitNextScriptedBall(matchId: string) {
    return this.commitNextScriptedBallInternal(matchId, new Date().toISOString());
  }

  // Predictions (transactional lock check + unique constraint per user/match/cycle/innings/over)
  public createPrediction(params: {
    userId: string;
    userName: string;
    matchId: string;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }): PredictionRecord {
    const state = this.getMatchState(params.matchId);

    // Check duplicate first? Check lock first so closed overs always return 409 with clear message
    const lock = isPredictionOpen(
      state.innings,
      state.currentOverNumber,
      state.currentOverStarted,
      params.innings,
      params.over,
    );
    if (!lock.open) {
      throw new LockedError(lock.reason ?? `Picks closed for over ${params.over}.`);
    }

    const exists = this.data.predictions.some(
      (p) =>
        p.userId === params.userId &&
        p.matchId === params.matchId &&
        p.cycle === state.cycle &&
        p.innings === params.innings &&
        p.over === params.over,
    );
    if (exists) {
      throw new DuplicateError(
        `You already picked innings ${params.innings}, over ${params.over}.`,
      );
    }

    const record: PredictionRecord = {
      id: `pred_${crypto.randomUUID()}`,
      userId: params.userId,
      userName: params.userName,
      matchId: params.matchId,
      cycle: state.cycle,
      innings: params.innings,
      over: params.over,
      bucket: params.bucket,
      status: 'pending',
      actualRuns: null,
      points: null,
      createdAt: new Date().toISOString(),
      scoredAt: null,
    };
    this.data.predictions.push(record);
    this.persistNow();
    return record;
  }

  public getUserPredictions(matchId: string, userId: string, cycle?: number): PredictionRecord[] {
    const targetCycle = cycle ?? this.getMatchState(matchId).cycle;
    return this.data.predictions
      .filter((p) => p.matchId === matchId && p.userId === userId && p.cycle === targetCycle)
      .sort((a, b) => (a.innings !== b.innings ? b.innings - a.innings : b.over - a.over));
  }

  public scoreOverPredictionsIdempotent(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    over: number,
    nowIso: string,
  ): PredictionRecord[] {
    const overBalls = this.getCycleBalls(matchId, cycle, innings).filter((b) => b.over === over);
    const totalOverRuns = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
    const updated: PredictionRecord[] = [];

    for (const p of this.data.predictions) {
      if (
        p.matchId === matchId &&
        p.cycle === cycle &&
        p.innings === innings &&
        p.over === over &&
        p.status === 'pending'
      ) {
        p.status = 'scored';
        p.actualRuns = totalOverRuns;
        p.points = scorePrediction(p.bucket, totalOverRuns);
        p.scoredAt = nowIso;
        updated.push({ ...p });
      }
    }
    return updated;
  }

  public voidUnstartedPredictions(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    endedAtOver: number,
    nowIso: string,
  ): PredictionRecord[] {
    const updated: PredictionRecord[] = [];
    for (const p of this.data.predictions) {
      if (
        p.matchId === matchId &&
        p.cycle === cycle &&
        p.innings === innings &&
        p.over > endedAtOver &&
        p.status === 'pending'
      ) {
        p.status = 'void';
        p.actualRuns = null;
        p.points = 0;
        p.scoredAt = nowIso;
        updated.push({ ...p });
      }
    }
    return updated;
  }

  public getLeaderboard(matchId: string, userId?: string): {
    cycle: number;
    entries: LeaderboardEntry[];
    me: LeaderboardEntry | null;
    updatedAt: string;
  } {
    const state = this.getMatchState(matchId);
    const cyclePreds = this.data.predictions.filter(
      (p) => p.matchId === matchId && p.cycle === state.cycle,
    );

    const byUser = new Map<
      string,
      { userId: string; name: string; points: number; correctPicks: number; totalPicks: number }
    >();

    for (const p of cyclePreds) {
      let row = byUser.get(p.userId);
      if (!row) {
        row = { userId: p.userId, name: p.userName, points: 0, correctPicks: 0, totalPicks: 0 };
        byUser.set(p.userId, row);
      }
      row.totalPicks += 1;
      if (p.status === 'scored') {
        row.points += p.points ?? 0;
        if (p.points === 10) row.correctPicks += 1;
      }
    }

    const sorted = [...byUser.values()]
      .sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        if (b.correctPicks !== a.correctPicks) return b.correctPicks - a.correctPicks;
        return a.name.localeCompare(b.name);
      })
      .map((row, idx): LeaderboardEntry => ({ rank: idx + 1, ...row }));

    const top20 = sorted.slice(0, 20);
    const me = userId ? sorted.find((e) => e.userId === userId) ?? null : null;

    return {
      cycle: state.cycle,
      entries: top20,
      me,
      updatedAt: new Date().toISOString(),
    };
  }

  // Chat
  public addChatMessage(msg: ChatMessage): ChatMessage {
    if (!this.hasMatch(msg.matchId)) throw new NotFoundError(`Match '${msg.matchId}' not found.`);
    const list = this.data.chat[msg.matchId] ?? [];
    list.push(msg);
    if (list.length > MAX_CHAT_PER_MATCH) {
      list.splice(0, list.length - MAX_CHAT_PER_MATCH);
    }
    this.data.chat[msg.matchId] = list;
    this.schedulePersist();
    return msg;
  }

  public getChatMessages(matchId: string): ChatMessage[] {
    if (!this.hasMatch(matchId)) throw new NotFoundError(`Match '${matchId}' not found.`);
    return [...(this.data.chat[matchId] ?? [])];
  }

  // Innings summaries
  public saveInningsSummary(summary: InningsSummaryRecord) {
    const existingIdx = this.data.summaries.findIndex(
      (s) =>
        s.matchId === summary.matchId &&
        s.cycle === summary.cycle &&
        s.innings === summary.innings,
    );
    if (existingIdx >= 0) {
      this.data.summaries[existingIdx] = summary;
    } else {
      this.data.summaries.push(summary);
      if (this.data.summaries.length > 30) {
        this.data.summaries.splice(0, this.data.summaries.length - 30);
      }
    }
    this.schedulePersist();
  }

  public getSummariesForCycle(matchId: string, cycle: number): InningsSummaryRecord[] {
    return this.data.summaries
      .filter((s) => s.matchId === matchId && s.cycle === cycle)
      .sort((a, b) => a.innings - b.innings);
  }
}
