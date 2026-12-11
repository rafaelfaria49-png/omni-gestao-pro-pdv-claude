# PADARIA-KG-FULL-STACK-CURRENT-MAIN-RECONCILIATION-001 — evidências

Branch `work/padaria-kg-full-stack-current-main-001` · base main `73f2ac3` · pilha original preservada
(#315 `4411fce` → #335 `863dc38` → #336 `4417c96` → #337 `407fcb6`, branches intactas).
Nenhuma escrita, migration, merge ou deploy em Production/Preview/banco permanente. Todos os bancos
abaixo são PostgreSQL 17.10 descartável em `127.0.0.1:55479` (initdb no scratchpad da sessão).

## 1. Integração

- **Merge `6c5cd95`** (pais `73f2ac3` + `407fcb6`): os 145 commits da pilha entram como 2º pai.
- **Excluído (obsoleto pela #401):** o escritor #331 que a #336 embutia — `lib/pdv/devolucao/{registrar-devolucao,
  elegibilidade,pendencias,pendencia-financeiro,product-keys}.ts`, rotas `ops/devolucao/{elegibilidade,pendencias}`,
  fila offline e testes/E2E dele. Arquivos tocados pela #331 foram re-mesclados com base = árvore
  (main `464190a` + #331) para trazer **só o delta KG**.
- **Portado para o motor #401** (`troca-service`/`troca-disponibilidade`/`troca-consulta`/rota `ops/trocas`/UI F8):
  linha KG verificada contra `venda_itens`, gramas exatas, crédito centavos×gramas, política por loja,
  condição obrigatória, escrita sob os GUCs `f8-kg-v1` + `additive-v2`.
- **#407**: política `pdvTrocasPeso` como bloco próprio da Estação de caixa (`TrocasPesoSection`).
- **Rota legada `/api/ops/devolucao`**: venda KG → 409 `DEVOLUCAO_POR_PESO_USE_TROCAS` (app e trigger).

## 2. MIG-X e compatibilidade

- [`mig-x-order-matrix.md`](mig-x-order-matrix.md): caminho de Production × lexicográfico (mesmo schema KG),
  drift vazio contra `schema.prisma`, `migrate deploy` aplica as 4 KG mais antigas sobre as 43 da main.
- [`new-client-x-pre-kg-db.json`](new-client-x-pre-kg-db.json): cliente desta branch contra banco sem KG
  falha fechado (`P2022` em leitura com itens, `22P03` em escrita de estoque).
- Matriz cliente antigo × banco novo: `scripts/pdv/verify-manual-kg-migration.mjs` (cliente #315) no runner KG.
