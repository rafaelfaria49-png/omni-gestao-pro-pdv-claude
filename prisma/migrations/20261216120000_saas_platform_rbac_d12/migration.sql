-- OMNI-SAAS-004B — RBAC D-12 da plataforma e preço personalizado/desconto auditável. ADITIVA.
-- Cria platform_operator_roles (nasce vazia — nenhuma atribuição automática a usuários reais) e
-- colunas opcionais em subscriptions (precoPersonalizadoPorLojaCentavos, descontoTipo, descontoValor,
-- descontoEscopo, descontoValidoAte, descontoMotivo). Sem DROP, sem TRUNCATE, sem backfill.
-- Depende de 20261214120000_saas_billing_asaas.
-- Não executar em Production sem autorização explícita do proprietário.

-- AlterTable
ALTER TABLE "subscriptions"
ADD COLUMN "precoPersonalizadoPorLojaCentavos" INTEGER,
ADD COLUMN "descontoTipo" TEXT,
ADD COLUMN "descontoValor" INTEGER,
ADD COLUMN "descontoEscopo" TEXT,
ADD COLUMN "descontoValidoAte" TIMESTAMPTZ(3),
ADD COLUMN "descontoMotivo" TEXT;

-- CreateTable
CREATE TABLE "platform_operator_roles" (
    "id" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "papel" TEXT NOT NULL,
    "revogadoEm" TIMESTAMPTZ(3),
    "concedidoPorId" TEXT,
    "revogadoPorId" TEXT,
    "motivo" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_operator_roles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_operator_roles_adminUserId_key" ON "platform_operator_roles"("adminUserId");

-- CreateIndex
CREATE INDEX "platform_operator_roles_papel_revogadoEm_idx" ON "platform_operator_roles"("papel", "revogadoEm");

-- AddForeignKey
ALTER TABLE "platform_operator_roles" ADD CONSTRAINT "platform_operator_roles_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ─── Integridade além do datamodel (CHECKs) ────────────────────────────────────────────────
ALTER TABLE "platform_operator_roles" ADD CONSTRAINT "platform_operator_roles_papel_check"
  CHECK ("papel" IN ('PLATFORM_ADMIN', 'PLATFORM_SUPORTE'));
ALTER TABLE "platform_operator_roles" ADD CONSTRAINT "platform_operator_roles_motivo_check"
  CHECK (length(btrim("motivo")) >= 5);

ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_preco_personalizado_check"
  CHECK ("precoPersonalizadoPorLojaCentavos" IS NULL OR "precoPersonalizadoPorLojaCentavos" >= 100);
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_desconto_tipo_check"
  CHECK ("descontoTipo" IS NULL OR "descontoTipo" IN ('percentual', 'valor_fixo_centavos'));
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_desconto_escopo_check"
  CHECK ("descontoEscopo" IS NULL OR "descontoEscopo" IN ('por_loja', 'total_assinatura'));
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_desconto_valor_check"
  CHECK ("descontoValor" IS NULL OR ("descontoValor" > 0 AND ("descontoTipo" <> 'percentual' OR "descontoValor" BETWEEN 1 AND 99)));
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_desconto_coerencia_check"
  CHECK (("descontoTipo" IS NULL) = ("descontoValor" IS NULL) AND ("descontoTipo" IS NULL) = ("descontoEscopo" IS NULL));
