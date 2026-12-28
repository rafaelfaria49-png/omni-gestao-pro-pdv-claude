# Plano de Troca para Runtime Não-Dono (`omni_runtime_v2` · `NOBYPASSRLS`)

**GOAL:** `OMNI-COMMERCIAL-GESTOR-MONEY-RELEASE-CI-002`  
**Alvo:** `omnigestao_prod` (Neon PostgreSQL 17.12 · projeto `dry-mouse-36002471` · branch `br-muddy-meadow-ac7ah2wl` · endpoint `ep-summer-tooth-acltc6wi`)  
**Status:** DOCUMENTADO PARA APROVAÇÃO HUMANA — **nenhum GRANT, ALTER ROLE ou alteração de `DATABASE_URL` foi executado em Production.**

> **Atualização de 28/12/2026:** para a loja na AWS, seguir `docs/deploy/selfhost/LOJA_LOGIN_RESTRITO.md`. O login passa a ser próprio (`omni_loja_app`,
> trabalhando como `omni_runtime_v2`), sem tocar na senha do `omni_runtime_v2`. Este plano fica como registro do diagnóstico e dos GRANTs.

---

## 1. Diagnóstico Real de Production (`preflight-003`)

| Atributo | Runtime atual (`neondb_owner`) | Papel alvo (`omni_runtime_v2`, já existe no Neon) |
| --- | --- | --- |
| `rolcanlogin` | `true` | `true` |
| `rolsuper` | `false` | `false` |
| `rolbypassrls` | **`true`** (herda `neon_superuser`, `pg_read_all_data`, `pg_write_all_data`) | **`false`** |
| `rolcreatedb` / `rolcreaterole` | `true` / `true` | `false` / `false` |
| Dono das tabelas `public` | **Sim** (133/133 tabelas pré-G001 + novas) | **Não** (0 tabelas) |
| Memberships privilegiadas | `neon_superuser`, `pg_database_owner`, etc. | **Nenhuma** |
| Efeito sobre RLS (`FORCE ROW LEVEL SECURITY`) | **Contorna RLS** (`BYPASSRLS`) | **RLS 100% imposto pelo PostgreSQL** |

**Consequência de segurança:**
- O deploy dormente (flags OFF) e os recursos comerciais podem subir sem trocar o runtime.
- **Pré-condição obrigatória antes de ativar perfil `PESSOAL` real do Gestor Money em Production:** trocar `DATABASE_URL` (pooler da Vercel Production) para `omni_runtime_v2`, mantendo `DIRECT_URL` separado (`neondb_owner` ou `omni_migrator`) exclusivamente para migrations fora do runtime web.

---

## 2. Grants Mínimos Explícitos para `omni_runtime_v2` (Sem `ALL TABLES` Cego)

`omni_runtime_v2` já possui `CONNECT` em `omnigestao_prod`, `USAGE` em `public` e `SELECT, INSERT, UPDATE, DELETE` nas 112 tabelas criadas até o A3.

### 2.1. O que NÃO conceder a `omni_runtime_v2`
- **Nunca** conceder `INSERT/UPDATE/DELETE` (nem `SELECT` se dispensável) em `public._prisma_migrations`.
- **Nunca** conceder `TRUNCATE`, `REFERENCES`, `TRIGGER`, `CREATE` no schema `public` ou no banco, nem `ALTER`/`DROP`.
- **Nunca** conceder membership em `neondb_owner`, `neon_superuser`, `omni_owner`, `omni_migrator`, `omni_gastos_ingress`, `omni_gastos_worker` ou `omni_gastos_operator`.
- **Nunca** conceder DML nas tabelas internas de mensageria/worker G006 (`whatsapp_canais`, `whatsapp_gestao_inbox`, `gastos_jobs`, `gastos_job_eventos`, `gastos_worker_pulsos`), que possuem papéis técnicos próprios (`omni_gastos_ingress` / `omni_gastos_worker` / `omni_gastos_operator`) e ficam desligadas no piloto.
- **Exceção técnica estritamente read-only em `public.gastos_origens_canal`**: as policies `g006_worker_operacao` (`financeiro_operacoes`) e `g006_worker_outbox` (`gastos_outbox`) em `20261126140000` foram declaradas sem cláusula `TO` (logo `TO PUBLIC`) com subconsulta `EXISTS (SELECT 1 FROM gastos_origens_canal ...)`. No PostgreSQL, `ExecCheckPermissions` verifica `SELECT` nas tabelas referenciadas pelas policies aplicáveis **antes** de avaliar `current_user = 'omni_gastos_worker'`. Conceder **somente `SELECT`** em `public.gastos_origens_canal` a `omni_runtime_v2` (revogando `INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER`) evita `42501` nas operações de `financeiro_operacoes`/`gastos_outbox`, enquanto a RLS de `gastos_origens_canal` (`g006_origem_read`/`g006_origem_operator_metadata`) garante **0 linhas visíveis** para `omni_runtime_v2`.

