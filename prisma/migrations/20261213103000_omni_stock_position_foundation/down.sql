BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE "stock_position_holds", "stock_physical_ledger_lines", "stock_position_observations",
  "stock_positions", "stock_position_products" IN ACCESS EXCLUSIVE MODE;

DO $rollback$
BEGIN
  IF EXISTS (SELECT FROM "stock_position_products")
    OR EXISTS (SELECT FROM "stock_positions")
    OR EXISTS (SELECT FROM "stock_position_observations")
    OR EXISTS (SELECT FROM "stock_physical_ledger_lines")
    OR EXISTS (SELECT FROM "stock_position_holds") THEN
    RAISE EXCEPTION 'stock_position_rollback_requires_archive';
  END IF;
END
$rollback$;

DROP TABLE "stock_position_holds", "stock_physical_ledger_lines", "stock_position_observations",
  "stock_positions", "stock_position_products";
DROP FUNCTION IF EXISTS "stock_position_preserve_evidence"();
DROP TYPE "StockHoldState", "StockQuantityUnit", "StockPositionKind";
DROP INDEX "stock_warehouse_scope_key", "stock_apparatus_product_scope_key", "stock_ledger_movement_scope_key";
COMMIT;
