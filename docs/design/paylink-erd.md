# PayLink ERD (Chen notation, Mermaid)

Rectangle = entity, oval = attribute (underlined = PK), diamond = relationship, dashed rectangle = entity defined in another diagram.
Foreign keys are shown as relationships (not as attributes), and `created_at`/`updated_at` are omitted for readability.

## 1. Identity, KYC & Limits

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial, sans-serif","fontSize":"13px","lineColor":"#475569"},"flowchart":{"curve":"linear","nodeSpacing":25,"rankSpacing":45}}}%%
flowchart LR
  U["<b>USERS</b>"]:::ent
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
  K["<b>KYC_SUBMISSIONS</b>"]:::ent
  K_pk(["<u>id</u>"]):::attr --- K
  K_a0(["document_type"]):::attr --- K
  K_a1(["document_reference"]):::attr --- K
  K_a2(["status"]):::attr --- K
  K_a3(["review_note"]):::attr --- K
  K_a4(["submitted_at"]):::attr --- K
  K_a5(["reviewed_at"]):::attr --- K
  W["<b>WALLETS</b>"]:::ent
  W_pk(["<u>id</u>"]):::attr --- W
  W_a0(["currency"]):::attr --- W
  LC["<b>LIMIT_CONFIGURATIONS</b>"]:::ent
  LC_pk(["<u>id</u>"]):::attr --- LC
  LC_a0(["verification_tier"]):::attr --- LC
  LC_a1(["daily_payment_limit"]):::attr --- LC
  LA["LEDGER_ACCOUNTS"]:::ref
  r0{"owns"}:::rel
  U ---|1| r0 ---|1| W
  r1{"submits / reviews"}:::rel
  U ---|1| r1 ---|N| K
  r2{"limited by"}:::rel
  U ---|1| r2 ---|N| LC
  r3{"has"}:::rel
  W ---|1| r3 ---|N| LA
  classDef ent fill:#fff,stroke:#111,stroke-width:2px,color:#111;
  classDef ref fill:#fff,stroke:#777,stroke-width:1.5px,stroke-dasharray:5 4,color:#555;
  classDef attr fill:#fff,stroke:#111,stroke-width:1px,color:#111,font-size:12px;
  classDef rel fill:#fff,stroke:#111,stroke-width:1.5px,color:#111,font-size:12px;
