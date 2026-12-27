-- Krikbuzz Live PostgreSQL schema migration (multi-instance deployment blueprint)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('fan', 'admin')) DEFAULT 'fan',
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS match_states (
  match_id TEXT PRIMARY KEY,
  cycle INTEGER NOT NULL DEFAULT 1,
  seq BIGINT NOT NULL DEFAULT 0,
  innings SMALLINT NOT NULL DEFAULT 1 CHECK (innings IN (1, 2)),
  paused BOOLEAN NOT NULL DEFAULT FALSE,
  state_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS balls (
  match_id TEXT NOT NULL REFERENCES match_states(match_id) ON DELETE CASCADE,
  seq BIGINT NOT NULL,
  cycle INTEGER NOT NULL,
  innings SMALLINT NOT NULL CHECK (innings IN (1, 2)),
  over_number SMALLINT NOT NULL,
  ball_in_over SMALLINT NOT NULL,
  legal_ball BOOLEAN NOT NULL,
  total_runs SMALLINT NOT NULL,
  wicket BOOLEAN NOT NULL,
  fact_hash TEXT NOT NULL,
  commentary TEXT NOT NULL,
  commentary_source TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (match_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_innings
  ON balls (match_id, cycle, innings, over_number);

CREATE TABLE IF NOT EXISTS commentary_cache (
  fact_hash TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS predictions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES match_states(match_id) ON DELETE CASCADE,
  cycle INTEGER NOT NULL,
  innings SMALLINT NOT NULL CHECK (innings IN (1, 2)),
  over_number SMALLINT NOT NULL CHECK (over_number BETWEEN 1 AND 20),
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'scored', 'void')) DEFAULT 'pending',
  actual_runs SMALLINT,
  points SMALLINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  scored_at TIMESTAMPTZ,
  UNIQUE (user_id, match_id, cycle, innings, over_number)
);

CREATE INDEX IF NOT EXISTS idx_predictions_leaderboard
  ON predictions (match_id, cycle, status, user_id);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES match_states(match_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_match_created
  ON chat_messages (match_id, created_at DESC);
