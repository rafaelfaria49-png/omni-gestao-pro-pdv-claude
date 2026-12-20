-- OMNI LOYALTY · GOAL 003 · C1-B — Migration complementar aditiva:
--   1. Consentimento AVISOS_SALDO em loyalty_consents
--   2. Identificação de dispositivo e método de autenticação em loyalty_portal_sessions
--   3. Credenciais persistentes (PIN 6 dígitos, tentativas, bloqueio) em loyalty_portal_credentials
--   4. Credenciais WebAuthn (Passkeys) em loyalty_portal_passkeys
--   5. Desafios WebAuthn de uso único em loyalty_portal_challenges
--   6. Rate limit persistente em loyalty_portal_rate_limits
--   7. Ofertas pendentes OS -> PDV em loyalty_pending_offers
--
-- Estritamente ADITIVA. Nenhuma tabela pré-existente fora do domínio loyalty_* é alterada.

BEGIN;
SET LOCAL lock_timeout = '500ms';

-- 1. Ampliar CHECK de consentimentos para aceitar AVISOS_SALDO
ALTER TABLE "loyalty_consents" DROP CONSTRAINT "loyalty_consents_kind_chk";
ALTER TABLE "loyalty_consents"
  ADD CONSTRAINT "loyalty_consents_kind_chk" CHECK ("kind" IN ('REGULAMENTO','WHATSAPP_PROMOCIONAL','AVISOS_SALDO'));

-- 2. Colunas aditivas em loyalty_portal_sessions
ALTER TABLE "loyalty_portal_sessions"
  ADD COLUMN "deviceLabel" TEXT NOT NULL DEFAULT 'Dispositivo',
  ADD COLUMN "authMethod" TEXT NOT NULL DEFAULT 'ATIVACAO_BALCAO_COM_CODIGO',
  ADD COLUMN "rotatedFromId" TEXT;

ALTER TABLE "loyalty_portal_sessions"
  ADD CONSTRAINT "loyalty_portal_sessions_method_chk"
    CHECK ("authMethod" IN ('ATIVACAO_BALCAO_COM_CODIGO','PIN','PASSKEY','RENOVACAO'));

-- 3. Credenciais persistentes do portal (PIN 6 dígitos + tentativas + bloqueio)
CREATE TABLE "loyalty_portal_credentials" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "pinHash" TEXT,
    "pinSetAt" TIMESTAMP(3),
    "pinFailedAttempts" INTEGER NOT NULL DEFAULT 0,
    "pinLockedUntil" TIMESTAMP(3),
    "pinLockedPermanently" BOOLEAN NOT NULL DEFAULT false,
    "recoveryRequired" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loyalty_portal_credentials_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "loyalty_portal_credentials_memberId_key" ON "loyalty_portal_credentials"("memberId");
CREATE UNIQUE INDEX "loyalty_portal_credentials_memberId_programId_storeId_key" ON "loyalty_portal_credentials"("memberId", "programId", "storeId");

ALTER TABLE "loyalty_portal_credentials"
  ADD CONSTRAINT "loyalty_portal_credentials_memberId_programId_storeId_fkey"
    FOREIGN KEY ("memberId", "programId", "storeId")
    REFERENCES "loyalty_members"("id", "programId", "storeId")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "loyalty_portal_credentials"
  ADD CONSTRAINT "loyalty_portal_credentials_attempts_chk" CHECK ("pinFailedAttempts" >= 0);

-- 4. Credenciais WebAuthn / Passkeys do portal
CREATE TABLE "loyalty_portal_passkeys" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "publicKeySpki" TEXT NOT NULL,
    "algorithm" INTEGER NOT NULL DEFAULT -7,
    "counter" BIGINT NOT NULL DEFAULT 0,
    "deviceLabel" TEXT NOT NULL DEFAULT 'Dispositivo',
    "transports" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "loyalty_portal_passkeys_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "loyalty_portal_passkeys_credentialId_key" ON "loyalty_portal_passkeys"("credentialId");
CREATE INDEX "loyalty_portal_passkeys_storeId_memberId_revokedAt_idx" ON "loyalty_portal_passkeys"("storeId", "memberId", "revokedAt");

ALTER TABLE "loyalty_portal_passkeys"
  ADD CONSTRAINT "loyalty_portal_passkeys_memberId_programId_storeId_fkey"
    FOREIGN KEY ("memberId", "programId", "storeId")
    REFERENCES "loyalty_members"("id", "programId", "storeId")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "loyalty_portal_passkeys"
  ADD CONSTRAINT "loyalty_portal_passkeys_counter_chk" CHECK ("counter" >= 0),
  ADD CONSTRAINT "loyalty_portal_passkeys_alg_chk" CHECK ("algorithm" IN (-7, -257));

