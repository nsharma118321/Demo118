CREATE TABLE stock_archives (id TEXT PRIMARY KEY, scope TEXT NOT NULL, name TEXT NOT NULL, bytes INTEGER NOT NULL, upload_id TEXT NOT NULL, phase TEXT NOT NULL DEFAULT 'uploading', summary TEXT, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX stock_archives_scope ON stock_archives(scope,created DESC);
CREATE TABLE stock_parts (archive_id TEXT NOT NULL REFERENCES stock_archives(id) ON DELETE CASCADE, number INTEGER NOT NULL, etag TEXT NOT NULL, PRIMARY KEY(archive_id,number));
