CREATE TABLE IF NOT EXISTS pr_purchase_orders (
 pr_id TEXT PRIMARY KEY REFERENCES purchase_requisitions(pr_id) ON DELETE CASCADE,
 po_no TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '',
 file_name TEXT NOT NULL DEFAULT '', file_type TEXT NOT NULL DEFAULT '', file_base64 TEXT NOT NULL DEFAULT '',
 issued_date TEXT NOT NULL, issued_by TEXT NOT NULL, created_at TEXT NOT NULL,
 CHECK(length(trim(link))>0 OR length(file_base64)>0)
);
CREATE INDEX IF NOT EXISTS idx_pr_status ON purchase_requisitions(status);
