# Three-stage workflow: integrated regression and release gates (2026-12-01)

Status: acceptance specification and worker-11 test coverage; production release is coordinated by prime after all three stages complete. No production modification in this workstream.

## User-reported failure

The administrator marked a 1,000 ₽ lead payment as paid; the participant saw “paid” but still had 1,000 ₽ available for withdrawal. The CRM status and finance ledger can currently diverge: `server/db.py` exposes `lead_payouts[].status='paid'` independently of `server/finance.py`'s `finance_accruals` and `finance_withdrawals`. `tests/test_admin_lead_finance_parity.py::test_paid_crm_status_alone_does_not_change_ledger_balance` presently confirms this divergence is allowed. The new flow must resolve the conflicting presentation without creating a synthetic accrual or treating CRM status changes as payment transactions.

## Required lifecycle and ownership

1. A participant takes an available offer, submits milestones and optional evidence, and sees exactly the applicable next action. Intermediate progress must not automatically mark bank verification complete. Final completion and monetary verification require an administrator; the user cannot self-approve `completed`, `credited` or `paid`.
2. The administrator verifies the result and posts an accrual exactly once using a stable source reference. The participant sees the same balances and history as the administrator's lead card. A paid label from external CRM must not independently credit an account or falsely imply a cash transfer.
3. Withdrawal is arranged personally with administration using the published contact link. The app does not request/store a participant's SBP phone or bank details. The administrator records a completed external transfer with `/api/admin/finance/pay` using user ID, amount and unique external payment reference. The canonical ledger moves this amount from available to paid, records audit metadata and rejects conflicting references. Replaying an identical payment is idempotent. Existing reserved payouts continue through the legacy `decision` path and block direct payment until settled.

## Accounting invariant

For integral rubles on accounts without fractional referral commissions:

`accrued_rub = paid_rub + reserved_rub + available_rub`.

After a verified 1,000 ₽ accrual: `accrued=1000, paid=0, reserved=0, available=1000`. After administrator records the completed payment: `accrued=1000, paid=1000, reserved=0, available=0`. For legacy pending requests, the reserved balance remains locked until the existing withdrawal is settled. No second money source is introduced. Existing historical paid records must be reconciled by stable identity and evidence before any backfill; do not generate another accrual for the same payment. Referral kopeck remainder needs separate exact-unit checks against `referral` ledger; don't silently round fractional balances to make this equation pass.

## Backward-compatible migration and privacy

- Back up production data and capture counts of all current withdrawal states and nonempty encrypted details before any data manipulation; test migration independently on a representative copy. Never print decrypted payout details in logs or reports.
- Preserve existing financial transaction identifiers and status history. Map legacy CRM paid entries to existing ledger records only when matching is provable; unmatched records remain flagged for manual review and must not become payable credits.
- Purge existing `payout_details_encrypted` values as part of the approved migration/retention procedure after backup, including pending and confirmed records. Keep schema columns temporarily if needed for old installations while guaranteeing new flows never persist sensitive values.
- Retire or guard legacy `/api/admin/finance/payout-details` and bank-input functionality. Test that old clients cannot quietly persist SBP information. Historic Stage8 tests requiring bank inputs, their encryption and retrieval must be updated after the new contract is fixed.

## Integrated acceptance matrix

| Area | Verification |
| --- | --- |
| Money conservation | Exact 1,000 ₽ lifecycle; lead/admin balances match; no negative available; no duplicate amount on retries |
| Duplicate protection | Duplicate accrual source, repeated admin paid, repeated payout request, repeated external paid CRM event and reused payment reference |
| Security | Lead denied admin accrual, payout decision and another participant's ledger; admin/staff permissions match actual product policy; invalid auth rejected |
| Workflow | Available → assigned → user stage submission → admin review → final completion by admin → accrual → manual payout → paid |
| Privacy | No SBP fields, payloads, database values, decrypted endpoint or finance messages; no sensitive historical values after approved migration |
| Presentation | One visible participant finance summary, no duplicated “confirmed funds”; history matches ledger; contact administrator CTA; iPhone 320×568, 375×667, 390×664/844 and 430×932 clears bottom dock and respects safe area |
| Deploy | Three stages implemented and jointly tested before a single coordinated production deployment; rollback snapshot, exact migration results, no production hot-fixes in worker branches |

## Test harness and current scope

