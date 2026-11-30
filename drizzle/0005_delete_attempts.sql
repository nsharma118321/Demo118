CREATE TABLE archive_delete_attempts (id TEXT PRIMARY KEY REFERENCES stock_archives(id) ON DELETE CASCADE, window INTEGER NOT NULL, attempts INTEGER NOT NULL);
