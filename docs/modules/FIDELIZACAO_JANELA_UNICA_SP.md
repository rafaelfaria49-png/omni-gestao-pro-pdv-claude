# Clube RafaCell — janela única de publicação na AWS São Paulo (PR #474)

> Preparado em 20/12/2026. **Nada daqui foi executado em produção.** Começa só com a autorização
> final do Founder **e** a confirmação de que todos os caixas estão fechados.
> Detalhe de cada passo: [runbook §0.1](./FIDELIZACAO_RELEASE_RUNBOOK.md). Piloto aprovado:
> [FIDELIZACAO_PILOTO_LOJA1.md](./FIDELIZACAO_PILOTO_LOJA1.md).

## Estado conferido antes da janela (20/12/2026, só leitura)

| Item | Valor |
|---|---|
| AWS `app.omnigestaopro.tech` e Vercel `/api/version` | ambos `7aa49b396afa` |
| Pendentes em produção (`_prisma_migrations`) | exatamente P03 + as 5 do Clube; 0 falhas abertas; 0 transações longas |
| `OMNI_MIGRATIONS_ALLOWED_PENDING` (runtime SP) | só a P03 |
| Flags `LOYALTY_*` / `STOCK_*` no runtime SP | nenhuma (o passo 6 acrescenta o kill switch) |
| Coortes de estoque atômico | 0 (o código novo não escreve `stock_*` em nenhuma loja) |
| Checksum da P03 alterada | staging: `prisma migrate status` = *up to date*; guardas de deploy comparam só nomes (ver abaixo) |

## Duração estimada: ~60 min com caixas fechados (≈ 25 min de banco + código)

| T | Passo | Comando / ação | Segue só se |
|---|---|---|---|
| −1 dia | CI | todos os checks da #474 verdes no SHA final | 0 falhas |
| −1 dia | Homologação física | roteiro §6 do piloto, resultado registrado | 8/8 itens aplicáveis ok |
| T0 | Caixas fechados | Founder confirma; conferir no HUB Caixa que não há sessão aberta | 0 sessões abertas |
| T0 | Estação pronta | fechar outras sessões/apps; abrir Docker Desktop (o script usa `postgres:17`); checkout limpo no SHA da main | `docker info` ok |
| T0+5 | Merge | merge da #474 na `main` (decisão Vercel abaixo) | merge sem conflito |
| T0+5 | Artefato | `gh workflow run selfhost-linux-release.yml --ref main -f deploy_env=production` (~3 min) | run `success`, SHA = main |
| T0+10 | Preflight | `loyalty-migrations.sh check` | exatamente P03 + 5 pendentes |
| T0+12 | Backup | branch Neon `backup-pre-loyalty-AAAAMMDD-HHMM` **e** `loyalty-migrations.sh backup D:\omni-backups\…dump` | `pg_restore -l` ok + SHA-256 anotado |
| T0+20 | Migrations | `OMNI_CONFIRM_LOYALTY_MIGRATIONS=apply-5 loyalty-migrations.sh apply` | termina com só a P03 pendente |
| T0+22 | Verificação | `loyalty-migrations.sh verify` | 30 tabelas c/ RLS, 30 policies, 0 linhas, 0 coortes |
| T0+25 | Runtime env | acrescentar `LOYALTY_KILL_SWITCH=1` (backup do `runtime.env` antes); nada de `LOYALTY_ENABLED_STORE_IDS` ainda | preflight do candidato ok |
| T0+28 | Código | `publish-production.sh applied` → `OMNI_CONFIRM_PRODUCTION=<sha12> publish-production.sh <run-id>` | `/api/version` = SHA novo; 0 erros no journal |
| T0+35 | Smoke | login, PIN supervisor, venda com e sem IMEI, OS, abrir/fechar caixa | tudo como antes |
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

## Vercel e caixas Windows (medido 20/12/2026)

- App Windows **1.1.x** abre `https://app.omnigestaopro.tech` (AWS SP). O 1.0.x abria a Vercel,
  e o 1.1.x volta a abrir a Vercel se o perfil ainda tiver venda offline pendente de lá.
- AWS SP: em 19/12 o IP da loja fez ~3.500 requisições de navegador + o app desktop; em 20/12
  houve heartbeat do `PDV 1` da `loja-1` pela AWS.
- **Vercel ainda em uso:** heartbeat de terminal em 18/12 07:35–07:42 (BRT) e
  `POST /api/ops/caixa/fechar` em **20/12 13:07** pela Vercel. O log da Vercel não traz
  user-agent nem IP; a CLI devolve no máximo 50 eventos por consulta, então os números da Vercel
  são amostra, não total.
- **Não desligar a Vercel agora.** Antes: identificar o computador/navegador que ainda abre
  `omni-gestao-pro.vercel.app` (favorito, PWA instalado ou app 1.0.x), passar para
  `app.omnigestaopro.tech`/app 1.1.x e observar ≥ 7 dias sem `/api/ops/*` na Vercel.
- **Merge sem custo de build:** o merge na `main` dispara build de produção na Vercel. Funcionalmente
  ele não é necessário: o código `7aa49b3` que fica na Vercel convive com as tabelas novas, e o
  Clube não liga lá (sem `LOYALTY_ENABLED_STORE_IDS`). Para evitar o build, configurar antes no
  projeto Vercel o *Ignored Build Step* (`exit 0`) — mudança de configuração da conta, decisão
  do Founder.
- **Consequência para o piloto:** venda da `loja-1` feita pela Vercel **não acumula** no Clube.
  Por isso o passo "Encerramento" confirma o caixa da `loja-1` na AWS.
