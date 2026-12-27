import type {
  BallRecord,
  BattingRow,
  BowlingRow,
  ExtraType,
  FallOfWicket,
  InningsScorecard,
  MatchStateSnapshot,
  OverSummary,
  PredictionBucket,
  Team,
  WicketKind,
} from './schemas.ts';
import { getInningsTeams } from './teams.ts';

export const MAX_OVERS = 20;
export const MAX_LEGAL_BALLS = MAX_OVERS * 6;
export const MAX_BOWLER_LEGAL_BALLS = 24;
export const MAX_WICKETS = 10;

export interface DeliveryInput {
  batRuns: number;
  extraType: ExtraType;
  extraRuns: number; // total extra runs added for wide/noball/bye/legbye (wide/noball minimum 1)
  wicket: boolean;
  wicketKind?: WicketKind;
  dismissedRole?: 'striker' | 'nonStriker';
  fielderName?: string;
}

export interface InternalBatterStats {
  id: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  dismissal: string;
  batted: boolean;
}

export interface InternalBowlerStats {
  id: string;
  name: string;
  legalBalls: number;
  runs: number;
  wickets: number;
  wides: number;
  noBalls: number;
  overRunsBuffer: number;
  maidens: number;
}

export interface EngineMatchState {
  matchId: string;
  cycle: number;
  scriptIndex: number;
  batFirstTeamId: string;
  innings: 1 | 2;
  status: 'live' | 'innings_break' | 'complete';
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  strikerId: string;
  nonStrikerId: string;
  nextBatterIdx: number;
  bowlerId: string;
  lastBowlerId: string | null;
  currentOverTokens: string[];
  currentOverNumber: number;
  currentOverStarted: boolean;
  batterStats: Record<string, InternalBatterStats>;
  bowlerStats: Record<string, InternalBowlerStats>;
  firstInningsSummary: MatchStateSnapshot['firstInningsSummary'];
  resultText: string | null;
  paused: boolean;
}

export function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  const completed = Math.floor(safe / 6);
  const rem = safe % 6;
  return `${completed}.${rem}`;
}

export function calcRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function calcStrikeRate(runs: number, balls: number): number {
  if (balls <= 0) return 0;
  return Number(((runs * 100) / balls).toFixed(1));
}

