-- Attribution only. Never alter an invoice, a receipt, a lead or its tags here.
-- Keep a revision after unlink so a delayed request cannot replay an earlier decision.
CREATE TABLE IF NOT EXISTS ww_receipt_links (
  payment_id INTEGER PRIMARY KEY REFERENCES invoice_payments(id) ON DELETE CASCADE,
  lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  placement_id TEXT REFERENCES ww_placements(id) ON DELETE SET NULL,
  placement_revision INTEGER,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ww_receipt_lead ON ww_receipt_links(lead_id);
CREATE INDEX IF NOT EXISTS idx_ww_receipt_placement ON ww_receipt_links(placement_id);
