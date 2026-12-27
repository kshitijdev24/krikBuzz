# Krikbuzz Live

Real-time T20 cricket match centre built for fans on phones — featuring a printed-scorebook aesthetic, Barlow Condensed + IBM Plex Sans typography, light/dark themes, live ball-by-ball WebSocket feed with lossless replay, over predictions and leaderboard, moderated fan chat (English, Hinglish, and Devanagari), and grounded "Ask the match" Q&A.

## Features
- **Live T20 Simulator (`demo`)**: Two invented teams (`Monsoon XI` vs `Tidal Surge`) with real cricket rules (wides, no-balls, byes, leg byes, strike rotation, run-out bowler credit rules, 4-over caps, no consecutive overs, endless cycles with monotonic `seq`).
- **Realtime & Replay**: Native `ws` WebSocket hub at `/ws?matchId=demo&since=<seq>` using a 5-step subscribe-buffer-replay-dedupe protocol, single serialization per broadcast, ping/pong heartbeats, and slow-consumer disconnects.
- **Predictions & Leaderboard**: Pick `0-5`, `6-10`, or `11+` for the upcoming over. Locks on the first ball of that over, enforces uniqueness per `(user, match, cycle, innings, over)`, scores idempotently (`10` exact, `3` adjacent, `0` otherwise), voids unstarted overs on innings end, and shows the signed-in fan's rank even outside the top 20.
- **Moderated Fan Chat**: 5 messages / 10 seconds sliding window, local English/Hinglish/Devanagari filter, plus LLM safety classifier fallback.
- **Grounded AI**: One-line commentary cached by ball fact hash, strict number & player-name grounding check, intent-only "Ask the match" Q&A (refuses predictions, opinions, weather, and prompt injections), and innings summaries with 3 server-chosen highlights.

## Environment Variables
Copy `.env.example` to `.env` or set in platform Secrets:
- `GEMINI_API_KEY` — server-side Gemini API key (optional; falls back cleanly to templates/local filter/keyword router when unset).
- `JWT_SECRET` — HMAC secret for signing session JWTs.
- `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` — optional seeded referee/admin account. If unset, the first-run **Claim referee account** tab appears inside Sign In until claimed.
- `LLM_PROVIDER` — `gemini` (default) or `fake`.
- `LLM_MODEL` — defaults to `gemini-helium`.
- `PORT` — defaults to `3000`.

## Project Layout
- `frontend/` — React 19 + Vite client and its own package manifest.
- `backend/` — Express API, native `ws` hub, simulator, MongoDB store, Redis adapters, shared contracts, tests, and scripts.
- Root — only `.gitignore`.

## Running Locally
```bash
cd frontend && npm install
cd ../backend && npm install
npm run dev      # Express API + WebSocket hub + Vite middleware on http://localhost:3000
npm run build    # Builds frontend assets to frontend/dist/
npm start        # Runs server serving API, /ws, and frontend/dist/
```

Set `MONGODB_URI` for MongoDB persistence. If MongoDB is unavailable, the server logs a
warning and falls back to local JSON persistence unless `MONGODB_REQUIRED=true`.
Set `REDIS_URL` to enable Redis pub/sub plus cross-instance simulator leasing; without it,
local development uses the in-process pub/sub adapter.

## Testing & Load Test
```bash
cd backend
npm test                                      # Unit + full HTTP/WS contract tests
npm run loadtest -- http://localhost:3000 50  # 50 WS clients with forced reconnects
```

### Measured Load Test Result (local single instance, 50 WS clients, 2 reconnect waves)
- Deliveries: `5` (`seq 51..55`)
- Missed: `0` · Duplicates: `0` · Out-of-order: `0`
- Delivery latency: `p50 = 3ms`, `p95 = 12ms`, `max = 17ms` (`PASS`)

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the replay protocol, AI grounding strategy, and 100k-fan scaling analysis, and [db/migrations/001_initial.sql](./db/migrations/001_initial.sql) for the PostgreSQL multi-instance schema blueprint.
