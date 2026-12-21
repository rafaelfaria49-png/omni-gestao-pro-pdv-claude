# Clube RafaCell — janela única de publicação na AWS São Paulo (PR #474)

> Preparado em 20/12/2026. **Nada daqui foi executado em produção.** Começa só com a autorização
> final do Founder **e** a confirmação de que todos os caixas estão fechados.
> Detalhe de cada passo: [runbook §0.1](./FIDELIZACAO_RELEASE_RUNBOOK.md). Piloto aprovado:
> [FIDELIZACAO_PILOTO_LOJA1.md](./FIDELIZACAO_PILOTO_LOJA1.md).

## Estado conferido antes da janela (20/12/2026, só leitura)

| Item | Valor |
|---|---|
| AWS `app.omnigestaopro.tech` e Vercel `/api/version` | ambos `39cc3cf77b81` (#476 publicada por outra sessão às 21:50 UTC; sem migration) |
| Vercel — Ignored Build Step | **configurado 20/12 22:35 UTC**: push na `main` não constrói mais; `preview/*` e deploy manual continuam; produção Vercel fica em `39cc3cf` (backup do valor anterior em `C:\Projetos\secrets\vercel-config-backup\`) |
| Pendentes em produção (`_prisma_migrations`) | exatamente P03 + as 5 do Clube; 0 falhas abertas; 0 transações longas |
| `OMNI_MIGRATIONS_ALLOWED_PENDING` (runtime SP) | só a P03 |
| Flags `LOYALTY_*` / `STOCK_*` no runtime SP | nenhuma (o passo 6 acrescenta o kill switch) |
| Coortes de estoque atômico | 0 (o código novo não escreve `stock_*` em nenhuma loja) |
| Homologação física (staging) | **não iniciada** em 20/12 22:40 UTC: 0 vendas, 0 cancelamentos, 0 lançamentos do Clube, 0 sessões de portal, 0 Passkeys desde 19:00 UTC — bloqueia a janela |
| Checksum da P03 alterada | staging: `prisma migrate status` = *up to date*; guardas de deploy comparam só nomes (ver abaixo) |

## Duração estimada: ~60 min com caixas fechados (≈ 25 min de banco + código)

| T | Passo | Comando / ação | Segue só se |
|---|---|---|---|
| −1 dia | CI | todos os checks da #474 verdes no SHA final | 0 falhas |
| −1 dia | Homologação física | roteiro §6 do piloto, resultado registrado | 8/8 itens aplicáveis ok |
| T0 | Caixas fechados | Founder confirma **todas as lojas que escrevem no banco** — inclusive a `loja-2` (RAFA BRINQUEDOS), que opera pela Vercel; conferir `sessoes_caixa` com `status='ABERTA'` | 0 sessões abertas em qualquer loja |
| T0 | Estação pronta | checkout limpo no SHA da main; `OMNI_PG_NATIVE_BIN="/c/Program Files/PostgreSQL/17/bin"` (psql/pg_dump 17 locais, sem Docker) ou Docker Desktop | `psql --version` 17 |
| T0+5 | Merge | merge da #474 na `main` (a Vercel **não** constrói: Ignored Build Step) | merge sem conflito; Vercel continua em `39cc3cf` |
| T0+5 | Artefato | `gh workflow run selfhost-linux-release.yml --ref main -f deploy_env=production` (~3 min) | run `success`, SHA = main |
| T0+10 | Preflight | `loyalty-migrations.sh check` | exatamente P03 + 5 pendentes |
| T0+12 | Backup | branch Neon `backup-pre-loyalty-AAAAMMDD-HHMM` **e** `loyalty-migrations.sh backup D:\omni-backups\…dump` | `pg_restore -l` ok + SHA-256 anotado |
| T0+20 | Migrations | `OMNI_CONFIRM_LOYALTY_MIGRATIONS=apply-5 loyalty-migrations.sh apply` | termina com só a P03 pendente |
| T0+22 | Verificação | `loyalty-migrations.sh verify` | 30 tabelas c/ RLS, 30 policies, 0 linhas, 0 coortes |
| T0+25 | Runtime env | acrescentar `LOYALTY_KILL_SWITCH=1` (backup do `runtime.env` antes); nada de `LOYALTY_ENABLED_STORE_IDS` ainda | preflight do candidato ok |
| T0+28 | Código | `publish-production.sh applied` → `OMNI_CONFIRM_PRODUCTION=<sha12> publish-production.sh <run-id>` | `/api/version` = SHA novo; 0 erros no journal |
| T0+35 | Smoke | login, PIN supervisor, venda com e sem IMEI, OS, abrir/fechar caixa | tudo como antes |
| T0+44 | Gate de origem | `loja-1` precisa operar pela AWS: no `PDV 1` da loja abrir `https://app.omnigestaopro.tech` (app Windows 1.1.x) e conferir que o caixa abre ali; na AWS, `sudo grep -c 'venda-persist' /var/log/nginx/access.log` cresce com a venda teste | venda da `loja-1` chega na AWS |
| T0+45 | Ativação `loja-1` (gate próprio) | tirar `LOYALTY_KILL_SWITCH`, `LOYALTY_ENABLED_STORE_IDS=loja-1`, restart; HUB → publicar regras de `fidelizacao-piloto-loja-1.rules.json` | cotação do PDV aplica %; resgate recusado (409) |
| T0+55 | Encerramento | 1 venda real teste da `loja-1` no app Windows 1.1.x | pendente aparece no membro |

Comandos rodam do Git Bash da estação, a partir da raiz do checkout, com
`OMNI_MIGRATION_DIRECT_URL` (owner, conexão direta) exportada só na sessão e
`OMNI_PRODUCTION_SSH=ubuntu@54.232.230.181` (SSH aceito só do IP da estação).

**Abortar** (antes do passo "Migrations"): qualquer "Segue só se" falso → nada foi alterado.
**Depois das migrations**, problema de código → `publish-production.sh rollback` (as 5 são
aditivas; o código `7aa49b3` ignora as tabelas novas — provado no ensaio). Problema no Clube →
pausar no HUB ou `LOYALTY_KILL_SWITCH=1` + restart. Restaurar o backup só se o dado de core for
danificado.

## Checksum da P03 (pedido do Founder, verificado 20/12/2026)

- O arquivo da P03 mudou uma linha (`IF NOT EXISTS`), então o checksum do arquivo mudou
  (LF `b37b37c2…` → `c4cf7ca1…`).
- Onde a P03 já está aplicada (staging Ohio) o valor gravado é `49df6b11…` = o arquivo **original
  em CRLF** (aplicado de estação Windows). Ou seja, já não batia com o arquivo do repositório
  antes desta PR, sem efeito algum.
- `prisma migrate status` contra o staging, com o arquivo novo: **"Database schema is up to
  date!"**. `migrate deploy` também não compara checksum de migration já aplicada (provado no
  ensaio). Só `prisma migrate dev` compara — comando de desenvolvimento, nunca usado em staging
  ou produção.
- `deploy-release.sh` (schema guard) e `homologate-staging.mjs` leem só `migration_name`.
- Produção: a P03 não está aplicada → não há valor antigo a divergir; quando for aplicada,
  gravará o checksum do arquivo novo.
- CI: bancos descartáveis criados do zero a cada run → sem histórico a divergir.

## Compatibilidade da transição (Vercel em `39cc3cf` × banco com as 5 migrations)

Provado em 20/12/2026 no banco do staging (já migrado), numa transação desfeita no fim
(ROLLBACK), com `SET CONSTRAINTS ALL IMMEDIATE` para disparar os gatilhos adiados:
UPDATE/INSERT/DELETE em `vendas`, `estoque_produtos`, `produto_depositos`,
`movimentacoes_estoque`, `depositos`, `aparelhos_fisicos`, `aparelhos_identificadores` → **todos
OK**. Os gatilhos novos em tabelas legadas só recusam escrita quando há coorte de estoque
atômico, saldo atômico ou banco de laboratório — 0/0/não em produção e no staging. As
migrations não alteram coluna de tabela legada; o índice único novo em
`vestuario_variantes(id, storeId, produtoId)` contém a chave primária (nunca colide). O
código `39cc3cf` não referencia nenhuma tabela nova. Logo, a Vercel pode seguir servindo a
`loja-2` durante e depois da janela.

## Vercel e caixas (medido 20/12/2026)

- **RafaCell Assistec (`loja-1`) já opera pela AWS:** desde a virada (19/12 02:41 UTC) as **12**
  vendas da `loja-1` chegaram na AWS, todas do IP da loja; 0 sem correspondência na AWS. Só o
  `PDV 1` é usado. A sessão de caixa aberta em 18/12 15:55 (BRT) ainda tinha sido aberta pela
  Vercel, antes da virada.
- **`loja-2` (RAFA BRINQUEDOS E VARIEDADES) opera pela Vercel:** 43 vendas desde a virada sem
  passagem pela AWS; abriu/fechou caixa pela Vercel em 17, 18, 19 e 20/12 (inclusive o
  `caixa/fechar` de 20/12 13:07 BRT). É o motivo de **não desligar a Vercel**.
- Com o Ignored Build Step, a `loja-2` fica em `39cc3cf` e não recebe correções futuras da
  `main` enquanto não passar para `app.omnigestaopro.tech`. O Clube não é ativado para ela.
- Antes de desligar a Vercel (fora desta janela): mover o caixa da `loja-2` para
  `app.omnigestaopro.tech`/app 1.1.x e observar ≥ 7 dias sem `/api/ops/*` na Vercel.
- Método: horários de `caixa/abrir`/`caixa/fechar` na Vercel (`vercel logs --query`) batem com
  `sessoes_caixa` por loja; cada venda do banco foi cruzada, minuto a minuto (±2 min), com o
  `access.log` da AWS. O log da Vercel não traz IP nem user-agent e devolve no máximo 50
  eventos por consulta.
