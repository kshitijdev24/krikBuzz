# Krikbuzz Live — Architecture

```
                         ┌─────────────────────────────────────┐
                         │         Browser / Phone PWA         │
                         │  React + Vite + TanStack Query      │
                         │  Sticky Scoreboard + Over Strip     │
                         └──────────┬──────────────────┬───────┘
                          REST /api │                  │ WS /ws?matchId=demo&since=N
                                    ▼                  ▼
┌──────────────────────────────────────────────────────────────────────┐
│                   Node.js + Express + native `ws`                    │
│                                                                      │
│  ┌──────────────┐   ┌──────────────┐   ┌──────────────────────────┐  │
│  │ Auth (JWT +  │   │ Predictions  │   │ MatchWsHub               │  │
│  │ argon2id)    │   │ & Chat Mod.  │   │ 5-step replay + buffer   │  │
│  └──────┬───────┘   └──────┬───────┘   │ ping/pong + backpressure │  │
│         │                  │           └────────────▲─────────────┘  │
│         ▼                  ▼                        │                │
│  ┌────────────────────────────────────┐   ┌─────────┴─────────────┐  │
│  │ KrikbuzzStore (commit BEFORE pub)  │   │ PubSubBus             │  │
│  │ Monotonic seq, cycles, unique keys │   │ `krikbuzz:match:<id>` │  │
│  └──────────────▲─────────────────────┘   └─────────▲─────────────┘  │
│                 │                                   │                │
│         ┌───────┴───────────────────────────────────┴────┐           │
│         │ MatchSimulator (2.5s tick, single-flight lease) │           │
│         │ Pure scoring engine (`shared/scoring.ts`)       │           │
│         └───────────────────────┬────────────────────────┘           │
└─────────────────────────────────┼────────────────────────────────────┘
                                  │ async (non-blocking)
                                  ▼
                   ┌──────────────────────────────┐
                   │ LlmProvider (GeminiProvider) │
                   │ Commentary · Mod · Ask · Sum │
                   │ Grounding check + hash cache │
                   └──────────────────────────────┘
```

The store persists to MongoDB via `MONGODB_URI`. If MongoDB is unavailable, it explicitly
falls back to local JSON persistence unless `MONGODB_REQUIRED=true`. Redis pub/sub and
simulator leasing activate when `REDIS_URL` is configured.

## 1. How a reconnecting fan gets missed balls
1. The client tracks the highest `seq` it has rendered (`lastSeqRef`).
2. When its WebSocket reconnects (with exponential backoff and jitter), it opens `/ws?matchId=demo&since=<lastSeq>`.
3. On the server (`server/ws.ts`), the socket **subscribes to live pub/sub events first and buffers incoming frames** before reading the database.
4. The server reads all committed balls with `seq > since` in ascending order and sends them immediately.
5. The server flushes the buffer while dropping any ball frame with `seq <= lastSentSeq`, preventing duplicates or out-of-order deliveries during the handoff.
6. The client also runs a gap detector (`msg.seq > prevSeq + 1`) that refetches missing deliveries over REST (`GET /api/matches/:id/balls?since=<prevSeq>`) and shows a concise `"Caught up, N balls"` notice.

## 2. How the AI is stopped from inventing stats
- **Ask the match** (`server/ask.ts`): The LLM never writes a number or SQL query. It only maps the fan's question (treated as untrusted data) to a strict JSON enum of 11 fixed intents (`top_scorer`, `best_bowler`, `batter_score`, `bowler_figures`, `score`, `run_rate`, `required_rate`, `boundaries`, `partnership`, `last_wicket`, `last_over`, `out_of_scope`). The server executes a parameterized in-process query against the current cycle and fills a deterministic sentence template. Adversarial prompts and out-of-scope questions receive a polite refusal.
- **Commentary & Innings Summaries** (`shared/scoring.ts → checkGrounding`): A template line is broadcast immediately so the live feed is never blocked. Async LLM lines pass a strict check ensuring **no number** and **no player name** outside the input ball's facts appears in the output. Failed checks are discarded and logged.

## 3. What breaks first at 100,000 concurrent fans (and the fix)
*Note: Single-node local measurements come from `scripts/loadtest.ts` at 50 clients. Projections at 100,000 fans are engineering estimates.*

1. **Connections & memory per Node instance** *(estimate: ~40–60 KB/socket)*: 100k sockets on one instance consumes ~4–6 GB just in TCP/WS buffers and hits file-descriptor (`ulimit`) ceilings. **Fix:** Run 10–15 stateless WS gateway pods behind a Layer-4/7 load balancer (each holding ~7k–10k sockets) fanned out via Redis pub/sub or NATS.
2. **Reconnect storms hitting the database**: If a deploy or network blip drops 100k clients simultaneously, 100k `since=N` replay queries will saturate DB connections. **Fix:** Client exponential backoff with full jitter + a hot in-memory ring buffer (last 500 balls) on every gateway pod + read replicas + short CDN/edge cache for `GET /balls?since=N` rounded ranges.
3. **Fan-out CPU & bandwidth**: Broadcasting a ~1.5 KB JSON ball frame to 100k fans every 2.5s is ~150 MB per ball (~480 Mbps sustained egress). **Fix:** Serialize each frame once (already implemented), enable per-message compression selectively or ship compact delta payloads, and shard fan-out across gateway pods.
4. **Chat fan-out volume**: Unthrottled chat from 100k fans creates an O(N²) storm (`100 msg/s × 100k fans`). **Fix:** Rate limit per user (already 5/10s), cap global fan-out via room sharding or sampled "top chat" streams per shard, and keep a dedicated chat pub/sub topic so chat backpressure never delays ball deliveries.
5. **Leaderboard queries**: Aggregating `predictions` per ball request gets expensive at scale. **Fix:** Maintain a Redis Sorted Set (`ZINCRBY`) updated once per over when predictions are scored; serve top 20 and `ZREVRANK` for the caller in O(log N).
6. **LLM quotas & latency**: Per-fan commentary or Ask calls hit provider RPM/TPM limits rapidly. **Fix:** Commentary is generated **once per ball hash** and cached across cycles (never per fan). Ask routes intent only with a short timeout and keyword fallback so match Q&A keeps working during quota spikes.