-- 5. Desafios WebAuthn de uso único
CREATE TABLE "loyalty_portal_challenges" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "challengeHash" TEXT NOT NULL,
    "rpId" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_portal_challenges_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "loyalty_portal_challenges_challengeHash_key" ON "loyalty_portal_challenges"("challengeHash");
CREATE INDEX "loyalty_portal_challenges_memberId_purpose_expiresAt_idx" ON "loyalty_portal_challenges"("memberId", "purpose", "expiresAt");

ALTER TABLE "loyalty_portal_challenges"
  ADD CONSTRAINT "loyalty_portal_challenges_memberId_programId_storeId_fkey"
    FOREIGN KEY ("memberId", "programId", "storeId")
    REFERENCES "loyalty_members"("id", "programId", "storeId")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "loyalty_portal_challenges"
  ADD CONSTRAINT "loyalty_portal_challenges_purpose_chk" CHECK ("purpose" IN ('REGISTER','AUTHENTICATE')),
  ADD CONSTRAINT "loyalty_portal_challenges_expiry_chk" CHECK ("expiresAt" > "createdAt");

-- 6. Controle persistente de taxa / anti-brute-force do portal
CREATE TABLE "loyalty_portal_rate_limits" (
    "id" TEXT NOT NULL,
    "bucketKey" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "blockedUntil" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loyalty_portal_rate_limits_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "loyalty_portal_rate_limits_bucketKey_key" ON "loyalty_portal_rate_limits"("bucketKey");

ALTER TABLE "loyalty_portal_rate_limits"
  ADD CONSTRAINT "loyalty_portal_rate_limits_attempts_chk" CHECK ("attempts" >= 0);

-- 7. Ofertas pendentes OS -> PDV
CREATE TABLE "loyalty_pending_offers" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "osId" TEXT NOT NULL,
    "campaignId" TEXT,
    "label" TEXT NOT NULL,
    "categoryCodes" JSONB NOT NULL,
    "discountCentavos" INTEGER NOT NULL DEFAULT 0,
    "discountBp" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDENTE',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedSaleId" TEXT,
    "consumedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loyalty_pending_offers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "loyalty_pending_offers_storeId_osId_memberId_key" ON "loyalty_pending_offers"("storeId", "osId", "memberId");
CREATE INDEX "loyalty_pending_offers_storeId_memberId_status_expiresAt_idx" ON "loyalty_pending_offers"("storeId", "memberId", "status", "expiresAt");

ALTER TABLE "loyalty_pending_offers"
  ADD CONSTRAINT "loyalty_pending_offers_memberId_programId_storeId_fkey"
    FOREIGN KEY ("memberId", "programId", "storeId")
    REFERENCES "loyalty_members"("id", "programId", "storeId")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "loyalty_pending_offers"
  ADD CONSTRAINT "loyalty_pending_offers_campaignId_fkey"
    FOREIGN KEY ("campaignId")
    REFERENCES "loyalty_campaigns"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "loyalty_pending_offers"
  ADD CONSTRAINT "loyalty_pending_offers_status_chk" CHECK ("status" IN ('PENDENTE','APLICADA','EXPIRADA','CANCELADA')),
  ADD CONSTRAINT "loyalty_pending_offers_disc_chk" CHECK ("discountCentavos" >= 0 AND "discountBp" >= 0 AND "discountBp" <= 10000),
  ADD CONSTRAINT "loyalty_pending_offers_expiry_chk" CHECK ("expiresAt" > "createdAt"),
  ADD CONSTRAINT "loyalty_pending_offers_cats_chk" CHECK (jsonb_typeof("categoryCodes") = 'array');

-- Gatilho de isolamento de campanha em ofertas pendentes (mesma loja e mesmo programa)
CREATE FUNCTION "loyalty_pending_offer_scope_guard"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."campaignId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "loyalty_campaigns" c
    WHERE c."id" = NEW."campaignId" AND c."storeId" = NEW."storeId" AND c."programId" = NEW."programId"
  ) THEN
    RAISE EXCEPTION 'LOYALTY_STORE_MISMATCH: campanha da oferta fora do escopo' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "loyalty_pending_offers_scope"
  BEFORE INSERT OR UPDATE ON "loyalty_pending_offers"
  FOR EACH ROW EXECUTE FUNCTION "loyalty_pending_offer_scope_guard"();

-- 8. Fechar lacuna de TRUNCATE nas tabelas append-only complementares do Clube
CREATE TRIGGER "loyalty_tier_history_no_truncate"
  BEFORE TRUNCATE ON "loyalty_tier_history"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty_append_only"();
CREATE TRIGGER "loyalty_consents_no_truncate"
  BEFORE TRUNCATE ON "loyalty_consents"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty_append_only"();
CREATE TRIGGER "loyalty_audit_logs_no_truncate"
  BEFORE TRUNCATE ON "loyalty_audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty_append_only"();

