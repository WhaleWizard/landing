-- Start recording changes when installed. No inferred start dates or historical backfill.
CREATE TABLE IF NOT EXISTS ww_contract_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  work_id INTEGER REFERENCES client_work(id) ON DELETE CASCADE,
  changed_at TEXT NOT NULL DEFAULT (datetime('now')),
  old_status TEXT NOT NULL,
  new_status TEXT NOT NULL,
  old_amount REAL,
  old_currency TEXT,
  new_amount REAL,
  new_currency TEXT
);
CREATE INDEX IF NOT EXISTS idx_ww_contract_client ON ww_contract_changes(client_id);
CREATE INDEX IF NOT EXISTS idx_ww_contract_work ON ww_contract_changes(work_id);

-- Only record changed terms. An update to an unrelated field or a save of identical terms is a no-op.
CREATE TRIGGER IF NOT EXISTS ww_project_terms AFTER UPDATE OF amount,currency,status,billing ON client_work
WHEN (OLD.billing='monthly' OR NEW.billing='monthly') AND
  (OLD.amount IS NOT NEW.amount OR OLD.currency IS NOT NEW.currency OR OLD.status IS NOT NEW.status OR OLD.billing IS NOT NEW.billing)
BEGIN
  INSERT INTO ww_contract_changes(client_id,work_id,old_status,new_status,old_amount,old_currency,new_amount,new_currency)
  VALUES (NEW.client_id,NEW.id,OLD.status,NEW.status,
    CASE WHEN OLD.billing='monthly' THEN OLD.amount END,OLD.currency,
    CASE WHEN NEW.billing='monthly' THEN NEW.amount END,NEW.currency);
END;

CREATE TRIGGER IF NOT EXISTS ww_client_terms AFTER UPDATE OF retainer_amount,retainer_currency,status,relationship_type ON clients
WHEN (OLD.relationship_type<>'one_off' OR NEW.relationship_type<>'one_off') AND
  (OLD.retainer_amount IS NOT NEW.retainer_amount OR OLD.retainer_currency IS NOT NEW.retainer_currency
  OR OLD.status IS NOT NEW.status OR OLD.relationship_type IS NOT NEW.relationship_type)
BEGIN
  INSERT INTO ww_contract_changes(client_id,old_status,new_status,old_amount,old_currency,new_amount,new_currency)
  VALUES (NEW.id,OLD.status,NEW.status,
    CASE WHEN OLD.relationship_type<>'one_off' THEN OLD.retainer_amount END,OLD.retainer_currency,
    CASE WHEN NEW.relationship_type<>'one_off' THEN NEW.retainer_amount END,NEW.retainer_currency);
END;
