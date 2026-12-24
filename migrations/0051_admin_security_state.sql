-- Local-first release: apply before enabling the corresponding Worker version.
-- Never stores passwords, tokens, IP addresses, codes or their plaintext.
CREATE TABLE IF NOT EXISTS admin_sessions (
  id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expiry ON admin_sessions(expires_at);
CREATE TABLE IF NOT EXISTS security_rate_windows (
  scope TEXT NOT NULL, subject TEXT NOT NULL, window_id INTEGER NOT NULL,
  hits INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  PRIMARY KEY (scope, subject, window_id)
);
CREATE INDEX IF NOT EXISTS idx_security_rate_expiry ON security_rate_windows(expires_at);
CREATE TRIGGER IF NOT EXISTS ww_sessions_after_2fa_enable
AFTER UPDATE OF enabled_at ON admin_2fa
WHEN OLD.enabled_at IS NOT NEW.enabled_at
BEGIN DELETE FROM admin_sessions; END;
CREATE TRIGGER IF NOT EXISTS ww_sessions_after_2fa_replace
AFTER INSERT ON admin_2fa WHEN NEW.enabled_at IS NOT NULL
BEGIN DELETE FROM admin_sessions; END;
CREATE TRIGGER IF NOT EXISTS ww_sessions_after_2fa_disable
AFTER DELETE ON admin_2fa
BEGIN DELETE FROM admin_sessions; END;
