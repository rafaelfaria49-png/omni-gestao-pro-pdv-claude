-- OMNI-SAAS-005: Rollback seguro e atômico (fail-closed) da migration 20261217120000_saas_comunicacao_regua_005.
-- Usa LOCK TABLE IN ACCESS EXCLUSIVE MODE + current_schema() para eliminar TOCTOU e acoplamento ao schema public.
-- Recusa desfazer se houver qualquer registro gravado nas tabelas ou colunas da 005.

BEGIN;

DO $$
DECLARE
  n_pref INTEGER := 0;
  n_log INTEGER := 0;
  n_int INTEGER := 0;
  n_outbox INTEGER := 0;
  sch TEXT := current_schema();
BEGIN
  IF to_regclass(format('%I.notification_outbox', sch)) IS NOT NULL THEN
    EXECUTE format('LOCK TABLE %I."notification_outbox" IN ACCESS EXCLUSIVE MODE', sch);
  END IF;
  IF to_regclass(format('%I.communication_preferences', sch)) IS NOT NULL THEN
    EXECUTE format('LOCK TABLE %I."communication_preferences" IN ACCESS EXCLUSIVE MODE', sch);
    SELECT count(*)::int INTO n_pref FROM "communication_preferences";
  END IF;
  IF to_regclass(format('%I.communication_preference_logs', sch)) IS NOT NULL THEN
    EXECUTE format('LOCK TABLE %I."communication_preference_logs" IN ACCESS EXCLUSIVE MODE', sch);
    SELECT count(*)::int INTO n_log FROM "communication_preference_logs";
  END IF;
  IF to_regclass(format('%I.internal_notification_states', sch)) IS NOT NULL THEN
    EXECUTE format('LOCK TABLE %I."internal_notification_states" IN ACCESS EXCLUSIVE MODE', sch);
    SELECT count(*)::int INTO n_int FROM "internal_notification_states";
  END IF;

  IF to_regclass(format('%I.notification_outbox', sch)) IS NOT NULL THEN
    SELECT count(*)::int INTO n_outbox FROM "notification_outbox" WHERE "status" = 'suprimido';
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = sch AND table_name = 'notification_outbox' AND column_name = 'suprimidoMotivo'
    ) THEN
      SELECT n_outbox + count(*)::int INTO n_outbox
        FROM "notification_outbox"
       WHERE "suprimidoMotivo" IS NOT NULL OR "origemNotificacaoId" IS NOT NULL;
    END IF;
  END IF;

  IF n_pref > 0 OR n_log > 0 OR n_int > 0 OR n_outbox > 0 THEN
    RAISE EXCEPTION 'SAAS_005_ROLLBACK_RECUSADO: dados existentes (pref=%, log=%, interno=%, outbox=%)', n_pref, n_log, n_int, n_outbox
      USING ERRCODE = 'P0001';
  END IF;
END $$;

DROP TABLE IF EXISTS "internal_notification_states";
DROP TABLE IF EXISTS "communication_preference_logs";
DROP TABLE IF EXISTS "communication_preferences";

ALTER TABLE "notification_outbox" DROP CONSTRAINT IF EXISTS "notification_outbox_suprimido_motivo_check";
ALTER TABLE "notification_outbox" DROP CONSTRAINT IF EXISTS "notification_outbox_status_check";
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_status_check"
  CHECK ("status" IN ('pendente', 'enviando', 'enviado', 'registrado', 'falhou', 'cancelado'));

DROP INDEX IF EXISTS "notification_outbox_origemNotificacaoId_idx";
ALTER TABLE "notification_outbox"
  DROP COLUMN IF EXISTS "suprimidoMotivo",
  DROP COLUMN IF EXISTS "origemNotificacaoId";

COMMIT;
