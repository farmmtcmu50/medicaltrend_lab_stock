# Stock–ISO implementation report

Version: 0.1 · Assessment date: 2026-12-30 UTC

Source build assessed: `ac1c41156f47137e6c07671e7ef6bd15ed637f47`.
Branch: `feature/stock-iso-assessment`. This report's revision is identified by its Git commit.
Environment: source inspection and local synthetic tests only. No staging or production deployment, database access, migration or data change performed in this assessment.

## Authority and scope

Owner instructed starting Stock–ISO work on 2026-12-30 and deferring multi-Location implementation. Owner-supplied proposed requirements are preserved in [OWNER_REQUIREMENTS.md](docs/stock-iso/OWNER_REQUIREMENTS.md). Existing repository instructions to commit/push remain applicable; push is not production deployment.

Approved QP/SOP/FM revisions actually used: **none supplied**. ISO clauses below are mappings proposed by the owner's document, not independently verified normative criteria. No claim of ISO conformity/certification. `STOCK_ISO_GAP_REPORT.md` from ISO Agent has not been supplied; STK IDs below are provisional and must be cross-referenced when received. Do not edit official controlled documents.

## Initial gap matrix

Existing = behavior located in code, not a conformity determination. Partial = some supporting functionality exists. Missing = no implementation located in inspected sources/migrations. Deferred = scheduling disposition, not evidence of conformity.

| ID | Proposed clause / reference | Requirement and status | Exact source evidence / limitation | Next action |
|---|---|---|---|---|
| STK-001 | 6.6 / QP-LAB-10 | Delivery identity: Partial | `src/workflows.js` receive/newUnits/remember, `migrations/0007_stock_workflows.sql`: each receipt has operation ID and exact QR membership. No separate shipment entity or acceptance record. Same Lot receipts can share Lot grouping. | Add shipment identity linked to original receipt and QR; never infer authorization from Lot alone. |
| STK-002 | 6.6 / FM-LAB-10-01 | Separate quality state: Missing | `migrations/0001_initial.sql` stock_units.status and package_barcodes.status track inventory. `src/workflows.js` newUnits creates IN_STOCK immediately. No quarantine/release state found. | Design separate quality disposition; distinguish physical/on-hand from released available stock. |
| STK-003 | 6.6 / FM-LAB-10-01 | Ordinary issue restrictions: Missing | `src/index.js` findStockTarget selects IN_STOCK; `src/workflows.js` consume checks FEFO confirmation and stock membership, with no hard expiry/release/reject/recall gate. | Add atomic server guards across single QR/package/concurrent issue. Pending authorized policy and UAT. |
| STK-004 | 6.6 / QP-LAB-10 | Receipt conditions/IFU: Partial | `migrations/0001_initial.sql`, `0009_suppliers.sql`; `src/workflows.js` receive captures item, supplier, Lot, expiry, qty, receipt actor/time. No structured condition, transport temperature, opening/in-use expiry, manufacturer or IFU version found. | Define relevant/required fields per item/method and shipment; no invented default temperatures. |
| STK-005 | 6.6 / FM-LAB-10-01 | Verification criteria/results: Missing | No verification/release tables/routes in `migrations/` or API dispatch `src/index.js`. | Versioned method-specific criteria; quantitative/qualitative/consumable forms and justified alternatives after approved SOP review. |
| STK-006 | 6.6, 7.6 / FM-LAB-10-01 | Technical reviewer authority: Missing | `src/workflows.js` admin and `src/index.js` admin routes use administrative role. No distinct technical quality authorization found. | Introduce explicit technical permissions; admin receives no automatic clinical release authority. |
| STK-007 | 6.6 / QP-LAB-10 | QR/FEFO/movements: Partial | `src/workflows.js` consume/remember/commit; `src/index.js` fefoWarnings; `src/labels.js`. FEFO_OVERRIDE audit records warnings, but override does not require dedicated rationale. | Released-only FEFO; reason/authority for override; preserve QR. Issue is not proven patient testing. |
| STK-008 | 6.6 / QP-LAB-10 | Count/adjust/reversal: Existing | `src/workflows.js` submitCount/approveCount/reverse; `migrations/0007_stock_workflows.sql`: snapshot guards, operation membership and audit. | Extend guards to quality changes; validate return/disposal and verification sampling separately. |
| STK-009 | 6.6 / QP-LAB-10 | Recall/block and CAPA links: Missing | No recall/incident/CAPA entities or issue guards located in schema/workflows. | Add scoped recall with affected shipment/Lot/QR quantities and controlled transitions. |
| STK-010 | 6.6 / FM-LAB-10-02 | Monthly quality review: Partial | `src/executive.js` executiveMetrics, `src/analytics.js`, `src/inventory-report.js`: stockout, wastage, DOH, near-expiry, procurement and Excel available. No signed monthly review/snapshot or verification coverage KPI found. | Define each denominator/period/source/N/A and approved targets; add immutable approved review with correction history. |
| STK-011 | 6.8 / supplier evaluation | Supplier/PO evidence: Existing | `src/procurement.js`, `src/supplier-reviews.js`, migrations `0020`–`0024`: PO, partial receipts, line resolution, annual evaluation and criterion attachments. Annual review snapshots exist. | Reconcile OTIF cohort rules with approved QP; retain sensitive evidence permissions. |
| STK-012 | 7.6 / information controls | Individual accounts/API permissions: Partial | `src/access.js`, `src/subscription.js`, `src/index.js`, `src/dashboard-permissions.js`; `tests/access.test.mjs`, subscription role/tenant tests. No branch or technical-quality authorization found. | Preserve staff price restrictions; add quality-specific permission matrix. Multi-Location/branch rollout deferred. |
| STK-013 | 8.3–8.4 / QP-LAB-02 | Audit and retention: Partial | `src/workflows.js` commit/remember stores actor, UTC time, reason and before-state; `src/index.js` logAudit and exports. Not every master edit has uniform before/after detail; no verified retention/storage policy. | Audit new quality transitions and approved report corrections; confirm >=3 year retention applicability and legal holds with owner. |
| STK-014 | 7.6, 8.4 / QP-LAB-02, QP-LAB-10 | Backup/recovery: Partial | `src/backup.js` version 5 snapshots 20 tables; `src/index.js` backup/restore routes. Synthetic large restore tested. `wrangler.jsonc` has no cron and Worker exposes fetch; external scheduled backup/retention not verified. | Document private destination, weekly JSON/monthly Excel ownership and restore drill. Do not imply existing backups are scheduled. |
| STK-015 | 7.6 / downtime | Reconciliation: Partial | `src/workflows.js` begin/commit idempotency and `public/app.js` pending command recovery. No paper reconciliation workflow/original-event-time field found. | Add controlled event-time and duplicate reconciliation; preserve capture time separately. |
| STK-016 | 6.6 / location/branch | Multi-Location: Missing; implementation deferred by owner | stock_units schema has no location_id; current tenant isolation is not branch/location isolation. | Preserve as explicit gap; do not silently claim full scope complete. |

