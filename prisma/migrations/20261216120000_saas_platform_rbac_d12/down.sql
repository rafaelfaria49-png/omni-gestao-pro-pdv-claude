-- ROLLBACK de 20261216120000_saas_platform_rbac_d12 (OMNI-SAAS-004B).
-- Só com autorização do proprietário. Recusa se houver papéis persistidos ou preços/descontos gravados.
-- Checagem e DROPs atômicos com LOCK TABLE dentro da transação única.
DO $$
BEGIN
  LOCK TABLE "subscriptions", "platform_operator_roles" IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM "platform_operator_roles")
     OR EXISTS (SELECT 1 FROM "subscriptions" WHERE "precoPersonalizadoPorLojaCentavos" IS NOT NULL OR "descontoTipo" IS NOT NULL) THEN
    RAISE EXCEPTION 'ROLLBACK_RECUSADO: existem registros de RBAC D-12 ou preço/desconto personalizado do SAAS-004B';
  END IF;
END $$;
DROP TABLE IF EXISTS "platform_operator_roles";
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_desconto_coerencia_check";
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_desconto_valor_check";
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_desconto_escopo_check";
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_desconto_tipo_check";
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_preco_personalizado_check";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "descontoMotivo";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "descontoValidoAte";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "descontoEscopo";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "descontoValor";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "descontoTipo";
ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "precoPersonalizadoPorLojaCentavos";
