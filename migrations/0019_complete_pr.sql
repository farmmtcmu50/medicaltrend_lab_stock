ALTER TABLE purchase_requisitions ADD COLUMN completed_by TEXT NOT NULL DEFAULT '';
ALTER TABLE purchase_requisitions ADD COLUMN completed_at TEXT;
