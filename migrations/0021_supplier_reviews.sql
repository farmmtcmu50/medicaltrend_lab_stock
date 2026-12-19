-- Preserve annual reviews when a supplier is renamed or removed from the live registry.
CREATE TABLE IF NOT EXISTS supplier_reviews (
  supplier_id TEXT NOT NULL,
  review_year INTEGER NOT NULL CHECK(review_year BETWEEN 2000 AND 2199),
  supplier_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','SUBMITTED','APPROVED')),
  revision INTEGER NOT NULL DEFAULT 1,
  form_json TEXT NOT NULL DEFAULT '{}',
  metrics_json TEXT,
  final_score REAL,
  review_note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  submitted_by TEXT,
  submitted_at TEXT,
  approved_by TEXT,
  approved_at TEXT,
  PRIMARY KEY(review_year,supplier_id)
);
