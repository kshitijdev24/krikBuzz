import crypto from 'node:crypto';
import type { BallRecord, InningsSummaryRecord } from '../shared/schemas.ts';
import {
  calcRunRate,
  checkGrounding,
  toStateSnapshot,
} from '../shared/scoring.ts';
import { ALL_PLAYERS, MATCH_ID_DEMO } from '../shared/teams.ts';
import type { InningsSummaryFacts, LlmProvider } from './llm.ts';
import type { KrikbuzzStore } from './storage.ts';
import type { MatchWsHub } from './ws.ts';

const TICK_INTERVAL_MS = 2500; // One delivery every 2.5 seconds (requirement: <= 3s), no longer pauses
const KNOWN_PLAYER_NAMES = ALL_PLAYERS.map((p) => p.name);

export class MatchSimulator {
  private readonly instanceId = `sim_${crypto.randomUUID()}`;
  private timer: ReturnType<typeof setInterval> | null = null;
  private isTicking = false;
  private starting = false;

  constructor(
    private readonly store: KrikbuzzStore,
    private readonly hub: MatchWsHub,
    private readonly llm: LlmProvider,
    private readonly matchId = MATCH_ID_DEMO,
  ) {}

  public start() {
    if (this.timer || this.starting) return;
    this.starting = true;
    void this.startAsync();
  }

  private async startAsync() {
    try {
      if (!(await this.store.acquireSimulatorLease(this.instanceId))) {
        console.log(`[sim] Lease held by another instance; skipping simulator start`);
        return;
      }

      this.timer = setInterval(() => {
        void this.store.acquireSimulatorLease(this.instanceId).then(() => {
          const state = this.store.getMatchState(this.matchId);
          if (!state.paused) void this.step();
        });
      }, TICK_INTERVAL_MS);

      console.log(`[sim] Live T20 simulator running for '${this.matchId}' every ${TICK_INTERVAL_MS}ms`);
    } finally {
      this.starting = false;
    }
  }

