# Stock–ISO implementation report

Version: 0.4 · Updated: 2026-12-30 UTC

Latest increment: PDF/image evidence, preserved file history and backup v7. Owner authorized production deployment and explicitly selected PREPARATION mode: show quality menus/files but defer new ordinary-issue restrictions until the lab head confirms a continuity plan. The v0.3 report is preserved in [IMPLEMENTATION_v0.3.md](docs/stock-iso/IMPLEMENTATION_v0.3.md).

Latest: shipment-scoped verification, explicit technical authority and atomic release/use restrictions implemented for Test Hospital only. Production unchanged. Full details and limitations are in the v0.3 section below; v0.2 is preserved in [IMPLEMENTATION_v0.2.md](docs/stock-iso/IMPLEMENTATION_v0.2.md).

The v0.1 source assessment and baseline are preserved in [ASSESSMENT_v0.1.md](docs/stock-iso/ASSESSMENT_v0.1.md). The initial matrix below describes the original baseline; the update section records the implemented delta.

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


## v0.2 — Shipment observation foundation

Status: implemented, locally validated and deployed to **Test Hospital only**. Production unchanged. Build revision: this report's Git commit; source parent `2440ac2`. No schema migration or stock backfill. No real operational records copied into tests or this report.

### Documents inspected

Owner provided a private local ISO folder. Read text from QP/QP-LAB-10 and QP/QP-LAB-02 DOCX and FM/FM-LAB-10-01 and FM/FM-LAB-10-02. QP headers identify revision 00, effective 1 December 2569 (2026); FM-LAB-10-01 footer identifies the same. Approval signatures in extracted text are placeholders, so approved/master-control status is **not independently confirmed**. No official document was edited or uploaded to GitHub. No ISO Agent gap report found in the supplied folder inventory.

QP-LAB-10 distinguishes administrative and lab-head duties and describes shipment observations; FM-LAB-10-01 explicitly distinguishes new shipment/same Lot. Discrepancy for follow-up: QP 5.4.4 says failed acceptance must not be received, while the owner proposal includes quarantine/on-hand disposition. The observation feature introduces no acceptance decision or automatic clinical authority. Confirm desired handling before implementing quality gates.

### Implemented delta / traceability

| ID | Status after this change | Evidence and limitation |
|---|---|---|
| STK-001 | Partial, foundation implemented | Enabled receipts now have immutable shipment snapshots identified by their receipt operation ID, linked to exact QR membership. Same Lot received twice has two shipment IDs. No legacy shipment inference or standalone acceptance entity. |
| STK-004 | Partial, observations implemented | `src/receipt-inspection.js`, `src/workflows.js`, `public/index.html`, `public/app.js`: delivery reference, packaging observation, nullable measured temperature and free-text observation. No thresholds, acceptance conclusion or manufacturer/IFU fields. |
| STK-012 | Existing privacy preserved | Staff sees operational shipment facts; free-text observations are admin-only through API projection, including initial response, retry/status and details. No new technical authority granted. |
| STK-013 | Partial | Shipment snapshot persists in original response_json with receipt journal and audit atomically. Observation cannot be silently edited through any new endpoint. Reversal preserves snapshot and shows reversed status in details. |
| STK-014 | Partial, compatibility verified | Existing version-5 backup includes stock_operations response_json and stock_operation_units. Actual synthetic export/restore retains shipment identity without new tables/version. |

NOT_ASSESSED is an observation marker, **not an enforceable quarantine state**. Current inventory/use behavior is preserved in this staging increment. STK-002/003/005/006/009 remain pending; this is not a completed quality-control/release implementation.

### Data contract and feature flag

