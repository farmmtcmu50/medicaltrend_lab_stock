# AGENTS.md — MediTrend Lab Stock
**Owner:** Medical Trend Lab | **Agent:** Codex | **Scope:** Stock software repository only
**Project:** https://stock.medicaltrend.stream | **Platform:** Cloudflare (verify actual architecture)
**Goal:** Support laboratory quality management under ISO 15189:2022 with verifiable evidence.

## 1. Operating rules
- Apply these instructions when assigned the Stock–ISO integration. Preserve unrelated existing repository instructions, architecture, features, and data. Read relevant nested AGENTS.md, README, existing code, schema, migrations, API, tests, authorization and deployment configuration.
- Inspect actual implementation first. Map requirements to Existing / Partial / Missing / Not applicable, with evidence; do not assume a feature exists or duplicate it.
- Maintain a separate branch, staged implementation, backward-compatible migrations where possible, backup and rollback plan. Do not alter production data, credentials, Cloudflare configuration or deploy to production without explicit owner approval.
- Use synthetic test data. Keep secrets, patient information and sensitive real operational records out of handoff artifacts.
- Use approved current QP/SOP and ISO requirements as authoritative criteria; coordinate discrepancies with the ISO Agent. This document supplies proposed requirements, not proof of conformity.

## 2. Reagents and consumables (ISO 15189:2022, 6.6)
- Support receipt and acceptance of each delivery, including a new shipment of an existing lot.
- Maintain separate inventory and quality/disposition state: Quarantine / Pending Verification / Released / Rejected / Recalled / Expired / Disposed, with controlled transitions and clear physical/on-hand versus available-to-use quantities. Model lots and shipments so a newly received shipment cannot inherit authorization inadvertently.
- Enforce release, hold, expiry and recall restrictions server-side for all ordinary issue/use APIs, not just the UI. Permit controlled verification sampling, return and disposal with distinct authorization and audit.
- Capture item, manufacturer, supplier, lot/batch, quantity/unit, shipment/receipt, condition and transport temperature where relevant, expiration, opening date and in-use expiration per IFU, storage location, branch and removal/disposal date.
- Maintain movement history, QR labeling, transfers, cycle/monthly count, adjustment/reversal and traceability. Preserve QR and legacy workflows. FEFO uses only released usable stock; document authorized override reason.
- Track actual usage when supported; do not equate issue date with patient testing or claim patient-result traceability without a demonstrated LIS integration.
- Support recall/block search by lot and location, affected quantities and related incident/CAPA references.

## 3. Electronic FM-LAB-10-01 — Lot Verification / Release
- Link verification records to the actual received shipment and lot.
- Distinguish new lot, new shipment of same lot, quantitative, qualitative and consumable verification.
- Configure approved test/method-specific acceptance rules and version them; do not hard-code one universal threshold. Follow QP-LAB-10, relevant SOP and manufacturer criteria. Where appropriate, support two QC levels and paired sample comparisons for quantitative new lots; positive/negative and weak-positive controls where applicable for qualitative methods; document any justified alternative.
- Record conditions, QC and comparison results, criteria, evidence, reviewer/approver identity, timestamps and rationale. Authorized technical reviewer must release or reject; technical system administrators do not automatically gain clinical authority.
- Keep historical approved records intelligible after criteria/configuration changes.

## 4. Electronic FM-LAB-10-02 — Monthly Stock Review
- Implement or improve branch and consolidated reports using approved QP definitions: Stockout <5%, Wastage <2%, stock count accuracy >=98%, expired retained = 0, lot verification =100%, Days on Hand (current target 30–45 subject to lead time), near expiry, aging/dead stock, reorder, OTIF, lead time, backorder, FEFO override and adjustments.
- Define formula, units, denominator, period, source and missing-data behavior for each KPI. Stockout uses eligible active items, wastage uses disposal value/purchase value subject to approved QP; zero or unknown denominator shows N/A, not a perfect score.
- Export PDF/Excel, include data period, scope and provenance; support review by designated stock responsible person and lab head. Preserve approved snapshots with subsequent review/correction history.

## 5. Suppliers and information controls (6.8, 7.6, 8.3–8.4, 8.8–8.9)
- Preserve PR/PO, approved supplier, supplier assessment and backorder functionality; enable evidence for OTIF and lead time.
- Individual accounts, least privilege, roles and branch permissions validated on backend. Separate technical quality authorization from administrator privileges.
- Audit trail for material changes: previous/new values, actor, UTC timestamp displayed in local time where appropriate, reason and linked transaction. Protect records and approved reports from silent alteration; never fabricate history.
- Retention follows approved QP-LAB-02 (currently at least 3 years for relevant records, longer when applicable; do not purge records under ongoing review). Verify backup/export frequency and actual recovery, including weekly JSON backup and monthly Excel export per current QP-LAB-10; document secure retention, access and restore test.
- Support downtime paper record and controlled reconciliation, preserving original event time; prevent duplicates and negative stock.
- Make evidence available for management review, including data limitations.

## 6. Validation and implementation
1. Produce initial gap matrix with files/routes/schema and existing behavior. Confirm acceptance criteria and any unclear clinical decisions with the ISO Agent or authorized lab head.
2. Implement in small changes with migrations, feature flags where appropriate and preservation of current workflows. Do not retrospectively auto-release existing lots without approved evidence; plan migration and continuity with the lab.
3. Test actual entry points: receiving, new shipment of same lot, verification/release, issue before/after approval, expiration/reject/recall, role/branch isolation, QR/FEFO, transfer, stock count/adjustment, concurrent issue, reconciliation, audit, KPI N/A, backup/restore and regression. Include negative tests.
4. Record test ID, requirement ID, expected/actual results, pass/fail, date, environment, version/commit and reproducible evidence. Distinguish local, staging and production verification. No production changes unless owner specifically authorizes them.
5. Prepare UAT plan for real users; authorized lab head/quality manager approves acceptance. Do not claim ISO certification or conformity based solely on software functionality.

## 7. Handoff contract with Claude ISO Agent
Use a private, owner-designated shared folder (e.g. Google Drive). Do not create public links or change permissions. If the other agent cannot access the folder, provide the artifacts for the owner to transfer.

Create or update **STOCK_ISO_IMPLEMENTATION_REPORT.md** with:
- Report version/date, repository/build/commit, environment, deployment status, and approved QP revisions actually used.
- Stable requirement IDs (e.g. STK-001), ISO clause, QP/FM references, feature, status (Existing / Implemented / Partial / Missing / Not applicable), exact evidence, limitations, and next action.
- Screenshots with synthetic data, workflow, role matrix, fields, KPI definitions, migrations and rollback instructions.
- Test/validation matrix with actual outcomes and unresolved defects; clearly flag pending UAT/approval.
- Electronic record mapping for FM-LAB-10-01, FM-LAB-10-02, supplier evaluation and audit evidence.

Read **STOCK_ISO_GAP_REPORT.md** when provided by Claude and use its requirement IDs to track corrections. Confirm revised criteria when they differ from approved SOP. Update the implementation report after each verification round with a new version; preserve prior evidence.
Do not edit or approve official QM/QP/FM/SD or master control records. Do not deploy to production without owner approval.

## Start
When instructed to begin the Stock–ISO project, perform the repository assessment, produce the first gap report and proceed with safe local/staging implementation and tests. Stop before production deployment and report readiness, unresolved gaps and required decisions.
