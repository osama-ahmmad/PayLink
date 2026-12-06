# PayLink ERD (Chen notation, Mermaid)

Rectangle = entity, oval = attribute (underlined = PK), diamond = relationship, dashed rectangle = entity defined in another diagram.
Database table and column names use `snake_case`; Prisma model identifiers use `PascalCase`. Foreign keys are shown as relationships (not as attributes), and `created_at`/`updated_at` are omitted for readability.

## 1. Identity, KYC & Limits

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial, sans-serif","fontSize":"13px","lineColor":"#475569"},"flowchart":{"curve":"linear","nodeSpacing":25,"rankSpacing":45}}}%%
flowchart LR
  U["<b>users</b>"]:::ent
  U_pk(["<u>id</u>"]):::attr --- U
  U_a0(["email"]):::attr --- U
  U_a1(["phone_number"]):::attr --- U
  U_a2(["password_hash"]):::attr --- U
  U_a3(["full_name"]):::attr --- U
  U_a4(["role"]):::attr --- U
  U_a5(["verification_tier"]):::attr --- U
  U_a6(["status"]):::attr --- U
  U_a7(["kyc_status"]):::attr --- U
  U_a8(["velocity_blocked_until"]):::attr --- U
  K["<b>kyc_submissions</b>"]:::ent
  K_pk(["<u>id</u>"]):::attr --- K
  K_a0(["document_type"]):::attr --- K
  K_a1(["document_reference"]):::attr --- K
  K_a2(["status"]):::attr --- K
  K_a3(["review_note"]):::attr --- K
  K_a4(["submitted_at"]):::attr --- K
  K_a5(["reviewed_at"]):::attr --- K
  W["<b>wallets</b>"]:::ent
  W_pk(["<u>id</u>"]):::attr --- W
  W_a0(["currency"]):::attr --- W
  LC["<b>limit_configurations</b>"]:::ent
  LC_pk(["<u>id</u>"]):::attr --- LC
  LC_a0(["verification_tier"]):::attr --- LC
  LC_a1(["daily_payment_limit"]):::attr --- LC
  LA["ledger_accounts"]:::ref
  r0{"owns"}:::rel
  U ---|1| r0 ---|1| W
  r1{"submits"}:::rel
  U ---|1| r1 ---|N| K
  r1b{"reviews (Admin only; optional reviewer)"}:::rel
  U ---|0..1| r1b ---|N| K
  r2{"limited by"}:::rel
  U ---|1| r2 ---|N| LC
  r3{"wallet mapping (wallet accounts only; cardinality / nullable FK TBD)"}:::rel
  W --- r3 --- LA
  classDef ent fill:#fff,stroke:#111,stroke-width:2px,color:#111;
  classDef ref fill:#fff,stroke:#777,stroke-width:1.5px,stroke-dasharray:5 4,color:#555;
  classDef attr fill:#fff,stroke:#111,stroke-width:1px,color:#111,font-size:12px;
  classDef rel fill:#fff,stroke:#111,stroke-width:1.5px,color:#111,font-size:12px;
```

## 2. Wallet & Double-Entry Ledger

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial, sans-serif","fontSize":"13px","lineColor":"#475569"},"flowchart":{"curve":"linear","nodeSpacing":25,"rankSpacing":45}}}%%
flowchart LR
  LA["<b>ledger_accounts</b>"]:::ent
  LA_pk(["<u>id</u>"]):::attr --- LA
  LA_a0(["account_code"]):::attr --- LA
  LA_a1(["account_type"]):::attr --- LA
  LA_a2(["normal_side"]):::attr --- LA
  LA_a3(["currency"]):::attr --- LA
  LA_a4(["balance_bucket"]):::attr --- LA
  JT["<b>journal_transactions</b>"]:::ent
  JT_pk(["<u>id</u>"]):::attr --- JT
  JT_a0(["reference_number"]):::attr --- JT
  JT_a1(["transaction_type"]):::attr --- JT
  JT_a2(["status"]):::attr --- JT
  JT_a3(["description"]):::attr --- JT
  LE["<b>ledger_entries</b>"]:::ent
  LE_pk(["<u>id</u>"]):::attr --- LE
  LE_a0(["entry_side"]):::attr --- LE
  LE_a1(["amount"]):::attr --- LE
  WF["<b>wallet_funding_transactions</b>"]:::ent
  WF_pk(["<u>id</u>"]):::attr --- WF
  WF_a0(["reference_number"]):::attr --- WF
  WF_a1(["idempotency_key"]):::attr --- WF
  WF_a2(["transaction_type"]):::attr --- WF
  WF_a3(["amount"]):::attr --- WF
  WF_a4(["status"]):::attr --- WF
  WF_a5(["external_reference"]):::attr --- WF
  WF_a6(["completed_at"]):::attr --- WF
  W["wallets"]:::ref
  P["payments"]:::ref
  R["refund_transactions"]:::ref
  U["users"]:::ref
  r1{"posted to"}:::rel
  LA ---|1| r1 ---|N| LE
  r2{"groups"}:::rel
  JT ---|1| r2 ---|N| LE
  r3{"journals"}:::rel
  WF ---|1| r3 ---|N| JT
  r4{"journals"}:::rel
  P ---|1| r4 ---|N| JT
  r5{"journals"}:::rel
  R ---|1| r5 ---|N| JT
  r6{"transfers"}:::rel
  W ---|1| r6 ---|N| WF
  r7{"initiates"}:::rel
  U ---|1| r7 ---|N| WF
  classDef ent fill:#fff,stroke:#111,stroke-width:2px,color:#111;
  classDef ref fill:#fff,stroke:#777,stroke-width:1.5px,stroke-dasharray:5 4,color:#555;
  classDef attr fill:#fff,stroke:#111,stroke-width:1px,color:#111,font-size:12px;
  classDef rel fill:#fff,stroke:#111,stroke-width:1.5px,color:#111,font-size:12px;
```

