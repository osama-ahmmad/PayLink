-- PayLink Audit Trail Immutability and Primary-Key Protection Trigger
-- (FR-25, NFR-AUD-01, APR-01, APR-03, APR-11, DEC-06)
-- Additive migration (does not alter any applied migration).
-- Enforces append-only immutability on audit_logs:
-- - Rejects every primary-key update (audit_logs.id)
-- - Rejects every UPDATE on audit_logs
-- - Rejects every DELETE on audit_logs

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."id" IS DISTINCT FROM OLD."id" THEN
    RAISE EXCEPTION 'Primary-key update violation: audit_logs.id cannot be updated'
      USING ERRCODE = '23000';
  END IF;

  RAISE EXCEPTION 'Audit immutability violation: audit_logs records cannot be updated or deleted'
    USING ERRCODE = '23000';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON "audit_logs";
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();
