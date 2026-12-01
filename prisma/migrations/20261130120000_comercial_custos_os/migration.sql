-- OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 · VC-08 (apropriação de custos à Ordem de Serviço) · ADR-0025.
-- Migration ADITIVA sobre 20261129120000_comercial_custos_preparacao (tabela nova, nunca aplicada em
-- Production): o lançamento de custo passa a ter UM alvo — a unidade (aparelhoId) OU a OS (ordemServicoId).
-- Nenhuma coluna de tabela EXISTENTE do produto (ordens_servico, estoque, financeiro) é criada ou alterada.
-- Sem esta migration o código responde 503 COMERCIAL_NAO_INSTALADO nas rotas comerciais (detecção por
-- coluna em lib/comercial/instalacao.ts) e a OS segue funcionando sem tocar nestas tabelas.
-- NÃO aplicar em Production sem autorização do proprietário (rollout junto com a 20261129120000, backup/PITR).
-- Reversão (somente sem lançamentos de OS): down.sql.

BEGIN;
SET LOCAL lock_timeout = '500ms';

-- AlterTable
ALTER TABLE "comercial_custos_lancamentos" ALTER COLUMN "aparelhoId" DROP NOT NULL;
ALTER TABLE "comercial_custos_lancamentos" ADD COLUMN "ordemServicoId" TEXT;

-- CreateIndex
CREATE INDEX "comercial_custos_lancamentos_storeId_ordemServicoId_status_idx" ON "comercial_custos_lancamentos"("storeId", "ordemServicoId", "status");

-- AddForeignKey
ALTER TABLE "comercial_custos_lancamentos" ADD CONSTRAINT "comercial_custos_lancamentos_ordemServicoId_fkey" FOREIGN KEY ("ordemServicoId") REFERENCES "ordens_servico"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Invariantes que o Prisma não expressa ──────────────────────────────────
-- Exatamente um alvo: unidade OU OS (nunca os dois, nunca nenhum).
ALTER TABLE "comercial_custos_lancamentos" ADD CONSTRAINT "comercial_custos_lanc_alvo_ck" CHECK (
  num_nonnulls("aparelhoId", "ordemServicoId") = 1);

-- A OS do lançamento é da MESMA loja do lançamento (a FK simples não prova a loja: ordens_servico não
-- tem chave única (id, storeId) e esta migration não altera tabela existente).
CREATE OR REPLACE FUNCTION "comercial_custo_lancamento_os_loja"() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW."ordemServicoId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "ordens_servico" o WHERE o."id" = NEW."ordemServicoId" AND o."storeId" = NEW."storeId"
  ) THEN
    RAISE EXCEPTION 'COMERCIAL_CUSTO_OS_OUTRA_LOJA: a OS do lancamento nao pertence a loja do lancamento' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$fn$;
CREATE OR REPLACE TRIGGER "comercial_custo_lancamento_os_loja_trg" BEFORE INSERT ON "comercial_custos_lancamentos"
  FOR EACH ROW EXECUTE FUNCTION "comercial_custo_lancamento_os_loja"();

-- Lançamento: identidade e valores imutáveis (agora inclusive o alvo OS); só ativo → estornado.
CREATE OR REPLACE FUNCTION "comercial_custo_lancamento_imutavel"() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'COMERCIAL_CUSTO_IMUTAVEL: lancamento de custo nao pode ser apagado' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."storeId" <> OLD."storeId" OR NEW."aparelhoId" IS DISTINCT FROM OLD."aparelhoId"
     OR NEW."ordemServicoId" IS DISTINCT FROM OLD."ordemServicoId"
     OR NEW."categoria" <> OLD."categoria" OR NEW."origem" <> OLD."origem" OR NEW."quantidade" <> OLD."quantidade"
     OR NEW."valorCentavos" IS DISTINCT FROM OLD."valorCentavos" OR NEW."custoStatus" <> OLD."custoStatus"
     OR NEW."produtoId" IS DISTINCT FROM OLD."produtoId" OR NEW."origemFinanceiraId" IS DISTINCT FROM OLD."origemFinanceiraId"
     OR NEW."contaPagarTituloId" IS DISTINCT FROM OLD."contaPagarTituloId" OR NEW."idempotencyKey" <> OLD."idempotencyKey"
     OR NEW."payloadHash" <> OLD."payloadHash" OR NEW."createdAt" <> OLD."createdAt"
     OR NEW."descricao" <> OLD."descricao" OR NEW."justificativa" <> OLD."justificativa" OR NEW."operador" <> OLD."operador"
     OR NEW."estoqueIdempotencyKey" IS DISTINCT FROM OLD."estoqueIdempotencyKey"
     OR NOT (OLD."status" = 'ativo' AND NEW."status" = 'estornado') THEN
    RAISE EXCEPTION 'COMERCIAL_CUSTO_IMUTAVEL: so a transicao ativo -> estornado e permitida' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$fn$;

COMMIT;
