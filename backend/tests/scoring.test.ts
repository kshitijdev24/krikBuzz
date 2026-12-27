import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyDelivery,
  calcRunRate,
  checkGrounding,
  chooseNextBowler,
  createInitialMatchState,
  formatOvers,
  isPredictionOpen,
  scorePrediction,
} from '../shared/scoring.ts';
import { ALL_PLAYERS, MONSOON_XI, TIDAL_SURGE } from '../shared/teams.ts';
import { runLocalModerationFilter } from '../server/moderation.ts';
import { SlidingWindowRateLimiter } from '../server/pubsub.ts';

test('formatOvers and calcRunRate handle zero safely', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(1), '0.1');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(87), '14.3');
  assert.equal(calcRunRate(0, 0), 0);
  assert.equal(calcRunRate(10, 0), 0);
  assert.equal(calcRunRate(142, 87), 9.79);
});

test('wides and no-balls add runs, charge bowler, and are NOT legal balls', () => {
  const s0 = createInitialMatchState('demo', 1, 0, MONSOON_XI.id);
  const r1 = applyDelivery(
    s0,
    1,
    { batRuns: 0, extraType: 'wide', extraRuns: 1, wicket: false },
    '2026-01-01T00:00:00Z',
  );
  assert.equal(r1.ballRecord.legalBall, false);
  assert.equal(r1.nextState.legalBalls, 0);
  assert.equal(r1.nextState.runs, 1);
  assert.equal(r1.nextState.bowlerStats[s0.bowlerId].runs, 1);
  assert.equal(r1.nextState.batterStats[s0.strikerId].balls, 0);

  const r2 = applyDelivery(
    r1.nextState,
    2,
    { batRuns: 4, extraType: 'noball', extraRuns: 1, wicket: false },
    '2026-01-01T00:00:02Z',
  );
  assert.equal(r2.ballRecord.legalBall, false);
  assert.equal(r2.nextState.legalBalls, 0);
  assert.equal(r2.nextState.runs, 6);
  assert.equal(r2.nextState.bowlerStats[s0.bowlerId].runs, 6);
  assert.equal(r2.nextState.batterStats[s0.strikerId].runs, 4);
  assert.equal(r2.nextState.batterStats[s0.strikerId].balls, 1);
});

test('byes and leg byes are legal balls and NOT charged to bowler', () => {
  const s0 = createInitialMatchState('demo', 1, 0, MONSOON_XI.id);
  const r1 = applyDelivery(
    s0,
    1,
    { batRuns: 0, extraType: 'legbye', extraRuns: 1, wicket: false },
    '2026-01-01T00:00:00Z',
  );
  assert.equal(r1.ballRecord.legalBall, true);
  assert.equal(r1.nextState.legalBalls, 1);
  assert.equal(r1.nextState.runs, 1);
  assert.equal(r1.nextState.bowlerStats[s0.bowlerId].runs, 0);
  // Odd running run rotates strike
  assert.equal(r1.nextState.strikerId, s0.nonStrikerId);
});

test('run-out is NOT credited to bowler while bowled IS credited', () => {
  const s0 = createInitialMatchState('demo', 1, 0, MONSOON_XI.id);
  const r1 = applyDelivery(
    s0,
    1,
    {
      batRuns: 0,
      extraType: 'none',
      extraRuns: 0,
      wicket: true,
      wicketKind: 'runout',
      dismissedRole: 'striker',
      fielderName: 'Harsh Pillai',
    },
    '2026-01-01T00:00:00Z',
  );
  assert.equal(r1.nextState.wickets, 1);
  assert.equal(r1.nextState.bowlerStats[s0.bowlerId].wickets, 0);

  const r2 = applyDelivery(
    r1.nextState,
    2,
    {
      batRuns: 0,
      extraType: 'none',
      extraRuns: 0,
      wicket: true,
      wicketKind: 'bowled',
    },
    '2026-01-01T00:00:02Z',
  );
  assert.equal(r2.nextState.wickets, 2);
  assert.equal(r2.nextState.bowlerStats[s0.bowlerId].wickets, 1);
});