export function calcEconomy(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function calcRequiredRate(target: number | null, runs: number, legalBalls: number): number | null {
  if (target === null) return null;
  const runsNeeded = target - runs;
  if (runsNeeded <= 0) return 0;
  const remaining = MAX_LEGAL_BALLS - legalBalls;
  if (remaining <= 0) return null;
  return Number(((runsNeeded * 6) / remaining).toFixed(2));
}

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

const BUCKET_INDEX: Record<PredictionBucket, number> = {
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
};

export function scorePrediction(predicted: PredictionBucket, actualRuns: number): 10 | 3 | 0 {
  const actualBucket = getBucketForRuns(actualRuns);
  if (predicted === actualBucket) return 10;
  if (Math.abs(BUCKET_INDEX[predicted] - BUCKET_INDEX[actualBucket]) === 1) return 3;
  return 0;
}

/**
 * Checks whether a prediction slot (targetInnings, targetOver) is currently open.
 * Rule:
 * - While over N (1-based) is being bowled, fans predict over N+1.
 * - It locks the moment the first delivery (legal or not) of that over is created.
 * - During the last over (20) of innings 1, fans can predict over 1 of innings 2.
 */
export function isPredictionOpen(
  currentInnings: 1 | 2,
  currentOverNumber: number,
  currentOverStarted: boolean,
  targetInnings: 1 | 2,
  targetOver: number,
): { open: boolean; reason?: string } {
  if (targetOver < 1 || targetOver > MAX_OVERS) {
    return { open: false, reason: 'Over must be between 1 and 20.' };
  }

  if (targetInnings < currentInnings) {
    return { open: false, reason: `Innings ${targetInnings} is already finished.` };
  }

  if (targetInnings === currentInnings) {
    if (targetOver < currentOverNumber) {
      return { open: false, reason: `Over ${targetOver} has already ended.` };
    }
    if (targetOver === currentOverNumber) {
      if (currentOverStarted) {
        return { open: false, reason: `Picks closed for over ${targetOver}.` };
      }
      return { open: true };
    }
    if (targetOver === currentOverNumber + 1) {
      return { open: true };
    }
    return {
      open: false,
      reason: `You can only predict over ${Math.min(MAX_OVERS, currentOverNumber + 1)} right now.`,
    };
  }

  // targetInnings === 2 while currentInnings === 1
  if (currentInnings === 1 && currentOverNumber === MAX_OVERS && targetOver === 1) {
    return { open: true };
  }

  return { open: false, reason: 'Innings 2 predictions open during over 20 of innings 1.' };
}

export function getPredictableTarget(state: {
  innings: 1 | 2;
  currentOverNumber: number;
  currentOverStarted: boolean;
  status: 'live' | 'innings_break' | 'complete';
}): { innings: 1 | 2; over: number } | null {
  if (state.status === 'complete') return null;
  if (!state.currentOverStarted && state.currentOverNumber <= MAX_OVERS) {
    return { innings: state.innings, over: state.currentOverNumber };
  }
  if (state.currentOverNumber < MAX_OVERS) {
    return { innings: state.innings, over: state.currentOverNumber + 1 };
  }
  if (state.innings === 1 && state.currentOverNumber === MAX_OVERS) {
    return { innings: 2, over: 1 };
  }
  return null;
}

export function isLegalDelivery(extraType: ExtraType): boolean {
  return extraType !== 'wide' && extraType !== 'noball';
}

export function isWicketCreditedToBowler(kind?: WicketKind): boolean {
  if (!kind) return false;
  return kind !== 'runout';
}

export function chooseNextBowler(
  bowlingTeam: Team,
  bowlerStats: Record<string, InternalBowlerStats>,
  lastBowlerId: string | null,
): string {
  const order = bowlingTeam.bowlerOrder;
  // Prefer someone who did not bowl the last over and has < 24 legal balls, fewest overs first
  const candidates = order
    .filter((id) => id !== lastBowlerId && (bowlerStats[id]?.legalBalls ?? 0) < MAX_BOWLER_LEGAL_BALLS)
    .sort((a, b) => (bowlerStats[a]?.legalBalls ?? 0) - (bowlerStats[b]?.legalBalls ?? 0));

  if (candidates.length > 0) return candidates[0];

  // Fallback (shouldn't happen in T20 with 6 bowlers)
  const anyEligible = order.find((id) => id !== lastBowlerId);
  return anyEligible ?? order[0];
}

function initTeamStats(batting: Team, bowling: Team) {
  const batterStats: Record<string, InternalBatterStats> = {};
  batting.players.forEach((p, idx) => {
    batterStats[p.id] = {
      id: p.id,
      name: p.name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      isOut: false,
      dismissal: 'not out',
      batted: idx < 2,
    };
  });

  const bowlerStats: Record<string, InternalBowlerStats> = {};
  bowling.players.forEach((p) => {
    bowlerStats[p.id] = {
      id: p.id,
      name: p.name,
      legalBalls: 0,
      runs: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
      overRunsBuffer: 0,
      maidens: 0,
    };
  });

  return { batterStats, bowlerStats };
}

export function createInitialMatchState(
  matchId: string,
  cycle: number,
  scriptIndex: number,
  batFirstTeamId: string,
  paused = false,
): EngineMatchState {
  const { batting, bowling } = getInningsTeams(1, batFirstTeamId);
  const { batterStats, bowlerStats } = initTeamStats(batting, bowling);
  return {
    matchId,
    cycle,
    scriptIndex,
    batFirstTeamId,
    innings: 1,
    status: 'live',
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    target: null,
    strikerId: batting.players[0].id,
    nonStrikerId: batting.players[1].id,
    nextBatterIdx: 2,
    bowlerId: bowling.bowlerOrder[0],
    lastBowlerId: null,
    currentOverTokens: [],
    currentOverNumber: 1,
    currentOverStarted: false,
    batterStats,
    bowlerStats,
    firstInningsSummary: null,
    resultText: null,
    paused,
  };
}

export function startSecondInningsState(prev: EngineMatchState): EngineMatchState {
  const { batting, bowling } = getInningsTeams(2, prev.batFirstTeamId);
  const { batterStats, bowlerStats } = initTeamStats(batting, bowling);
  const firstInningsTeams = getInningsTeams(1, prev.batFirstTeamId);
  return {
    ...prev,
    innings: 2,
    status: 'live',
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    target: prev.runs + 1,
    strikerId: batting.players[0].id,
    nonStrikerId: batting.players[1].id,
    nextBatterIdx: 2,
    bowlerId: bowling.bowlerOrder[0],
    lastBowlerId: null,
    currentOverTokens: [],
    currentOverNumber: 1,
    currentOverStarted: false,
    batterStats,
    bowlerStats,
    firstInningsSummary: {
      teamCode: firstInningsTeams.batting.code,
      teamName: firstInningsTeams.batting.name,
      runs: prev.runs,
      wickets: prev.wickets,
      overs: formatOvers(prev.legalBalls),
    },
    resultText: null,
  };
}

export function toStateSnapshot(state: EngineMatchState): MatchStateSnapshot {
  const { batting, bowling } = getInningsTeams(state.innings, state.batFirstTeamId);
  const striker = state.batterStats[state.strikerId] ?? {
    id: state.strikerId,
    name: batting.players[0].name,
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
  };
  const nonStriker = state.batterStats[state.nonStrikerId] ?? {
    id: state.nonStrikerId,
    name: batting.players[1].name,
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
  };
  const bowler = state.bowlerStats[state.bowlerId] ?? {
    id: state.bowlerId,
    name: bowling.players[bowling.players.length - 1].name,
    legalBalls: 0,
    runs: 0,
    wickets: 0,
  };

  return {
    matchId: state.matchId,
    cycle: state.cycle,
    innings: state.innings,
    status: state.status,
    battingTeamCode: batting.code,
    battingTeamName: batting.name,
    bowlingTeamCode: bowling.code,
    bowlingTeamName: bowling.name,
    runs: state.runs,
    wickets: state.wickets,
    legalBalls: state.legalBalls,
    overs: formatOvers(state.legalBalls),
    runRate: calcRunRate(state.runs, state.legalBalls),
    target: state.target,
    requiredRate: calcRequiredRate(state.target, state.runs, state.legalBalls),
    ballsRemaining: Math.max(0, MAX_LEGAL_BALLS - state.legalBalls),
    runsNeeded: state.target !== null ? Math.max(0, state.target - state.runs) : null,
    striker: {
      id: striker.id,
      name: striker.name,
      runs: striker.runs,
      balls: striker.balls,
      fours: striker.fours,
      sixes: striker.sixes,
      strikeRate: calcStrikeRate(striker.runs, striker.balls),
    },
    nonStriker: {
      id: nonStriker.id,
      name: nonStriker.name,
      runs: nonStriker.runs,
      balls: nonStriker.balls,
      fours: nonStriker.fours,
      sixes: nonStriker.sixes,
      strikeRate: calcStrikeRate(nonStriker.runs, nonStriker.balls),
    },
    bowler: {
      id: bowler.id,
      name: bowler.name,
      overs: formatOvers(bowler.legalBalls),
      legalBalls: bowler.legalBalls,
      runs: bowler.runs,
      wickets: bowler.wickets,
      economy: calcEconomy(bowler.runs, bowler.legalBalls),
    },
    currentOverBalls: [...state.currentOverTokens],
    currentOverNumber: state.currentOverNumber,
    currentOverStarted: state.currentOverStarted,
    firstInningsSummary: state.firstInningsSummary,
    resultText: state.resultText,
    paused: state.paused,
  };
}

export function formatBallToken(input: DeliveryInput): string {
  if (input.wicket) {
    if (input.extraType === 'wide') return 'W+wd';
    if (input.extraType === 'noball') return 'W+nb';
    return 'W';
  }
  if (input.extraType === 'wide') return input.extraRuns > 1 ? `${input.extraRuns}wd` : 'wd';
  if (input.extraType === 'noball') {
    const total = input.batRuns + input.extraRuns;
    return total > 1 ? `${total}nb` : 'nb';
  }
  if (input.extraType === 'bye') return `${input.extraRuns}b`;
  if (input.extraType === 'legbye') return `${input.extraRuns}lb`;
  return String(input.batRuns);
}

export function formatDismissalText(
  kind: WicketKind,
  bowlerName: string,
  fielderName?: string,
): string {
  const bShort = bowlerName.split(' ').pop() ?? bowlerName;
  const fShort = fielderName ? fielderName.split(' ').pop() ?? fielderName : 'Sub';
  switch (kind) {
    case 'bowled':
      return `b ${bShort}`;
    case 'lbw':
      return `lbw b ${bShort}`;
    case 'caught':
      return `c ${fShort} b ${bShort}`;
    case 'stumped':
      return `st ${fShort} b ${bShort}`;
    case 'runout':
      return `run out (${fShort})`;
  }
}

export function buildBallFactHash(ball: {
  innings: number;
  over: number;
  ballInOver: number;
  batterName: string;
  bowlerName: string;
  batRuns: number;
  extraType: ExtraType;
  extraRuns: number;
  wicket: boolean;
  wicketKind?: WicketKind;
}): string {
  const key = [
    ball.innings,
    ball.over,
    ball.ballInOver,
    ball.batterName,
    ball.bowlerName,
    ball.batRuns,
    ball.extraType,
    ball.extraRuns,
    ball.wicket ? ball.wicketKind ?? 'wicket' : 'ok',
  ].join('|');
  // FNV-1a 32-bit deterministic hash (works identically in browser & server)
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function buildTemplateCommentary(ball: {
  batterName: string;
  bowlerName: string;
  batRuns: number;
  extraType: ExtraType;
  extraRuns: number;
  totalRuns: number;
  wicket: boolean;
  wicketKind?: WicketKind;
  fielderName?: string;
}): string {
  const batter = ball.batterName.split(' ')[0];
  const bowler = ball.bowlerName.split(' ').pop() ?? ball.bowlerName;

  if (ball.wicket) {
    if (ball.wicketKind === 'bowled') return `OUT. ${bowler} crashes through ${batter}'s gate and rattles the timber.`;
    if (ball.wicketKind === 'lbw') return `OUT. ${bowler} pins ${batter} in front; finger goes up right away.`;
    if (ball.wicketKind === 'caught') {
      return `OUT. ${batter} miscues ${bowler} and ${ball.fielderName ?? 'the fielder'} holds the catch cleanly.`;
    }
    if (ball.wicketKind === 'stumped') return `OUT. ${batter} beaten in flight by ${bowler}; sharp glovework completes the stumping.`;
    return `OUT. Direct hit from ${ball.fielderName ?? 'the ring'} catches ${batter} short of the crease.`;
  }

  if (ball.extraType === 'wide') {
    return ball.extraRuns > 1
      ? `${ball.extraRuns} wides. ${bowler} strays down leg and they scramble extra runs.`
      : `Wide ball. ${bowler} pushes it outside the tramline, extra run added.`;
  }

  if (ball.extraType === 'noball') {
    return ball.batRuns > 0
      ? `No-ball! ${batter} punishes ${bowler} for ${ball.batRuns} off the bat, ${ball.totalRuns} total.`
      : `No-ball. ${bowler} oversteps the front crease, extra run to the side.`;
  }

  if (ball.extraType === 'bye') return `${ball.extraRuns} bye${ball.extraRuns > 1 ? 's' : ''}. Beats the keeper and they cross quickly.`;
  if (ball.extraType === 'legbye') return `${ball.extraRuns} leg bye${ball.extraRuns > 1 ? 's' : ''}. Deflects off the pad into open space.`;

  if (ball.batRuns === 6) return `SIX. ${batter} launches ${bowler} high over the rope without a second thought.`;
  if (ball.batRuns === 4) return `FOUR. ${batter} threads ${bowler} cleanly through the gap to the fence.`;
  if (ball.batRuns === 3) return `Three runs. ${batter} places ${bowler} into the deep pocket and sprints hard.`;
  if (ball.batRuns === 2) return `Two runs. ${batter} works ${bowler} past square and turns sharply for the second.`;
  if (ball.batRuns === 1) return `One run. ${batter} taps ${bowler} into the gap and rotates strike.`;
  return `Dot ball. ${bowler} holds a tight line and ${batter} defends solidly.`;
}

export interface ApplyDeliveryResult {
  nextState: EngineMatchState;
  ballRecord: BallRecord;
  completedOver: { innings: 1 | 2; over: number } | null;
  inningsEnded: boolean;
  matchEnded: boolean;
}

export function applyDelivery(
  current: EngineMatchState,
  seq: number,
  input: DeliveryInput,
  timestampIso: string,
): ApplyDeliveryResult {
  const { batting, bowling } = getInningsTeams(current.innings, current.batFirstTeamId);

  // Clone mutable stats maps cleanly so applyDelivery stays pure
  const batterStats: Record<string, InternalBatterStats> = {};
  for (const [k, v] of Object.entries(current.batterStats)) batterStats[k] = { ...v };
  const bowlerStats: Record<string, InternalBowlerStats> = {};
  for (const [k, v] of Object.entries(current.bowlerStats)) bowlerStats[k] = { ...v };

  const legal = isLegalDelivery(input.extraType);
  const batRuns = input.extraType === 'wide' || input.extraType === 'bye' || input.extraType === 'legbye' ? 0 : Math.max(0, input.batRuns);
  const extraRuns =
    input.extraType === 'none'
      ? 0
      : input.extraType === 'wide' || input.extraType === 'noball'
        ? Math.max(1, input.extraRuns)
        : Math.max(1, input.extraRuns);
  const totalRuns = batRuns + extraRuns;

  const overNumber = current.currentOverNumber; // 1-based over currently being bowled
  const newLegalBalls = current.legalBalls + (legal ? 1 : 0);
  const ballInOver = legal ? ((newLegalBalls - 1) % 6) + 1 : (current.legalBalls % 6) + 1;
  const displayOver = `${Math.floor((overNumber - 1))}.${legal ? ballInOver : Math.min(6, (current.legalBalls % 6))}`;

  const striker = batterStats[current.strikerId];
  const bowler = bowlerStats[current.bowlerId];

  // Update batter stats
  // Wide is not a ball faced by the batter; no-ball, bye, legbye, and normal deliveries count as a ball faced
  if (input.extraType !== 'wide') {
    striker.balls += 1;
  }
  striker.runs += batRuns;
  if (batRuns === 4) striker.fours += 1;
  if (batRuns === 6) striker.sixes += 1;

  // Update bowler stats
  if (legal) bowler.legalBalls += 1;
  if (input.extraType === 'wide') {
    bowler.wides += extraRuns;
    bowler.runs += extraRuns;
    bowler.overRunsBuffer += extraRuns;
  } else if (input.extraType === 'noball') {
    bowler.noBalls += extraRuns;
    bowler.runs += batRuns + extraRuns;
    bowler.overRunsBuffer += batRuns + extraRuns;
  } else if (input.extraType === 'bye' || input.extraType === 'legbye') {
    // Byes and leg byes are legal balls and NOT charged to the bowler
  } else {
    bowler.runs += batRuns;
    bowler.overRunsBuffer += batRuns;
  }

  let nextRuns = current.runs + totalRuns;
  let nextWickets = current.wickets;
  let nextStrikerId = current.strikerId;
  let nextNonStrikerId = current.nonStrikerId;
  let nextBatterIdx = current.nextBatterIdx;

  // Determine wicket outcome
  let dismissedBatterId: string | undefined;
  let dismissedBatterName: string | undefined;
  if (input.wicket && input.wicketKind) {
    nextWickets += 1;
    const isNonStrikerOut = input.wicketKind === 'runout' && input.dismissedRole === 'nonStriker';
    dismissedBatterId = isNonStrikerOut ? nextNonStrikerId : nextStrikerId;
    const dismissed = batterStats[dismissedBatterId];
    dismissedBatterName = dismissed.name;
    dismissed.isOut = true;
    dismissed.dismissal = formatDismissalText(input.wicketKind, bowler.name, input.fielderName);

    // Run-outs are NOT credited to the bowler
    if (isWicketCreditedToBowler(input.wicketKind)) {
      bowler.wickets += 1;
    }

    // Bring in next batter if innings isn't all out
    if (nextWickets < MAX_WICKETS && nextBatterIdx < batting.players.length) {
      const incoming = batting.players[nextBatterIdx];
      nextBatterIdx += 1;
      batterStats[incoming.id].batted = true;
      if (isNonStrikerOut) {
        nextNonStrikerId = incoming.id;
      } else {
        nextStrikerId = incoming.id;
      }
    }
  }

  // Strike rotation for odd running runs (excludes extra boundary penalty on wide/noball)
  const runningRuns =
    input.extraType === 'wide'
      ? extraRuns - 1
      : input.extraType === 'noball'
        ? batRuns + (extraRuns - 1)
        : input.extraType === 'bye' || input.extraType === 'legbye'
          ? extraRuns
          : batRuns;

  if (runningRuns % 2 === 1) {
    const tmp = nextStrikerId;
    nextStrikerId = nextNonStrikerId;
    nextNonStrikerId = tmp;
  }

  const token = formatBallToken({ ...input, batRuns, extraRuns });
  const updatedOverTokens = [...current.currentOverTokens, token];

  // Check innings end conditions
  const targetReached = current.target !== null && nextRuns >= current.target;
  const allOut = nextWickets >= MAX_WICKETS;
  const oversComplete = newLegalBalls >= MAX_LEGAL_BALLS;
  const inningsEnded = targetReached || allOut || oversComplete;

  const overEnded = legal && newLegalBalls % 6 === 0;
  let completedOver: { innings: 1 | 2; over: number } | null = null;

  let nextBowlerId = current.bowlerId;
  let nextLastBowlerId = current.lastBowlerId;
  let nextOverNumber = overNumber;
  let nextOverStarted = true;
  let nextOverTokens = updatedOverTokens;

  if (overEnded) {
    completedOver = { innings: current.innings, over: overNumber };
    if (bowler.overRunsBuffer === 0) bowler.maidens += 1;
    bowler.overRunsBuffer = 0;

    // Swap strike at end of over
    const tmp = nextStrikerId;
    nextStrikerId = nextNonStrikerId;
    nextNonStrikerId = tmp;

    if (!inningsEnded) {
      nextLastBowlerId = current.bowlerId;
      nextBowlerId = chooseNextBowler(bowling, bowlerStats, current.bowlerId);
      nextOverNumber = overNumber + 1;
      nextOverStarted = false;
      nextOverTokens = [];
    }
  } else if (inningsEnded) {
    completedOver = { innings: current.innings, over: overNumber };
  }

  let nextStatus: EngineMatchState['status'] = current.status;
  let resultText = current.resultText;
  let matchEnded = false;

  if (inningsEnded) {
    if (current.innings === 1) {
      nextStatus = 'innings_break';
    } else {
      nextStatus = 'complete';
      matchEnded = true;
      const target = current.target ?? nextRuns + 1;
      if (nextRuns >= target) {
        const wktsLeft = MAX_WICKETS - nextWickets;
        resultText = `${batting.name} won by ${wktsLeft} wicket${wktsLeft === 1 ? '' : 's'}`;
      } else if (nextRuns === target - 1) {
        resultText = 'Match tied';
      } else {
        const runsMargin = target - 1 - nextRuns;
        resultText = `${bowling.name} won by ${runsMargin} run${runsMargin === 1 ? '' : 's'}`;
      }
    }
  }

  const nextState: EngineMatchState = {
    ...current,
    status: nextStatus,
    runs: nextRuns,
    wickets: nextWickets,
    legalBalls: newLegalBalls,
    strikerId: nextStrikerId,
    nonStrikerId: nextNonStrikerId,
    nextBatterIdx,
    bowlerId: nextBowlerId,
    lastBowlerId: nextLastBowlerId,
    currentOverTokens: nextOverTokens,
    currentOverNumber: nextOverNumber,
    currentOverStarted: nextOverStarted,
    batterStats,
    bowlerStats,
    resultText,
  };

  // Preserve the just-bowled ball inside state.currentOverBalls on the ball message itself
  // so clients rendering the over strip see the 6th ball immediately before the next over starts.
  const snapshot = toStateSnapshot(nextState);
  if (overEnded && !inningsEnded) {
    snapshot.currentOverBalls = updatedOverTokens;
    snapshot.currentOverNumber = nextOverNumber;
    snapshot.currentOverStarted = false;
  }

  const factHash = buildBallFactHash({
    innings: current.innings,
    over: overNumber,
    ballInOver,
    batterName: striker.name,
    bowlerName: bowler.name,
    batRuns,
    extraType: input.extraType,
    extraRuns,
    wicket: input.wicket,
    wicketKind: input.wicketKind,
  });

  const commentary = buildTemplateCommentary({
    batterName: striker.name,
    bowlerName: bowler.name,
    batRuns,
    extraType: input.extraType,
    extraRuns,
    totalRuns,
    wicket: input.wicket,
    wicketKind: input.wicketKind,
    fielderName: input.fielderName,
  });

  const ballRecord: BallRecord = {
    matchId: current.matchId,
    seq,
    cycle: current.cycle,
    innings: current.innings,
    over: overNumber,
    ballInOver,
    displayOver,
    legalBall: legal,
    batterId: striker.id,
    batterName: striker.name,
    nonStrikerId: current.nonStrikerId,
    bowlerId: bowler.id,
    bowlerName: bowler.name,
    batRuns,
    extraType: input.extraType,
    extraRuns,
    totalRuns,
    wicket: input.wicket,
    wicketKind: input.wicketKind,
    dismissedBatterId,
    dismissedBatterName,
    fielderName: input.fielderName,
    token,
    commentary,
    commentarySource: 'template',
    factHash,
    timestamp: timestampIso,
    state: snapshot,
  };

  return {
    nextState,
    ballRecord,
    completedOver,
    inningsEnded,
    matchEnded,
  };
}

export function computeScorecards(balls: BallRecord[], batFirstTeamId: string): InningsScorecard[] {
  const inningsList: (1 | 2)[] = [1];
  if (balls.some((b) => b.innings === 2)) inningsList.push(2);

  return inningsList.map((innings) => {
    const inBalls = balls.filter((b) => b.innings === innings);
    const { batting, bowling } = getInningsTeams(innings, batFirstTeamId);

    const batMap = new Map<string, BattingRow>();
    batting.players.forEach((p, idx) => {
      batMap.set(p.id, {
        id: p.id,
        name: p.name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        dismissal: 'not out',
        isOut: false,
        onStrike: false,
        atCrease: idx < 2,
      });
    });

    const bowlMap = new Map<string, BowlingRow>();
    const overRunsForBowler = new Map<string, Map<number, number>>();
    const overMap = new Map<number, OverSummary>();
    const fallOfWickets: FallOfWicket[] = [];
    const extras = { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 };

    let totalRuns = 0;
    let totalWickets = 0;
    let legalBalls = 0;

    for (const ball of inBalls) {
      totalRuns += ball.totalRuns;
      if (ball.legalBall) legalBalls += 1;

      // Extras
      if (ball.extraType === 'wide') {
        extras.wides += ball.extraRuns;
        extras.total += ball.extraRuns;
      } else if (ball.extraType === 'noball') {
        extras.noBalls += ball.extraRuns;
        extras.total += ball.extraRuns;
      } else if (ball.extraType === 'bye') {
        extras.byes += ball.extraRuns;
        extras.total += ball.extraRuns;
      } else if (ball.extraType === 'legbye') {
        extras.legByes += ball.extraRuns;
        extras.total += ball.extraRuns;
      }

      // Batter
      const bRow = batMap.get(ball.batterId);
      if (bRow) {
        if (ball.extraType !== 'wide') bRow.balls += 1;
        bRow.runs += ball.batRuns;
        if (ball.batRuns === 4) bRow.fours += 1;
        if (ball.batRuns === 6) bRow.sixes += 1;
        bRow.strikeRate = calcStrikeRate(bRow.runs, bRow.balls);
        bRow.atCrease = true;
      }

      // Bowler
      let bw = bowlMap.get(ball.bowlerId);
      if (!bw) {
        bw = {
          id: ball.bowlerId,
          name: ball.bowlerName,
          legalBalls: 0,
          overs: '0.0',
          maidens: 0,
          runs: 0,
          wickets: 0,
          economy: 0,
          wides: 0,
          noBalls: 0,
        };
        bowlMap.set(ball.bowlerId, bw);
      }
      if (ball.legalBall) bw.legalBalls += 1;
      bw.overs = formatOvers(bw.legalBalls);

      const charged =
        ball.extraType === 'bye' || ball.extraType === 'legbye' ? 0 : ball.totalRuns;
      bw.runs += charged;
      if (ball.extraType === 'wide') bw.wides += ball.extraRuns;
      if (ball.extraType === 'noball') bw.noBalls += ball.extraRuns;
      if (ball.wicket && isWicketCreditedToBowler(ball.wicketKind)) {
        bw.wickets += 1;
      }
      bw.economy = calcEconomy(bw.runs, bw.legalBalls);

      let bOver = overRunsForBowler.get(ball.bowlerId);
      if (!bOver) {
        bOver = new Map();
        overRunsForBowler.set(ball.bowlerId, bOver);
      }
      bOver.set(ball.over, (bOver.get(ball.over) ?? 0) + charged);

      // Over summary
      let ov = overMap.get(ball.over);
      if (!ov) {
        ov = { over: ball.over, runs: 0, wickets: 0, tokens: [] };
        overMap.set(ball.over, ov);
      }
      ov.runs += ball.totalRuns;
      if (ball.wicket) ov.wickets += 1;
      ov.tokens.push(ball.token);

      // Wicket
      if (ball.wicket && ball.dismissedBatterId) {
        totalWickets += 1;
        const dRow = batMap.get(ball.dismissedBatterId);
        if (dRow && ball.wicketKind) {
          dRow.isOut = true;
          dRow.atCrease = false;
          dRow.dismissal = formatDismissalText(ball.wicketKind, ball.bowlerName, ball.fielderName);
        }
        if (ball.wicketKind) {
          fallOfWickets.push({
            wicketNumber: totalWickets,
            score: totalRuns,
            over: ball.displayOver,
            batterName: ball.dismissedBatterName ?? ball.batterName,
            kind: ball.wicketKind,
          });
        }
      }
    }

    // Compute maidens from completed overs
    for (const [bowlerId, bw] of bowlMap.entries()) {
      const overs = overRunsForBowler.get(bowlerId);
      if (!overs) continue;
      let maidens = 0;
      for (const [ovNum, runs] of overs.entries()) {
        const ovSummary = overMap.get(ovNum);
        const legalInOver = inBalls.filter((b) => b.over === ovNum && b.legalBall).length;
        if (ovSummary && legalInOver === 6 && runs === 0) maidens += 1;
      }
      bw.maidens = maidens;
    }

    // Mark active striker & non-striker from last ball
    const lastBall = inBalls[inBalls.length - 1];
    if (lastBall && lastBall.state.innings === innings && lastBall.state.status === 'live') {
      const sRow = batMap.get(lastBall.state.striker.id);
      const nsRow = batMap.get(lastBall.state.nonStriker.id);
      if (sRow && !sRow.isOut) {
        sRow.onStrike = true;
        sRow.atCrease = true;
      }
      if (nsRow && !nsRow.isOut) {
        nsRow.atCrease = true;
      }
    }

    const battingRows = [...batMap.values()].filter((r) => r.balls > 0 || r.isOut || r.atCrease);
    const bowlingRows = [...bowlMap.values()];
    const overSummaries = [...overMap.values()].sort((a, b) => a.over - b.over);

    return {
      innings,
      teamCode: batting.code,
      teamName: batting.name,
      runs: totalRuns,
      wickets: totalWickets,
      legalBalls,
      overs: formatOvers(legalBalls),
      extras,
      batting: battingRows,
      bowling: bowlingRows,
      fallOfWickets,
      overSummaries,
    };
  });
}

/**
 * Verifies that an LLM-generated commentary or highlight line introduces
 * NO number and NO unknown player name absent from the allowed input facts.
 */
export function checkGrounding(
  candidate: string,
  allowedNumbers: Set<number>,
  allowedNames: string[],
  knownPlayerNames: string[],
): { ok: boolean; reason?: string } {
  const cleaned = candidate.trim();
  if (!cleaned) return { ok: false, reason: 'Empty output' };
  if (cleaned.length > 220) return { ok: false, reason: 'Too long' };

  // Check all numeric literals
  const nums = cleaned.match(/\d+(?:\.\d+)?/g) ?? [];
  for (const raw of nums) {
    const n = Number(raw);
    if (!Number.isFinite(n)) continue;
    if (!allowedNumbers.has(n)) {
      return { ok: false, reason: `Unverified number: ${raw}` };
    }
  }

  // Check that no player outside allowedNames is mentioned by full name or surname/first name
  const lowerCandidate = cleaned.toLowerCase();
  const allowedLower = new Set(
    allowedNames.flatMap((name) => {
      const parts = name.toLowerCase().split(/\s+/).filter((p) => p.length > 2);
      return [name.toLowerCase(), ...parts];
    }),
  );

  for (const player of knownPlayerNames) {
    const parts = player.toLowerCase().split(/\s+/).filter((p) => p.length > 3);
    for (const part of parts) {
      if (allowedLower.has(part)) continue;
      const re = new RegExp(`\\b${part}\\b`, 'i');
      if (re.test(lowerCandidate)) {
        return { ok: false, reason: `Unverified player mentioned: ${player}` };
      }
    }
  }

  return { ok: true };
}
