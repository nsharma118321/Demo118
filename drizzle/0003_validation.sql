CREATE TABLE validation_studies (
  id TEXT PRIMARY KEY,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  shortlist TEXT NOT NULL,
  result TEXT
);
