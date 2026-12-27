import { z } from 'zod';

export const RoleSchema = z.enum(['fan', 'admin']);
export type Role = z.infer<typeof RoleSchema>;

export const PredictionBucketSchema = z.enum(['0-5', '6-10', '11+']);
export type PredictionBucket = z.infer<typeof PredictionBucketSchema>;

export const SignupBodySchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(160),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
  name: z.string().trim().min(2, 'Enter a display name of at least 2 characters.').max(60),
});
export type SignupBody = z.infer<typeof SignupBodySchema>;

export const LoginBodySchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(160),
  password: z.string().min(1, 'Enter your password.').max(128),
});
export type LoginBody = z.infer<typeof LoginBodySchema>;

export const AdminClaimBodySchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(160),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
  name: z.string().trim().min(2).max(60).optional(),
});

export interface UserPublic {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: string;
}

export interface AuthResponse {
  token: string;
  user: UserPublic;
}

export const PredictionBodySchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(20),
  bucket: PredictionBucketSchema,
});
export type PredictionBody = z.infer<typeof PredictionBodySchema>;

export const ChatBodySchema = z.object({
  text: z.string().trim().min(1, 'Type a message first.').max(280, 'Keep messages under 280 characters.'),
});
export type ChatBody = z.infer<typeof ChatBodySchema>;

export const AskBodySchema = z.object({
  question: z.string().trim().min(2, 'Ask a question about the live match.').max(240, 'Keep questions under 240 characters.'),
});
export type AskBody = z.infer<typeof AskBodySchema>;

export const SimulateBodySchema = z.object({
  action: z.enum(['pause', 'resume', 'step', 'restart']),
});
export type SimulateBody = z.infer<typeof SimulateBodySchema>;

export type ExtraType = 'none' | 'wide' | 'noball' | 'bye' | 'legbye';
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped';

export interface Player {
  id: string;
  name: string;
  shortName: string;
  role: 'batter' | 'allrounder' | 'bowler' | 'keeper';
  batHand: 'RHB' | 'LHB';
  bowlStyle?: string;
}

export interface Team {
  id: string;
  code: string;
  name: string;
  shortName: string;
  city: string;
  accentHex: string;
  players: Player[];
  bowlerOrder: string[];
}

export interface BatterSnapshot {
  id: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
}

export interface BowlerSnapshot {
  id: string;
  name: string;
  overs: string;
  legalBalls: number;
  runs: number;
  wickets: number;
  economy: number;
}

export interface MatchStateSnapshot {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  status: 'live' | 'innings_break' | 'complete';
  battingTeamCode: string;
  battingTeamName: string;
  bowlingTeamCode: string;
  bowlingTeamName: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  requiredRate: number | null;
  ballsRemaining: number;
  runsNeeded: number | null;
  striker: BatterSnapshot;
  nonStriker: BatterSnapshot;
  bowler: BowlerSnapshot;
  currentOverBalls: string[];
  currentOverNumber: number; // 1-based over currently in progress (or next if between overs)
  currentOverStarted: boolean;
  firstInningsSummary: {
    teamCode: string;
    teamName: string;
    runs: number;
    wickets: number;
    overs: string;
  } | null;
  resultText: string | null;
  paused: boolean;
}

export interface BallRecord {
  matchId: string;
  seq: number;
  cycle: number;
  innings: 1 | 2;
  over: number; // 1-based over number
  ballInOver: number; // 1-based legal ball index within over (or ball slot for extras)
  displayOver: string; // e.g. "14.3"
  legalBall: boolean;
  batterId: string;
  batterName: string;
  nonStrikerId: string;
  bowlerId: string;
  bowlerName: string;
  batRuns: number;
  extraType: ExtraType;
  extraRuns: number;
  totalRuns: number;
  wicket: boolean;
  wicketKind?: WicketKind;
  dismissedBatterId?: string;
  dismissedBatterName?: string;
  fielderName?: string;
  token: string; // e.g. "0", "1", "4", "6", "W", "1wd", "1nb", "1lb", "1b"
  commentary: string;
  commentarySource: 'template' | 'llm' | 'cache';
  factHash: string;
  timestamp: string;
  state: MatchStateSnapshot;
}

