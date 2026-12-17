-- Rollback isolado da migration complementar C1-B (exclusivo para ambientes descartáveis/antes de ativação).
BEGIN;

DO $$
DECLARE
  tbl record;
BEGIN
  FOR tbl IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND (tablename LIKE 'loyalty_%' OR tablename LIKE 'stock_%')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "omni_runtime_access" ON public.%I', tbl.tablename);
  END LOOP;
END
$$;

DROP TRIGGER IF EXISTS "loyalty_audit_logs_no_truncate" ON "loyalty_audit_logs";
DROP TRIGGER IF EXISTS "loyalty_consents_no_truncate" ON "loyalty_consents";
DROP TRIGGER IF EXISTS "loyalty_tier_history_no_truncate" ON "loyalty_tier_history";
DROP TRIGGER IF EXISTS "loyalty_pending_offers_scope" ON "loyalty_pending_offers";
DROP FUNCTION IF EXISTS "loyalty_pending_offer_scope_guard"();

DROP TABLE IF EXISTS "loyalty_pending_offers";
DROP TABLE IF EXISTS "loyalty_portal_rate_limits";
DROP TABLE IF EXISTS "loyalty_portal_challenges";
DROP TABLE IF EXISTS "loyalty_portal_passkeys";
DROP TABLE IF EXISTS "loyalty_portal_credentials";

ALTER TABLE "loyalty_portal_sessions"
  DROP CONSTRAINT IF EXISTS "loyalty_portal_sessions_method_chk",
  DROP COLUMN IF EXISTS "rotatedFromId",
  DROP COLUMN IF EXISTS "authMethod",
  DROP COLUMN IF EXISTS "deviceLabel";

ALTER TABLE "loyalty_consents" DROP CONSTRAINT IF EXISTS "loyalty_consents_kind_chk";
ALTER TABLE "loyalty_consents"
  ADD CONSTRAINT "loyalty_consents_kind_chk" CHECK ("kind" IN ('REGULAMENTO','WHATSAPP_PROMOCIONAL'));

COMMIT;