## Proposed staged implementation

1. Assessment and evidence baseline (this revision): completed locally. Approved SOP review and clinical acceptance decisions pending.
2. Shipment/quality foundation: additive shipment and quality tables with audit, explicit technical permissions and immutable criterion versions. No production migration before authorization. Link future receipts explicitly, including same-Lot shipments.
3. Verification/release UI and server enforcement: separate verification sampling, ordinary use, return and disposal; enforce all state and expiry gates atomically, including packages, reversals and count adjustments. Acceptance fields/thresholds must derive from approved methods, not universal rules.
4. Monthly review: documented KPI definitions, N/A handling, PDF/Excel provenance and designated reviewers' frozen snapshots. Keep current reports until validation passes.
5. Synthetic integration tests and staging UAT; private evidence handoff, lab-head/quality-manager acceptance, then request explicit production approval. Multi-Location remains a later project.

No runtime code changes are introduced in this initial revision: implementing clinical release defaults without approved criteria could either authorize unverified material or interrupt existing use incorrectly.

## Migration and rollback design (not executed)

- Backup existing tables privately and prove recovery in isolated environment before migration. Record counts by item/Lot/expiry/status, QR identity, package membership, movements and PO outstanding quantities.
- Add structures without rewriting inventory quantities or original receipt history. Use exact stock_operation_units membership for supported receipt provenance; legacy/adjustment stock must remain explicitly unknown until reviewed, never fabricate shipment evidence.
- Existing material must NOT be auto-released. Authorized lab owner must approve a continuity/disposition plan before enforcement. Unknown legacy verification is a visible limitation.
- Separate feature visibility from backend enforcement. Once quality control is enabled, disabling a UI feature must not bypass holds. Rollback must preserve quality/audit data and prevent the old consume endpoint bypassing holds; prefer halt issue until repaired rather than deploying an old unrestricted Worker.
- Extend backup version/restore ordering and compatibility tests with every new table. Test package mixed-state behavior, count/reversal safeguards and concurrent holds before activation.
- No production or Cloudflare configuration changes without specific owner authorization. Do not run all existing migrations blindly against a remote database; inspect applied schema/ledger first.

