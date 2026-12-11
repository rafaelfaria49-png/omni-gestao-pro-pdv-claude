-- PADARIA-KG-CI-AND-GESTOR-MONEY-COMPATIBILITY-003 — menor privilégio nas funções do contrato KG.
--
-- As funções das migrations 20261029120000 / 20261106120000 / 20261108120000 são SECURITY DEFINER e
-- ficaram com o EXECUTE padrão do PostgreSQL para PUBLIC. Duas consequências:
--   1. qualquer papel (inclusive o worker G006 `omni_gastos_worker`, que não tem SELECT em `vendas`)
--      podia chamar `manual_kg_*_protected` / `f8_kg_return_saldo_disp` e ler, como dono e por fora
--      do RLS, se uma venda/título/movimento é KG e quanto resta a devolver — vazamento de dado;
--   2. a atestação do worker (`validarPapelWorker`, lib/gastos/worker.ts) recusa, com razão, qualquer
--      função SECURITY DEFINER executável pelo worker fora da allowlist dele (CONFIG_INVALIDA).
--
-- Nenhum caller legítimo depende do EXECUTE de PUBLIC: os helpers só são chamados de dentro das funções
-- de gatilho, que também são SECURITY DEFINER (executam como o dono, que mantém EXECUTE); disparar um
-- gatilho não exige EXECUTE na função de gatilho (só o CREATE TRIGGER exige). O app não chama nenhuma
-- delas diretamente. Por isso: REVOKE de PUBLIC em todas, sem GRANT novo (padrão das migrations G006).
-- Migration só subtrativa: não altera tabela, gatilho, dado nem corpo de função; idempotente.

REVOKE ALL ON FUNCTION "manual_kg_venda_protected"(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "manual_kg_reference_protected"(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "manual_kg_title_protected"(text, text, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION "manual_kg_finance_reference_protected"(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "manual_kg_require_writer"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "f8_kg_return_require_writer"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "f8_kg_return_saldo_disp"(text, text, text, text) FROM PUBLIC;

REVOKE ALL ON FUNCTION "manual_kg_guard_venda"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "manual_kg_guard_item"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "manual_kg_guard_stock_sale"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "manual_kg_guard_title"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "manual_kg_guard_credit_use"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "manual_kg_guard_finance_sale"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "manual_kg_guard_return"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "manual_kg_guard_return_item"() FROM PUBLIC;

-- Falha fechada: aplicada por papel que não é dono, o REVOKE só emite WARNING e a migration ficaria registrada
-- sem efeito. Recusa o registro se qualquer função KG ainda for executável por PUBLIC.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
      AND (p.proname LIKE 'manual\_kg\_%' OR p.proname LIKE 'f8\_kg\_return\_%')
      AND has_function_privilege('public', p.oid, 'EXECUTE')) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'MANUAL_KG_FUNCTIONS_STILL_PUBLIC';
  END IF;
END $$;
