CREATE TABLE IF NOT EXISTS dashboard_destinations (
  repository_id INTEGER NOT NULL,
  message_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  PRIMARY KEY (repository_id, message_id)
);