```

## 2. Wallet & Double-Entry Ledger

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial, sans-serif","fontSize":"13px","lineColor":"#475569"},"flowchart":{"curve":"linear","nodeSpacing":25,"rankSpacing":45}}}%%
flowchart LR
  LA["<b>LEDGER_ACCOUNTS</b>"]:::ent
  LA_pk(["<u>id</u>"]):::attr --- LA
  LA_a0(["account_code"]):::attr --- LA
  LA_a1(["account_type"]):::attr --- LA
  LA_a2(["normal_side"]):::attr --- LA
  LA_a3(["currency"]):::attr --- LA
  JT["<b>JOURNAL_TRANSACTIONS</b>"]:::ent
  JT_pk(["<u>id</u>"]):::attr --- JT
  JT_a0(["reference_number"]):::attr --- JT
  JT_a1(["transaction_type"]):::attr --- JT
  JT_a2(["status"]):::attr --- JT
  JT_a3(["description"]):::attr --- JT
  LE["<b>LEDGER_ENTRIES</b>"]:::ent
  LE_pk(["<u>id</u>"]):::attr --- LE
  LE_a0(["entry_side"]):::attr --- LE
  LE_a1(["amount"]):::attr --- LE
  WF["<b>WALLET_FUNDING_TRANSACTIONS</b>"]:::ent
  WF_pk(["<u>id</u>"]):::attr --- WF
  WF_a0(["reference_number"]):::attr --- WF
  WF_a1(["idempotency_key"]):::attr --- WF
  WF_a2(["transaction_type"]):::attr --- WF
  WF_a3(["amount"]):::attr --- WF
  WF_a4(["status"]):::attr --- WF
  WF_a5(["external_reference"]):::attr --- WF
  WF_a6(["completed_at"]):::attr --- WF
  W["WALLETS"]:::ref
  P["PAYMENTS"]:::ref
  R["REFUND_TRANSACTIONS"]:::ref
  U["USERS"]:::ref
  r0{"has"}:::rel
  W ---|1| r0 ---|N| LA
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
  B["<b>BILLERS</b>"]:::ent
  B_pk(["<u>id</u>"]):::attr --- B
  B_a0(["code"]):::attr --- B
  B_a1(["name"]):::attr --- B
  B_a2(["category"]):::attr --- B
  B_a3(["protocol"]):::attr --- B
  B_a4(["status"]):::attr --- B
  B_a5(["endpoint_config"]):::attr --- B
  BS["<b>BILLER_SERVICE_SCHEMAS</b>"]:::ent
  BS_pk(["<u>id</u>"]):::attr --- BS
  BS_a0(["field_name"]):::attr --- BS
  BS_a1(["field_label"]):::attr --- BS
  BS_a2(["field_type"]):::attr --- BS
  BS_a3(["is_required"]):::attr --- BS
  BS_a4(["validation_regex"]):::attr --- BS
  BI["<b>BILL_INQUIRIES</b>"]:::ent
  BI_pk(["<u>id</u>"]):::attr --- BI
  BI_a0(["inquiry_reference"]):::attr --- BI
  BI_a1(["bill_reference"]):::attr --- BI
  BI_a2(["inquiry_data"]):::attr --- BI
  BI_a3(["outstanding_amount"]):::attr --- BI
  BI_a4(["fee_amount"]):::attr --- BI
  BI_a5(["total_due"]):::attr --- BI
  BI_a6(["status"]):::attr --- BI
  BI_a7(["expires_at"]):::attr --- BI
  P["<b>PAYMENTS</b>"]:::ent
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
  PH["<b>PAYMENT_STATE_HISTORY</b>"]:::ent
  PH_pk(["<u>id</u>"]):::attr --- PH
  PH_a0(["from_status"]):::attr --- PH
  PH_a1(["to_status"]):::attr --- PH
  PH_a2(["actor_type"]):::attr --- PH
  PH_a3(["actor_id"]):::attr --- PH
  PH_a4(["reason"]):::attr --- PH
  PH_a5(["changed_at"]):::attr --- PH
  PC["<b>PAYMENT_CALLBACKS</b>"]:::ent
  PC_pk(["<u>id</u>"]):::attr --- PC
  PC_a0(["external_event_id"]):::attr --- PC
  PC_a1(["external_transaction_reference"]):::attr --- PC
  PC_a2(["event_type"]):::attr --- PC
  PC_a3(["payload"]):::attr --- PC
  PC_a4(["signature_valid"]):::attr --- PC
  PC_a5(["processing_status"]):::attr --- PC
  PC_a6(["received_at"]):::attr --- PC
  PC_a7(["processed_at"]):::attr --- PC
  AP["<b>AGENT_PAYMENT_APPROVALS</b>"]:::ent
  AP_pk(["<u>id</u>"]):::attr --- AP
  AP_a0(["otp_hash"]):::attr --- AP
  AP_a1(["status"]):::attr --- AP
  AP_a2(["attempt_count"]):::attr --- AP
  AP_a3(["expires_at"]):::attr --- AP
  AP_a4(["verified_at"]):::attr --- AP
  R["<b>REFUND_TRANSACTIONS</b>"]:::ent
  R_pk(["<u>id</u>"]):::attr --- R
  R_a0(["refund_amount"]):::attr --- R
  R_a1(["status"]):::attr --- R
  R_a2(["reason"]):::attr --- R
  R_a3(["biller_cancellation_status"]):::attr --- R
  U["USERS"]:::ref
  W["WALLETS"]:::ref
  r0{"defines"}:::rel
  B ---|1| r0 ---|N| BS
  r1{"requests"}:::rel
  U ---|1| r1 ---|N| BI
  r2{"leads to"}:::rel
  BI ---|1| r2 ---|1| P
  r3{"processes"}:::rel
  B ---|1| r3 ---|N| P
  r4{"pays"}:::rel
  U ---|1| r4 ---|N| P
  r5{"funds"}:::rel
  W ---|1| r5 ---|N| P
  r6{"tracks"}:::rel
  P ---|1| r6 ---|N| PH
  r7{"receives"}:::rel
  P ---|1| r7 ---|N| PC
  r8{"authorized by"}:::rel
  P ---|1| r8 ---|N| AP
  r9{"refunded by"}:::rel
  P ---|1| r9 ---|N| R
  classDef ent fill:#fff,stroke:#111,stroke-width:2px,color:#111;
  classDef ref fill:#fff,stroke:#777,stroke-width:1.5px,stroke-dasharray:5 4,color:#555;
  classDef attr fill:#fff,stroke:#111,stroke-width:1px,color:#111,font-size:12px;
  classDef rel fill:#fff,stroke:#111,stroke-width:1.5px,color:#111,font-size:12px;
```

