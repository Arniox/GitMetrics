-- Public cumulative installation statistics. Do not store raw repository or message IDs.
CREATE TABLE IF NOT EXISTS dashboard_installations (
  dashboard_hash TEXT PRIMARY KEY,
  repository_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS dashboard_installations_repo ON dashboard_installations(repository_hash);
