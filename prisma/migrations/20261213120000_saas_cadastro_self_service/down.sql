-- ROLLBACK de 20261213120000_saas_cadastro_self_service (OMNI-SAAS-001B).
-- Só com autorização do proprietário. Pré-condição: nenhuma organização self-service criada
-- (organizations com "origemCadastroId" preenchido) — senão o rollback perderia o vínculo de
-- idempotência. O script recusa sozinho se houver.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "organizations" WHERE "origemCadastroId" IS NOT NULL) THEN
    RAISE EXCEPTION 'ROLLBACK_RECUSADO: existem organizações criadas por cadastro self-service';
  END IF;
END $$;
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_self_service_origem_check";
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_origemCadastroId_fkey";
DROP INDEX IF EXISTS "organizations_origemCadastroId_key";
ALTER TABLE "organizations" DROP COLUMN IF EXISTS "origemCadastroId";
DROP TABLE IF EXISTS "password_reset_tokens";
DROP TABLE IF EXISTS "saas_rate_limits";
DROP TABLE IF EXISTS "signup_requests";
