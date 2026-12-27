-- Пересчёт статуса счёта при сторнировании оплаты и при изменении суммы счёта (F-MP05-002).
-- Если после отмены дубля оставшиеся активные поступления полностью покрывают
-- сумму счёта, статус остаётся 'paid' с датой последнего активного платежа.

DROP TRIGGER IF EXISTS payment_void_sync;

CREATE TRIGGER payment_void_sync AFTER UPDATE OF voided_at ON invoice_payments
WHEN OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL
BEGIN
  UPDATE invoices SET
    status = CASE WHEN amount > 0 AND CAST(round(amount * 100) AS INTEGER) <=
      (SELECT COALESCE(sum(amount_cents), 0) FROM invoice_payments WHERE invoice_id = NEW.invoice_id AND voided_at IS NULL)
      THEN 'paid' ELSE 'issued' END,
    paid_at = CASE WHEN amount > 0 AND CAST(round(amount * 100) AS INTEGER) <=
      (SELECT COALESCE(sum(amount_cents), 0) FROM invoice_payments WHERE invoice_id = NEW.invoice_id AND voided_at IS NULL)
      THEN (SELECT max(paid_on) FROM invoice_payments WHERE invoice_id = NEW.invoice_id AND voided_at IS NULL) ELSE NULL END,
    updated_at = datetime('now')
  WHERE id = NEW.invoice_id AND status IN ('issued', 'paid');
END;

CREATE TRIGGER IF NOT EXISTS invoice_amount_sync AFTER UPDATE OF amount ON invoices
WHEN NEW.status IN ('issued', 'paid') AND NEW.amount > 0 AND OLD.amount != NEW.amount
BEGIN
  UPDATE invoices SET
    status = CASE WHEN CAST(round(NEW.amount * 100) AS INTEGER) <=
      (SELECT COALESCE(sum(amount_cents), 0) FROM invoice_payments WHERE invoice_id = NEW.id AND voided_at IS NULL)
      THEN 'paid' ELSE 'issued' END,
    paid_at = CASE WHEN CAST(round(NEW.amount * 100) AS INTEGER) <=
      (SELECT COALESCE(sum(amount_cents), 0) FROM invoice_payments WHERE invoice_id = NEW.id AND voided_at IS NULL)
      THEN (SELECT max(paid_on) FROM invoice_payments WHERE invoice_id = NEW.id AND voided_at IS NULL) ELSE NULL END,
    updated_at = datetime('now')
  WHERE id = NEW.id;
  UPDATE client_tasks SET done = 1, revision = revision + 1, updated_at = datetime('now')
  WHERE invoice_id = NEW.id AND done = 0
    AND EXISTS (SELECT 1 FROM invoices WHERE id = NEW.id AND status = 'paid');
END;
