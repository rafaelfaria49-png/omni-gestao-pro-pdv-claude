-- OMNI LOYALTY (Clube de fidelização) · GOAL 003 · C1 — fundação de dados do Clube.
-- Migration ADITIVA: 17 tabelas NOVAS `loyalty_*`, CHECKs e gatilhos de integridade. Nenhuma coluna,
-- índice ou linha de tabela existente é criada, alterada, copiada ou apagada. `stores` e
-- `clientes_importados` só passam a ser REFERENCIADAS (FK ON DELETE RESTRICT a partir das tabelas novas).
-- Não cria programa, membro, saldo nem campanha para nenhuma loja: tudo nasce vazio e o programa só
-- existe por ação explícita (enabled=false). Sem consumidor de eventos, sem cron.
-- Carteira PROMOCIONAL independente de ClienteCredito/vale-troca; dinheiro em centavos inteiros.
-- Ordem: depois de 20261213120000 (#454); PRs abertas com migration: #398, #450, #452, #453, #454, #455.
-- Papéis de runtime e GRANTs são gate de implantação separado (como nas migrations anteriores).
-- NÃO aplicar em Production, staging compartilhado ou banco operacional sem autorização do Founder.
-- Reversão (banco sem dados do Clube): down.sql.

BEGIN;
SET LOCAL lock_timeout = '500ms';

-- CreateTable
CREATE TABLE "loyalty_programs" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ATIVO',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    "regulamentoVersion" TEXT,
    "closingAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loyalty_programs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_rules_versions" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'RASCUNHO',
    "rules" JSONB NOT NULL,
    "checksum" TEXT NOT NULL,
    "simulatedChecksum" TEXT,
    "simulatedAt" TIMESTAMP(3),
    "simulationSummary" JSONB,
    "effectiveFrom" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "publishedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loyalty_rules_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_members" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "clienteId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ATIVO',
    "tierCode" TEXT NOT NULL,
    "tierSince" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tierExpiresAt" TIMESTAMP(3),
    "staffUserId" TEXT,
    "enrolledVia" TEXT NOT NULL,
    "enrolledById" TEXT,
    "referralCode" TEXT NOT NULL,
    "referredByMemberId" TEXT,
    "blockedReason" TEXT,
    "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loyalty_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_consents" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "textVersion" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "actorUserId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_lots" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "amountCentavos" INTEGER NOT NULL,
    "remainingCentavos" INTEGER NOT NULL,
    "releaseAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "rulesVersionId" TEXT,
    "reversedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_lots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_ledger_entries" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "centavos" INTEGER NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 0,
    "lossCentavos" INTEGER NOT NULL DEFAULT 0,
    "dayKey" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "rulesVersionId" TEXT,
    "lotAllocations" JSONB NOT NULL,
    "actorUserId" TEXT,
    "approverUserId" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_tier_history" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "fromTier" TEXT,
    "toTier" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "pointsInWindow" INTEGER NOT NULL,
    "purchaseDays" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "rulesVersionId" TEXT,
    "actorUserId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_tier_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_campaigns" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RASCUNHO',
    "def" JSONB NOT NULL,
    "couponCode" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "budgetCentavos" INTEGER NOT NULL,
    "grantedCentavos" INTEGER NOT NULL DEFAULT 0,
    "usedCentavos" INTEGER NOT NULL DEFAULT 0,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "maxUses" INTEGER,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loyalty_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_benefit_uses" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "memberId" TEXT,
    "campaignId" TEXT,
    "kind" TEXT NOT NULL,
    "perkCode" TEXT,
    "centavos" INTEGER NOT NULL DEFAULT 0,
    "sourceKey" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "actorUserId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" TIMESTAMP(3),

    CONSTRAINT "loyalty_benefit_uses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_referrals" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "referrerMemberId" TEXT NOT NULL,
    "refereeMemberId" TEXT,
    "code" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "blockedReason" TEXT,
    "convertedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loyalty_referrals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_portal_codes" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_portal_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_portal_sessions" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_portal_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_accrual_requests" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDENTE',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "processedAt" TIMESTAMP(3),
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loyalty_accrual_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_events" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "memberId" TEXT,
    "event" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumedAt" TIMESTAMP(3),
    "consumer" TEXT,

    CONSTRAINT "loyalty_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_audit_logs" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetId" TEXT,
    "actorUserId" TEXT,
    "approverUserId" TEXT,
    "reason" TEXT,
    "details" JSONB,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_alerts" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "loyalty_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_reconciliation_runs" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "checked" JSONB NOT NULL,
    "issues" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,

    CONSTRAINT "loyalty_reconciliation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_programs_storeId_key" ON "loyalty_programs"("storeId");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_programs_id_storeId_key" ON "loyalty_programs"("id", "storeId");

-- CreateIndex
CREATE INDEX "loyalty_rules_versions_programId_state_effectiveFrom_idx" ON "loyalty_rules_versions"("programId", "state", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_rules_versions_programId_number_key" ON "loyalty_rules_versions"("programId", "number");

-- CreateIndex
CREATE INDEX "loyalty_members_storeId_status_idx" ON "loyalty_members"("storeId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_members_id_programId_storeId_key" ON "loyalty_members"("id", "programId", "storeId");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_members_programId_clienteId_key" ON "loyalty_members"("programId", "clienteId");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_members_storeId_referralCode_key" ON "loyalty_members"("storeId", "referralCode");

-- CreateIndex
CREATE INDEX "loyalty_consents_memberId_kind_at_idx" ON "loyalty_consents"("memberId", "kind", "at");

-- CreateIndex
CREATE INDEX "loyalty_lots_memberId_expiresAt_idx" ON "loyalty_lots"("memberId", "expiresAt");

-- CreateIndex
CREATE INDEX "loyalty_lots_storeId_expiresAt_idx" ON "loyalty_lots"("storeId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_lots_programId_sourceKey_key" ON "loyalty_lots"("programId", "sourceKey");

-- CreateIndex
CREATE INDEX "loyalty_ledger_entries_memberId_createdAt_idx" ON "loyalty_ledger_entries"("memberId", "createdAt");

-- CreateIndex
CREATE INDEX "loyalty_ledger_entries_memberId_dayKey_idx" ON "loyalty_ledger_entries"("memberId", "dayKey");

-- CreateIndex
CREATE INDEX "loyalty_ledger_entries_storeId_sourceKey_idx" ON "loyalty_ledger_entries"("storeId", "sourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_ledger_entries_storeId_programId_idempotencyKey_key" ON "loyalty_ledger_entries"("storeId", "programId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "loyalty_tier_history_memberId_at_idx" ON "loyalty_tier_history"("memberId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_tier_history_programId_idempotencyKey_key" ON "loyalty_tier_history"("programId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "loyalty_campaigns_programId_status_kind_idx" ON "loyalty_campaigns"("programId", "status", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_campaigns_id_programId_storeId_key" ON "loyalty_campaigns"("id", "programId", "storeId");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_campaigns_programId_couponCode_key" ON "loyalty_campaigns"("programId", "couponCode");

-- CreateIndex
CREATE INDEX "loyalty_benefit_uses_memberId_kind_at_idx" ON "loyalty_benefit_uses"("memberId", "kind", "at");

-- CreateIndex
CREATE INDEX "loyalty_benefit_uses_campaignId_idx" ON "loyalty_benefit_uses"("campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_benefit_uses_storeId_programId_idempotencyKey_key" ON "loyalty_benefit_uses"("storeId", "programId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_referrals_refereeMemberId_key" ON "loyalty_referrals"("refereeMemberId");

-- CreateIndex
CREATE INDEX "loyalty_referrals_referrerMemberId_createdAt_idx" ON "loyalty_referrals"("referrerMemberId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_portal_codes_codeHash_key" ON "loyalty_portal_codes"("codeHash");

-- CreateIndex
CREATE INDEX "loyalty_portal_codes_memberId_createdAt_idx" ON "loyalty_portal_codes"("memberId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_portal_sessions_tokenHash_key" ON "loyalty_portal_sessions"("tokenHash");

-- CreateIndex
CREATE INDEX "loyalty_portal_sessions_memberId_idx" ON "loyalty_portal_sessions"("memberId");

-- CreateIndex
CREATE INDEX "loyalty_accrual_requests_status_availableAt_idx" ON "loyalty_accrual_requests"("status", "availableAt");

-- CreateIndex
CREATE INDEX "loyalty_accrual_requests_programId_status_idx" ON "loyalty_accrual_requests"("programId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_accrual_requests_storeId_sourceKey_key" ON "loyalty_accrual_requests"("storeId", "sourceKey");

-- CreateIndex
CREATE INDEX "loyalty_events_programId_consumedAt_occurredAt_idx" ON "loyalty_events"("programId", "consumedAt", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_events_storeId_eventKey_key" ON "loyalty_events"("storeId", "eventKey");

-- CreateIndex
CREATE INDEX "loyalty_audit_logs_programId_at_idx" ON "loyalty_audit_logs"("programId", "at");

-- CreateIndex
CREATE INDEX "loyalty_alerts_programId_resolvedAt_idx" ON "loyalty_alerts"("programId", "resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_alerts_programId_fingerprint_key" ON "loyalty_alerts"("programId", "fingerprint");

-- CreateIndex
CREATE INDEX "loyalty_reconciliation_runs_programId_startedAt_idx" ON "loyalty_reconciliation_runs"("programId", "startedAt");

-- AddForeignKey
ALTER TABLE "loyalty_programs" ADD CONSTRAINT "loyalty_programs_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_rules_versions" ADD CONSTRAINT "loyalty_rules_versions_programId_storeId_fkey" FOREIGN KEY ("programId", "storeId") REFERENCES "loyalty_programs"("id", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_members" ADD CONSTRAINT "loyalty_members_programId_storeId_fkey" FOREIGN KEY ("programId", "storeId") REFERENCES "loyalty_programs"("id", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_members" ADD CONSTRAINT "loyalty_members_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "clientes_importados"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_consents" ADD CONSTRAINT "loyalty_consents_memberId_programId_storeId_fkey" FOREIGN KEY ("memberId", "programId", "storeId") REFERENCES "loyalty_members"("id", "programId", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_lots" ADD CONSTRAINT "loyalty_lots_memberId_programId_storeId_fkey" FOREIGN KEY ("memberId", "programId", "storeId") REFERENCES "loyalty_members"("id", "programId", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_lots" ADD CONSTRAINT "loyalty_lots_rulesVersionId_fkey" FOREIGN KEY ("rulesVersionId") REFERENCES "loyalty_rules_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_ledger_entries" ADD CONSTRAINT "loyalty_ledger_entries_memberId_programId_storeId_fkey" FOREIGN KEY ("memberId", "programId", "storeId") REFERENCES "loyalty_members"("id", "programId", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_ledger_entries" ADD CONSTRAINT "loyalty_ledger_entries_rulesVersionId_fkey" FOREIGN KEY ("rulesVersionId") REFERENCES "loyalty_rules_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_tier_history" ADD CONSTRAINT "loyalty_tier_history_memberId_programId_storeId_fkey" FOREIGN KEY ("memberId", "programId", "storeId") REFERENCES "loyalty_members"("id", "programId", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_campaigns" ADD CONSTRAINT "loyalty_campaigns_programId_storeId_fkey" FOREIGN KEY ("programId", "storeId") REFERENCES "loyalty_programs"("id", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_benefit_uses" ADD CONSTRAINT "loyalty_benefit_uses_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "loyalty_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_benefit_uses" ADD CONSTRAINT "loyalty_benefit_uses_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "loyalty_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_referrals" ADD CONSTRAINT "loyalty_referrals_referrerMemberId_programId_storeId_fkey" FOREIGN KEY ("referrerMemberId", "programId", "storeId") REFERENCES "loyalty_members"("id", "programId", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_referrals" ADD CONSTRAINT "loyalty_referrals_refereeMemberId_fkey" FOREIGN KEY ("refereeMemberId") REFERENCES "loyalty_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_portal_codes" ADD CONSTRAINT "loyalty_portal_codes_memberId_programId_storeId_fkey" FOREIGN KEY ("memberId", "programId", "storeId") REFERENCES "loyalty_members"("id", "programId", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_portal_sessions" ADD CONSTRAINT "loyalty_portal_sessions_memberId_programId_storeId_fkey" FOREIGN KEY ("memberId", "programId", "storeId") REFERENCES "loyalty_members"("id", "programId", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_accrual_requests" ADD CONSTRAINT "loyalty_accrual_requests_programId_storeId_fkey" FOREIGN KEY ("programId", "storeId") REFERENCES "loyalty_programs"("id", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_events" ADD CONSTRAINT "loyalty_events_programId_storeId_fkey" FOREIGN KEY ("programId", "storeId") REFERENCES "loyalty_programs"("id", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_audit_logs" ADD CONSTRAINT "loyalty_audit_logs_programId_storeId_fkey" FOREIGN KEY ("programId", "storeId") REFERENCES "loyalty_programs"("id", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_alerts" ADD CONSTRAINT "loyalty_alerts_programId_storeId_fkey" FOREIGN KEY ("programId", "storeId") REFERENCES "loyalty_programs"("id", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_reconciliation_runs" ADD CONSTRAINT "loyalty_reconciliation_runs_programId_storeId_fkey" FOREIGN KEY ("programId", "storeId") REFERENCES "loyalty_programs"("id", "storeId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ─────────────────────────────────────────────────────────────────────────────────────────────
-- CHECKs (não representados no datamodel do Prisma)
-- ─────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "loyalty_programs"
  ADD CONSTRAINT "loyalty_programs_status_chk" CHECK ("status" IN ('ATIVO','ACUMULO_PAUSADO','ENCERRANDO','ENCERRADO')),
  ADD CONSTRAINT "loyalty_programs_timezone_chk" CHECK (length("timezone") >= 3);

ALTER TABLE "loyalty_rules_versions"
  ADD CONSTRAINT "loyalty_rules_versions_state_chk" CHECK ("state" IN ('RASCUNHO','PUBLICADA','CANCELADA')),
  ADD CONSTRAINT "loyalty_rules_versions_number_chk" CHECK ("number" >= 1),
  ADD CONSTRAINT "loyalty_rules_versions_published_chk" CHECK (
    "state" = 'RASCUNHO' OR ("effectiveFrom" IS NOT NULL AND "publishedAt" IS NOT NULL AND "simulatedChecksum" IS NOT NULL AND "simulatedChecksum" = "checksum")
  ),
  ADD CONSTRAINT "loyalty_rules_versions_rules_chk" CHECK (jsonb_typeof("rules") = 'object');

ALTER TABLE "loyalty_members"
  ADD CONSTRAINT "loyalty_members_status_chk" CHECK ("status" IN ('ATIVO','BLOQUEADO','ENCERRADO')),
  ADD CONSTRAINT "loyalty_members_via_chk" CHECK ("enrolledVia" IN ('PDV','OS','QR_BALCAO','INDICACAO')),
  ADD CONSTRAINT "loyalty_members_tier_chk" CHECK ("tierCode" ~ '^[A-Z][A-Z0-9_]{0,15}$'),
  ADD CONSTRAINT "loyalty_members_referral_chk" CHECK ("referralCode" ~ '^[A-Z0-9]{4,16}$');

ALTER TABLE "loyalty_consents"
  ADD CONSTRAINT "loyalty_consents_kind_chk" CHECK ("kind" IN ('REGULAMENTO','WHATSAPP_PROMOCIONAL')),
  ADD CONSTRAINT "loyalty_consents_channel_chk" CHECK ("channel" IN ('PDV','OS','QR_BALCAO','INDICACAO','PORTAL')),
  ADD CONSTRAINT "loyalty_consents_text_chk" CHECK (length("textVersion") >= 1);

ALTER TABLE "loyalty_lots"
  ADD CONSTRAINT "loyalty_lots_kind_chk" CHECK ("kind" IN ('CASHBACK','CAMPANHA')),
  ADD CONSTRAINT "loyalty_lots_origin_chk" CHECK ("origin" IN ('VENDA','OS','INDICACAO','CAMPANHA','AJUSTE','RESTAURACAO')),
  ADD CONSTRAINT "loyalty_lots_amount_chk" CHECK ("amountCentavos" > 0),
  ADD CONSTRAINT "loyalty_lots_remaining_chk" CHECK ("remainingCentavos" >= 0 AND "remainingCentavos" <= "amountCentavos"),
  ADD CONSTRAINT "loyalty_lots_dates_chk" CHECK ("expiresAt" > "releaseAt");

ALTER TABLE "loyalty_ledger_entries"
  ADD CONSTRAINT "loyalty_ledger_kind_chk" CHECK ("kind" IN ('CREDITO','RESGATE','ESTORNO_CREDITO','ESTORNO_RESGATE','AJUSTE','PERDA_ABSORVIDA')),
  ADD CONSTRAINT "loyalty_ledger_sign_chk" CHECK (
    ("kind" = 'CREDITO' AND "centavos" >= 0 AND "points" >= 0) OR
    ("kind" = 'RESGATE' AND "centavos" < 0 AND "points" = 0) OR
    ("kind" = 'ESTORNO_CREDITO' AND "centavos" <= 0 AND "points" <= 0) OR
    ("kind" = 'ESTORNO_RESGATE' AND "centavos" > 0 AND "points" = 0) OR
    ("kind" = 'AJUSTE' AND ("centavos" <> 0 OR "points" <> 0)) OR
    ("kind" = 'PERDA_ABSORVIDA' AND "centavos" = 0 AND "points" = 0 AND "lossCentavos" > 0)
  ),
  ADD CONSTRAINT "loyalty_ledger_loss_chk" CHECK ("lossCentavos" >= 0),
  ADD CONSTRAINT "loyalty_ledger_daykey_chk" CHECK ("dayKey" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  ADD CONSTRAINT "loyalty_ledger_alloc_chk" CHECK (jsonb_typeof("lotAllocations") = 'array'),
  -- Ajuste manual: motivo obrigatório e aprovador diferente de quem lança (PIN individual de supervisor).
  ADD CONSTRAINT "loyalty_ledger_adjust_chk" CHECK (
    "kind" <> 'AJUSTE' OR ("reason" IS NOT NULL AND length("reason") >= 5 AND "approverUserId" IS NOT NULL AND "approverUserId" IS DISTINCT FROM "actorUserId")
  );

ALTER TABLE "loyalty_tier_history"
  ADD CONSTRAINT "loyalty_tier_history_reason_chk" CHECK ("reason" IN ('ADESAO','PROMOCAO','RENOVACAO','REBAIXAMENTO','AJUSTE'));

ALTER TABLE "loyalty_campaigns"
  ADD CONSTRAINT "loyalty_campaigns_kind_chk" CHECK ("kind" IN ('TROCA_CAPINHA','BOAS_VINDAS_OS','CASHBACK_ESPECIAL','CUPOM','INDICACAO')),
  ADD CONSTRAINT "loyalty_campaigns_status_chk" CHECK ("status" IN ('RASCUNHO','AGENDADA','ATIVA','PAUSADA','ESGOTADA','ENCERRADA')),
  ADD CONSTRAINT "loyalty_campaigns_budget_chk" CHECK ("budgetCentavos" >= 0 AND "grantedCentavos" >= 0 AND "grantedCentavos" <= "budgetCentavos" AND "usedCentavos" >= 0),
  ADD CONSTRAINT "loyalty_campaigns_uses_chk" CHECK ("uses" >= 0 AND ("maxUses" IS NULL OR "uses" <= "maxUses")),
  ADD CONSTRAINT "loyalty_campaigns_coupon_chk" CHECK ("couponCode" IS NULL OR ("kind" = 'CUPOM' AND "couponCode" ~ '^[A-Z0-9]{4,16}$')),
  ADD CONSTRAINT "loyalty_campaigns_dates_chk" CHECK ("endsAt" IS NULL OR "endsAt" > "startsAt");

ALTER TABLE "loyalty_benefit_uses"
  ADD CONSTRAINT "loyalty_benefit_uses_kind_chk" CHECK ("kind" IN ('COUPON','TRADE_IN','PERK')),
  ADD CONSTRAINT "loyalty_benefit_uses_perk_chk" CHECK (("kind" = 'PERK') = ("perkCode" IS NOT NULL)),
  ADD CONSTRAINT "loyalty_benefit_uses_amount_chk" CHECK ("centavos" >= 0);

ALTER TABLE "loyalty_referrals"
  ADD CONSTRAINT "loyalty_referrals_status_chk" CHECK ("status" IN ('CONVIDADO','ADERIU','COMPRA_PENDENTE','CONVERTIDA','CANCELADA','BLOQUEADA_FRAUDE')),
  ADD CONSTRAINT "loyalty_referrals_self_chk" CHECK ("refereeMemberId" IS NULL OR "refereeMemberId" <> "referrerMemberId");

ALTER TABLE "loyalty_portal_codes"
  ADD CONSTRAINT "loyalty_portal_codes_attempts_chk" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "loyalty_portal_codes_expiry_chk" CHECK ("expiresAt" > "createdAt");

ALTER TABLE "loyalty_portal_sessions"
  ADD CONSTRAINT "loyalty_portal_sessions_expiry_chk" CHECK ("expiresAt" > "createdAt");

ALTER TABLE "loyalty_accrual_requests"
  ADD CONSTRAINT "loyalty_accrual_kind_chk" CHECK ("kind" IN ('VENDA','OS','CANCELAMENTO','DEVOLUCAO','INDICACAO')),
  ADD CONSTRAINT "loyalty_accrual_status_chk" CHECK ("status" IN ('PENDENTE','PROCESSANDO','PROCESSADO','ERRO','IGNORADO')),
  ADD CONSTRAINT "loyalty_accrual_attempts_chk" CHECK ("attempts" >= 0);

ALTER TABLE "loyalty_alerts"
  ADD CONSTRAINT "loyalty_alerts_severity_chk" CHECK ("severity" IN ('INFO','AVISO','CRITICO'));

ALTER TABLE "loyalty_reconciliation_runs"
  ADD CONSTRAINT "loyalty_reconciliation_status_chk" CHECK ("status" IN ('EM_ANDAMENTO','OK','COM_PROBLEMAS','FALHOU'));

-- ─────────────────────────────────────────────────────────────────────────────────────────────
-- Gatilhos de integridade
-- ─────────────────────────────────────────────────────────────────────────────────────────────

-- Append-only: ledger, histórico de nível, consentimentos e auditoria nunca mudam nem somem.
CREATE FUNCTION "loyalty_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'LOYALTY_APPEND_ONLY: % em % não é permitido', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
END
$$;
CREATE TRIGGER "loyalty_ledger_entries_append_only" BEFORE UPDATE OR DELETE ON "loyalty_ledger_entries" FOR EACH ROW EXECUTE FUNCTION "loyalty_append_only"();
CREATE TRIGGER "loyalty_ledger_entries_no_truncate" BEFORE TRUNCATE ON "loyalty_ledger_entries" FOR EACH STATEMENT EXECUTE FUNCTION "loyalty_append_only"();
CREATE TRIGGER "loyalty_tier_history_append_only" BEFORE UPDATE OR DELETE ON "loyalty_tier_history" FOR EACH ROW EXECUTE FUNCTION "loyalty_append_only"();
CREATE TRIGGER "loyalty_consents_append_only" BEFORE UPDATE OR DELETE ON "loyalty_consents" FOR EACH ROW EXECUTE FUNCTION "loyalty_append_only"();
CREATE TRIGGER "loyalty_audit_logs_append_only" BEFORE UPDATE OR DELETE ON "loyalty_audit_logs" FOR EACH ROW EXECUTE FUNCTION "loyalty_append_only"();

-- Versão publicada é imutável. Só RASCUNHO muda livremente; PUBLICADA só pode virar CANCELADA antes
-- de começar a valer (agendada); CANCELADA não muda. Só RASCUNHO pode ser apagado.
CREATE FUNCTION "loyalty_rules_version_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."state" <> 'RASCUNHO' THEN
      RAISE EXCEPTION 'LOYALTY_RULES_IMMUTABLE: versão % não pode ser apagada', OLD."id" USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."programId" <> OLD."programId" OR NEW."storeId" <> OLD."storeId" OR NEW."number" <> OLD."number" THEN
    RAISE EXCEPTION 'LOYALTY_RULES_IMMUTABLE: identidade da versão não muda' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."state" = 'RASCUNHO' THEN
    RETURN NEW;
  END IF;
  IF OLD."state" = 'PUBLICADA' AND NEW."state" = 'CANCELADA'
     AND OLD."effectiveFrom" > (now() AT TIME ZONE 'UTC')
     AND NEW."rules" = OLD."rules" AND NEW."checksum" = OLD."checksum"
     AND NEW."effectiveFrom" = OLD."effectiveFrom" AND NEW."publishedAt" = OLD."publishedAt"
     AND NEW."simulatedChecksum" IS NOT DISTINCT FROM OLD."simulatedChecksum" THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'LOYALTY_RULES_IMMUTABLE: versão % (%) não pode ser alterada', OLD."id", OLD."state" USING ERRCODE = 'check_violation';
END
$$;
CREATE TRIGGER "loyalty_rules_versions_guard" BEFORE UPDATE OR DELETE ON "loyalty_rules_versions" FOR EACH ROW EXECUTE FUNCTION "loyalty_rules_version_guard"();

-- Lote: só saldo restante e marca de estorno mudam; nunca é apagado.
CREATE FUNCTION "loyalty_lot_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'LOYALTY_APPEND_ONLY: lote % não pode ser apagado', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."storeId" <> OLD."storeId" OR NEW."programId" <> OLD."programId" OR NEW."memberId" <> OLD."memberId"
     OR NEW."kind" <> OLD."kind" OR NEW."origin" <> OLD."origin" OR NEW."sourceKey" <> OLD."sourceKey"
     OR NEW."amountCentavos" <> OLD."amountCentavos" OR NEW."releaseAt" <> OLD."releaseAt" OR NEW."expiresAt" <> OLD."expiresAt"
     OR NEW."rulesVersionId" IS DISTINCT FROM OLD."rulesVersionId" OR NEW."createdAt" <> OLD."createdAt" THEN
    RAISE EXCEPTION 'LOYALTY_LOT_IMMUTABLE: só o saldo restante do lote muda' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "loyalty_lots_guard" BEFORE UPDATE OR DELETE ON "loyalty_lots" FOR EACH ROW EXECUTE FUNCTION "loyalty_lot_guard"();

-- Membro: nunca apagado; loja, programa e cliente não mudam.
CREATE FUNCTION "loyalty_member_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'LOYALTY_APPEND_ONLY: membro % não pode ser apagado', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."storeId" <> OLD."storeId" OR NEW."programId" <> OLD."programId" OR NEW."clienteId" <> OLD."clienteId" THEN
    RAISE EXCEPTION 'LOYALTY_MEMBER_IMMUTABLE: loja, programa e cliente do membro não mudam' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "loyalty_members_guard" BEFORE UPDATE OR DELETE ON "loyalty_members" FOR EACH ROW EXECUTE FUNCTION "loyalty_member_guard"();

-- Membro e Cliente da MESMA loja (a FK simples para clientes_importados não garante isso).
CREATE FUNCTION "loyalty_member_store_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "clientes_importados" c WHERE c."id" = NEW."clienteId" AND c."storeId" = NEW."storeId") THEN
    RAISE EXCEPTION 'LOYALTY_STORE_MISMATCH: cliente % não é da loja %', NEW."clienteId", NEW."storeId" USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "loyalty_members_store_guard" BEFORE INSERT ON "loyalty_members" FOR EACH ROW EXECUTE FUNCTION "loyalty_member_store_guard"();

-- Relações opcionais (por id) precisam apontar para a MESMA loja e o MESMO programa.
CREATE FUNCTION "loyalty_same_scope_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ref_member TEXT;
BEGIN
  IF TG_TABLE_NAME = 'loyalty_benefit_uses' THEN
    ref_member := NEW."memberId";
    IF NEW."campaignId" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "loyalty_campaigns" c WHERE c."id" = NEW."campaignId" AND c."storeId" = NEW."storeId" AND c."programId" = NEW."programId"
    ) THEN
      RAISE EXCEPTION 'LOYALTY_STORE_MISMATCH: campanha fora do escopo' USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSE
    ref_member := NEW."refereeMemberId";
  END IF;
  IF ref_member IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "loyalty_members" m WHERE m."id" = ref_member AND m."storeId" = NEW."storeId" AND m."programId" = NEW."programId"
  ) THEN
    RAISE EXCEPTION 'LOYALTY_STORE_MISMATCH: membro fora do escopo' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "loyalty_benefit_uses_scope" BEFORE INSERT OR UPDATE ON "loyalty_benefit_uses" FOR EACH ROW EXECUTE FUNCTION "loyalty_same_scope_guard"();
CREATE TRIGGER "loyalty_referrals_scope" BEFORE INSERT OR UPDATE ON "loyalty_referrals" FOR EACH ROW EXECUTE FUNCTION "loyalty_same_scope_guard"();

COMMIT;
