-- Reversão manual da migration 20261129120000_comercial_custos_preparacao.
-- Só executar se NENHUM dado real comercial existir (remove apenas tabelas/funções novas; tabelas existentes intactas).
-- RECUSA reverter havendo qualquer dado comercial (dado real não é apagado em silêncio).
DO $chk$
BEGIN
  IF (to_regclass('public.comercial_custos_lancamentos') IS NOT NULL AND EXISTS (SELECT 1 FROM "comercial_custos_lancamentos"))
    OR (to_regclass('public.comercial_custos_origens') IS NOT NULL AND EXISTS (SELECT 1 FROM "comercial_custos_origens"))
    OR (to_regclass('public.comercial_vendas_custos') IS NOT NULL AND EXISTS (SELECT 1 FROM "comercial_vendas_custos"))
    OR (to_regclass('public.caixa_regularizacoes') IS NOT NULL AND EXISTS (SELECT 1 FROM "caixa_regularizacoes"))
    OR (to_regclass('public.comercial_perfis_unidade') IS NOT NULL AND EXISTS (SELECT 1 FROM "comercial_perfis_unidade")) THEN
    RAISE EXCEPTION 'COMERCIAL_COM_DADOS: existem dados comerciais; reversao recusada';
  END IF;
END
$chk$;
DROP TABLE IF EXISTS "caixa_regularizacoes";
DROP TABLE IF EXISTS "comercial_vendas_custos";
DROP TABLE IF EXISTS "comercial_custos_lancamentos";
DROP TABLE IF EXISTS "comercial_custos_origens";
DROP TABLE IF EXISTS "comercial_perfis_unidade";
DROP FUNCTION IF EXISTS "comercial_custo_lancamento_imutavel"();
DROP FUNCTION IF EXISTS "comercial_append_only"();
