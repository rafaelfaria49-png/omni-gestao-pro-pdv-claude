# OMNI-SAAS-006A — Evidências integradas (2026-12-17)

Registro factual. Sem URL de banco real, segredo ou credencial. Todo banco usado foi PostgreSQL 17
descartável em loopback (`127.0.0.1`, cluster `initdb` próprio no diretório temporário da sessão,
`data_directory` conferido antes de criar bancos), parado ao fim.

## Ambiente

- Node 24.24.0 (o mesmo major do CI). O Node 26 do sistema quebra o jsdom (`localStorage` global do
  Node) — 362 falhas falsas; não usar para validar.
- Máquina: 7,7 GB de RAM → passos pesados em sequência (typecheck, PG, build, E2E nunca simultâneos).

## Comandos e resultados

| Passo | Comando | Resultado |
|---|---|---|
| Vitest SaaS | `npx vitest run lib/saas --exclude '**/*.pg.test.ts'` | 275/275 |
| Vitest raiz sem PG | `npm run test:root:sem-pg` | 13.553 ✓ · 9 ✗ em 5 arquivos não tocados (fiscal: sem `xmllint`/Java 17 local; 2 testes estáticos x CRLF) |
| PostgreSQL integral | `PG_ADMIN_URL=postgresql://pgadmin@127.0.0.1:<porta>/postgres node scripts/ci/run-root-pg-suites.mjs` | `COBERTURA_PG_OK: 37` · 30 grupos PASS · `SUITES_PG_OK` · `saas_006a_pg_ci` 6/6 |
| Build | `VERCEL=1 NODE_OPTIONS=--max-old-space-size=3584 npm run build` | PASS · `MIGRATION_SKIPPED` · `PROXY_PRISMA_ARTIFACT_VERIFIED` |
| Playwright SaaS A–F | `SAAS_TEST_DATABASE_URL=postgresql://pgadmin@localhost:<porta>/<banco vazio> node scripts/saas/run-cadastro-e2e.mjs` | 22/22 · `isolation.json` status PASS, `emailsReais: 0`, `cobrancasReais: 0`, `productionWrites: 0`, `publicSignup: OFF` |

## Jornada 006A (uma organização, ponta a ponta)

1. Landing `/gestao-lojas` com comunicação atual e **sem** o CTA novo (liberação literal `false`).
2. `/cadastro` → token só na outbox (modo registro) → `/cadastro/verificar` com a senha → organização,
   loja, titular e teste de 7 dias criados.
3. Login do titular; `/api/saas/assinatura/status` = pleno, aviso `teste`, 7 dias.
4. Produto (`/api/produtos`) → caixa aberto → venda pelo writer oficial (`/api/ops/venda-persist`) →
   estoque 10 → 9, 1 venda na loja.
5. 2º usuário aceito; 3º recusado (`403 ASSINATURA_LIMITE_USUARIOS`).
6. < 48 h: faixa `teste_48h`. Vencimento pelo relógio do banco: faixa `limitado`.
7. Caixa aberto antes do vencimento **fecha** (com reautenticação da ADMIN — Caixa Seguro); caixa novo
   recusado (`403 ASSINATURA_CAIXA_NOVO_BLOQUEADO`); produto e venda preservados.
8. Contratar Pix (sintético) → pagamento pelo controle de laboratório → webhook real com token →
   assinatura `active` → aviso interno `pagamento_confirmado`.
9. Cancelar renovação → `cancelAtPeriodEnd`, acesso pleno mantido → reativar → `active`.
10. PLATFORM_ADMIN consulta **a mesma** organização na API e na aba Comercial do painel.
11. Loja legada `loja-1` (`organizationId NULL`): status não comercial, sem avisos, 3 usuários criados
    livremente, caixa abre, `organizationId` segue `NULL`.

## Não executado nesta etapa (por guarda do GOAL)

Production, migrations em banco compartilhado, emails/WhatsApp reais, cobranças reais, contas externas,
DNS. Nenhuma loja real foi tocada (RafaCell e Rafa Brinquedos só aparecem como nomes em documentação).
