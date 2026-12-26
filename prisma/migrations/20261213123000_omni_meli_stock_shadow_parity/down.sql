BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE stock_atomic_balances, stock_availability_events, meli_stock_position_bindings,
  meli_shadow_checkpoints, meli_lifecycle_allocations, meli_lifecycle_receipts IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM stock_availability_events)
    OR EXISTS (SELECT 1 FROM meli_stock_position_bindings)
    OR EXISTS (SELECT 1 FROM meli_shadow_checkpoints)
    OR EXISTS (SELECT 1 FROM meli_lifecycle_allocations WHERE "coreHoldId" IS NOT NULL)
    OR EXISTS (SELECT 1 FROM meli_lifecycle_receipts WHERE "physicalLineId" IS NOT NULL) THEN
    RAISE EXCEPTION 'stock_meli_parity_rollback_has_evidence';
  END IF;
END $$;
DROP TRIGGER IF EXISTS meli_stock_reference_fence ON meli_lifecycle_allocations;
DROP TRIGGER IF EXISTS stock_meli_capture_revision ON stock_atomic_balances;
DROP TRIGGER IF EXISTS meli_stock_binding_fence ON meli_stock_position_bindings;
DROP FUNCTION IF EXISTS meli_stock_reference_fence();
DROP FUNCTION IF EXISTS stock_meli_capture_revision();
DROP FUNCTION IF EXISTS meli_stock_binding_fence();
DROP TRIGGER IF EXISTS meli_stock_receipt_fence ON meli_lifecycle_receipts;
DROP FUNCTION IF EXISTS meli_stock_receipt_fence();
DROP FUNCTION IF EXISTS stock_meli_parity_lab();
DROP TABLE meli_shadow_checkpoints, stock_availability_events, meli_stock_position_bindings;
ALTER TABLE meli_lifecycle_allocations DROP COLUMN "coreHoldId", DROP COLUMN "coreLineId", DROP COLUMN "coreUnitsPerPack";
ALTER TABLE meli_lifecycle_receipts DROP CONSTRAINT IF EXISTS meli_receipt_quantities_ck, DROP COLUMN "physicalLineId";
ALTER TABLE meli_lifecycle_receipts ADD CONSTRAINT meli_receipt_quantities_ck CHECK (
  received > 0 AND condition IN ('resellable','damaged','ineligible') AND
  (condition = 'resellable') = ("ledgerId" IS NOT NULL)
);
COMMIT;
