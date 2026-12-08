-- PayLink Financial & Ledger Immutability and Primary-Key Protection Triggers
-- Additive migration (does not alter applied initial migration).
-- Enforces approved decisions:
-- - Append-only immutability on ledger_entries (no UPDATE, no DELETE)
-- - Immutability on posted journal_transactions (no DELETE, no UPDATE once POSTED, no PK update)
-- - Immutability on terminal wallet_funding_transactions (no DELETE, no UPDATE once COMPLETED/FAILED, no PK update)
-- - Primary-key update restriction on financial tables (wallets, ledger_accounts, fee_configurations)

CREATE OR REPLACE FUNCTION prevent_ledger_entry_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Financial immutability violation: ledger_entries records cannot be updated or deleted'
    USING ERRCODE = '23000';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_ledger_entries_immutable ON "ledger_entries";
CREATE TRIGGER trg_ledger_entries_immutable
  BEFORE UPDATE OR DELETE ON "ledger_entries"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_ledger_entry_mutation();

CREATE OR REPLACE FUNCTION prevent_journal_transaction_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Financial immutability violation: journal_transactions records cannot be deleted'
      USING ERRCODE = '23000';
  END IF;

  IF NEW."id" IS DISTINCT FROM OLD."id" THEN
    RAISE EXCEPTION 'Primary-key update violation: journal_transactions.id cannot be updated'
      USING ERRCODE = '23000';
  END IF;

  IF OLD."status" = 'POSTED' THEN
    RAISE EXCEPTION 'Financial immutability violation: posted journal_transactions records cannot be modified'
      USING ERRCODE = '23000';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_journal_transactions_immutable ON "journal_transactions";
CREATE TRIGGER trg_journal_transactions_immutable
  BEFORE UPDATE OR DELETE ON "journal_transactions"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_journal_transaction_mutation();

CREATE OR REPLACE FUNCTION prevent_wallet_funding_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Financial immutability violation: wallet_funding_transactions records cannot be deleted'
      USING ERRCODE = '23000';
  END IF;

  IF NEW."id" IS DISTINCT FROM OLD."id" THEN
    RAISE EXCEPTION 'Primary-key update violation: wallet_funding_transactions.id cannot be updated'
      USING ERRCODE = '23000';
  END IF;

  IF OLD."status" IN ('COMPLETED', 'FAILED') THEN
    RAISE EXCEPTION 'Financial immutability violation: terminal wallet_funding_transactions records cannot be modified'
      USING ERRCODE = '23000';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_wallet_funding_transactions_immutable ON "wallet_funding_transactions";
CREATE TRIGGER trg_wallet_funding_transactions_immutable
  BEFORE UPDATE OR DELETE ON "wallet_funding_transactions"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_wallet_funding_mutation();

CREATE OR REPLACE FUNCTION prevent_financial_pk_update()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id" THEN
    RAISE EXCEPTION 'Primary-key update violation: %.id cannot be updated', TG_TABLE_NAME
      USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_wallets_pk_immutable ON "wallets";
CREATE TRIGGER trg_wallets_pk_immutable
  BEFORE UPDATE ON "wallets"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_financial_pk_update();

DROP TRIGGER IF EXISTS trg_ledger_accounts_pk_immutable ON "ledger_accounts";
CREATE TRIGGER trg_ledger_accounts_pk_immutable
  BEFORE UPDATE ON "ledger_accounts"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_financial_pk_update();

DROP TRIGGER IF EXISTS trg_fee_configurations_pk_immutable ON "fee_configurations";
CREATE TRIGGER trg_fee_configurations_pk_immutable
  BEFORE UPDATE ON "fee_configurations"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_financial_pk_update();
