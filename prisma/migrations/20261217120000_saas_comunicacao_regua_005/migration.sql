-- OMNI-SAAS-005: Comunicação automática, preferências/descadastro e avisos internos (aditivo).
-- Preserva integralmente lojas legadas, outbox existente e tabelas operacionais dos lojistas.
-- NÃO aplicar em Production sem autorização explícita do Founder.

-- 1. Extensão aditiva de notification_outbox (supressão limpa + rastreabilidade de origem/reenvio)
ALTER TABLE "notification_outbox"
  ADD COLUMN "suprimidoMotivo" TEXT,
  ADD COLUMN "origemNotificacaoId" TEXT;

CREATE INDEX "notification_outbox_origemNotificacaoId_idx" ON "notification_outbox"("origemNotificacaoId");

ALTER TABLE "notification_outbox" DROP CONSTRAINT "notification_outbox_status_check";
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_status_check"
  CHECK ("status" IN ('pendente', 'enviando', 'enviado', 'registrado', 'falhou', 'cancelado', 'suprimido'));
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_suprimido_motivo_check"
  CHECK ("status" <> 'suprimido' OR length(btrim(coalesce("suprimidoMotivo", ''))) > 0);

-- 2. Preferências de comunicação opcional por organização e canal
CREATE TABLE "communication_preferences" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "canal" TEXT NOT NULL,
    "categoria" TEXT NOT NULL,
    "habilitado" BOOLEAN NOT NULL DEFAULT true,
    "origemAlteracao" TEXT NOT NULL DEFAULT 'padrao',
    "atualizadoPorId" TEXT,
    "consentimentoVersao" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "communication_preferences_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "communication_preferences_organizationId_canal_categoria_key"
  ON "communication_preferences"("organizationId", "canal", "categoria");
CREATE INDEX "communication_preferences_organizationId_idx"
  ON "communication_preferences"("organizationId");

ALTER TABLE "communication_preferences" ADD CONSTRAINT "communication_preferences_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "communication_preferences" ADD CONSTRAINT "communication_preferences_canal_check"
  CHECK ("canal" IN ('email', 'whatsapp'));
ALTER TABLE "communication_preferences" ADD CONSTRAINT "communication_preferences_categoria_check"
  CHECK ("categoria" IN ('dicas_onboarding', 'retencao_conversao', 'novidades_comerciais'));
ALTER TABLE "communication_preferences" ADD CONSTRAINT "communication_preferences_origem_check"
  CHECK ("origemAlteracao" IN ('padrao', 'painel_loja', 'link_descadastro', 'plataforma'));

-- 3. Trilha imutável (append-only) de consentimento e descadastro
CREATE TABLE "communication_preference_logs" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "canal" TEXT NOT NULL,
    "categoria" TEXT NOT NULL,
    "antesHabilitado" BOOLEAN,
    "depoisHabilitado" BOOLEAN NOT NULL,
    "origemAlteracao" TEXT NOT NULL,
    "atorId" TEXT,
    "consentimentoVersao" TEXT,
    "ipHash" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "communication_preference_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "communication_preference_logs_organizationId_createdAt_idx"
  ON "communication_preference_logs"("organizationId", "createdAt");

ALTER TABLE "communication_preference_logs" ADD CONSTRAINT "communication_preference_logs_canal_check"
  CHECK ("canal" IN ('email', 'whatsapp'));
ALTER TABLE "communication_preference_logs" ADD CONSTRAINT "communication_preference_logs_categoria_check"
  CHECK ("categoria" IN ('dicas_onboarding', 'retencao_conversao', 'novidades_comerciais'));
ALTER TABLE "communication_preference_logs" ADD CONSTRAINT "communication_preference_logs_origem_check"
  CHECK ("origemAlteracao" IN ('padrao', 'painel_loja', 'link_descadastro', 'plataforma'));

CREATE TRIGGER "communication_preference_logs_somente_insercao" BEFORE UPDATE OR DELETE ON "communication_preference_logs"
  FOR EACH ROW EXECUTE FUNCTION "saas_registro_somente_insercao"();
CREATE TRIGGER "communication_preference_logs_sem_truncate" BEFORE TRUNCATE ON "communication_preference_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION "saas_registro_somente_insercao"();

-- 4. Estado de leitura/dispensa de avisos internos no dashboard (separado da cobrança/entitlement)
CREATE TABLE "internal_notification_states" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "estado" TEXT NOT NULL,
    "lidaEm" TIMESTAMPTZ(3),
    "dispensadaEm" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "internal_notification_states_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "internal_notification_states_organizationId_adminUserId_cha_key"
  ON "internal_notification_states"("organizationId", "adminUserId", "chave");
CREATE INDEX "internal_notification_states_organizationId_adminUserId_idx"
  ON "internal_notification_states"("organizationId", "adminUserId");

ALTER TABLE "internal_notification_states" ADD CONSTRAINT "internal_notification_states_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "internal_notification_states" ADD CONSTRAINT "internal_notification_states_estado_check"
  CHECK ("estado" IN ('lida', 'dispensada'));
ALTER TABLE "internal_notification_states" ADD CONSTRAINT "internal_notification_states_chave_check"
  CHECK (length(btrim("chave")) > 0 AND length("chave") <= 160);
