# OMNI-SAAS-006A-AWS-RECONCILIATION-001

Data: 2026-12-20 · Branch `integ/saas-006a-aws-reconciliation-001` · PR #475 (DRAFT, **não mergear**)
Worktree temporária: `.worktrees/saas-006a-aws-001` (removida ao fim).

## 1. Estado de partida (somente leitura)

| Item | Valor |
|---|---|
| main no início | `b8627c7` (#472) → **avançou durante o GOAL** para `7aa49b3` (#473 mergeada 04:00Z por outra sessão) |
| #468 | `1987ec9` DRAFT, CONFLICTING com a main; 1 falha de CI = calendário do Gestor Money (corrigido pela #469) |
| #469 | `e4b76b4` DRAFT, MERGEABLE |
| #470 | `2b56d28` DRAFT (468+469), CI verde, anterior à #471/#472/#473 |
| Produção AWS (sa-east-1, Lightsail 2 vCPU/1,9 GB) | release `b8627c7f728e`, `OMNI_DEPLOY_ENV=production`, ID canônico; 0 variáveis SaaS; disco 9 % |
| Staging AWS Ohio (2 vCPU/3,8 GB, 3 GB livres, disco 7 %) | release `187930fea1ba` (#473), `OMNI_DEPLOY_ENV=preview`, ID `omni-gestao-pro-selfhost-staging`; 0 variáveis SaaS |
| Borda | Nginx direto, sem `cf-ray`: Cloudflare em **DNS only** |

As PRs originais não foram alteradas.

## 2. Reconciliação

`main b8627c7` ← #468 ← #469 ← ajuste AWS ← `main 7aa49b3` ← correção do inventário.
Único conflito (2×): `scripts/ci/run-root-pg-suites.mjs`, resolvido por união: 31 suítes, sem duplicadas, com
`imei-opcional` (#472), 7 suítes SaaS e `vendas_documentos_pg_ci` (#473).

Conflito semântico achado só depois do merge: o inventário de escritas do SAAS-002 reprovava 3 rotas novas
da main (`aparelhos/venda/pendentes` POST da #472, `vendas/documentos/{pdf,whatsapp}` POST da #473). Elas foram
classificadas. Sem a classificação, o gate central já as tratava como `escrita_operacional`.

## 3. Dependências da Vercel no SaaS → AWS

Na AWS não existe `VERCEL_*` (com `OMNI_DEPLOY_PLATFORM=selfhost`, qualquer `VERCEL*` é conflito).

| Gate | Antes, na produção AWS | Depois |
|---|---|---|
| Asaas sandbox (`billing/ambiente.ts`) | **aceito** (só checava `VERCEL_ENV`) | recusado `sandbox_em_producao` |
| Laboratório (`ambienteHospedado`) | dependia só do banco loopback | self-host = hospedado ⇒ recusado (prod e staging) |
| Modo demo da plataforma | **ligável** com `SAAS_PLATAFORMA_DEMO=on` | recusado (gate no Server Component) |
| Vínculo de piloto | **ligável** com flag | recusado |
| Ambiente de comunicação | "sandbox" ou contradição | `producao`; sinais de sandbox/lab ⇒ `bloqueado_contradicao` |
| IP do limite por origem | balde único | `SAAS_PROXY_CONFIAVEL=nginx` ⇒ só `X-Real-IP` |
| Hash de IP da auditoria | **1º `X-Forwarded-For` (forjável atrás do Nginx)** | mesma regra do limite por origem |
| Cron `/api/cron/saas` | não roda (`vercel.json`) | timer systemd modelo em `docs/deploy/selfhost/cron/` (não instalado) |

Fonte única: `resolveDeploymentIdentity` (`lib/deploy/deployment-runtime.mjs`), em `lib/saas/ambiente-deploy.ts`.
Self-host sem ambiente, ou com ambiente desconhecido, é tratado como produção (fail-closed). A Vercel fica inalterada.

Proxy confiável: o Nginx do runbook **sobrescreve** `X-Real-IP` com `$remote_addr` e **acrescenta** a
`X-Forwarded-For`. Declarar `nginx` só com Cloudflare em DNS only. Com a nuvem laranja, é preciso antes
configurar `real_ip_header CF-Connecting-IP` e `set_real_ip_from` com as faixas da Cloudflare.

## 4. Validação local (Node 24, Windows)

- Matriz AWS `lib/saas/ambiente-deploy.test.ts`: 17/17.
- SaaS + plataforma + deploy + aparelhos + documentos + auth + Gestor Money + selfhost + venda: 1193 passaram e
  0 falharam fora de PG (as 33 suítes PG/integração exigem banco descartável e rodam no CI).
- `inventario-escritas`: 14/14 após a classificação.
- ESLint dos arquivos alterados: limpo.
- Cron: o script contra stub local cobre 200 → ok, 401 → erro, sem segredo → no-op, URL fora do loopback → recusa.
- TypeScript integral: lotes 1–720 com 0 diagnósticos; interrompido por tempo (≈10 min/lote). Gate = CI.
- Artefato de ambiente: worktree nova com `core.autocrlf=true` faz checkout de `#!/usr/bin/env node\r` em
  `scripts/saas/inventario-escritas.mjs`, e o Vite não remove o shebang com CR. Só ocorre no Windows; o CI Linux não é afetado.

## 5. CI (GitHub Actions)

Preencher ao fim: PR #475 e `selfhost-linux-release` run 50579701240 (x64, `deploy_env=preview`, só artefato).
Vercel no commit enviado: **"Canceled by Ignored Build Step"**.

## 6. Homologação privada AWS Ohio — preparo (nada executado)

- **Capacidade:** cabe. 3 GB livres e pico medido do app de 550–650 MB; uma 2ª instância caberia, mas exigiria um
  hostname novo (DNS, não autorizado). Caminho sem DNS: reutilizar o slot do staging.
- **Compatibilidade com a #473:** o staging serve `187930f` (#473). A #473 já está na main, então a candidata
  contém a #473 e a homologação dela fica preservada. Trocar a release do staging **substitui** o ambiente
  atual e exige autorização.
- **Banco:** a candidata traz 5 migrations SaaS, todas aditivas (sem DROP/RENAME/troca de tipo) e nenhuma
  CONTRACT; `001A` não tem `down.sql`. O `omni-deploy` recusa código à frente do schema. Antes de publicar, então,
  é preciso aplicar as 5 no banco de teste de Ohio (`omni-staging-selfhost-ohio-005`), de preferência num
  **branch Neon** desse projeto, para não alterar o banco que a #473 usa. Criar branch Neon e aplicar
  migration exigem autorização.
- **Backup/rollback:** branch/snapshot Neon antes de migrar (MIGRATIONS.md §3). Código: `omni-deploy rollback`
  (sem migration CONTRACT, a volta é livre). Produção não é tocada.
- **Envs do staging para homologar:** nenhuma é obrigatória (tudo desligado). Para exercitar o fluxo:
  `SAAS_COBRANCA=on` + `SAAS_COBRANCA_AMBIENTE=sandbox` + chave `$aact_hmlg_` (aceito só porque o staging é preview),
  `SAAS_PROXY_CONFIAVEL=nginx`, `CRON_SECRET` + timer. Email continua em modo registro sem `SAAS_EMAIL_ENVIO`.

## 7. Travas (inalteradas)

`ATIVACAO_COMERCIAL_LIBERADA`, `COBRANCA_PRODUCAO_LIBERADA`, `REGUA_ENVIO_REAL_AUTORIZADO`,
`WHATSAPP_PLATAFORMA_ATIVO`, `TEXTOS_JURIDICOS_APROVADOS` = literais `false`. Nenhuma migration aplicada, nenhum
deploy, nenhum DNS, nenhuma cobrança ou mensagem real. Auth/proxy/schema: nada novo (o que existe veio da #468).
