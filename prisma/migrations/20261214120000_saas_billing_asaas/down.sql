-- ROLLBACK de 20261214120000_saas_billing_asaas (OMNI-SAAS-003).
-- Só com autorização do proprietário. Pré-condição: nenhuma cobrança, evento ou operação de
-- cobrança registrada e nenhuma assinatura vinculada a provedor — senão o rollback perderia
-- registro financeiro da plataforma. O script recusa sozinho se houver. Checagem e DROPs são
-- ATÔMICOS: rode o arquivo como UM lote (`prisma db execute --file` ou `psql -1 -f`), que o
-- PostgreSQL executa numa única transação; o LOCK abaixo vale até o fim dela (nenhuma escrita
-- entre conferir e apagar).
DO $$
BEGIN
  LOCK TABLE "subscriptions", "billing_charges", "billing_events", "billing_operations" IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM "billing_charges") OR EXISTS (SELECT 1 FROM "billing_events")
     OR EXISTS (SELECT 1 FROM "billing_operations")
     OR EXISTS (SELECT 1 FROM "subscriptions" WHERE "provedorAmbiente" IS NOT NULL OR "statusAntesSuspensao" IS NOT NULL OR "geracaoCobranca" <> 0) THEN
    RAISE EXCEPTION 'ROLLBACK_RECUSADO: existem registros de cobrança do SAAS-003';
  END IF;
END $$;
DROP TABLE IF EXISTS "billing_operations";
DROP TABLE IF EXISTS "billing_events";
DROP TABLE IF EXISTS "billing_charges";
DROP FUNCTION IF EXISTS "saas_billing_sem_exclusao"();
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_provedor_ambiente_check";
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_metodo_pagamento_check";
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_status_antes_suspensao_check";
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_geracao_cobranca_check";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "ultimaConciliacaoEm";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "geracaoCobranca";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "statusAntesSuspensao";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "metodoPagamento";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "provedorAmbiente";