-- 9. Hardening PostgreSQL/Neon (RLS + menor privilégio para roles de runtime não-owner):
--    - Habilita RLS e revoga privilégios de PUBLIC/anon/authenticated em todas as tabelas loyalty_* e stock_*.
--    - Cria policy estrita `omni_runtime_access` permitindo acesso somente aos papéis de runtime canônicos
--      (`omni_runtime_v2` em produção Neon, `preview_runtime` em preview QA e `staging_runtime` no staging self-host AWS), além do owner da migration.
--    - Quando `omni_runtime_v2`, `preview_runtime` ou `staging_runtime` existirem no cluster, aplica GRANTs mínimos
--      (somente SELECT, INSERT em tabelas append-only; SELECT, INSERT, UPDATE em members/lots;
--      SELECT, INSERT, UPDATE, DELETE nas demais operacionais — nunca TRUNCATE/DDL/SUPERUSER/BYPASSRLS).
--    - Fixa search_path e revoga EXECUTE de PUBLIC nas funções do Clube.
ALTER FUNCTION public."loyalty_append_only"() SET search_path = public, pg_temp;
ALTER FUNCTION public."loyalty_rules_version_guard"() SET search_path = public, pg_temp;
ALTER FUNCTION public."loyalty_lot_guard"() SET search_path = public, pg_temp;
ALTER FUNCTION public."loyalty_member_guard"() SET search_path = public, pg_temp;
ALTER FUNCTION public."loyalty_member_store_guard"() SET search_path = public, pg_temp;
ALTER FUNCTION public."loyalty_same_scope_guard"() SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public."loyalty_append_only"() FROM PUBLIC;
REVOKE ALL ON FUNCTION public."loyalty_rules_version_guard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION public."loyalty_lot_guard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION public."loyalty_member_guard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION public."loyalty_member_store_guard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION public."loyalty_same_scope_guard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION public."loyalty_pending_offer_scope_guard"() FROM PUBLIC;

DO $$
DECLARE
  tbl record;
  rt_role text;
  append_only_tables text[] := ARRAY[
    'loyalty_ledger_entries',
    'loyalty_tier_history',
    'loyalty_consents',
    'loyalty_audit_logs',
    'stock_position_observations',
    'stock_physical_ledger_lines'
  ];
  no_delete_tables text[] := ARRAY[
    'loyalty_members',
    'loyalty_lots'
  ];
BEGIN
  FOR tbl IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND (tablename LIKE 'loyalty_%' OR tablename LIKE 'stock_%')
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl.tablename);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', tbl.tablename);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', tbl.tablename);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', tbl.tablename);
    END IF;

    EXECUTE format('DROP POLICY IF EXISTS "omni_runtime_access" ON public.%I', tbl.tablename);
    EXECUTE format(
      'CREATE POLICY "omni_runtime_access" ON public.%I FOR ALL USING (current_user IN (''omni_runtime_v2'', ''preview_runtime'', ''staging_runtime'')) WITH CHECK (current_user IN (''omni_runtime_v2'', ''preview_runtime'', ''staging_runtime''))',
      tbl.tablename
    );

    FOREACH rt_role IN ARRAY ARRAY['omni_runtime_v2', 'preview_runtime', 'staging_runtime'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = rt_role) THEN
        -- Determinístico: descarta qualquer privilégio herdado (ex.: default privileges) antes do GRANT mínimo.
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', tbl.tablename, rt_role);
        IF tbl.tablename = ANY(append_only_tables) THEN
          EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO %I', tbl.tablename, rt_role);
        ELSIF tbl.tablename = ANY(no_delete_tables) THEN
          EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO %I', tbl.tablename, rt_role);
        ELSE
          EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO %I', tbl.tablename, rt_role);
        END IF;
      END IF;
    END LOOP;
  END LOOP;

  -- Funções auxiliares de estoque (chamadas pelos gatilhos em estoque_produtos/vendas)
  FOREACH rt_role IN ARRAY ARRAY['omni_runtime_v2', 'preview_runtime', 'staging_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = rt_role) THEN
      IF to_regprocedure('public.stock_atomic_lab()') IS NOT NULL THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.stock_atomic_lab() TO %I', rt_role);
      END IF;
      IF to_regprocedure('public.stock_atomic_authorized()') IS NOT NULL THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.stock_atomic_authorized() TO %I', rt_role);
      END IF;
      IF to_regprocedure('public.stock_atomic_has_cohort(text, text)') IS NOT NULL THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.stock_atomic_has_cohort(text, text) TO %I', rt_role);
      END IF;
      IF to_regprocedure('public.stock_atomic_pending(text, text, text)') IS NOT NULL THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.stock_atomic_pending(text, text, text) TO %I', rt_role);
      END IF;
      IF to_regprocedure('public.stock_atomic_enrolled_store(text)') IS NOT NULL THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.stock_atomic_enrolled_store(text) TO %I', rt_role);
      END IF;
    END IF;
  END LOOP;
END
$$;

COMMIT;