- `ISO_RECEIPT_CAPTURE='1'` enables structured receipt capture. Default absent/other values disable it. Only private Test Hospital config enables it; production config untouched.
- GET `/api/me` exposes `features.iso_receipt_capture` for authenticated users. Disabled form controls are hidden and not serialized. API rejects supplied nonblank structured fields when disabled.
- POST `/api/receive`: optional delivery_reference (max 200), packaging_condition (NOT_RECORDED/INTACT/DAMAGED/OTHER), numeric nullable transport_temperature_c, receipt_observation (max 1000). DAMAGED/OTHER require explanatory observation, but no field implies accepted/released.
- Empty temperature means unknown; numeric zero remains zero. Invalid/nonfinite input rejected before writes. No universal temperature or shelf-life threshold introduced.
- Response includes shipment_id, original item/supplier/Lot/expiry/quantity/unit, capture actor/time and inspection. Capture time is system time, not a backdated paper-event timestamp.
- GET `/api/operations/:id/units` includes projected shipment plus reversed flag and exact QR membership. Old operations return shipment=null, never fabricated history. UI history button opens shipment/QR details with safe text rendering.
- Staff may record an observation but cannot retrieve its free text later, consistent with existing sensitive-note policy. Admin can read it. No product prices or supplier contact details added.
- No Location, quality release, recall, scheduled backup or monthly approval feature added in this increment.

### Validation v0.2

All runs 2026-12-30, local synthetic tests, source version identified by this report commit. `TMPDIR=/private/tmp node --test tests/*.test.mjs`: **105 passed, 0 failed, 0 skipped**. Exit 0. Temporary log `/private/tmp/stock-iso-final.log` is not committed.

| Test ID | Requirement | Expected and actual | Result |
|---|---|---|---|
| VAL-008 | STK-001,004 | Same Lot twice gives different shipments; replay returns same shipment; 2+2 units remain 4; invalid temperature leaves quantity unchanged | PASS, subscription.test.mjs ISO receipt capture case |
| VAL-009 | STK-012 | Staff initial/replayed response and details omit observation text; tenant B cannot access tenant A shipment | PASS, same integration case |
| VAL-010 | STK-014 | Export real synthetic API backup, restore it through API, read same shipment/QR identity | PASS, same integration case |
| VAL-011 | STK-004 | Unknown temperature=null, zero=0, negative finite allowed without invented acceptance rule; reject invalid enum/numbers/oversized reference and unexplained damaged packaging | PASS, receipt-inspection.test.mjs |
| VAL-012 | STK-004,012 | Real headless Chrome at 1280×900 and 390×844 shows fields with no page overflow; FormData keeps zero and text; disabled controls omitted | PASS, synthetic browser fixture; no screenshot captured |
| VAL-013 | STK-001–016 | Existing regression tests remain green | PASS, 105 total tests; not clinical UAT |

Build syntax and git diff whitespace checks passed. No production tests or clinical acceptance performed. Staging deployment alone does not prove authenticated end-to-end UAT; designated users must test receiving a synthetic item and inspect its shipment in History.

### Deployment / rollback

Test Hospital deployed successfully on 2026-12-30: Worker version `e1d30260-7869-48be-9141-2e330c9c70ea`, with ISO_RECEIPT_CAPTURE=1. URL: https://mt-stock-test-hospital.farmmtcmu50.workers.dev . Authenticated user UAT remains pending. Production was not deployed.

No D1 migration needed. Enable ISO_RECEIPT_CAPTURE only in explicitly authorized test config, deploy Worker/assets to Test Hospital. Existing Stock and QR quantities/history untouched. Rollback this observation-only increment by disabling capture in test config and deploying previous Worker/assets; shipment snapshots remain in journal/backup and must not be deleted. This rollback is valid only for observation foundation, not future enforced hold/release states (see v0.1 warning).

Production deployment remains prohibited until explicit owner approval. Do not merge or use the main production deploy command as part of this task. Before future production activation, obtain signed UAT, document-control confirmation and legacy continuity policy.

Revision 0.2 adds this foundation and preserves 0.1 evidence. Clinical criteria, quality gating, full FM forms and Multi-Location are still pending.


## v0.3 — Lot verification and controlled release (Test Hospital)

Source parent: `4908329`; final source/build identified by this report's Git commit. Branch remains feature/stock-iso-assessment. Owner explicitly authorized development and deployment to test only. No production deployment, database migration, user/role assignment or data change performed on production.

### Criteria actually read and interpretation

Read owner-supplied current-folder QP-LAB-10 rev 00 effective 1 December 2569, sections 4, 5.4–5.8; QP-LAB-12 rev 00 (method-validation scope and prior approved performance requirements); FM-LAB-10-01 rev 00 (new Lot/new shipment/new brand); FM-LAB-14-01 rev 00 (per-assay TEa/lot-to-lot plan). FM-LAB-14-01 is an unfilled template, not a source of actual numerical TEa values. No numerical clinical acceptance thresholds were invented. QP-LAB-02 inspection from v0.2 continues to inform audit/retention design.

