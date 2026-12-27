import type {
  AskResponse,
  AuthResponse,
  BallRecord,
  ChatMessage,
  LeaderboardResponse,
  MatchSummaryInfo,
  PredictionBucket,
  PredictionRecord,
  UserPublic,
} from '@backend/shared/schemas.ts';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = {};
    }
  }

  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status}).`;
    throw new ApiError(res.status, errMsg);
  }
  return data as T;
}

export const api = {
  getMatch: (matchId: string) => requestJson<MatchSummaryInfo>(`/api/matches/${encodeURIComponent(matchId)}`),

  getBallsSince: (matchId: string, sinceSeq: number) =>
    requestJson<{ balls: BallRecord[] }>(`/api/matches/${encodeURIComponent(matchId)}/balls?since=${sinceSeq}`),

  signup: (body: { email: string; password: string; name: string }) =>
    requestJson<AuthResponse>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  login: (body: { email: string; password: string }) =>
    requestJson<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getMe: (token: string) => requestJson<{ user: UserPublic }>('/api/auth/me', {}, token),

  getAdminStatus: () => requestJson<{ envConfigured: boolean; claimed: boolean }>('/api/auth/admin-status'),

  claimAdmin: (body: { email: string; password: string; name?: string }) =>
    requestJson<AuthResponse>('/api/auth/claim-admin', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getPredictions: (matchId: string, token: string | null) =>
    requestJson<{
      matchId: string;
      cycle: number;
      openSlot: { innings: 1 | 2; over: number } | null;
      predictions: PredictionRecord[];
    }>(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {}, token),

  submitPrediction: (
    matchId: string,
    body: { innings: 1 | 2; over: number; bucket: PredictionBucket },
    token: string,
  ) =>
    requestJson<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: 'POST', body: JSON.stringify(body) },
      token,
    ),

  getLeaderboard: (matchId: string, token: string | null) =>
    requestJson<LeaderboardResponse>(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`, {}, token),

  getChat: (matchId: string) =>
    requestJson<{ messages: ChatMessage[] }>(`/api/matches/${encodeURIComponent(matchId)}/chat`),

  sendChat: (matchId: string, text: string, token: string) =>
    requestJson<{ message: ChatMessage }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: 'POST', body: JSON.stringify({ text }) },
      token,
    ),

  askMatch: (matchId: string, question: string, token?: string | null) =>
    requestJson<AskResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      { method: 'POST', body: JSON.stringify({ question }) },
      token,
    ),

  simulate: (matchId: string, action: 'pause' | 'resume' | 'step' | 'restart', token: string) =>
    requestJson<{ action: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: 'POST', body: JSON.stringify({ action }) },
      token,
    ),
};

export function buildWsUrl(matchId: string, sinceSeq?: number): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const base = `${proto}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}`;
  if (typeof sinceSeq === 'number' && sinceSeq >= 0) {
    return `${base}&since=${sinceSeq}`;
  }
  return base;
}
