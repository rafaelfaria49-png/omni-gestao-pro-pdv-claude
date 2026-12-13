-- Reversão manual da migration 20261130120000_comercial_custos_os (custos apropriados à OS).
-- RECUSA reverter se existir qualquer lançamento de custo de OS (dado real não é apagado em silêncio).
-- Volta a tabela comercial_custos_lancamentos exatamente ao contrato da 20261129120000.
DO $chk$
BEGIN
  IF EXISTS (SELECT 1 FROM "comercial_custos_lancamentos" WHERE "ordemServicoId" IS NOT NULL) THEN
    RAISE EXCEPTION 'COMERCIAL_CUSTOS_OS_COM_DADOS: existem lancamentos de custo de OS; reversao recusada';
  END IF;
END
$chk$;
DROP TRIGGER IF EXISTS "comercial_custo_lancamento_os_loja_trg" ON "comercial_custos_lancamentos";
DROP FUNCTION IF EXISTS "comercial_custo_lancamento_os_loja"();
ALTER TABLE "comercial_custos_lancamentos" DROP CONSTRAINT IF EXISTS "comercial_custos_lanc_alvo_ck";
ALTER TABLE "comercial_custos_lancamentos" DROP CONSTRAINT IF EXISTS "comercial_custos_lancamentos_ordemServicoId_fkey";
DROP INDEX IF EXISTS "comercial_custos_lancamentos_storeId_ordemServicoId_status_idx";
ALTER TABLE "comercial_custos_lancamentos" DROP COLUMN IF EXISTS "ordemServicoId";
ALTER TABLE "comercial_custos_lancamentos" ALTER COLUMN "aparelhoId" SET NOT NULL;
-- Imutabilidade original (sem a coluna ordemServicoId).
CREATE OR REPLACE FUNCTION "comercial_custo_lancamento_imutavel"() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'COMERCIAL_CUSTO_IMUTAVEL: lancamento de custo nao pode ser apagado' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."storeId" <> OLD."storeId" OR NEW."aparelhoId" <> OLD."aparelhoId"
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