Document text contains signature placeholders: document-control/approval authenticity remains for lab confirmation, not established by software. The feature follows supplied procedure structure while requiring a specifically delegated technical approver to approve item-specific criteria and source/version references before verification can proceed.

QP-LAB-10 5.5 quantitative new Lot: two QC levels plus >=5 paired coded samples, comparison Lot/expiry and coverage statement. Quantitative same-Lot shipment: two QC levels with an already released same-Lot reference in the system. Qualitative: positive, negative, weak-positive when available, reason when unavailable. Consumables: trial/comparison and clinical acceptance statement. Quantitative limit must be <= configured TEa/2, with explicit percent or absolute metric/units; zero baseline cannot pass percent comparison. Same-Lot qualitative shipments conservatively require controls as well.

Clinical reviewer still decides QC validity, relevant conditions/IFU, specimen coverage and completeness of linked evidence; automatic calculations alone do not release Stock. New method/manufacturer/equipment validation under QP-LAB-12 is not replaced by this Lot workflow.

### Requirement delta

| ID | Current status and evidence |
|---|---|
| STK-001 | Shipment linkage implemented for new receipts and explicit registration of existing RECEIVE operations with exact original QR membership. No inferred/backdated release. `quality_shipments`, `quality_units`, src/quality.js register; src/workflows.js receive. |
| STK-002 | Partial: separate QUARANTINE / PENDING_VERIFICATION / RELEASED / REJECTED / HOLD from inventory status; physical/on-hand versus usable quantities. Expiry evaluated live, disposal remains inventory state. Full recall/in-use expiry pending. |
| STK-003 | Implemented for ordinary lot-level issue: per-unit atomic guards block unreleased/held/rejected/expired/untracked/reversed-receipt Stock, including packages and direct API calls. No admin bypass. In-use expiry is not yet captured. |
| STK-004 | Partial: previous structured observations retained and shown to authorized technical reviewer; manufacturer/IFU structured master fields and opening dates pending. |
| STK-005 | Partial: electronic coded results, QC/evidence/criteria snapshots, method-specific form, return/reject/release and PDF printing. Immutable approved item/version criteria. QC evaluation is reviewer-attested; attachments and full method-validation integration pending. |
| STK-006 | Implemented: quality_permissions independent of admin role, documented delegation reference, backend/atomic active-user checks, different submitter and decision maker. No default clinical authority assigned. |
| STK-007 | Partial: released/unexpired-only FEFO, explicit override reason, distinct VERIFY_SAMPLE transaction and report type. Sampling changes physical balance, not ordinary usage metrics or patient-testing traceability. |
| STK-008 | Preserved/extended: positive count adjustments remain unverified, quality membership survives inventory reversals, reviewed receipt or submitted sample reversals rejected; Lot/expiry edits cannot rewrite linked quality evidence. |
| STK-009 | Partial: authorized shipment HOLD with audit, rejected decisions require NC/reference. Multi-shipment recall, CAPA and controlled new review after HOLD pending. |
| STK-012 | Explicit technical data access: ordinary staff receives operational status/counts only; authorized verifier/releaser (which may be a staff account) receives required technical evidence. Supplier/commercial evidence permissions remain unchanged; quality forms have no price fields. |
| STK-013 | Partial: CAS revisions, atomic audit with before/after form/criteria or decision, actors, UTC times, rationale, NC; final verification records cannot be edited or reopened by these endpoints. HOLD updates current shipment disposition while retaining approved record. Retention administration remains pending. |
| STK-014 | Partial: backup v6 includes all 25 business tables; round-trip tests include criteria, permissions, exact QR mappings and released records. Enabled system rejects pre-v6 restore and retains sticky enforcement on restore. Scheduling/retention still not established. |

### Routes, roles and record mapping

