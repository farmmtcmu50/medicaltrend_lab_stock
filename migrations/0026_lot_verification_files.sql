-- Retain original evidence bytes even when removed from a draft.
CREATE TABLE lot_verification_files (
 file_id TEXT PRIMARY KEY,
 shipment_id TEXT NOT NULL REFERENCES lot_verifications(shipment_id),
 file_name TEXT NOT NULL,
 file_type TEXT NOT NULL,
 file_base64 TEXT NOT NULL,
 byte_size INTEGER NOT NULL CHECK(byte_size>0 AND byte_size<=1048576),
 uploaded_revision INTEGER NOT NULL,
 uploaded_by TEXT NOT NULL,
 uploaded_at TEXT NOT NULL,
 removed_revision INTEGER,
 removed_by TEXT NOT NULL DEFAULT '',
 removed_at TEXT
);
CREATE INDEX idx_lot_verification_files_shipment ON lot_verification_files(shipment_id,removed_at);