  public async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    await this.store.releaseSimulatorLease(this.instanceId);
  }

  public async pause() {
    const state = this.store.setMatchPaused(this.matchId, true);
    await this.hub.broadcast(this.matchId, {
      type: 'match_status',
      matchId: this.matchId,
      paused: true,
      cycle: state.cycle,
      innings: state.innings,
      status: state.status,
    });
    return toStateSnapshot(state);
  }

  public async resume() {
    const state = this.store.setMatchPaused(this.matchId, false);
    await this.hub.broadcast(this.matchId, {
      type: 'match_status',
      matchId: this.matchId,
      paused: false,
      cycle: state.cycle,
      innings: state.innings,
      status: state.status,
    });
    return toStateSnapshot(state);
  }

  public async restart() {
    const state = this.store.restartMatchCycle(this.matchId);
    await this.hub.broadcast(this.matchId, {
      type: 'match_status',
      matchId: this.matchId,
      paused: state.paused,
      cycle: state.cycle,
      innings: state.innings,
      status: state.status,
    });
    // Push leaderboard reset for new cycle
    const lb = this.store.getLeaderboard(this.matchId);
    await this.hub.broadcast(this.matchId, {
      type: 'leaderboard',
      matchId: this.matchId,
      cycle: lb.cycle,
      entries: lb.entries,
      updatedAt: lb.updatedAt,
    });
    return toStateSnapshot(state);
  }

  public async step(): Promise<BallRecord | null> {
    if (this.isTicking) return null;
    this.isTicking = true;

    try {
      // Commit to durable storage FIRST before publishing over WebSocket
      const result = this.store.commitNextScriptedBall(this.matchId);
      const { ballRecord, scoredPredictions, voidedPredictions, inningsEnded } = result;

      // Immediately broadcast the ball (only ball messages use type: "ball")
      await this.hub.broadcast(this.matchId, {
        type: 'ball',
        ...ballRecord,
      });

      // Push leaderboard updates if any predictions were scored or voided
      if (scoredPredictions.length > 0 || voidedPredictions.length > 0) {
        const lb = this.store.getLeaderboard(this.matchId);
        await this.hub.broadcast(this.matchId, {
          type: 'leaderboard',
          matchId: this.matchId,
          cycle: lb.cycle,
          entries: lb.entries,
          updatedAt: lb.updatedAt,
        });
      }

      // Async commentary upgrade — NEVER blocks delivery broadcast
      if (ballRecord.commentarySource === 'template') {
        void this.enhanceCommentaryAsync(ballRecord);
      }

      // Async innings summary when an innings finishes
      if (inningsEnded) {
        void this.generateSummaryAsync(ballRecord.cycle, ballRecord.innings);
      }

      return ballRecord;
    } finally {
      this.isTicking = false;
    }
  }

  private async enhanceCommentaryAsync(ball: BallRecord) {
    // Check hash cache again in case an earlier ball resolved it
    const cached = this.store.getCachedCommentary(ball.factHash);
    if (cached) {
      this.store.updateBallCommentary(ball.matchId, ball.seq, cached, 'cache');
      await this.hub.broadcast(ball.matchId, {
        type: 'commentary',
        matchId: ball.matchId,
        ballSeq: ball.seq,
        text: cached,
        source: 'cache',
      });
      return;
    }

    if (!this.llm.isLive && this.llm.name !== 'fake') return;

    const candidate = await this.llm.generateCommentary(ball);
    if (!candidate) return;

    const allowedNumbers = new Set<number>([
      ball.over,
      ball.ballInOver,
      ball.batRuns,
      ball.extraRuns,
      ball.totalRuns,
      Number(ball.displayOver),
    ]);
    const allowedNames = [ball.batterName, ball.bowlerName];
    if (ball.fielderName) allowedNames.push(ball.fielderName);
    if (ball.dismissedBatterName) allowedNames.push(ball.dismissedBatterName);

    const check = checkGrounding(candidate, allowedNumbers, allowedNames, KNOWN_PLAYER_NAMES);
    if (!check.ok) {
      console.warn(`[commentary] Rejected ungrounded line for seq ${ball.seq}: ${check.reason}`);
      return;
    }

    this.store.updateBallCommentary(ball.matchId, ball.seq, candidate, 'llm');
    await this.hub.broadcast(ball.matchId, {
      type: 'commentary',
      matchId: ball.matchId,
      ballSeq: ball.seq,
      text: candidate,
      source: 'llm',
    });
  }

  private async generateSummaryAsync(cycle: number, innings: 1 | 2) {
    const scorecards = this.store.getScorecardsForCurrentCycle(this.matchId);
    const card = scorecards.find((sc) => sc.innings === innings);
    if (!card) return;

    const state = this.store.getMatchState(this.matchId);
    const topBatter = [...card.batting].sort((a, b) => b.runs - a.runs)[0] ?? null;
    const bestBowler =
      [...card.bowling].sort((a, b) =>
        b.wickets !== a.wickets ? b.wickets - a.wickets : a.runs - b.runs,
      )[0] ?? null;
    const inBalls = this.store.getCycleBalls(this.matchId, cycle, innings);
    const fours = inBalls.filter((b) => b.batRuns === 4).length;
    const sixes = inBalls.filter((b) => b.batRuns === 6).length;
    const bigOver = [...card.overSummaries].sort((a, b) => b.runs - a.runs)[0] ?? null;

    // 3 highlights chosen deterministically by the server from stored data
    const highlights: string[] = [];
    if (topBatter) {
      highlights.push(`${topBatter.name} top-scored with ${topBatter.runs} off ${topBatter.balls} balls`);
    }
    if (bestBowler) {
      highlights.push(`${bestBowler.name} returned ${bestBowler.wickets}/${bestBowler.runs} in ${bestBowler.overs} overs`);
    }
    if (bigOver) {
      highlights.push(`Biggest over: ${bigOver.runs} runs in over ${bigOver.over}`);
    } else {
      highlights.push(`Boundaries: ${fours} fours and ${sixes} sixes`);
    }

    const facts: InningsSummaryFacts = {
      teamName: card.teamName,
      teamCode: card.teamCode,
      innings,
      runs: card.runs,
      wickets: card.wickets,
      overs: card.overs,
      runRate: calcRunRate(card.runs, card.legalBalls),
      target: innings === 2 ? state.target : null,
      topScorer: topBatter ? { name: topBatter.name, runs: topBatter.runs, balls: topBatter.balls } : null,
      bestBowler: bestBowler
        ? { name: bestBowler.name, wickets: bestBowler.wickets, runs: bestBowler.runs, overs: bestBowler.overs }
        : null,
      fours,
      sixes,
      extras: card.extras.total,
    };

    const templateText = `${card.teamName} finished innings ${innings} on ${card.runs}/${card.wickets} in ${card.overs} overs (RR ${facts.runRate.toFixed(2)}), hitting ${fours} fours and ${sixes} sixes.`;

    let text = templateText;
    let generatedBy: 'template' | 'llm' = 'template';

    if (this.llm.isLive || this.llm.name === 'fake') {
      const candidate = await this.llm.generateInningsSummary(facts, highlights);
      if (candidate) {
        const allowedNums = new Set<number>([
          innings,
          card.runs,
          card.wickets,
          Number(card.overs),
          facts.runRate,
          fours,
          sixes,
          card.extras.total,
        ]);
        if (facts.target !== null) allowedNums.add(facts.target);
        const allowedNames = [card.teamName, card.teamCode];
        if (topBatter) {
          allowedNames.push(topBatter.name);
          allowedNums.add(topBatter.runs);
          allowedNums.add(topBatter.balls);
        }
        if (bestBowler) {
          allowedNames.push(bestBowler.name);
          allowedNums.add(bestBowler.wickets);
          allowedNums.add(bestBowler.runs);
          allowedNums.add(Number(bestBowler.overs));
        }
        if (bigOver) {
          allowedNums.add(bigOver.runs);
          allowedNums.add(bigOver.over);
        }

        const check = checkGrounding(candidate, allowedNums, allowedNames, KNOWN_PLAYER_NAMES);
        if (check.ok) {
          text = candidate;
          generatedBy = 'llm';
        }
      }
    }

    const summary: InningsSummaryRecord = {
      matchId: this.matchId,
      cycle,
      innings,
      teamCode: card.teamCode,
      text,
      highlights: highlights.slice(0, 3),
      generatedBy,
      createdAt: new Date().toISOString(),
    };

    this.store.saveInningsSummary(summary);
    await this.hub.broadcast(this.matchId, {
      type: 'summary',
      ...summary,
    });
  }
}