### 2.2. Script SQL de Grants Mínimos (executar com `neondb_owner` após as 11 migrations e autorização humana)

```sql
BEGIN;
SET LOCAL lock_timeout = '2s';

-- 0. Garantir integridade do papel alvo (leitura defensiva — falha se alterado)
DO $$
DECLARE r record;
BEGIN
  SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolcanlogin
    INTO r FROM pg_roles WHERE rolname = 'omni_runtime_v2';
  IF NOT FOUND OR r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR NOT r.rolcanlogin THEN
    RAISE EXCEPTION 'ABORTADO: omni_runtime_v2 fora do contrato de privilégio mínimo';
  END IF;
END $$;

-- 1. 21 tabelas existentes pós-A3 (sem ACL para omni_runtime_v2 no preflight-003)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.admin_sessions,
  public.aparelhos_aquisicoes,
  public.aparelhos_documentos,
  public.aparelhos_eventos,
  public.aparelhos_fisicos,
  public.aparelhos_fotos,
  public.aparelhos_identificadores,
  public.aparelhos_politicas_loja,
  public.aparelhos_sequencias,
  public.aparelhos_vendas,
  public.compat_cores_loja,
  public.compat_fileiras,
  public.compat_localizacoes,
  public.compat_paineis,
  public.compat_preferencias_loja,
  public.solicitacoes_teste_comercial,
  public.vestuario_cores,
  public.vestuario_grade_tamanhos,
  public.vestuario_grades,
  public.vestuario_produtos_grade,
  public.vestuario_variantes
TO omni_runtime_v2;

-- 2. 2 tabelas G001 (já existentes em Production)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.financeiro_perfis,
  public.financeiro_perfil_membros
TO omni_runtime_v2;

-- 3. 14 tabelas Gestor Money G002–G004 + cartões + receitas/acessos (runtime web; triggers impõem imutabilidade)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.categorias_gastos,
  public.documentos_gastos,
  public.documentos_vinculos,
  public.gastos_revisoes,
  public.financeiro_operacoes,
  public.gastos,
  public.pagamentos_financeiros,
  public.alocacoes_pagamento,
  public.cartoes_instrumentos,
  public.cartoes_ciclos,
  public.financeiro_operacao_eventos,
  public.gastos_outbox,
  public.cartoes_limites_eventos,
  public.financeiro_perfil_membros_eventos
TO omni_runtime_v2;

-- 4. 7 tabelas do Assistente (#417/#418) usadas pelo runtime web (Server Action pareamento, rate-limit, conversa web)
-- Obs.: 20261128100000 e 20261129100000 fizeram REVOKE ALL FROM PUBLIC; conceder somente ao runtime web.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.gm_assist_desafios,
  public.gm_assist_vinculos,
  public.gm_assist_eventos,
  public.gm_assist_conversas,
  public.gm_assist_mensagens,
  public.gm_assist_respostas,
  public.gm_assist_web_conversas
TO omni_runtime_v2;

-- 5. 5 tabelas do Comercial Enterprise (#419/#420)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.comercial_perfis_unidade,
  public.comercial_custos_origens,
  public.comercial_custos_lancamentos,
  public.comercial_vendas_custos,
  public.caixa_regularizacoes
TO omni_runtime_v2;

-- 6. Sequences necessárias para inserts com defaults/serial
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO omni_runtime_v2;

-- 7. Garantir que _prisma_migrations e tabelas G006 de mensageria NÃO ficam acessíveis ao runtime web
--    (exceto SELECT estritamente read-only em gastos_origens_canal exigido por ExecCheckPermissions
--    das policies g006_worker_operacao / g006_worker_outbox; RLS de gastos_origens_canal retorna 0 linhas).
REVOKE ALL ON TABLE
  public._prisma_migrations,
  public.whatsapp_canais,
  public.whatsapp_gestao_inbox,
  public.gastos_origens_canal,
  public.gastos_jobs,
  public.gastos_job_eventos,
  public.gastos_worker_pulsos
FROM omni_runtime_v2;

GRANT SELECT ON TABLE public.gastos_origens_canal TO omni_runtime_v2;

COMMIT;
```