## 3. Billers & Payments

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial, sans-serif","fontSize":"13px","lineColor":"#475569"},"flowchart":{"curve":"linear","nodeSpacing":25,"rankSpacing":45}}}%%
flowchart LR
  B["<b>billers</b>"]:::ent
  B_pk(["<u>id</u>"]):::attr --- B
  B_a0(["code"]):::attr --- B
  B_a1(["name"]):::attr --- B
  B_a2(["category"]):::attr --- B
  B_a3(["protocol"]):::attr --- B
  B_a4(["status"]):::attr --- B
  B_a5(["endpoint_config"]):::attr --- B
  BS["<b>biller_service_schemas</b>"]:::ent
  BS_pk(["<u>id</u>"]):::attr --- BS
  BS_a0(["field_name"]):::attr --- BS
  BS_a1(["field_label"]):::attr --- BS
  BS_a2(["field_type"]):::attr --- BS
  BS_a3(["is_required"]):::attr --- BS
  BS_a4(["validation_regex"]):::attr --- BS
  BI["<b>bill_inquiries</b>"]:::ent
  BI_pk(["<u>id</u>"]):::attr --- BI
  BI_a0(["inquiry_reference"]):::attr --- BI
  BI_a1(["bill_reference"]):::attr --- BI
  BI_a2(["inquiry_data"]):::attr --- BI
  BI_a3(["outstanding_amount"]):::attr --- BI
  BI_a4(["fee_amount"]):::attr --- BI
  BI_a5(["total_due"]):::attr --- BI
  BI_a6(["status"]):::attr --- BI
  BI_a7(["expires_at"]):::attr --- BI
  P["<b>payments</b>"]:::ent
  P_pk(["<u>id</u>"]):::attr --- P
  P_a0(["idempotency_key"]):::attr --- P
  P_a1(["payment_reference"]):::attr --- P
  P_a2(["bill_reference"]):::attr --- P
  P_a3(["bill_amount"]):::attr --- P
  P_a4(["service_fee"]):::attr --- P
  P_a5(["agent_commission"]):::attr --- P
  P_a6(["total_amount"]):::attr --- P
  P_a7(["status"]):::attr --- P
  P_a8(["external_transaction_reference"]):::attr --- P
  P_a9(["retry_count"]):::attr --- P
  P_a10(["next_retry_at"]):::attr --- P
  P_a11(["completed_at"]):::attr --- P
  PH["<b>payment_state_history</b>"]:::ent
  PH_pk(["<u>id</u>"]):::attr --- PH
  PH_a0(["from_status"]):::attr --- PH
  PH_a1(["to_status"]):::attr --- PH
  PH_a2(["actor_type"]):::attr --- PH
  PH_a3(["actor_id"]):::attr --- PH
  PH_a4(["reason"]):::attr --- PH
  PH_a5(["changed_at"]):::attr --- PH
  PC["<b>payment_callbacks</b>"]:::ent
  PC_pk(["<u>id</u>"]):::attr --- PC
  PC_a0(["external_event_id"]):::attr --- PC
  PC_a1(["external_transaction_reference"]):::attr --- PC
  PC_a2(["event_type"]):::attr --- PC
  PC_a3(["payload"]):::attr --- PC
  PC_a4(["signature_valid"]):::attr --- PC
  PC_a5(["processing_status"]):::attr --- PC
  PC_a6(["received_at"]):::attr --- PC
  PC_a7(["processed_at"]):::attr --- PC
  AP["<b>agent_payment_approvals</b>"]:::ent
  AP_pk(["<u>id</u>"]):::attr --- AP
  AP_a0(["otp_hash"]):::attr --- AP
  AP_a1(["status"]):::attr --- AP
  AP_a2(["attempt_count"]):::attr --- AP
  AP_a3(["expires_at"]):::attr --- AP
  AP_a4(["verified_at"]):::attr --- AP
  R["<b>refund_transactions</b>"]:::ent
  R_pk(["<u>id</u>"]):::attr --- R
  R_a0(["refund_amount"]):::attr --- R
  R_a1(["status"]):::attr --- R
  R_a2(["reason"]):::attr --- R
  R_a3(["biller_cancellation_status"]):::attr --- R
  D["<b>dispute_tickets</b>"]:::ent
  D_pk(["<u>id</u>"]):::attr --- D
  D_a0(["reason"]):::attr --- D
  D_a1(["status"]):::attr --- D
  D_a2(["created_at"]):::attr --- D
  D_a3(["resolved_at"]):::attr --- D
  U["users"]:::ref
  W["wallets"]:::ref
  r0{"defines"}:::rel
  B ---|1| r0 ---|N| BS
  r1{"requests"}:::rel
  U ---|1| r1 ---|N| BI
  r1b{"serves inquiry"}:::rel
  B ---|1| r1b ---|1..N| BI
  r2{"leads to"}:::rel
  BI ---|1| r2 ---|1| P
  r3{"processes"}:::rel
  B ---|1| r3 ---|N| P
  r4{"pays"}:::rel
  U ---|1| r4 ---|N| P
  r5{"funds"}:::rel
  W ---|1| r5 ---|N| P
  r5b{"agent wallet / commission destination (optional)"}:::rel
  W ---|0..1| r5b ---|N| P
  r6{"tracks"}:::rel
  P ---|1| r6 ---|N| PH
  r7{"receives"}:::rel
  P ---|1| r7 ---|N| PC
  r8{"authorized by"}:::rel
  P ---|1| r8 ---|N| AP
  r9{"refunded by"}:::rel
  P ---|1| r9 ---|N| R
  r10{"has dispute ticket"}:::rel
  P ---|1| r10 ---|0..1| D
  r11{"requested by"}:::rel
  U ---|1| r11 ---|N| D
  r12{"reviewed by (Admin only)"}:::rel
  U ---|0..1| r12 ---|N| D
  r13{"may produce refund"}:::rel
  D ---|1| r13 ---|0..1| R
  classDef ent fill:#fff,stroke:#111,stroke-width:2px,color:#111;
  classDef ref fill:#fff,stroke:#777,stroke-width:1.5px,stroke-dasharray:5 4,color:#555;
  classDef attr fill:#fff,stroke:#111,stroke-width:1px,color:#111,font-size:12px;
  classDef rel fill:#fff,stroke:#111,stroke-width:1.5px,color:#111,font-size:12px;