## Electronic record mapping

| Record | Current mapping | Missing evidence |
|---|---|---|
| FM-LAB-10-01 | Receipt operation, supplier, Lot, QR membership | Shipment acceptance, criterion version, QC/comparison results, evidence, reviewer authority, signed release/reject rationale |
| FM-LAB-10-02 | Executive/inventory/movement reports and counts | Approved formula/targets, monthly review, reviewers, frozen scope/data and correction history |
| Supplier evaluation | supplier_reviews / supplier_review_files, PO/delivery history | Confirm approved form revision and cohort alignment; do not overwrite approved evidence |
| Audit | audit_logs, stock_operations, stock_operation_units | Uniform quality-transition before/after and policy-linked retention |

## KPI decisions awaiting approved QP

Proposed owner targets: Stockout <5%, Wastage <2%, stock accuracy >=98%, expired retained =0, verification =100%, DOH 30–45 adjusted for lead time. These are unapproved implementation criteria here. Define eligible active item scope, point-in-time versus monthly events, accuracy numerator, cancelled-line OTIF handling, wastage value basis and matching purchase denominator. Zero/unknown denominator must return N/A. Current valuation uses current item cost, not historical Lot acquisition cost (`README_STOCK_WORKFLOWS.md`); disclose this limitation. Do not sum unlike quantity units.

## Validation and evidence

Run: `TMPDIR=/private/tmp node --test tests/*.test.mjs` on source build above. Local synthetic environments; no patient/real operational records used. Detailed current test cases are committed in `tests/`; summaries below are not clinical UAT.

| Test ID | Requirement IDs | Reproducible evidence | Expected / actual | Outcome |
|---|---|---|---|---|
| VAL-001 | STK-007,008,015 | tests/subscription.test.mjs: stock retries, competing QR consumes, stale count approval, reversal, PO partial receipts | One committed effect, stale writes rejected, history retained / test assertions passed | PASS local |
| VAL-002 | STK-011,012 | tests/access.test.mjs; tests/subscription.test.mjs: staff sensitive APIs, supplier evidence and tenant isolation | Deny restricted reads/writes / assertions passed | PASS local |
| VAL-003 | STK-014 | tests/subscription.test.mjs: 21,000-row backup/restore, invalid backup; tests/procurement-backup.test.mjs | Restore synthetic history and reject malformed backup / assertions passed | PASS local; no production recovery drill |
| VAL-004 | STK-010 | tests/analytics.test.mjs, executive.test.mjs, shelf-life.test.mjs | Defined current formula, unavailable denominators, date validation / assertions passed | PASS local; approved QP alignment pending |
| VAL-005 | STK-001–016 | Entire tests/*.test.mjs, 2026-12-30 | Existing regression baseline / 102 passed, 0 failed, 0 skipped | PASS local; not ISO coverage |
| VAL-006 | STK-002–006,009 | Future quality workflow negative/API/concurrency tests | Unreleased/held/rejected/recalled/expired ordinary issue denied; same Lot new shipment never inherits release | NOT RUN — feature missing |
| VAL-007 | STK-010,013–016 | Staging UAT, backup recovery and migration reconciliation | User-approved scenarios, no quantity changes, signed acceptance | NOT RUN — pending implementation and authorized environment |

Screenshots: not captured; no new UI in this assessment. Staging/production validation: not performed. Full baseline process exited successfully; log is temporary local evidence, not committed operational data.

## UAT and handoff

UAT must include receipt/new shipment same Lot, method-specific verification, unauthorized release, single/package issue before/after approval, expiry boundary/in-use expiry, recall race, count/reversal preserving holds, staff evidence privacy, missing-data KPI, paper reconciliation and backup recovery. Record test ID, requirement ID, actor role, expected/actual, timestamp, environment/build and synthetic screenshots. Lab head/quality manager approval remains pending.

Open decisions: approved QP/SOP/FM revisions and ISO Agent gap report; technical reviewer identities/delegation; item-specific criteria and IFU fields; legacy continuity/disposition; private evidence folder and retention/backup owner. No shared folder selected and no messages sent to other agents. Owner can transfer this report privately; never create public links or change permissions for handoff.

## Revision history

- 0.1 (2026-12-30): source assessment and 102-test local baseline; no runtime/schema/deployment change. Preserve subsequent evidence as versioned revisions in Git.
