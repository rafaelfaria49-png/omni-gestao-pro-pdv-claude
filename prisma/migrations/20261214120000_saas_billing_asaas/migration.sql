-- OMNI-SAAS-003 — cobrança da mensalidade (Asaas). ADITIVA.
-- Cria billing_charges, billing_events, billing_operations e colunas opcionais/padrão em
-- subscriptions (provedorAmbiente, metodoPagamento, statusAntesSuspensao, geracaoCobranca,
-- ultimaConciliacaoEm). Nenhuma linha existente é lida, reescrita ou apagada. Sem DROP, sem
-- TRUNCATE, sem backfill. Depende de 20261124120000_saas_fundacao_comercial.
-- Receita da PLATAFORMA: nenhuma tabela do financeiro do lojista é tocada.
-- Não executar em Production sem autorização específica do proprietário
-- (procedimento: docs/comercial/SAAS_003_COBRANCA_ASSINATURAS_ASAAS.md §Migration em Production).

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "geracaoCobranca" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "metodoPagamento" TEXT,
ADD COLUMN     "provedorAmbiente" TEXT,
ADD COLUMN     "statusAntesSuspensao" TEXT,
ADD COLUMN     "ultimaConciliacaoEm" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "billing_charges" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "provedor" TEXT NOT NULL,
    "ambiente" TEXT NOT NULL,
    "provedorChargeId" TEXT NOT NULL,
    "provedorSubscriptionId" TEXT,
    "metodo" TEXT NOT NULL,
    "valorCentavos" INTEGER NOT NULL,
    "moeda" TEXT NOT NULL DEFAULT 'BRL',
    "status" TEXT NOT NULL,
    "statusProvedor" TEXT NOT NULL,
    "venceEm" TIMESTAMPTZ(3) NOT NULL,
    "pagoEm" TIMESTAMPTZ(3),
    "estornadoEm" TIMESTAMPTZ(3),
    "periodoInicio" TIMESTAMPTZ(3),
    "periodoFim" TIMESTAMPTZ(3),
    "divergencia" TEXT,
    "reconsultadaEm" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "billing_charges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_events" (
    "id" TEXT NOT NULL,
    "provedor" TEXT NOT NULL,
    "ambiente" TEXT NOT NULL,
    "eventoId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "recursoTipo" TEXT NOT NULL,
    "recursoId" TEXT,
    "organizationId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pendente',
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "proximaTentativaEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedBy" TEXT,
    "lockedUntil" TIMESTAMPTZ(3),
    "cerca" INTEGER NOT NULL DEFAULT 0,
    "resultado" TEXT,
    "ultimoErro" TEXT,
    "resumo" JSONB NOT NULL DEFAULT '{}',
    "recebidoEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processadoEm" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "billing_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_operations" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "provedor" TEXT NOT NULL,
    "ambiente" TEXT NOT NULL,
    "referenciaExterna" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pendente',
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "conciliacoes" INTEGER NOT NULL DEFAULT 0,
    "lockedBy" TEXT,
    "lockedUntil" TIMESTAMPTZ(3),
    "cerca" INTEGER NOT NULL DEFAULT 0,
    "resultadoId" TEXT,
    "resultado" JSONB NOT NULL DEFAULT '{}',
    "ultimoErro" TEXT,
    "concluidaEm" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "billing_operations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "billing_charges_organizationId_venceEm_idx" ON "billing_charges"("organizationId", "venceEm");

-- CreateIndex
CREATE INDEX "billing_charges_subscriptionId_idx" ON "billing_charges"("subscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "billing_charges_provedor_provedorChargeId_key" ON "billing_charges"("provedor", "provedorChargeId");

-- CreateIndex
CREATE INDEX "billing_events_status_proximaTentativaEm_idx" ON "billing_events"("status", "proximaTentativaEm");

-- CreateIndex
CREATE INDEX "billing_events_organizationId_idx" ON "billing_events"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "billing_events_provedor_eventoId_key" ON "billing_events"("provedor", "eventoId");

-- CreateIndex
CREATE UNIQUE INDEX "billing_operations_chave_key" ON "billing_operations"("chave");

-- CreateIndex
CREATE INDEX "billing_operations_organizationId_status_idx" ON "billing_operations"("organizationId", "status");

-- CreateIndex
CREATE INDEX "billing_operations_status_updatedAt_idx" ON "billing_operations"("status", "updatedAt");

-- AddForeignKey
ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_events" ADD CONSTRAINT "billing_events_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_operations" ADD CONSTRAINT "billing_operations_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ─── Integridade além do datamodel (CHECKs + gatilhos de não-exclusão) ──────────────────────
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_provedor_ambiente_check"
  CHECK ("provedorAmbiente" IS NULL OR "provedorAmbiente" IN ('laboratorio', 'sandbox', 'producao'));
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_metodo_pagamento_check"
  CHECK ("metodoPagamento" IS NULL OR "metodoPagamento" IN ('pix', 'cartao'));
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_status_antes_suspensao_check"
  CHECK ("statusAntesSuspensao" IS NULL OR "statusAntesSuspensao" IN ('trialing', 'trial_expired', 'pending_payment', 'active', 'past_due', 'canceled'));
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_geracao_cobranca_check" CHECK ("geracaoCobranca" >= 0);

ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_valor_check" CHECK ("valorCentavos" > 0);
ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_moeda_check" CHECK ("moeda" = 'BRL');
ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_provedor_check" CHECK ("provedor" IN ('asaas', 'laboratorio'));
ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_ambiente_check" CHECK ("ambiente" IN ('laboratorio', 'sandbox', 'producao'));
ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_metodo_check" CHECK ("metodo" IN ('pix', 'pix_automatico', 'cartao', 'indefinido'));
ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_status_check"
  CHECK ("status" IN ('pendente', 'paga', 'vencida', 'estornada', 'estorno_parcial', 'contestada', 'removida', 'em_analise', 'divergente'));
ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_periodo_check"
  CHECK (("periodoInicio" IS NULL) = ("periodoFim" IS NULL) AND ("periodoFim" IS NULL OR "periodoFim" > "periodoInicio"));

ALTER TABLE "billing_events" ADD CONSTRAINT "billing_events_status_check"
  CHECK ("status" IN ('pendente', 'processando', 'processado', 'ignorado', 'revisao'));
ALTER TABLE "billing_events" ADD CONSTRAINT "billing_events_recurso_check"
  CHECK ("recursoTipo" IN ('payment', 'subscription', 'checkout', 'pix_automatico'));
ALTER TABLE "billing_events" ADD CONSTRAINT "billing_events_tentativas_check" CHECK ("tentativas" >= 0 AND "cerca" >= 0);
ALTER TABLE "billing_events" ADD CONSTRAINT "billing_events_lease_check"
  CHECK ("status" <> 'processando' OR ("lockedBy" IS NOT NULL AND "lockedUntil" IS NOT NULL));

ALTER TABLE "billing_operations" ADD CONSTRAINT "billing_operations_tipo_check"
  CHECK ("tipo" IN ('criar_cliente', 'criar_assinatura', 'criar_checkout', 'cancelar_assinatura'));
ALTER TABLE "billing_operations" ADD CONSTRAINT "billing_operations_status_check"
  CHECK ("status" IN ('pendente', 'executando', 'concluida', 'desconhecida', 'falhou', 'revisao'));
ALTER TABLE "billing_operations" ADD CONSTRAINT "billing_operations_tentativas_check"
  CHECK ("tentativas" >= 0 AND "conciliacoes" >= 0 AND "cerca" >= 0);
ALTER TABLE "billing_operations" ADD CONSTRAINT "billing_operations_lease_check"
  CHECK ("status" <> 'executando' OR ("lockedBy" IS NOT NULL AND "lockedUntil" IS NOT NULL));

-- Registro financeiro da plataforma: nada é apagado (só status/datas mudam).
CREATE FUNCTION "saas_billing_sem_exclusao"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'SAAS_BILLING_SEM_EXCLUSAO: registros de cobrança não podem ser apagados (%).', TG_TABLE_NAME;
END;
$$;
CREATE TRIGGER "billing_charges_sem_exclusao" BEFORE DELETE ON "billing_charges"
  FOR EACH ROW EXECUTE FUNCTION "saas_billing_sem_exclusao"();
CREATE TRIGGER "billing_charges_sem_truncate" BEFORE TRUNCATE ON "billing_charges"
  FOR EACH STATEMENT EXECUTE FUNCTION "saas_billing_sem_exclusao"();
CREATE TRIGGER "billing_events_sem_exclusao" BEFORE DELETE ON "billing_events"
  FOR EACH ROW EXECUTE FUNCTION "saas_billing_sem_exclusao"();
CREATE TRIGGER "billing_events_sem_truncate" BEFORE TRUNCATE ON "billing_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "saas_billing_sem_exclusao"();