```

## 4. Fees, Audit, Notifications & Events

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial, sans-serif","fontSize":"13px","lineColor":"#475569"},"flowchart":{"curve":"linear","nodeSpacing":25,"rankSpacing":45}}}%%
flowchart LR
  FC["<b>fee_configurations</b>"]:::ent
  FC_pk(["<u>id</u>"]):::attr --- FC
  FC_a0(["fee_type"]):::attr --- FC
  FC_a1(["fixed_amount"]):::attr --- FC
  FC_a2(["percentage_rate"]):::attr --- FC
  FC_a3(["min_fee"]):::attr --- FC
  FC_a4(["tier_threshold"]):::attr --- FC
  FC_a5(["tier_low_fee"]):::attr --- FC
  FC_a6(["tier_high_fee"]):::attr --- FC
  PR["<b>promotions</b>"]:::ent
  PR_pk(["<u>id</u>"]):::attr --- PR
  PR_a0(["is_promo_active"]):::attr --- PR
  PR_a1(["promo_fee_override"]):::attr --- PR
  PR_a2(["promo_starts_at"]):::attr --- PR
  PR_a3(["promo_ends_at"]):::attr --- PR
  AL["<b>audit_logs</b>"]:::ent
  AL_pk(["<u>id</u>"]):::attr --- AL
  AL_a0(["actor_type"]):::attr --- AL
  AL_a1(["action"]):::attr --- AL
  AL_a2(["entity_type"]):::attr --- AL
  AL_a3(["entity_id"]):::attr --- AL
  AL_a4(["before_state"]):::attr --- AL
  AL_a5(["after_state"]):::attr --- AL
  AL_a6(["rationale"]):::attr --- AL
  AL_a7(["ip_address"]):::attr --- AL
  AL_a8(["correlation_id"]):::attr --- AL
  N["<b>notifications</b>"]:::ent
  N_pk(["<u>id</u>"]):::attr --- N
  N_a0(["channel"]):::attr --- N
  N_a1(["destination"]):::attr --- N
  N_a2(["message_body"]):::attr --- N
  N_a3(["status"]):::attr --- N
  N_a4(["retry_count"]):::attr --- N
  N_a5(["next_retry_at"]):::attr --- N
  N_a6(["last_error"]):::attr --- N
  N_a7(["sent_at"]):::attr --- N
  OE["<b>outbox_events</b>"]:::ent
  OE_pk(["<u>id</u>"]):::attr --- OE
  OE_a0(["aggregate_type"]):::attr --- OE
  OE_a1(["aggregate_id"]):::attr --- OE
  OE_a2(["event_type"]):::attr --- OE
  OE_a3(["payload"]):::attr --- OE
  OE_a4(["status"]):::attr --- OE
  OE_a5(["retry_count"]):::attr --- OE
  OE_a6(["next_attempt_at"]):::attr --- OE
  OE_a7(["published_at"]):::attr --- OE
  B["billers"]:::ref
  U["users"]:::ref
  LE["ledger_entries"]:::ref
  P["payments"]:::ref
  r0{"priced by"}:::rel
  B ---|1| r0 ---|N| FC
  r6{"designates biller; per-biller cardinality TBD"}:::rel
  B --- r6 --- PR
  r1{"performs"}:::rel
  U ---|1| r1 ---|N| AL
  r2{"traced by"}:::rel
  LE ---|1| r2 ---|1| AL
  r3{"gets"}:::rel
  U ---|1| r3 ---|N| N
  r4{"notifies"}:::rel
  P ---|1| r4 ---|N| N
  r5{"triggers"}:::rel
  OE ---|1| r5 ---|N| N
  classDef ent fill:#fff,stroke:#111,stroke-width:2px,color:#111;
  classDef ref fill:#fff,stroke:#777,stroke-width:1.5px,stroke-dasharray:5 4,color:#555;
  classDef attr fill:#fff,stroke:#111,stroke-width:1px,color:#111,font-size:12px;
  classDef rel fill:#fff,stroke:#111,stroke-width:1.5px,color:#111,font-size:12px;
```

