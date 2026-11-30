CREATE TABLE paper_trials (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, enrollment TEXT NOT NULL,
  symbol TEXT NOT NULL, candidate INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL
);
CREATE INDEX paper_trials_scope ON paper_trials(scope,enrollment DESC);
