-- 0049_seo_indexing.sql: Управление индексацией, Sitemap и очередью поисковых систем
-- Хранит настройки ежедневной авто-индексации в конце дня, состояние каждого
-- канонического URL (IndexNow, Google URL Inspection, Bing, Яндекс) и журнал запусков.

CREATE TABLE IF NOT EXISTS seo_indexing_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  auto_enabled INTEGER NOT NULL DEFAULT 1,
  schedule_hour INTEGER NOT NULL DEFAULT 22,
  schedule_minute INTEGER NOT NULL DEFAULT 30,
  daily_limit INTEGER NOT NULL DEFAULT 20,
  ping_indexnow INTEGER NOT NULL DEFAULT 1,
  ping_gsc_sitemap INTEGER NOT NULL DEFAULT 1,
  ping_bing_api INTEGER NOT NULL DEFAULT 0,
  ping_yandex_api INTEGER NOT NULL DEFAULT 0,
  trigger_deploy_hook INTEGER NOT NULL DEFAULT 1,
  last_auto_run_day TEXT,
  last_auto_run_at TEXT,
  last_deploy_hook_at TEXT,
  last_gsc_sitemap_at TEXT,
  last_gsc_sitemap_status TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS seo_indexing_urls (
  url TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  content_stamp TEXT,
  indexnow_status TEXT,
  indexnow_sent_at TEXT,
  indexnow_stamp TEXT,
  indexnow_error TEXT,
  bing_status TEXT,
  bing_sent_at TEXT,
  bing_stamp TEXT,
  bing_error TEXT,
  yandex_status TEXT,
  yandex_sent_at TEXT,
  yandex_stamp TEXT,
  yandex_error TEXT,
  google_verdict TEXT,
  google_coverage_state TEXT,
  google_indexing_state TEXT,
  google_last_crawl_at TEXT,
  google_canonical TEXT,
  google_inspected_at TEXT,
  google_error TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS seo_indexing_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trigger_source TEXT NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  urls_count INTEGER NOT NULL DEFAULT 0,
  urls_json TEXT,
  summary TEXT NOT NULL,
  details_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_seo_indexing_urls_path ON seo_indexing_urls(path);
CREATE INDEX IF NOT EXISTS idx_seo_indexing_runs_created ON seo_indexing_runs(created_at DESC);
