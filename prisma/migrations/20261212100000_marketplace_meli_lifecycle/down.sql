BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE meli_lifecycle_receipts, meli_lifecycle_allocations, meli_lifecycle_order_history,
  meli_lifecycle_order_items, meli_lifecycle_after_sale, meli_lifecycle_proposals, meli_lifecycle_jobs,
  meli_lifecycle_policies, meli_lifecycle_orders IN ACCESS EXCLUSIVE MODE;

DO $rollback$
BEGIN
  IF EXISTS (SELECT FROM meli_lifecycle_orders)
      OR EXISTS (SELECT FROM meli_lifecycle_after_sale)
      OR EXISTS (SELECT FROM meli_lifecycle_proposals)
      OR EXISTS (SELECT FROM meli_lifecycle_jobs)
      OR EXISTS (SELECT FROM meli_lifecycle_policies) THEN
    RAISE EXCEPTION 'Lifecycle contém dados. Reverta primeiro o runtime e preserve as tabelas até o arquivamento autorizado.';
  END IF;
END
$rollback$;

DROP TABLE meli_lifecycle_receipts, meli_lifecycle_allocations, meli_lifecycle_order_history,
  meli_lifecycle_order_items, meli_lifecycle_after_sale, meli_lifecycle_proposals, meli_lifecycle_jobs,
  meli_lifecycle_policies, meli_lifecycle_orders;
DROP INDEX "depositos_id_storeId_key";
COMMIT;
