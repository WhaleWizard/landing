-- Speeds the established display order and MAX(id). Do not impose uniqueness
-- without first auditing existing data, and do not depend on optional SEO tables.
CREATE INDEX IF NOT EXISTS idx_articles_internal_id ON articles(id);
