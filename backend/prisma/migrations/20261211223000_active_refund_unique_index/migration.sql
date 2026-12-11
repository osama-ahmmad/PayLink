-- PayLink Additive Migration: Active Completed-Payment Refund Uniqueness (DEF-05, NFR-CORR-01)
-- Enforces at most one active (INITIATED or COMPLETED) refund_transactions row per payment_id
-- while permitting retry/audit retention if a previous refund attempt transitioned to FAILED.
-- Preserves all applied migrations, immutability triggers, no-cascade FK policies, and PK rules.

CREATE UNIQUE INDEX IF NOT EXISTS "refund_transactions_active_payment_uidx"
  ON "refund_transactions" ("payment_id")
  WHERE "status" IN ('INITIATED', 'COMPLETED');
