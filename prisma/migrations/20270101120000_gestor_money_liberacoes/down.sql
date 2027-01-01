-- Rollback manual da migration 20270101120000 (não é executado pelo Prisma).
-- Recusa se já houver qualquer dado: loja liberada ou uso registrado exigem decisão humana.
BEGIN;
SET LOCAL lock_timeout = '500ms';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "gm_liberacoes") OR EXISTS (SELECT 1 FROM "gm_ia_uso") THEN
    RAISE EXCEPTION 'liberacoes/uso de IA com dados: rollback recusado';
  END IF;
END $$;
DROP TABLE "gm_ia_uso";
DROP TABLE "gm_liberacoes";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20270101120000_gestor_money_liberacoes';
COMMIT;
