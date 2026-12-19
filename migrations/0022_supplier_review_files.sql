CREATE TABLE IF NOT EXISTS supplier_review_files (
  review_year INTEGER NOT NULL,
  supplier_id TEXT NOT NULL,
  criterion TEXT NOT NULL CHECK(criterion IN ('delivery','quality','commercial','service')),
  file_name TEXT NOT NULL,
  file_type TEXT NOT NULL,
  file_base64 TEXT NOT NULL,
  PRIMARY KEY(review_year,supplier_id,criterion),
  FOREIGN KEY(review_year,supplier_id) REFERENCES supplier_reviews(review_year,supplier_id) ON DELETE CASCADE
);
