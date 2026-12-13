-- 0050_adaptive_publishing.sql: Автопилот темпа публикаций и SEO-фильтр очереди
-- Хранит настройки адаптивного темпа (2-3/день базовый, 4-5/день при индексации Google >= 90%,
-- пауза при просадке < 75%) и журнал решений автопилота.

CREATE TABLE IF NOT EXISTS editorial_autopilot_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  autopilot_enabled INTEGER NOT NULL DEFAULT 0,
  min_per_day INTEGER NOT NULL DEFAULT 2,
  boost_per_day INTEGER NOT NULL DEFAULT 4,
  boost_threshold_pct INTEGER NOT NULL DEFAULT 90,
  pause_threshold_pct INTEGER NOT NULL DEFAULT 75,
  prepublish_seo_gate INTEGER NOT NULL DEFAULT 1,
  current_mode TEXT NOT NULL DEFAULT 'steady',
  last_mode_change_at TEXT,
  last_evaluated_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS editorial_autopilot_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trigger_source TEXT NOT NULL,
  previous_mode TEXT NOT NULL,
  next_mode TEXT NOT NULL,
  overall_index_rate_pct REAL,
  recent_index_rate_pct REAL,
  checked_count INTEGER NOT NULL DEFAULT 0,
  rescheduled_count INTEGER NOT NULL DEFAULT 0,
  blocked_gate_count INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL,
  details_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_editorial_autopilot_log_created
  ON editorial_autopilot_log(created_at DESC);