- GET /api/me exposes feature and explicit technical permissions; UI visibility does not grant authority.
- /api/quality/permissions GET/PUT: admin only, active named account and delegation reference; changes audited. Admin gets no automatic verify/release right.
- /api/quality/criteria GET: technical/admin readers; POST: can_release only. New immutable per-item version, required source and acceptance criteria. No edit/delete endpoint.
- /api/quality/shipments GET: operational list, filters independent from other menus, current on_hand and usable, legacy unverified count, limit 200 stated.
- /api/quality/shipments/:id GET: state and public record metadata for ordinary staff; raw results, criteria, notes, evidence links and original inspection only for technical/admin readers.
- PUT same route: save/submit require can_verify and own draft; return/release/reject require can_release and a different account from submitter; release requires all checks passing, nonexpired current Stock, affirmative acceptance review and reason; reject requires NC/evidence reference. hold requires can_release, released shipment and reason. Every write CAS-checks shipment/record revision and current authority in one D1 batch.
- POST /api/quality/sample: can_verify only, reason, nonexpired quarantined exact units, before submission. Uses original stock idempotency, quantity and exact membership guards; reversal blocked once quality submission/decision exists.
- POST /api/quality/register: can_verify only, original nonreversed RECEIVE with complete QR/Lot/expiry evidence; quantity-neutral, initial QUARANTINE, explicit reason and registration audit. Missing/unmatched legacy records and count additions cannot be registered as fabricated receipts.
- Ordinary /api/consume and preview: enforced backend state/expiry checks; disposal remains separately permitted with required reason. /api/stock/available shows physical and usable quantities without changing physical Stock totals.
- Movement reports include verification type; analytics reconstructs inventory sampling deltas without counting them as ordinary usage. Existing financial restrictions persist.

FM-LAB-10-01 maps to quality_shipments + lot_verifications.criteria_json/form_json/evaluation_json and named submitter/reviewer/time/reason/NC/acceptance confirmation; quality_criteria stores approved version and authority. QR identity maps through quality_units to original stock_units and receipt journal. The print is an application record referencing FM-LAB-10-01, not an edited official master form or certification.

### Validation v0.3

Date 2026-12-30 UTC, local synthetic Miniflare D1 and actual Worker entry points, actual headless Chrome for UI. Source revision is this report's commit. Full suite: **117 tests passed, 0 failed, 0 skipped** (`TMPDIR=/private/tmp node --test tests/*.test.mjs`, temporary log /private/tmp/stock-quality-release.log). Final small scanner cache update additionally checked with scan-ui and quality API suites. Test environment isolated under ignored work/; no real patient records or real clinical approvals used.

| Test ID | Requirement IDs | Expected / actual | Result / source |
|---|---|---|---|
| VAL-014 | STK-005,006,012 | Admin without clinical grant denied; staff cannot grant; immutable criterion versions and explicit limits validated / matched | PASS tests/quality.test.mjs authority case |
| VAL-015 | STK-001–003,007 | Quarantine blocks single/package (including mixed-membership) issue and preview, sampling needs explicit permission and reason, same-Lot reference cannot be forged / matched | PASS quality quarantine case |
| VAL-016 | STK-003,005,006,013 | Failed comparison cannot release; self-approval denied; return/correct/resubmit; concurrent approval commits once; final record immutable / matched | PASS quality failed verification case |
| VAL-017 | STK-001–003,006 | New same-Lot shipment does not inherit release; revoked authority denied; HOLD and expired material cannot be used/sampled / matched | PASS quality same-Lot case |
| VAL-018 | STK-003,008,014 | Legacy/count additions cannot gain release through quantity changes; v6 backup restores exact mappings/decisions; old restore blocked / matched | PASS quality legacy/backup case |
| VAL-019 | STK-005 | Percent boundary/zero baseline, missing samples, qualitative and consumable specific checks / matched | PASS quality rule and category cases |
| VAL-020 | STK-003,005,008,009 | Missing acceptance/NC rejected; REJECTED and expired cannot release/use; sampling reversal after decision denied / matched | PASS quality rejection case |
| VAL-021 | STK-001,013 | Explicit legacy registration changes no quantity, requires original evidence, refuses changed Lot and repeated registration / matched | PASS quality registration case |
| VAL-022 | STK-003,007,009 | Sticky DB enforcement overrides disabled config; quarantined earlier Lot absent from FEFO; hold/issue serializes with no post-hold use / matched | PASS quality sticky/race case |
| VAL-023 | STK-007 | Sampling and reversal reconstruct physical quantity while ordinary used_qty remains 0 / matched | PASS tests/analytics.test.mjs verification case |
| VAL-024 | STK-005,006,012 | Real browser verifier submits 5 coded pairs, independent reviewer confirms/releases, ordinary staff cannot see results/actions, mobile cards fit 390px / matched | PASS synthetic Chrome fixture, evidence images below |
| VAL-025 | STK-001,008,014 | Restore private pre-migration Test Hospital SQL to isolated in-memory SQLite; quick_check=ok; compare every Stock QR/package identity, Lot, expiry, status and package quantity after additive migration / matched | PASS staging migration/recovery check; private runtime files excluded from Git |

