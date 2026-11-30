CREATE TABLE historical_runs (id TEXT PRIMARY KEY, archive_id TEXT NOT NULL REFERENCES stock_archives(id) ON DELETE CASCADE, path TEXT NOT NULL, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, payload TEXT NOT NULL);
CREATE INDEX historical_runs_by_archive ON historical_runs(archive_id,created DESC);
