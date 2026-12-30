-- Changes to the advertiser's own campaigns, and explicit placement registration.
-- A quartet is reserved even after archiving. Reusing it rewrites attribution.
CREATE TABLE IF NOT EXISTS ww_placements (
  id TEXT PRIMARY KEY NOT NULL,
  scope TEXT NOT NULL CHECK(scope IN ('own','project')),
  work_id INTEGER REFERENCES client_work(id) ON DELETE CASCADE,
  asset_url TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  version TEXT NOT NULL,
  source TEXT NOT NULL,
  medium TEXT NOT NULL,
  campaign TEXT NOT NULL,
  content TEXT NOT NULL,
  landing TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1,
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK((scope='own' AND work_id IS NULL) OR (scope='project' AND work_id IS NOT NULL)),
  UNIQUE(source,medium,campaign,content)
);
CREATE INDEX IF NOT EXISTS ww_placements_project ON ww_placements(work_id);
CREATE TABLE IF NOT EXISTS ww_ad_days (
  placement_id TEXT NOT NULL REFERENCES ww_placements(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  impressions INTEGER NOT NULL CHECK(impressions >= 0),
  clicks INTEGER NOT NULL CHECK(clicks >= 0),
  spend_cents INTEGER CHECK(spend_cents >= 0),
  currency TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(placement_id,day)
);
CREATE TABLE IF NOT EXISTS ww_experiments (
  id TEXT PRIMARY KEY NOT NULL,
  day TEXT NOT NULL,
  title TEXT NOT NULL,
  context TEXT NOT NULL DEFAULT '',
  decision TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS ww_experiments_day ON ww_experiments(day);