- `tests/test_stage3_integrated_finance.py`: isolated HTTP financial contract, admin/participant parity, duplicate and role gates, no newly stored bank data.
- `tests/test_stage3_integrated_ui.py`: synthetic mobile browser layout with fixture data, finance form privacy, bottom dock clearance and JS errors. No screenshots written.
- Other pertinent existing coverage: `test_finance_stage8.py`, `test_admin_lead_finance_parity.py`, `test_staff_owner_parity_finance.py`, `test_offer_workflow_stage7.py`, `test_webview_dialog_profile_scroll_p0_browser.py`, `test_pg_schema_migration_focus.py`.

At initial HEAD `fddf047`, the backend required `payout_phone` and `payout_bank` in `/api/finance/withdraw`, and HTML exposed corresponding fields. During this parallel run another worker replaced the API with a `410` response and introduced administrator `/api/admin/finance/pay`; the new tests have been aligned to that observed implementation. Tests must be rerun against the final shared working tree. A worker passing an isolated test does not constitute a coordinated three-stage release.

## Final local acceptance evidence, 2026-12-01

- Backend workflow and finance regression: **76/76 passed** (`test_mvp_standalone`, `test_offer_workflow_stage7`, `test_stage2_timeline`, `test_open_catalog`, `test_staff_owner_parity_offers`, `test_stage1_upload_flow`, `test_finance_stage8`).
- Extended finance/statistics/administrator/participant/mobile suite: **106/106 passed** (`test_admin_lead_finance_parity`, `test_staff_owner_parity_finance`, `test_statistics_stage11`, `test_admin_redesign_browser`, `test_participant_redesign_browser`, `test_webview_dialog_profile_scroll_p0_browser`).
- Earlier targeted workflow/finance/browser suites passed, including POST `/api/finance/withdraw` and `/api/admin/finance/payout-details` returning 410. A further combined post-integration gate is run separately.
- Disposable PostgreSQL 17 financial release-gate: **6/6 passed**: concurrent repeated and distinct payment references, manual payment 15% referral exactly once, historical paid reference conflicts, pending-to-paid, real custom-format `pg_dump`/`pg_restore`, and dry-run versus explicit sensitive-field purge. Real production was not modified by these tests.
- Additional MFO frontend regression passed at widths 320 and 390: after manager pre-approval, the participant sees the explicit start button and can access intermediate self-reporting. Final stage remains admin-only.
- Bash syntax check of `deployment/install-three-stage-release.sh`, JavaScript `node --check`, and Python compile check passed. Headless Chromium is **not** physical Telegram iPhone WebView verification.

### Actual production read-only financial preflight

Before publishing, the production `partners` schema had **one 1,000 ₽ accrual, zero finance withdrawals (including paid), and zero nonempty legacy `payout_details_encrypted` records**. The CRM may independently label a result “paid”. No historical finance ledger transaction was inserted or reconciled from that label. Before any manual payout, the operator must confirm whether an external transfer actually occurred and use the real transfer identifier. The deployment deliberately preserves the existing ledger and does not invent a paid event.

## Prime coordinated acceptance, December 1, 2026

The three local stages have passed acceptance together, before deployment:

- 76/76 canonical server workflow regression tests; 11/11 new integrated API/finance cases.
- 8/8 dedicated UI/workflow/browser cases; 106/106 extended mixed finance, role, statistics, admin, participant and Telegram viewport regression tests (302.226 seconds).
- 6/6 real isolated PostgreSQL 17 finance release-gate tests: concurrent different and duplicate payment references, 15% referral exactly once, historical pending settlement, old paid reference conflicts, full pg_dump/pg_restore and sensitive-only cleanup rehearsal.
- JS parser (`node --check`), Python bytecode validation, HTML parser, `git diff --check` and 3 static deployment safety tests passed. Browser checks are Chromium emulations, **not physical iPhone Telegram WebView**.
- Production PostgreSQL 16 *read-only* baseline: one 1,000 ₽ verified accrual, zero finance withdrawals and zero stored encrypted SBP details. No financial reconstruction or live transfers were made. A claimed historical cash transfer still requires operator evidence and manual settlement; CRM paid status alone is not proof.
- The MFO manager-access preapproval is retained from the earlier workflow. All final bank outcomes remain admin-only.

One coordinated backend+static deployment is implemented by `deployment/install-three-stage-release.sh`: it verifies the exact pinned source, creates and restores a partners-only PG custom archive, preserves backend/env and previous static symlink, stages static assets, switches the backend once, performs HTTP+HTTPS+401 security smokes, checks ledger counts and restores the former version on any failed gate. Invoke exclusively through the user's existing Windows Termius Desktop session **after** committing and pushing a single full-SHA release. No CRM public-schema migration or synthetic payment is authorized.
