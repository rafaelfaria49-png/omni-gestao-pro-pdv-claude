BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE stock_atomic_cohorts, stock_atomic_balances, stock_atomic_commands, stock_position_holds,
  stock_physical_ledger_lines IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM stock_atomic_cohorts)
    OR EXISTS (SELECT 1 FROM stock_atomic_commands)
    OR EXISTS (SELECT 1 FROM stock_position_holds WHERE "state" IN ('ACTIVE','CONSUMED') OR "consumedBase" <> 0)
  THEN RAISE EXCEPTION 'stock_atomic_rollback_requires_reconciled_archive'; END IF;
END $$;

DROP TRIGGER IF EXISTS stock_atomic_product_fence ON estoque_produtos;
DROP TRIGGER IF EXISTS stock_atomic_depot_balance_fence ON produto_depositos;
DROP TRIGGER IF EXISTS stock_atomic_legacy_ledger_fence ON movimentacoes_estoque;
DROP TRIGGER IF EXISTS stock_atomic_cohort_guard ON stock_atomic_cohorts;
DROP TRIGGER IF EXISTS stock_atomic_balance_guard ON stock_atomic_balances;
DROP TRIGGER IF EXISTS stock_atomic_command_guard ON stock_atomic_commands;
DROP TRIGGER IF EXISTS stock_atomic_position_guard ON stock_positions;
DROP TRIGGER IF EXISTS stock_atomic_hold_guard ON stock_position_holds;
DROP TRIGGER IF EXISTS stock_atomic_physical_guard ON stock_physical_ledger_lines;
DROP TRIGGER IF EXISTS stock_atomic_completed_guard ON stock_atomic_commands;
DROP TRIGGER IF EXISTS stock_atomic_warehouse_guard ON depositos;
DROP TRIGGER IF EXISTS stock_atomic_variant_guard ON vestuario_variantes;
DROP TRIGGER IF EXISTS stock_atomic_device_guard ON aparelhos_fisicos;
DROP TRIGGER IF EXISTS stock_atomic_grade_guard ON vestuario_grades;
DROP TRIGGER IF EXISTS stock_atomic_size_guard ON vestuario_grade_tamanhos;
DROP TRIGGER IF EXISTS stock_atomic_color_guard ON vestuario_cores;
DROP TRIGGER IF EXISTS stock_atomic_grade_link_guard ON vestuario_produtos_grade;
DROP TRIGGER IF EXISTS stock_atomic_imei_guard ON aparelhos_identificadores;
DROP TRIGGER IF EXISTS stock_atomic_sale_fence ON vendas;
DROP TRIGGER IF EXISTS stock_atomic_sale_admission_guard ON vendas;
DROP FUNCTION IF EXISTS stock_atomic_guard_sale();
DROP FUNCTION IF EXISTS stock_atomic_sale_admission();
DROP FUNCTION IF EXISTS stock_atomic_enrolled_store(text);
DROP FUNCTION IF EXISTS stock_atomic_catalog_guard();
DROP FUNCTION IF EXISTS stock_atomic_guard_core();
DROP FUNCTION IF EXISTS stock_atomic_guard_legacy();
DROP FUNCTION IF EXISTS stock_atomic_complete_command();
DROP FUNCTION IF EXISTS stock_atomic_pending(text, text, text);
DROP FUNCTION IF EXISTS stock_atomic_has_cohort(text, text);
DROP FUNCTION IF EXISTS stock_atomic_authorized();
DROP FUNCTION IF EXISTS stock_atomic_lab();

DROP INDEX IF EXISTS stock_ledger_movement_position_key;
ALTER TABLE stock_physical_ledger_lines
  DROP CONSTRAINT IF EXISTS stock_atomic_ledger_ck, DROP COLUMN "atomicCommandId", ALTER COLUMN "movementId" SET NOT NULL;
CREATE UNIQUE INDEX stock_ledger_movement_position_key ON stock_physical_ledger_lines("storeId", "movementId", "positionId");
ALTER TABLE stock_physical_ledger_lines ADD CONSTRAINT stock_physical_movement_ck CHECK (
  "deltaBase" <> 0 AND "originalId" IS DISTINCT FROM "id" AND "sourceMeasure" = 'UN'
  AND "evidenceDigest" ~ '^[a-f0-9]{64}$' AND "inputDigest" ~ '^[a-f0-9]{64}$'
  AND length(btrim("origin")) > 0 AND length(btrim("evidenceRef")) > 0 AND length(btrim("attributedBy")) > 0
  AND ("origin" NOT IN ('cancelamento_pdv', 'devolucao') OR ("originalId" IS NOT NULL AND "deltaBase" > 0))
  AND ("origin" <> 'correcao_pdv' OR "deltaBase" < 0 OR "originalId" IS NOT NULL)
);
ALTER TABLE stock_position_holds DROP CONSTRAINT IF EXISTS stock_atomic_hold_amounts_ck, DROP COLUMN "paymentCleared";
ALTER TABLE stock_position_holds ADD CONSTRAINT stock_hold_foundation_disabled_ck CHECK (
  "quantityBase" > 0 AND "consumedBase" = 0 AND "revision" > 0
  AND (("state" = 'PROPOSED' AND "releasedBase" = 0) OR ("state" = 'RELEASED' AND "releasedBase" = "quantityBase"))
);
DROP TABLE stock_atomic_commands, stock_atomic_balances, stock_atomic_cohorts;
COMMIT;
