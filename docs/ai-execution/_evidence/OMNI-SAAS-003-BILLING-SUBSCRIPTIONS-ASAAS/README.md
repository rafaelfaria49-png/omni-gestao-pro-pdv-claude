# OMNI-SAAS-003 — Cobrança recorrente da mensalidade (Asaas) · evidências

**Identificação:**
- **Branch:** `feat/omni-saas-003-billing-subscriptions-asaas`.
- **Base:** PR draft empilhada em #458 (`feat/omni-saas-002-entitlement-trial-user-limit` @ `c31a04a`), que por sua vez está sobre #454 (`5ec5147`) e #398 (`317f3b2`). Main de referência: `2f15e48`.
- **Desenho e roteiro do Founder:** [`docs/comercial/SAAS_003_COBRANCA_ASSINATURAS_ASAAS.md`](../../../comercial/SAAS_003_COBRANCA_ASSINATURAS_ASAAS.md).

## Escopo provado

O que está provado é **laboratório sintético**: o provedor `ProvedorLaboratorio` roda em memória, nenhuma chamada sai da máquina e o banco é atestado.

- O **Sandbox Asaas NÃO foi homologado**: não há conta nem credenciais. O adaptador existe e o roteiro está no doc (§7).
- A **produção está desligada por literal** (`COBRANCA_PRODUCAO_LIBERADA=false`).

| Verificação | Resultado | Arquivo |
|---|---|---|
| PostgreSQL — preparo do zero, 003 aditiva, rollback e reaplicação, drift | `INTEGRIDADE_003_OK`, `ROLLBACK_003_OK`, `REAPLICACAO_003_OK`, `LEGADO_PRESERVADO`, `DRIFT_ZERO`. O rollback é recusado quando há dados. | `postgresql-billing.txt` |
| PostgreSQL — suíte de cobrança | **49/49** (inclui 12 testes dos achados da revisão) | `postgresql-billing.txt` |
| PostgreSQL — regressão SaaS (001A, 001B, 002) | 20/20 · 44/44 · 20/20 | `postgresql-regressao-saas.txt` |
| Playwright E2E real (`next start`, NextAuth, PG atestado) | **16/16**: fases A–D de regressão e fase E SAAS-003 4/4 | `playwright-e2e.txt` |
| Vitest unitário (SaaS, contador, rotas, ops-upsert-venda) | 1527 passaram, 4 pulados (pré-existentes), 0 falhas; revalidação dirigida final: 6 arquivos / 92/92 passaram | — |
| Typecheck integral (`npm run typecheck`, Node v22.23.2) | `TYPECHECK_INTEGRAL_OK` · **6752/6752 arquivos**, 0 diagnósticos | `typecheck-integral.txt` |
| ESLint nos arquivos alterados e novos | limpo (`EXIT=0`) | — |
| Build (`VERCEL=1`, heap 3584, posterior às edições de produção) | OK (`BUILD_ID=P7_NG8jVaF4cmD9AH5vKB`). Rotas: `/dashboard/assinatura`, `/api/saas/assinatura{,/pix,/laboratorio}`, `/api/webhooks/billing/asaas` | — |
| Revisão independente (2 rodadas) + reavaliação final | REQUEST_CHANGES → corrigido → **APPROVE_WITH_NITS** → nits pós-Rodada 2 reavaliados no fechamento (sem 3ª revisão externa independente) | `revisao-independente.md` |

## Garantias

- **Separação financeira (§14):** provada em PG real. Um snapshot md5 de `vendas`, `venda_itens`, `contas_receber_titulos`, `contas_pagar_titulos`, `movimentacoes_financeiras`, `sessoes_caixa`, `movimentacoes_estoque`, `estoque_produtos` e `notas_fiscais` fica inalterado em toda a suíte, exceto pelo próprio cenário R-06.
- **Isolamento:**
  - Nenhum `.env` é lido.
  - `REAL_CHARGES=0`, `PRODUCTION_MUTATIONS=0`.
  - Nenhuma mensagem enviada: outbox no canal `interno`.
  - Nenhuma conta externa criada.
  - Os bancos descartáveis ficam só em loopback e são removidos ao fim.
