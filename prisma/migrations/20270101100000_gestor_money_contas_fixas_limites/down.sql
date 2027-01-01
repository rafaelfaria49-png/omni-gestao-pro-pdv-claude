-- Rollback manual da migration 20270101100000 (não é executado pelo Prisma).
-- Recusa se já houver qualquer dado: contas fixas ou limites cadastrados exigem decisão humana.
BEGIN;
SET LOCAL lock_timeout = '500ms';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "gm_recorrencias")
     OR EXISTS (SELECT 1 FROM "categorias_gastos" WHERE "limiteMensalCentavos" IS NOT NULL) THEN
    RAISE EXCEPTION 'contas fixas/limites com dados: rollback recusado';
  END IF;
END $$;
DROP TABLE "gm_recorrencias";
ALTER TABLE "categorias_gastos" DROP CONSTRAINT "categorias_gastos_limite_mensal_chk";
ALTER TABLE "categorias_gastos" DROP COLUMN "limiteMensalCentavos";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20270101100000_gestor_money_contas_fixas_limites';
COMMIT;