Synthetic UI evidence: [desktop form](docs/stock-iso/evidence/quality-review-desktop.png), [decision controls](docs/stock-iso/evidence/quality-review-decision.png), [mobile cards](docs/stock-iso/evidence/quality-mobile.png). These are synthetic UI fixtures, not screenshots of live clinical acceptance.

### Migration and deployment safety

Migration 0025_quality_verification.sql adds five tables/indexes only, no stock quantity/status/QR rewrite and no automatic release or permission grant. Applied manually to Test Hospital only, after a private SQL backup and isolated recovery check. Exact pre/post Stock and package snapshots matched. Do not rerun already-applied SQL or blindly run all historic migrations based on the ledger.

Backup file and comparison data remain in ignored private .provisioning/backups with restricted permissions; no URLs, tokens, user records or backup contents are handoff artifacts. No source documents edited. Production D1/Worker/config unchanged.

Test activation requires ISO_QUALITY_WORKFLOW=1 and a sticky settings.iso_quality_enforced=1. Current Worker honors sticky enforcement even if the environment/UI flag is disabled, and preserves it through restore. No legacy material is auto-released. All historical Stock lacking exact quality mapping is blocked from ordinary use until explicitly reconciled and reviewed. Existing Stock totals elsewhere remain physical/on-hand totals; use the quality page/consume list for available-to-use quantities.

Rollback after activation must **not deploy an old unrestricted Worker** or delete quality rows. Disable the affected UI or halt issue while correcting the current guarded implementation; retain audit/criteria/decision/QR data and private backup. Destructive full restore is not a normal application rollback after new transactions. Migration is additive, so emergency forward fix is preferred.

Test Hospital deployment/version and final smoke results are recorded after deployment below. UAT by designated actual lab users and lab-head/quality-manager signoff remains pending. Production requires a separate explicit owner authorization.

### Remaining scope and handoff

See [LOT_VERIFICATION_UAT.md](docs/stock-iso/LOT_VERIFICATION_UAT.md) for Thai user steps, role setup, 12 UAT cases and practical limits. No automatic role grants or real release decisions made in staging. Admin must use documented delegation to select actual verifier and reviewer, then authorized reviewer establishes actual item criteria before user UAT.

Pending: actual signed criteria/master-control status, raw evidence file uploads (currently text/https references), opening/in-use expiry, multiple analytes automatically assessed per product, QP-LAB-12 full method validation, return-to-supplier/acceptance-failure resolution policy, full recall/CAPA, new review cycle after HOLD/final rejection, monthly review and scheduled retained backups. Multi-Location remains deferred by owner.

No messages were sent to an ISO Agent or other person. Owner can transfer this report/evidence privately; no public handoff link or permission change was created. Do not assert ISO certification/conformity based on this increment.


### v0.3 staging deployment outcome

- Final Test Hospital Worker version: `555462d8-3663-46f6-bab0-c8df677d29f6`, deployed successfully on 2026-12-30. URL: https://mt-stock-test-hospital.farmmtcmu50.workers.dev . No production deployment.
- Feature flags ISO_RECEIPT_CAPTURE=1 and ISO_QUALITY_WORKFLOW=1; sticky enforcement activation recorded as a system deployment audit, not as a clinician's release.
- Remote verification: enforcement=1, technical grants=0, released shipments=0. No real technical role or clinical decision fabricated.
- Live staging asset /quality.js returned 200 with current module; unauthenticated /api/quality/shipments and /api/quality/criteria returned 401. Authenticated staging user UAT has not been performed and remains pending.
- Final full synthetic suite: 117/117 passed. Subsequent report-button/scanner UI verification: 32/32 passed. Dry-run bundle succeeded. Source syntax and diff whitespace checks passed.
- Package quality checks use one indexed set predicate for selected QR membership, repeated inside the atomic write, rather than a remote read per unit. This is an implementation property, not a claimed production latency benchmark.


