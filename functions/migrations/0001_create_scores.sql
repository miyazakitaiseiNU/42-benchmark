CREATE TABLE scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mode TEXT NOT NULL CHECK (mode IN ('single', 'multi')),
  cpu_name TEXT NOT NULL CHECK (length(cpu_name) BETWEEN 1 AND 80),
  range_n INTEGER NOT NULL,
  thread_count INTEGER NOT NULL CHECK (thread_count BETWEEN 1 AND 1024),
  repetitions INTEGER NOT NULL CHECK (repetitions = 3),
  average_rate REAL NOT NULL CHECK (average_rate > 0),
  fastest_rate REAL NOT NULL CHECK (fastest_rate >= average_rate),
  slowest_rate REAL NOT NULL CHECK (slowest_rate > 0 AND slowest_rate <= average_rate),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (
    (mode = 'single' AND range_n = 10000 AND thread_count = 1) OR
    (mode = 'multi' AND range_n = 20000)
  )
);

CREATE INDEX scores_ranking ON scores (mode, average_rate DESC, created_at ASC, id ASC);

CREATE TABLE submission_limits (
  ip_hash TEXT PRIMARY KEY,
  last_submitted_at INTEGER NOT NULL
);

CREATE INDEX submission_limits_expiry ON submission_limits (last_submitted_at);
