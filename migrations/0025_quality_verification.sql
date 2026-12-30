-- Additive quality records. No legacy stock is released or quantity rewritten.
CREATE TABLE quality_permissions (
 username TEXT PRIMARY KEY,
 can_verify INTEGER NOT NULL DEFAULT 0 CHECK(can_verify IN (0,1)),
 can_release INTEGER NOT NULL DEFAULT 0 CHECK(can_release IN (0,1)),
 authorization_ref TEXT NOT NULL,
 updated_by TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE TABLE quality_criteria (
 criteria_id TEXT PRIMARY KEY,
 item_id TEXT NOT NULL REFERENCES items(item_id),
 version INTEGER NOT NULL CHECK(version>0),
 config_json TEXT NOT NULL,
 approved_by TEXT NOT NULL,
 approved_at TEXT NOT NULL,
 UNIQUE(item_id,version)
);
CREATE TABLE quality_shipments (
 shipment_id TEXT PRIMARY KEY REFERENCES stock_operations(operation_id),
 item_id TEXT NOT NULL REFERENCES items(item_id),
 lot TEXT NOT NULL,
 expiry_date TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'QUARANTINE' CHECK(state IN ('QUARANTINE','PENDING_VERIFICATION','RELEASED','REJECTED','HOLD')),
 revision INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE TABLE quality_units (
 barcode TEXT PRIMARY KEY REFERENCES stock_units(barcode),
 shipment_id TEXT NOT NULL REFERENCES quality_shipments(shipment_id)
);
CREATE INDEX idx_quality_units_shipment ON quality_units(shipment_id,barcode);
CREATE INDEX idx_quality_shipments_item ON quality_shipments(item_id,state,created_at);
CREATE TABLE lot_verifications (
 shipment_id TEXT PRIMARY KEY REFERENCES quality_shipments(shipment_id),
 criteria_id TEXT NOT NULL REFERENCES quality_criteria(criteria_id),
 criteria_json TEXT NOT NULL,
 form_json TEXT NOT NULL,
 evaluation_json TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('DRAFT','SUBMITTED','RELEASED','REJECTED')),
 revision INTEGER NOT NULL DEFAULT 1,
 updated_by TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 submitted_by TEXT NOT NULL DEFAULT '',
 submitted_at TEXT,
 reviewed_by TEXT NOT NULL DEFAULT '',
 reviewed_at TEXT,
 review_reason TEXT NOT NULL DEFAULT '',
 incident_ref TEXT NOT NULL DEFAULT '',
 acceptance_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(acceptance_confirmed IN (0,1))
);