## v0.4 — Evidence files and owner-authorized production preparation rollout

Source parent: `1151e8e`; final revision identified by this report's commit. Owner requested PDF/image evidence and explicitly authorized production deployment. When asked about legacy Stock continuity, owner selected **open menu/files first; wait for lab-head plan before enabling issue restrictions**. This supersedes v0.3's test-only deployment restriction for this release; it does not authorize automatic clinical roles, invented criteria or retrospective release.

### Implementation and requirement delta

- STK-005 / FM-LAB-10-01: attach up to 5 active PDF/PNG/JPG/WebP files per verification, <=1 MiB each; text and https links still supported. Files alone can satisfy the evidence-presence requirement, but QC/results and independent review remain mandatory for a release decision.
- STK-012: Admin and explicitly authorized quality verifier/releaser can read file metadata/download bytes. Ordinary Staff receives neither filenames/IDs nor links and direct file GET is rejected. Authority is rechecked at each download, including after revocation; tenant DB isolation preserved.
- STK-013: draft-owned file adds/removals share the verification's CAS revision and atomic D1 transaction. Submitted/final records cannot mutate files. Removed files are retained with removed revision/actor/time and available in technical history, not silently deleted. Draft audit stores file IDs/metadata and form manifest, never base64 content.
- STK-014: backup v7 includes `lot_verification_files` as business table 26; includes retained removed files. Restore ordering deletes files before verification parents, and inserts after parents. Earlier version backups cannot replace a database that already contains Lot evidence; v7 must include the file table. Quality-enabled restore preserves the current deployment enforcement mode instead of importing activation from a backup.
- STK-002/003: enforcement capability remains tested but **production activation deferred by explicit owner choice**. Test Hospital continues enforced mode. Production preparation mode does not add new ordinary issue checks or change prior FEFO/Stock behavior; stored quality decisions are not equivalent to a globally enforced issue gate. No ISO conformity claim.

Source evidence: migration 0026_lot_verification_files.sql, src/quality-files.js, src/quality.js, src/quality-rules.js, src/workflows.js, src/index.js, src/backup.js, public/quality.js, public/index.html and tests/quality-files.test.mjs / quality.test.mjs / procurement-backup.test.mjs.

### File contract

PUT /api/quality/shipments/:id save/submit optionally accepts `attachment_changes:{add:[{name,type,base64}],remove:[file_id]}`. Server validates canonical base64, byte length, allowed extension/MIME and magic bytes; rejects executable/HTML/SVG disguises. This is format checking, not malware scanning or an assertion that uploaded clinical content is correct. Text references, external evidence links and original paper worksheets remain the lab's responsibility; UI prohibits identifying patient data.

GET verification returns active attachments and retained attachment_history only for technical/Admin readers, metadata only. `form.evidence_files` freezes the active file ID manifest with the form. GET /api/quality/files/:id requires current read authority and returns an attachment with encoded UTF-8 filename, private no-store caching, nosniff and sandbox CSP. No public object-storage URL or sharing permission is created.

File selection/upload uses FileReader in the real browser; no base64 in HTML/print or API list responses. Print lists associated filenames and IDs. Evidence is read/downloaded separately; attached PDF pages are not merged into the printed verification form.

### Preparation versus enforced mode

- `ISO_QUALITY_WORKFLOW=1`: show capture/verification/files and explicit technical role management.
- `ISO_QUALITY_ENFORCE=0`: PREPARATION, per owner's production choice. UI clearly states no new issue restriction yet. Existing Stock remains usable under the prior workflow without fabricated release records; no historical verification or quantity rewrite occurs.
- `ISO_QUALITY_ENFORCE=1`: apply ordinary issue and released-only FEFO guards. Test Hospital uses this mode; production does not.
- Existing sticky `settings.iso_quality_enforced=1` still overrides an attempted config downgrade. Production had no active enforcement; activation remains 0. Restore preserves current mode in both directions, so a staging backup cannot silently activate production enforcement and a preparation backup cannot downgrade an already enforced system.
- Enabling production enforcement later requires the lab head's continuity plan, actual delegated roles/approved item criteria, UAT acceptance and explicit authorized activation. This task does not perform it.

