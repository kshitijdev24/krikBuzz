import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Moon, Pause, Play, RotateCcw, StepForward, Sun, User } from 'lucide-react';
import type {
  AuthResponse,
  BallRecord,
  ChatMessage,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchStateSnapshot,
  PredictionBucket,
  PredictionRecord,
  UserPublic,
  WsServerMessage,
} from '@backend/shared/schemas.ts';
import { computeScorecards } from '@backend/shared/scoring.ts';
import { MATCH_ID_DEMO, MONSOON_XI, TIDAL_SURGE } from '@backend/shared/teams.ts';
import { api, buildWsUrl } from './api.ts';
import { AskSheet } from './components/AskSheet.tsx';
import { AuthSheet } from './components/AuthSheet.tsx';
import { ChatPanel } from './components/ChatPanel.tsx';
import { FeedPanel } from './components/FeedPanel.tsx';
import { PredictPanel } from './components/PredictPanel.tsx';
import { ScorecardPanel } from './components/ScorecardPanel.tsx';
import { ScoreHeader, type MomentFlash } from './components/ScoreHeader.tsx';

type MobileTab = 'feed' | 'scorecard' | 'predict' | 'chat';
const OFFLINE_CACHE_KEY = 'krikbuzz_score_cache_v1';
const THEME_KEY = 'krikbuzz_theme';

function loadCachedBalls(): { balls: BallRecord[]; state: MatchStateSnapshot | null; updatedAt: string | null } {
  try {
    const raw = localStorage.getItem(OFFLINE_CACHE_KEY);
    if (!raw) return { balls: [], state: null, updatedAt: null };
    const parsed = JSON.parse(raw) as {
      balls?: BallRecord[];
      state?: MatchStateSnapshot;
      updatedAt?: string;
    };
    return {
      balls: Array.isArray(parsed.balls) ? parsed.balls : [],
      state: parsed.state ?? null,
      updatedAt: parsed.updatedAt ?? null,
    };
  } catch {
    return { balls: [], state: null, updatedAt: null };
  }
}