test('chooseNextBowler prevents consecutive overs and respects 4-over cap', () => {
  const s0 = createInitialMatchState('demo', 1, 0, MONSOON_XI.id);
  const firstBowler = TIDAL_SURGE.bowlerOrder[0];
  s0.bowlerStats[firstBowler].legalBalls = 24; // maxed out
  const next = chooseNextBowler(TIDAL_SURGE, s0.bowlerStats, firstBowler);
  assert.notEqual(next, firstBowler);

  const secondBowler = next;
  const third = chooseNextBowler(TIDAL_SURGE, s0.bowlerStats, secondBowler);
  assert.notEqual(third, secondBowler);
  assert.notEqual(third, firstBowler); // still maxed out
});

test('prediction locking and scoring rules', () => {
  // While over 5 is in progress, over 5 is locked and over 6 is open
  assert.equal(isPredictionOpen(1, 5, true, 1, 5).open, false);
  assert.equal(isPredictionOpen(1, 5, true, 1, 6).open, true);
  assert.equal(isPredictionOpen(1, 5, true, 1, 7).open, false);

  // During over 20 of innings 1, over 1 of innings 2 is open
  assert.equal(isPredictionOpen(1, 20, true, 2, 1).open, true);
  assert.equal(isPredictionOpen(1, 19, true, 2, 1).open, false);

  // Scoring: 10 exact, 3 adjacent, 0 far
  assert.equal(scorePrediction('0-5', 4), 10);
  assert.equal(scorePrediction('0-5', 7), 3);
  assert.equal(scorePrediction('0-5', 14), 0);
  assert.equal(scorePrediction('6-10', 6), 10);
  assert.equal(scorePrediction('6-10', 11), 3);
  assert.equal(scorePrediction('11+', 15), 10);
  assert.equal(scorePrediction('11+', 9), 3);
  assert.equal(scorePrediction('11+', 3), 0);
});

test('sliding window rate limiter enforces 5 requests per 10 seconds', () => {
  const rl = new SlidingWindowRateLimiter();
  const base = 1000;
  for (let i = 0; i < 5; i++) {
    assert.equal(rl.check('u1', 5, 10_000, base + i * 100).allowed, true);
  }
  assert.equal(rl.check('u1', 5, 10_000, base + 500).allowed, false);
  // After 10s window slides past first request, next is allowed
  assert.equal(rl.check('u1', 5, 10_000, base + 10_001).allowed, true);
});

test('local moderation blocks English, Hinglish, and Devanagari abuse', () => {
  assert.equal(runLocalModerationFilter('Great shot through the covers!').allowed, true);
  assert.equal(runLocalModerationFilter('You are a fucking idiot').allowed, false);
  assert.equal(runLocalModerationFilter('Arre bhenchod kya bowling hai').allowed, false);
  assert.equal(runLocalModerationFilter('तुम बहुत बड़े चूतिया हो').allowed, false);
});

test('AI grounding check rejects invented numbers and unmentioned players', () => {
  const knownNames = ALL_PLAYERS.map((p) => p.name);
  const ok = checkGrounding(
    'Arjun Nair punches Yashwant Reddy through cover for 4 runs.',
    new Set([4, 1, 2]),
    ['Arjun Nair', 'Yashwant Reddy'],
    knownNames,
  );
  assert.equal(ok.ok, true);

  const badNum = checkGrounding(
    'Arjun Nair hits 4 runs to reach his 200!',
    new Set([4, 1, 2]),
    ['Arjun Nair', 'Yashwant Reddy'],
    knownNames,
  );
  assert.equal(badNum.ok, false);

  const badName = checkGrounding(
    'Dev Malhotra celebrates as Arjun Nair hits 4.',
    new Set([4]),
    ['Arjun Nair', 'Yashwant Reddy'],
    knownNames,
  );
  assert.equal(badName.ok, false);
});