## 5. Settlement & Reconciliation

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial, sans-serif","fontSize":"13px","lineColor":"#475569"},"flowchart":{"curve":"linear","nodeSpacing":25,"rankSpacing":45}}}%%
flowchart LR
  SF["<b>settlement_files</b>"]:::ent
  SF_pk(["<u>id</u>"]):::attr --- SF
  SF_a0(["file_name"]):::attr --- SF
  SF_a1(["file_checksum"]):::attr --- SF
  SF_a2(["business_date"]):::attr --- SF
  SF_a3(["storage_key"]):::attr --- SF
  SF_a4(["status"]):::attr --- SF
  SF_a5(["record_count"]):::attr --- SF
  SF_a6(["received_at"]):::attr --- SF
  SF_a7(["processed_at"]):::attr --- SF
  RR["<b>reconciliation_reports</b>"]:::ent
  RR_pk(["<u>id</u>"]):::attr --- RR
  RR_a0(["report_date"]):::attr --- RR
  RR_a1(["total_records"]):::attr --- RR
  RR_a2(["matched_records"]):::attr --- RR
  RR_a3(["discrepancy_records"]):::attr --- RR
  RR_a4(["status"]):::attr --- RR
  RR_a5(["summary_json"]):::attr --- RR
  RE["<b>reconciliation_entries</b>"]:::ent
  RE_pk(["<u>id</u>"]):::attr --- RE
  RE_a0(["biller_transaction_ref"]):::attr --- RE
  RE_a1(["biller_status"]):::attr --- RE
  RE_a2(["internal_status"]):::attr --- RE
  RE_a3(["biller_amount"]):::attr --- RE
  RE_a4(["internal_amount"]):::attr --- RE
  RE_a5(["match_result"]):::attr --- RE
  RE_a6(["resolution_action"]):::attr --- RE
  B["billers"]:::ref
  P["payments"]:::ref
  r0{"supplies"}:::rel
  B ---|1| r0 ---|N| SF
  r1{"produces"}:::rel
  SF ---|1| r1 ---|1| RR
  r2{"lists"}:::rel
  RR ---|1| r2 ---|N| RE
  r3{"matched in"}:::rel
  P ---|1| r3 ---|N| RE
  classDef ent fill:#fff,stroke:#111,stroke-width:2px,color:#111;
  classDef ref fill:#fff,stroke:#777,stroke-width:1.5px,stroke-dasharray:5 4,color:#555;
  classDef attr fill:#fff,stroke:#111,stroke-width:1px,color:#111,font-size:12px;
  classDef rel fill:#fff,stroke:#111,stroke-width:1.5px,color:#111,font-size:12px;