export default function App() {
  const [dark, setDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'dark';
    } catch {
      return false;
    }
  });

  const [mobileTab, setMobileTab] = useState<MobileTab>('feed');
  const [askOpen, setAskOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);

  // Auth held strictly in React memory (never persisted to localStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserPublic | null>(null);

  // Live match state
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [matchState, setMatchState] = useState<MatchStateSnapshot | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [summaries, setSummaries] = useState<InningsSummaryRecord[]>([]);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [batFirstTeamId, setBatFirstTeamId] = useState<string>(MONSOON_XI.id);

  // Realtime status
  const [connectionState, setConnectionState] = useState<'connecting' | 'live' | 'reconnecting' | 'offline'>('connecting');
  const [caughtUpCount, setCaughtUpCount] = useState<number | null>(null);
  const [flash, setFlash] = useState<MomentFlash>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  // Social / Prediction state
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [meRow, setMeRow] = useState<LeaderboardEntry | null>(null);

  const lastSeqRef = useRef<number>(0);
  const tokenRef = useRef<string | null>(token);
  const caughtUpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  // Sync dark mode class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [dark]);

  // Brief deliberate flash + polite screen-reader announcement for key events
  const triggerMoment = useCallback((ball: BallRecord) => {
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);

    if (ball.wicket) {
      setFlash('wicket');
      setLiveAnnouncement(
        `Wicket! ${ball.dismissedBatterName ?? ball.batterName} out ${ball.wicketKind ?? ''} off ${ball.bowlerName}. Score ${ball.state.battingTeamCode} ${ball.state.runs} for ${ball.state.wickets}.`,
      );
      flashTimerRef.current = setTimeout(() => setFlash(null), 580);
    } else if (ball.batRuns === 6) {
      setFlash('six');
      setLiveAnnouncement(
        `Six by ${ball.batterName} off ${ball.bowlerName}. Score ${ball.state.runs} for ${ball.state.wickets}.`,
      );
      flashTimerRef.current = setTimeout(() => setFlash(null), 580);
    } else if (ball.batRuns === 4) {
      setFlash('four');
      setLiveAnnouncement(
        `Four by ${ball.batterName} off ${ball.bowlerName}.`,
      );
      flashTimerRef.current = setTimeout(() => setFlash(null), 440);
    } else if (ball.legalBall && ball.state.legalBalls % 6 === 0) {
      setLiveAnnouncement(
        `End of over ${ball.over}. ${ball.state.battingTeamCode} ${ball.state.runs} for ${ball.state.wickets}.`,
      );
    }
  }, []);

  const showCaughtUp = useCallback((count: number) => {
    if (count <= 0) return;
    setCaughtUpCount(count);
    if (caughtUpTimerRef.current) clearTimeout(caughtUpTimerRef.current);
    caughtUpTimerRef.current = setTimeout(() => setCaughtUpCount(null), 4000);
  }, []);

  const mergeBallsIdempotent = useCallback((incoming: BallRecord[]) => {
    if (incoming.length === 0) return;
    setBalls((prev) => {
      const seen = new Set(prev.map((b) => b.seq));
      const added = incoming.filter((b) => !seen.has(b.seq));
      if (added.length === 0) return prev;
      const merged = [...prev, ...added].sort((a, b) => a.seq - b.seq);
      const maxSeq = merged[merged.length - 1].seq;
      if (maxSeq > lastSeqRef.current) lastSeqRef.current = maxSeq;
      return merged.slice(-400);
    });
  }, []);

  // Load initial REST snapshot
  const refreshSnapshot = useCallback(async () => {
    try {
      const [match, ballsRes, chatRes, lbRes] = await Promise.all([
        api.getMatch(MATCH_ID_DEMO),
        api.getBallsSince(MATCH_ID_DEMO, 0),
        api.getChat(MATCH_ID_DEMO),
        api.getLeaderboard(MATCH_ID_DEMO, token),
      ]);

      setMatchState(match.state);
      setSummaries(match.summaries);
      setChatMessages(chatRes.messages);
      setLeaderboard(lbRes.entries);
      setMeRow(lbRes.me);
      setLoadError(null);

      // Determine who batted first in current cycle
      const firstBall = ballsRes.balls.find((b) => b.cycle === match.state.cycle && b.innings === 1);
      if (firstBall) {
        setBatFirstTeamId(
          firstBall.state.battingTeamCode === TIDAL_SURGE.code ? TIDAL_SURGE.id : MONSOON_XI.id,
        );
      } else {
        setBatFirstTeamId(
          match.state.battingTeamCode === TIDAL_SURGE.code ? TIDAL_SURGE.id : MONSOON_XI.id,
        );
      }

      const sorted = [...ballsRes.balls].sort((a, b) => a.seq - b.seq);
      setBalls(sorted.slice(-400));
      lastSeqRef.current = match.lastSeq;
      const nowIso = new Date().toISOString();
      setLastUpdatedAt(nowIso);

      try {
        localStorage.setItem(
          OFFLINE_CACHE_KEY,
          JSON.stringify({
            balls: sorted.slice(-160),
            state: match.state,
            updatedAt: nowIso,
          }),
        );
      } catch {
        // ignore quota errors
      }
    } catch (err) {
      const cached = loadCachedBalls();
      if (cached.state) {
        setMatchState(cached.state);
        setBalls(cached.balls);
        setLastUpdatedAt(cached.updatedAt);
        setConnectionState('offline');
      } else {
        setLoadError(
          err instanceof Error ? err.message : 'Unable to reach match server.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void refreshSnapshot();
  }, [refreshSnapshot]);

  // Refresh predictions + leaderboard whenever user signs in/out or over/cycle changes
  const refreshPredictions = useCallback(async () => {
    if (!token) {
      setPredictions([]);
      return;
    }
    try {
      const [predRes, lbRes] = await Promise.all([
        api.getPredictions(MATCH_ID_DEMO, token),
        api.getLeaderboard(MATCH_ID_DEMO, token),
      ]);
      setPredictions(predRes.predictions);
      setLeaderboard(lbRes.entries);
      setMeRow(lbRes.me);
    } catch {
      // ignore transient error
    }
  }, [token]);

  useEffect(() => {
    void refreshPredictions();
  }, [refreshPredictions, matchState?.cycle, matchState?.currentOverNumber, matchState?.currentOverStarted]);

  // Connect native WebSocket after initial load, with exponential backoff + jitter + seq gap refetch
  useEffect(() => {
    if (loading) return;

    let cancelled = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = () => {
      if (cancelled) return;
      const since = lastSeqRef.current;
      const url = buildWsUrl(MATCH_ID_DEMO, since);
      setConnectionState(attempt === 0 ? 'connecting' : 'reconnecting');

      socket = new WebSocket(url);

      socket.onopen = () => {
        if (cancelled) {
          socket?.close();
          return;
        }
        attempt = 0;
        setConnectionState('live');
      };

      socket.onmessage = (event) => {
        if (cancelled) return;
        let msg: WsServerMessage;
        try {
          msg = JSON.parse(event.data as string) as WsServerMessage;
        } catch {
          return;
        }

        if (msg.type === 'ball') {
          const prevSeq = lastSeqRef.current;
          // Gap detection: if incoming seq skips ahead, backfill via REST
          if (prevSeq > 0 && msg.seq > prevSeq + 1) {
            api
              .getBallsSince(MATCH_ID_DEMO, prevSeq)
              .then((res) => {
                mergeBallsIdempotent(res.balls);
                showCaughtUp(res.balls.length);
              })
              .catch(() => {});
          }

          if (msg.seq <= lastSeqRef.current) return;

          if (msg.innings === 1) {
            setBatFirstTeamId(
              msg.state.battingTeamCode === TIDAL_SURGE.code ? TIDAL_SURGE.id : MONSOON_XI.id,
            );
          }

          mergeBallsIdempotent([msg]);
          setMatchState(msg.state);
          const nowIso = new Date().toISOString();
          setLastUpdatedAt(nowIso);
          triggerMoment(msg);
          return;
        }

        if (msg.type === 'caught_up') {
          showCaughtUp(msg.replayed);
          return;
        }

        if (msg.type === 'commentary') {
          setBalls((prev) =>
            prev.map((b) =>
              b.seq === msg.ballSeq
                ? { ...b, commentary: msg.text, commentarySource: msg.source }
                : b,
            ),
          );
          return;
        }

        if (msg.type === 'chat') {
          setChatMessages((prev) => {
            if (prev.some((m) => m.id === msg.message.id)) return prev;
            return [...prev, msg.message].slice(-200);
          });
          return;
        }

        if (msg.type === 'leaderboard') {
          setLeaderboard(msg.entries);
          const currentToken = tokenRef.current;
          if (currentToken) {
            void api
              .getLeaderboard(MATCH_ID_DEMO, currentToken)
              .then((r) => {
                setLeaderboard(r.entries);
                setMeRow(r.me);
              })
              .catch(() => {});
            void api
              .getPredictions(MATCH_ID_DEMO, currentToken)
              .then((r) => setPredictions(r.predictions))
              .catch(() => {});
          }
          return;
        }

        if (msg.type === 'summary') {
          setSummaries((prev) => {
            const exists = prev.some((s) => s.cycle === msg.cycle && s.innings === msg.innings);
            if (exists) return prev;
            return [
              ...prev,
              {
                matchId: msg.matchId,
                cycle: msg.cycle,
                innings: msg.innings,
                teamCode: msg.teamCode,
                text: msg.text,
                highlights: msg.highlights,
                generatedBy: msg.generatedBy,
                createdAt: msg.createdAt,
              },
            ];
          });
          return;
        }

        if (msg.type === 'match_status') {
          setMatchState((prev) =>
            prev
              ? {
                  ...prev,
                  paused: msg.paused,
                  cycle: msg.cycle,
                  innings: msg.innings,
                  status: msg.status,
                }
              : prev,
          );
        }
      };

      socket.onclose = () => {
        if (cancelled) return;
        setConnectionState('reconnecting');
        attempt += 1;
        const base = Math.min(15_000, 500 * 2 ** attempt);
        const jitter = Math.floor(Math.random() * 400);
        reconnectTimer = setTimeout(connect, base + jitter);
      };

      socket.onerror = () => {
        socket?.close();
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [loading, mergeBallsIdempotent, showCaughtUp, triggerMoment]);

  // Compute live scorecards strictly for the current cycle
  const currentCycleBalls = useMemo(() => {
    if (!matchState) return [];
    return balls.filter((b) => b.cycle === matchState.cycle);
  }, [balls, matchState]);

  const scorecards = useMemo(() => {
    if (currentCycleBalls.length === 0) return [];
    return computeScorecards(currentCycleBalls, batFirstTeamId);
  }, [currentCycleBalls, batFirstTeamId]);

  const handleAuth = (auth: AuthResponse) => {
    setToken(auth.token);
    setUser(auth.user);
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setPredictions([]);
    setMeRow(null);
  };

  const handlePredictSubmit = async (innings: 1 | 2, over: number, bucket: PredictionBucket) => {
    if (!token) {
      setAuthOpen(true);
      return;
    }
    const res = await api.submitPrediction(MATCH_ID_DEMO, { innings, over, bucket }, token);
    setPredictions((prev) => [res.prediction, ...prev]);
    const lb = await api.getLeaderboard(MATCH_ID_DEMO, token);
    setLeaderboard(lb.entries);
    setMeRow(lb.me);
  };

  const handleSendChat = async (text: string) => {
    if (!token) {
      setAuthOpen(true);
      return;
    }
    const res = await api.sendChat(MATCH_ID_DEMO, text, token);
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === res.message.id)) return prev;
      return [...prev, res.message];
    });
  };

  const handleSimulate = async (action: 'pause' | 'resume' | 'step' | 'restart') => {
    if (!token || user?.role !== 'admin') return;
    await api.simulate(MATCH_ID_DEMO, action, token);
    if (action === 'restart') {
      setSummaries([]);
      void refreshPredictions();
    }
  };

  const currentCycleSummaries = useMemo(
    () => (matchState ? summaries.filter((s) => s.cycle === matchState.cycle) : []),
    [summaries, matchState],
  );

  return (
    <div className="min-h-screen flex flex-col bg-[var(--kb-paper)] text-[var(--kb-ink)]">
      {/* Polite screen-reader live region for wickets, boundaries, and over ends */}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {liveAnnouncement}
      </div>

      {/* Compact Top Bar (strict single-row 3-zone) */}
      <header className="border-b border-[var(--kb-rule)] bg-[var(--kb-surface)]">
        <div className="mx-auto flex h-12 max-w-[1360px] items-center justify-between gap-4 px-4 lg:px-6">
          <a
            href="/"
            className="font-display text-[22px] font-bold tracking-tight text-[var(--kb-pitch)] whitespace-nowrap shrink-0 no-underline"
          >
            Krikbuzz Live
          </a>

          <div className="hidden md:flex items-center gap-5 text-[13px] font-medium text-[var(--kb-muted)]">
            <button
              type="button"
              onClick={() => setAskOpen(true)}
              className="hover:text-[var(--kb-ink)] transition-colors whitespace-nowrap shrink-0"
            >
              Ask the match
            </button>
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="inline-flex items-center gap-1.5 hover:text-[var(--kb-ink)] transition-colors whitespace-nowrap shrink-0"
              aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {dark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
              <span>{dark ? 'Light' : 'Dark'}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="md:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[4px] text-[var(--kb-muted)] hover:bg-[var(--kb-surface-alt)]"
            >
              {dark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </button>

            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline text-[12px] font-medium text-[var(--kb-ink)] truncate max-w-[120px]">
                  {user.name}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="min-h-[36px] rounded-[4px] border border-[var(--kb-rule)] px-2.5 text-[12px] font-medium text-[var(--kb-ink)] hover:bg-[var(--kb-surface-alt)] whitespace-nowrap shrink-0"
                >
                  Sign out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthOpen(true)}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-[4px] bg-[var(--kb-pitch)] px-3 text-[12px] font-semibold text-[var(--kb-pitch-ink)] hover:bg-[var(--kb-pitch-hover)] whitespace-nowrap shrink-0"
              >
                <User className="h-3.5 w-3.5" aria-hidden="true" />
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Admin Controls Strip (admin role only) */}
      {user?.role === 'admin' && (
        <div className="border-b border-[var(--kb-rule)] bg-[var(--kb-surface-alt)]">
          <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-2 px-4 py-1.5 lg:px-6">
            <span className="text-[12px] font-semibold text-[var(--kb-ink)]">
              Referee Controls · Cycle {matchState?.cycle ?? 1}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleSimulate(matchState?.paused ? 'resume' : 'pause')}
                className="min-h-[36px] inline-flex items-center gap-1 rounded-[4px] border border-[var(--kb-rule)] bg-[var(--kb-surface)] px-2.5 text-[12px] font-medium text-[var(--kb-ink)] hover:bg-[var(--kb-pitch-soft)]"
              >
                {matchState?.paused ? <Play className="h-3.5 w-3.5" aria-hidden="true" /> : <Pause className="h-3.5 w-3.5" aria-hidden="true" />}
                {matchState?.paused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                onClick={() => void handleSimulate('step')}
                className="min-h-[36px] inline-flex items-center gap-1 rounded-[4px] border border-[var(--kb-rule)] bg-[var(--kb-surface)] px-2.5 text-[12px] font-medium text-[var(--kb-ink)] hover:bg-[var(--kb-pitch-soft)]"
              >
                <StepForward className="h-3.5 w-3.5" aria-hidden="true" />
                Step
              </button>
              <button
                type="button"
                onClick={() => void handleSimulate('restart')}
                className="min-h-[36px] inline-flex items-center gap-1 rounded-[4px] border border-[var(--kb-rule)] bg-[var(--kb-surface)] px-2.5 text-[12px] font-medium text-[var(--kb-ink)] hover:bg-[var(--kb-wicket-soft)]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Restart
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Loading / Error State */}
      {loadError && !matchState ? (
        <main className="mx-auto max-w-md px-4 py-16 text-center space-y-3">
          <h1 className="font-display text-2xl font-bold m-0">Match feed unavailable</h1>
          <p className="text-sm text-[var(--kb-muted)] m-0">{loadError}</p>
          <button
            type="button"
            onClick={() => { setLoading(true); void refreshSnapshot(); }}
            className="min-h-[44px] rounded-[4px] bg-[var(--kb-pitch)] px-5 text-sm font-semibold text-[var(--kb-pitch-ink)]"
          >
            Try again
          </button>
        </main>
      ) : (
        <>
          {/* Sticky Score Header + Signature Over Strip */}
          {matchState ? (
            <div className="sticky top-0 z-30">
              <ScoreHeader
                state={matchState}
                flash={flash}
                connectionState={connectionState}
                caughtUpCount={caughtUpCount}
              />
            </div>
          ) : (
            <div className="border-b border-[var(--kb-rule)] bg-[var(--kb-surface)] px-4 py-4 animate-pulse">
              <div className="mx-auto max-w-[1360px] space-y-2">
                <div className="h-3 w-36 rounded-[4px] bg-[var(--kb-surface-alt)]" />
                <div className="h-11 w-48 rounded-[4px] bg-[var(--kb-surface-alt)]" />
                <div className="h-7 w-64 rounded-[4px] bg-[var(--kb-surface-alt)]" />
              </div>
            </div>
          )}

          {/* Mobile Tabs (< 1024px) */}
          <nav
            role="tablist"
            aria-label="Match sections"
            className="lg:hidden grid grid-cols-4 border-b border-[var(--kb-rule)] bg-[var(--kb-surface)]"
          >
            {(
              [
                ['feed', 'Feed'],
                ['scorecard', 'Scorecard'],
                ['predict', 'Predict'],
                ['chat', 'Chat'],
              ] as const
            ).map(([key, label]) => {
              const active = mobileTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMobileTab(key)}
                  className={`min-h-[44px] border-b-2 text-[13px] font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'border-[var(--kb-pitch)] text-[var(--kb-pitch)]'
                      : 'border-transparent text-[var(--kb-muted)] hover:text-[var(--kb-ink)]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          {/* Main Content: Mobile Single Tab | Desktop 3-Column Scorebook */}
          <main className="flex-1 mx-auto w-full max-w-[1360px]">
            {/* Mobile view */}
            <div className="lg:hidden pb-20 bg-[var(--kb-surface)] min-h-[60vh] flex flex-col">
              {mobileTab === 'feed' && (
                <FeedPanel balls={balls} summaries={currentCycleSummaries} loading={loading} />
              )}
              {mobileTab === 'scorecard' && (
                <ScorecardPanel
                  scorecards={scorecards}
                  loading={loading}
                  lastUpdatedAt={lastUpdatedAt}
                  offline={connectionState === 'offline'}
                />
              )}
              {mobileTab === 'predict' && matchState && (
                <PredictPanel
                  state={matchState}
                  user={user}
                  predictions={predictions}
                  leaderboard={leaderboard}
                  meRow={meRow}
                  onSubmit={handlePredictSubmit}
                  onOpenAuth={() => setAuthOpen(true)}
                />
              )}
              {mobileTab === 'chat' && (
                <ChatPanel
                  messages={chatMessages}
                  user={user}
                  onSend={handleSendChat}
                  onOpenAuth={() => setAuthOpen(true)}
                />
              )}
            </div>

            {/* Desktop 3-column scorebook (>= 1024px) */}
            <div className="hidden lg:grid lg:grid-cols-[minmax(330px,1.05fr)_minmax(380px,1.25fr)_minmax(310px,0.95fr)] lg:divide-x lg:divide-[var(--kb-rule)] lg:border-x lg:border-[var(--kb-rule)] bg-[var(--kb-surface)] min-h-[calc(100vh-190px)]">
              {/* Left: Scorecard + SVG Over Chart */}
              <section aria-label="Scorecard" className="min-w-0 overflow-y-auto max-h-[calc(100vh-180px)]">
                <ScorecardPanel
                  scorecards={scorecards}
                  loading={loading}
                  lastUpdatedAt={lastUpdatedAt}
                  offline={connectionState === 'offline'}
                />
              </section>

              {/* Center: Ball-by-ball Feed + Ask bar */}
              <section aria-label="Ball by ball feed" className="min-w-0 flex flex-col max-h-[calc(100vh-180px)]">
                <div className="flex items-center justify-between border-b border-[var(--kb-rule)] px-4 py-2.5">
                  <h2 className="font-display text-lg font-bold tracking-tight m-0">Ball-by-ball</h2>
                  <button
                    type="button"
                    onClick={() => setAskOpen(true)}
                    className="min-h-[34px] rounded-[4px] border border-[var(--kb-rule)] bg-[var(--kb-paper)] px-3 text-[12px] font-semibold text-[var(--kb-pitch)] hover:bg-[var(--kb-pitch-soft)] transition-colors whitespace-nowrap"
                  >
                    Ask the match
                  </button>
                </div>
                <FeedPanel balls={balls} summaries={currentCycleSummaries} loading={loading} />
              </section>

              {/* Right: Predict + Leaderboard + Chat */}
              <section aria-label="Predictions and chat" className="min-w-0 flex flex-col divide-y divide-[var(--kb-rule)] overflow-y-auto max-h-[calc(100vh-180px)]">
                {matchState && (
                  <PredictPanel
                    state={matchState}
                    user={user}
                    predictions={predictions}
                    leaderboard={leaderboard}
                    meRow={meRow}
                    onSubmit={handlePredictSubmit}
                    onOpenAuth={() => setAuthOpen(true)}
                  />
                )}
                <ChatPanel
                  messages={chatMessages}
                  user={user}
                  onSend={handleSendChat}
                  onOpenAuth={() => setAuthOpen(true)}
                />
              </section>
            </div>
          </main>

          {/* Mobile floating Ask the match trigger */}
          <div className="fixed bottom-4 left-0 right-0 z-30 flex justify-center pointer-events-none lg:hidden">
            <button
              type="button"
              onClick={() => setAskOpen(true)}
              className="pointer-events-auto min-h-[44px] rounded-full bg-[var(--kb-ink)] px-5 text-[13px] font-semibold text-[var(--kb-paper)] shadow-lg hover:opacity-95 transition-opacity whitespace-nowrap"
            >
              Ask the match
            </button>
          </div>
        </>
      )}

      <AskSheet
        open={askOpen}
        onClose={() => setAskOpen(false)}
        onAsk={(q) => api.askMatch(MATCH_ID_DEMO, q, token)}
      />

      <AuthSheet
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={handleAuth}
      />
    </div>
  );
}
