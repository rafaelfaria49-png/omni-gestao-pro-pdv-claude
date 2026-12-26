-- Rollback manual da migration 20261221100000 (não é executado pelo Prisma).
-- Recusa se já houver qualquer dado: dispositivos pareados ou capturas exigem decisão humana.
BEGIN;
SET LOCAL lock_timeout = '500ms';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "gm_dispositivo_pareamentos") OR EXISTS (SELECT 1 FROM "gm_dispositivos")
     OR EXISTS (SELECT 1 FROM "gm_capturas_notificacao") THEN
    RAISE EXCEPTION 'gm_dispositivos/capturas com dados: rollback recusado';
  END IF;
END $$;
DROP TABLE "gm_capturas_notificacao";
DROP TABLE "gm_dispositivo_eventos";
DROP TABLE "gm_dispositivos";
DROP TABLE "gm_dispositivo_pareamentos";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261221100000_gestor_money_dispositivos_capturas';
COMMIT;