export interface BattingRow {
  id: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  dismissal: string;
  isOut: boolean;
  onStrike: boolean;
  atCrease: boolean;
}

export interface BowlingRow {
  id: string;
  name: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
}

export interface FallOfWicket {
  wicketNumber: number;
  score: number;
  over: string;
  batterName: string;
  kind: WicketKind;
}

export interface OverSummary {
  over: number;
  runs: number;
  wickets: number;
  tokens: string[];
}

export interface InningsScorecard {
  innings: 1 | 2;
  teamCode: string;
  teamName: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  batting: BattingRow[];
  bowling: BowlingRow[];
  fallOfWickets: FallOfWicket[];
  overSummaries: OverSummary[];
}

export interface PredictionRecord {
  id: string;
  userId: string;
  userName: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  status: 'pending' | 'scored' | 'void';
  actualRuns: number | null;
  points: number | null;
  createdAt: string;
  scoredAt: string | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  correctPicks: number;
  totalPicks: number;
}

export interface LeaderboardResponse {
  matchId: string;
  cycle: number;
  entries: LeaderboardEntry[];
  me: LeaderboardEntry | null;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: Role;
  text: string;
  createdAt: string;
}

export interface InningsSummaryRecord {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  teamCode: string;
  text: string;
  highlights: string[];
  generatedBy: 'template' | 'llm';
  createdAt: string;
}

export const AskIntentEnum = z.enum([
  'top_scorer',
  'best_bowler',
  'batter_score',
  'bowler_figures',
  'score',
  'run_rate',
  'required_rate',
  'boundaries',
  'partnership',
  'last_wicket',
  'last_over',
  'out_of_scope',
]);
export type AskIntent = z.infer<typeof AskIntentEnum>;

export const AskIntentPayloadSchema = z.object({
  intent: AskIntentEnum,
  playerName: z.string().max(80).nullable().optional(),
  innings: z.union([z.literal(1), z.literal(2)]).nullable().optional(),
});
export type AskIntentPayload = z.infer<typeof AskIntentPayloadSchema>;

export interface AskResponse {
  answer: string;
  intent: AskIntent;
  refused: boolean;
  source: 'llm' | 'fallback';
}

export interface MatchSummaryInfo {
  id: string;
  title: string;
  format: 'T20';
  venue: string;
  teams: [Team, Team];
  state: MatchStateSnapshot;
  lastSeq: number;
  scorecards: InningsScorecard[];
  summaries: InningsSummaryRecord[];
  paused: boolean;
  updatedAt: string;
}

// WebSocket message union: ONLY ball deliveries use type: "ball"
export type WsServerMessage =
  | ({ type: 'ball' } & BallRecord)
  | {
      type: 'commentary';
      matchId: string;
      ballSeq: number;
      text: string;
      source: 'template' | 'llm' | 'cache';
    }
  | {
      type: 'chat';
      matchId: string;
      message: ChatMessage;
    }
  | {
      type: 'leaderboard';
      matchId: string;
      cycle: number;
      entries: LeaderboardEntry[];
      updatedAt: string;
    }
  | {
      type: 'summary';
      matchId: string;
      cycle: number;
      innings: 1 | 2;
      teamCode: string;
      text: string;
      highlights: string[];
      generatedBy: 'template' | 'llm';
      createdAt: string;
    }
  | {
      type: 'match_status';
      matchId: string;
      paused: boolean;
      cycle: number;
      innings: 1 | 2;
      status: 'live' | 'innings_break' | 'complete';
    }
  | {
      type: 'caught_up';
      matchId: string;
      replayed: number;
      lastSeq: number;
    }
  | {
      type: 'pong';
      ts: number;
    };