---

## 3. Sondas de Verificação Pós-Grant (Antes de Trocar `DATABASE_URL`)

Conectar **como `omni_runtime_v2`** (read-only + probe de RLS) e confirmar:

```sql
-- 1. Identidade e atributos
SELECT current_user, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole
FROM pg_roles WHERE rolname = current_user;
-- Esperado: omni_runtime_v2 | f | f | f | f

-- 2. Cobertura de tabelas (únicas sem DML completo devem ser _prisma_migrations e as 6 tabelas G006 de worker/ingress;
--    gastos_origens_canal tem somente SELECT, sem INSERT/UPDATE/DELETE)
SELECT tablename,
       has_table_privilege('omni_runtime_v2', format('%I.%I', schemaname, tablename), 'SELECT') AS can_select
FROM pg_tables
WHERE schemaname = 'public'
  AND NOT (
    has_table_privilege('omni_runtime_v2', format('%I.%I', schemaname, tablename), 'SELECT')
    AND has_table_privilege('omni_runtime_v2', format('%I.%I', schemaname, tablename), 'INSERT')
    AND has_table_privilege('omni_runtime_v2', format('%I.%I', schemaname, tablename), 'UPDATE')
    AND has_table_privilege('omni_runtime_v2', format('%I.%I', schemaname, tablename), 'DELETE')
  )
ORDER BY tablename;
-- Esperado EXATO (7 linhas):
-- _prisma_migrations (f), gastos_job_eventos (f), gastos_jobs (f),
-- gastos_origens_canal (t — somente SELECT, 0 linhas via RLS),
-- gastos_worker_pulsos (f), whatsapp_canais (f), whatsapp_gestao_inbox (f)

-- 3. Provas de RLS efetiva e ExecCheckPermissions (zero 42501 e zero vazamento):
-- 3a. Sem set_config('app.gm_owner_user', ...), SELECT em perfis PESSOAL retorna 0 linhas
SELECT count(*) AS perfis_pessoais_visiveis_sem_contexto
FROM public.financeiro_perfis WHERE tipo = 'PESSOAL';
-- Esperado: 0 (mesmo quando existir perfil PESSOAL no banco)

SELECT count(*) AS conversas_web_visiveis_sem_contexto
FROM public.gm_assist_web_conversas;
-- Esperado: 0

-- 3b. ExecCheckPermissions em financeiro_operacoes / gastos_outbox / gastos_origens_canal (não pode falhar com 42501)
SELECT count(*) AS operacoes_sem_42501 FROM public.financeiro_operacoes;
SELECT count(*) AS outbox_sem_42501 FROM public.gastos_outbox;
SELECT count(*) AS origens_canal_visiveis FROM public.gastos_origens_canal;
-- Esperado: todas executam sem erro 42501 e origens_canal_visiveis = 0
```

---

## 4. Procedimento de Cutover e Rollback Instantâneo

1. **Pré-ensaio obrigatório em branch clone Neon** (derivada do snapshot PITR de `omnigestao_prod`): aplicar o SQL da §2.2, executar as sondas da §3 e validar login + leitura/escrita sintética com `omni_runtime_v2` via pooler antes de tocar Production.
2. **Cutover em Production (janela de baixo movimento):**
   - Atualizar na Vercel (`omni-gestao-pro`, Production) **apenas `DATABASE_URL`** para a string pooler do usuário `omni_runtime_v2` (`sslmode=require`).
   - Manter **`DIRECT_URL`** com `neondb_owner` (ou `omni_migrator` quando homologado), nunca usado pelo runtime web normal.
   - Executar redeploy da Production na Vercel e acompanhar logs por 0 erros `42501 permission denied`.
3. **Rollback instantâneo (< 2 min):** restaurar o valor anterior de `DATABASE_URL` na Vercel Production e disparar redeploy (ou promote do deployment anterior). Nenhum dado é perdido.

---

