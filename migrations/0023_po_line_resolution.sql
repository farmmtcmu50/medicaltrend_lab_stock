ALTER TABLE purchase_requisition_items ADD COLUMN fulfillment TEXT NOT NULL DEFAULT ''
  CHECK(fulfillment IN ('','BACK_ORDER','CANCELLED'));