```

## Database conventions and design constraints

- Every entity `id` is a PostgreSQL `BIGINT` identity primary key. Foreign-key IDs are `BIGINT`; primary-key updates are prohibited in practice. The choice between `GENERATED ALWAYS` and `GENERATED BY DEFAULT` identity mode remains unspecified. Prisma model names are PascalCase; database table and column names are snake_case.
- Monetary amounts, fees, rates, and percentages use exact `DECIMAL`; precision and scale are intentionally unspecified pending team approval. Date/time attributes use `TIMESTAMPTZ` stored in UTC. Boolean attributes remain booleans. Status and other documented categorical fields use their existing `ENUM` definitions; this ERD introduces no new enum values.
- `ledger_entries` references exactly one `ledger_accounts` row; `account_code` and `balance_bucket` are account-level attributes on `ledger_accounts`, not duplicated on entries.
- A `bill_inquiries` row must reference exactly one `billers` row (`biller_id NOT NULL`); a biller has one or more inquiries. `payments.agent_wallet_id` is nullable and points to `wallets` for agent-assisted payment/commission flow; the regular payment-funding wallet relationship remains separate.
- A `dispute_tickets` row belongs to one payment and one requesting user. A payment may have zero or one dispute ticket, following the class diagram. A ticket may produce zero or one `refund_transactions` row; a rejected dispute does not itself imply a refund. `dispute_tickets` remain distinct from refund transactions.
- `kyc_submissions.user_id` is mandatory. `reviewed_by_user_id` is nullable; `PENDING` requires NULL, while `APPROVED` and `REJECTED` require an authorized Admin user. No additional KYC submission statuses are implied.
- The corresponding `BIGINT` foreign-key columns represented by the relationship edges include `ledger_entries.ledger_account_id`, `dispute_tickets.payment_id`, `dispute_tickets.requested_by_user_id`, `dispute_tickets.reviewed_by_user_id`, `refund_transactions.payment_id`, `refund_transactions.dispute_ticket_id`, and `promotions.biller_id`; nullable FKs remain nullable as specified above.
- A promotion designates a biller, but the number of promotions allowed per biller is unresolved. The requirements do not determine whether a promotion references a particular fee configuration or applies to all fee configurations for that biller; no direct promotion-to-fee-configuration relationship is asserted.
- Wallet linkage applies only to wallet-specific ledger accounts. Whether `wallet_id` is nullable and whether a wallet may map to one or multiple ledger accounts remain unresolved; the relationship is intentionally shown without cardinalities.
- UC-06 does not define the complete dispute status enum or an exact permitted dispute timeframe; its “e.g., within 30 days” is illustrative, not an approved retention or eligibility rule.
- FR-02 and ASM-06 allow Support or Admin to approve KYC, while this approved design requires an Admin reviewer. The Admin-only FK constraint follows the approved design; the requirements need reconciliation.

### Referential actions and record retention

| Record / relationship | Rule |
| --- | --- |
| User deletion | Deactivate/soft-delete; preserve linked financial and audit history. |
| Financial and ledger records | `RESTRICT`; never cascade-delete. |
| Optional foreign keys | `SET NULL` only where the reference is genuinely optional and clearing it does not erase required financial history. |
| Disposable dependent data | `CASCADE` only where the dependent data is disposable and non-financial; none of the relationships above is designated for cascade deletion. |
| Audit records | Immutable and never automatically deleted. |
| Primary-key updates | Prohibited in practice. |
| Financial history | Retain according to an approved policy; no retention period is specified here. |

Audit log attributes and relationships are intentionally preserved from the existing ERD: `actor_type`, action/entity details, before/after state and rationale, the user-to-audit relationship, and the existing one-to-one ledger-entry trace. No audit-log redesign is implied.
