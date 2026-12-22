ALTER TABLE purchase_requisition_items ADD COLUMN back_order_cleared INTEGER NOT NULL DEFAULT 0
  CHECK(back_order_cleared IN (0,1));