## 5. Matriz de Regressão de Todos os Módulos Existentes sob `omni_runtime_v2`

| Módulo | Rotas / Fluxos críticos a validar após troca | Tabelas-chave exercitadas | Critério de aceite |
| --- | --- | --- | --- |
| **Autenticação & Sessão** | Login `/login`, revogação, logout `/login/sair`, `/api/auth/admin`, PIN supervisor | `admin_users`, `admin_user_stores`, `admin_sessions`, `stores` | 200/302 limpos, zero `42501` em `admin_sessions` |
| **PDV & Caixa** | Abrir/operar/fechar caixa, venda à vista/PIX/cartão/a prazo, `/api/ops/venda-persist` | `sessoes_caixa`, `vendas`, `movimentacoes_estoque`, `movimentacoes_financeiras`, `contas_receber_titulos` | Venda conclui e sincroniza sem erro |
| **Trocas & Devoluções** | `/api/ops/trocas/*`, `/api/ops/devolucao`, devolução por IMEI | `vendas`, `aparelhos_fisicos`, `aparelhos_vendas`, `aparelhos_eventos`, `movimentacoes_estoque` | Unidade volta para avaliação, caixa/estoque íntegros |
| **Estoque & Inventário** | `/api/ops/inventory`, depósito, contagem assistida | `estoque_produtos`, `movimentacoes_estoque`, `depositos`, `produto_depositos` | Leitura e ajuste sem erro de permissão |
| **OS V4 (Assistência)** | Listar/abrir/editar OS, orçamento, recebimento misto | `ordens_servico`, `contas_receber_titulos`, `movimentacoes_financeiras` | Fluxo completo sem erro `42501` |
| **Cadastros & Clientes** | `/api/clientes`, `/api/produtos`, compatibilidade de películas/modelos | `clientes`, `estoque_produtos`, `compat_*` (5 tabelas pós-A3) | CRUD e busca funcionando |
| **Aparelhos Serializados** | `/api/aparelhos/*`, catálogo, aquisições, documentos, venda | `aparelhos_*` (9 tabelas pós-A3) | Zero `42501` em tabelas pós-A3 |
| **Vestuário P02** | Grades, cores e variantes de catálogo (P03 fora do escopo) | `vestuario_*` (5 tabelas pós-A3) | Leitura/escrita sem erro |
| **Financeiro Legado (lojas não piloto)** | `/api/financeiro/{pagar,receber,dre,fluxo-caixa,carteiras,fechamentos,analytics,relatorios/*}`, `/api/ops/contas-pagar-list` | `contas_pagar_titulos`, `contas_receber_titulos`, `carteiras_financeiras`, `movimentacoes_financeiras`, `fechamentos_financeiros` | Lojas fora de `GESTOR_MONEY_PILOT_STORE_IDS` idênticas ao legado |
| **Contador (Interno & Externo)** | `/dashboard/contador`, `/contador-externo`, pacotes, agenda, documentos R2 | `contador_*` | Zero regressão em fechamento/documentos |
| **Fiscal** | `/api/fiscal/*`, status/certificado/config | `fiscal_*` | Leitura preservada |
| **WhatsApp Comercial & Marketplaces** | `/dashboard/whatsapp`, `/api/whatsapp/*`, `/api/marketplace/*` | `whatsapp_phone_numbers`, `whatsapp_*`, `marketplace_*` | Webhook comercial `/api/whatsapp/webhook` intacto |
| **Plataforma & Landing Comercial** | `/gestao-lojas`, `/api/comercial/solicitacoes-teste`, `/dashboard/plataforma` | `solicitacoes_teste_comercial` (pós-A3), `stores` | Sem erro `42501` |
| **Gestor Money (RafaCell `loja-1`)** | `/dashboard/gestor-money`, chat web, central, perfis `PESSOAL` e `EMPRESA` | `financeiro_perfis`, `financeiro_perfil_membros`, `gastos*`, `cartoes_*`, `gm_assist_web_conversas`, `gm_assist_eventos` | RLS ativa bloqueando leitura cruzada `PESSOAL` no banco |
| **Comercial Enterprise (RafaCell `loja-1`)** | Cadastro rápido, venda retroativa A/B/C/D, preparação, custos OS, vínculo Gestor Money | `comercial_*`, `caixa_regularizacoes`, `gastos` | Sem dupla contagem, sem `42501` |