### Validation and evidence

2026-12-30, local synthetic actual-Worker/D1 entry-point tests: **124 passed, 0 failed, 0 skipped**, `TMPDIR=/private/tmp node --test tests/*.test.mjs` (temporary log /private/tmp/lot-files-release.log). Real headless Chrome file picker/FileReader, submission, authorized download, final lock, mobile and Staff privacy tested. No real clinical evidence, user accounts or releases were manufactured for tests.

| ID | Requirements | Expected / actual | Result |
|---|---|---|---|
| VAL-026 | STK-005,013 | Valid PDF/PNG/JPG/WebP accepted; invalid signature/extension/base64, oversized or >5 active files rejected with no revision change / matched | PASS quality-files.test.mjs and API file case |
| VAL-027 | STK-012 | Admin/delegated technical users download; ordinary/revoked Staff denied, filenames absent from Staff details / matched | PASS quality.test.mjs file cases |
| VAL-028 | STK-005,013 | Draft removal retains original bytes/history; submission/final state locks; concurrent saves commit one file set / matched | PASS quality.test.mjs file cases |
| VAL-029 | STK-014 | V7 restore retains active and removed evidence bytes; downgrade restore rejected once evidence exists; missing v7 file table rejected / matched | PASS API backup and procurement-backup cases |
| VAL-030 | STK-002,003 | Preparation mode creates no automatic release and preserves previous ordinary issue behavior; strict mode still blocks same material / matched | PASS preparation API case |
| VAL-031 | STK-014 | Importing a strict-mode backup into preparation does not activate enforcement; existing strict state stays sticky / matched | PASS preparation restore and existing sticky cases |
| VAL-032 | STK-005,012 | Real file selection/upload with file-only evidence; authorized download; upload/remove absent after final approval; ordinary Staff has no file panel or names; desktop/mobile fit / matched | PASS synthetic browser fixture, [evidence](docs/stock-iso/evidence/quality-files-review.png) |

Clinical content accuracy and document-control signatures are not proven by these tests. Actual lab-head UAT acceptance remains pending. Production in preparation mode is not a declaration of ISO compliance.

### Deployment safety / outcome

Before schema changes, production and Test Hospital SQL backups were exported to a restricted ignored private directory and each restored to isolated in-memory SQLite with quick_check=ok. Private Stock/QR/package baselines captured. No backup contents, signed URLs, credentials, real operational rows or full ISO documents are committed.

Production requires migrations 0025 and 0026; Test Hospital already had 0025 and requires 0026 only. Apply these exact additive SQL files, not all pending historical ledger entries. Production rollout records PREPARATION with enforcement=0 and a system deployment audit; no technical role grants or clinical release. Stock/QR/quantity source tables are not updated by these migrations.

Final deployment versions, pre/post comparison and smoke outcome are appended below after completion. No messages to other people or permission changes on external folders were made.

Rollback must preserve evidence, approved records and enforcement mode. Do not delete retained files or use pre-v7 backup once evidence exists. For preparation rollout, current guarded code may keep the menu disabled while data is retained. A future enforced deployment must not roll back to an old unrestricted Worker; use a forward fix or halt issue. Full database restore is a separate recovery operation, not a safe way to undo application code after new transactions.

### v0.4 deployment outcome

Production successfully deployed: Worker `3a552c0c-9b9f-4946-aac6-88085a4f6b0e`, source `65c57dd`, PREPARATION with ISO_QUALITY_ENFORCE=0. Test Hospital successfully deployed: Worker `6fa46bec-c049-4041-8328-0a19220f3aeb`, enforced mode retained. Production migrations 0025+0026 and test migration 0026 applied after verified private backups. Exact Stock/QR/package baselines matched in both databases. Production enforcement setting verified 0, technical grants and releases remain 0; test setting remains 1. Anonymous evidence requests denied on both deployments; current test evidence UI served successfully. Full synthetic suite 124/124 and real-browser evidence flow passed. Authenticated live clinical UAT remains for designated lab users; no real evidence or clinical release fabricated. Code pushed to main and feature branch. Lab-head continuity approval is still required before any production enforcement activation.