## 4. Fees, Audit, Notifications & Events

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Segoe UI, Arial, sans-serif","fontSize":"13px","lineColor":"#475569"},"flowchart":{"curve":"linear","nodeSpacing":25,"rankSpacing":45}}}%%
flowchart LR
  FC["<b>FEE_CONFIGURATIONS</b>"]:::ent
  FC_pk(["<u>id</u>"]):::attr --- FC
  FC_a0(["fee_type"]):::attr --- FC
  FC_a1(["fixed_amount"]):::attr --- FC
  FC_a2(["percentage_rate"]):::attr --- FC
  FC_a3(["min_fee"]):::attr --- FC
  FC_a4(["tier_threshold"]):::attr --- FC
  FC_a5(["tier_low_fee"]):::attr --- FC
  FC_a6(["tier_high_fee"]):::attr --- FC
  FC_a7(["is_promo_active"]):::attr --- FC
  FC_a8(["promo_fee_override"]):::attr --- FC
  FC_a9(["promo_starts_at"]):::attr --- FC
  FC_a10(["promo_ends_at"]):::attr --- FC
  AL["<b>AUDIT_LOGS</b>"]:::ent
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
  N["<b>NOTIFICATIONS</b>"]:::ent
  N_pk(["<u>id</u>"]):::attr --- N
  N_a0(["channel"]):::attr --- N
  N_a1(["destination"]):::attr --- N
  N_a2(["message_body"]):::attr --- N
  N_a3(["status"]):::attr --- N
  N_a4(["retry_count"]):::attr --- N
  N_a5(["next_retry_at"]):::attr --- N
  N_a6(["last_error"]):::attr --- N
  N_a7(["sent_at"]):::attr --- N
  OE["<b>OUTBOX_EVENTS</b>"]:::ent
  OE_pk(["<u>id</u>"]):::attr --- OE
  OE_a0(["aggregate_type"]):::attr --- OE
  OE_a1(["aggregate_id"]):::attr --- OE
  OE_a2(["event_type"]):::attr --- OE
  OE_a3(["payload"]):::attr --- OE
  OE_a4(["status"]):::attr --- OE
  OE_a5(["retry_count"]):::attr --- OE
  OE_a6(["next_attempt_at"]):::attr --- OE
  OE_a7(["published_at"]):::attr --- OE
  B["BILLERS"]:::ref
  U["USERS"]:::ref
  LE["LEDGER_ENTRIES"]:::ref
  P["PAYMENTS"]:::ref
  r0{"priced by"}:::rel
  B ---|1| r0 ---|N| FC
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
  SF["<b>SETTLEMENT_FILES</b>"]:::ent
  SF_pk(["<u>id</u>"]):::attr --- SF
  SF_a0(["file_name"]):::attr --- SF
  SF_a1(["file_checksum"]):::attr --- SF
  SF_a2(["business_date"]):::attr --- SF
  SF_a3(["storage_key"]):::attr --- SF
  SF_a4(["status"]):::attr --- SF
  SF_a5(["record_count"]):::attr --- SF
  SF_a6(["received_at"]):::attr --- SF
  SF_a7(["processed_at"]):::attr --- SF
  RR["<b>RECONCILIATION_REPORTS</b>"]:::ent
  RR_pk(["<u>id</u>"]):::attr --- RR
  RR_a0(["report_date"]):::attr --- RR
  RR_a1(["total_records"]):::attr --- RR
  RR_a2(["matched_records"]):::attr --- RR
  RR_a3(["discrepancy_records"]):::attr --- RR
  RR_a4(["status"]):::attr --- RR
  RR_a5(["summary_json"]):::attr --- RR
  RE["<b>RECONCILIATION_ENTRIES</b>"]:::ent
  RE_pk(["<u>id</u>"]):::attr --- RE
  RE_a0(["biller_transaction_ref"]):::attr --- RE
  RE_a1(["biller_status"]):::attr --- RE
  RE_a2(["internal_status"]):::attr --- RE
  RE_a3(["biller_amount"]):::attr --- RE
  RE_a4(["internal_amount"]):::attr --- RE
  RE_a5(["match_result"]):::attr --- RE
  RE_a6(["resolution_action"]):::attr --- RE
  B["BILLERS"]:::ref
  P["PAYMENTS"]:::ref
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
