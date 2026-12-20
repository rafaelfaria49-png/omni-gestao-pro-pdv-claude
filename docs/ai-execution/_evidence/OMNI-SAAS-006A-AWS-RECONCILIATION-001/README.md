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

- HEAD final `9ee406f` (GOAL 002): PR #475 com **26 checks verdes, 1 skipped, 0 falhas**, incluindo typecheck integral
  (6836/6836), Gestor Money PG, Real Integration, SaaS Playwright (`saas-e2e.yml`), suítes PG e Fiscal XSD Worker B2.
- Única falha da rodada anterior (B2, run 50579702860): corrida **no teste** `central-documentos-venda.component.test.ts`.
  O mock registra o fetch ao disparar; o `waitFor(length 1)` passava com `ocupado` ainda setado e o 2º clique caía em
  botão desabilitado. Prova: com 30 ms de atraso no mock, o teste antigo reproduz o erro da CI e o novo passa. Correção
  só no teste (espera o botão habilitar); assertions e trava de operações simultâneas preservadas; componente intacto.
- Linux: `selfhost-linux-release` run **50626923869** (x64, preview) sobre `9ee406f`, artefato
  `omni-selfhost-9ee406f0f3bb-linux-x64-preview` (43,4 MB). Vercel: "Canceled by Ignored Build Step".

## 6. Homologação privada AWS Ohio (GOAL 002, 2026-12-20, executada)

- **Acesso:** IP do operador mudou; regra 22 do Lightsail `omni-gestao-staging` passou a aceitar
  `177.223.105.89/32` e `177.223.108.7/32` (80/443 inalteradas; estado anterior salvo no CloudShell). São Paulo intocado.
- **Concorrência:** nenhuma homologação em curso (só scanners barrados com 401 nas 2 h anteriores).
- **Restauração do dado:** branch Neon `pre-saas-006a-20261220` (`br-mute-rain-bnnmr7yh`, expira 2026-12-27) no projeto
  de teste `omni-staging-selfhost-ohio-005` (org QA, plano Free, US$ 0) + `pg_dump -Fc` no servidor
  (`~/backups/omni_staging-pre-saas-006a-20261220T132429Z.dump`, 1,1 MB, modo 600, 175 tabelas com dados).
- **Ensaio:** branch descartável `ensaio-saas-006a-20261220` (expira em 1 dia): `migrate deploy` das 5, `migrate diff`
  contra `schema.prisma` vazio, default ACL dá DML ao `staging_runtime` (sem DDL), sem GRANT manual.
- **Aplicação:** as 5 migrations SaaS no Neon de **teste** de Ohio (`ep-aged-fire…us-east-2`), papel owner, `lock_timeout=5s`.
  Depois: `migrate status` em dia, `migrate diff` vazio, runtime com DML em todas as 192 tabelas, release antiga seguiu 200.
- **Publicação:** `publish-staging.sh 50626923869` → schema guard OK (50 migrations), `9ee406f0f3bb` no ar 13:27:24Z;
  `ced2e79` saiu pela regra de 5 releases.
- **Rollback validado:** `9ee406f → 187930f` e `187930f → 9ee406f`, ~3 s cada, schema guard OK nos dois sentidos, `NRestarts=0`.
- **Sondas no servidor (127.0.0.1:3000, sem login):** cadastro e reenvio 503 `INDISPONIVEL` (também com XFF/X-Real-IP
  forjados); `/cadastro` mostra "Cadastro automático ainda não está aberto"; webhook Asaas 503 `cobranca_indisponivel`
  (também com token forjado); cron 503 `cron_nao_configurado`; status/notificações/PDF/IMEI 401; painel, Gestor Money,
  Operações, Financeiro, Vendas, Aparelhos e Configurações → 307 /login; 0 erros no journal. Tabelas SaaS vazias.
- **Não executado por mim:** fluxos autenticados no navegador (login com usuário sintético). Cobertos no CI pelo mesmo HEAD
  e entregues ao Founder para teste manual. Billing simulado não roda em ambiente hospedado por desenho (laboratório
  exige banco loopback; sandbox exige chave Asaas `$aact_hmlg_`, inexistente) — envs SaaS do staging não foram alteradas.
- **Recursos:** RAM do serviço ~170 MB, 3 GB livres, load 0,00, disco 7 %.
- **Pendente:** script `homologate-staging.mjs` não envia basic auth (checagens públicas dão 401) e não acha
  `generated/prisma` no pacote standalone (checagem de banco falha); limitação do script, não da release.

## 6B. Homologação autenticada com contas sintéticas novas (2026-12-20, executada)

Autorização do Founder: organizações, lojas e usuários sintéticos novos, **somente no Neon de
teste da AWS Ohio** (`omni-staging-selfhost-ohio-005`). Release servida: `9ee406f0f3bb`. Acesso
pelo túnel SSH (`localhost:13000 → 127.0.0.1:3000`) com os mesmos cabeçalhos que o nginx do
staging repassa (`Host`, `X-Forwarded-Proto: https`, `X-Forwarded-Host`). Senhas geradas no
script, nunca impressas nem gravadas. Sem cobrança, sem envio (0 `whatsapp_phone_numbers`,
0 `billing_charges`).

Flags ligadas **temporariamente** em `/etc/omni-gestao/runtime.env` (backup
`runtime.env.bak-homolog-006a-20261220T140356Z`): `SAAS_PROVISIONAMENTO_COMERCIAL=on`,
`SAAS_ENTITLEMENT_ENFORCE=on`, `GESTOR_MONEY_ENABLED=true`, `GESTOR_MONEY_PILOT_STORE_IDS=<lojas sintéticas>`.
**Restaurado** ao fim: arquivo idêntico ao backup (`cmp`), 0 flags restantes, serviço ativo em
`9ee406f0f3bb`, `provision` volta a 403 e o cadastro público a 503, 0 erros no journal.

### Resultado

| Bloco | Rodada final | Cobertura |
|---|---|---|
| Plataforma (T01–T18, T39) | PASS | login por papel; só PLATFORM_ADMIN provisiona; SUPORTE lista, estende ≤7 dias com motivo (auditado), não altera preço nem concilia; dono de loja não acessa API nem painel da plataforma |
| Senha temporária (T05–T07) | PASS* | conta temporária não lê dados; troca derruba a sessão; nova senha entra — *ver achado F-01 |
| Usuários (T19–T28) | PASS | dono cria operador; 3º usuário recusado (limite 2, D-04); não cria em outra loja nem SUPER_ADMIN/PLATFORM; operador não lista/cria usuários nem lê loja B |
| PDV (T29–T33) | PASS | produto, abertura de caixa, venda, estoque 5 → 3, comprovante |
| Escrita cruzada (W01–W04) | PASS | B não cria produto, não abre caixa, não grava venda na loja A (nem disfarçada na própria) |
| Leitura cruzada (R01–R14) | PASS | venda, lista, estoque, produtos, relatórios (header e query), assinatura, notificações; nenhum rastro gravado |
| Documentos (T35–T38, R10–R13) | PASS | PDF por link privado (sem sessão = 401); link adulterado para B = 403; B não gera PDF nem aciona WhatsApp de A; WhatsApp não configurado = sem envio real |
| Gestor Money, plano comercial (G01–G12) | PASS nas negativas | plano comercial não inclui `finance` ⇒ sem perfil EMPRESA (G02, comportamento correto); positivos G03/G05/G06 não se aplicam a esse plano |
| Gestor Money, loja piloto com `finance` (G20–G34) | **20/20 PASS** | C vê só o próprio perfil; cria conta, categoria e receita; D recebe 403/404 em leitura (movimentações, snapshot) e escrita (receita, conta, seletor com loja trocada, conta de C no próprio perfil); contagens intactas |

Rodada principal: 77/83 (as 6 linhas restantes são G03/G05/G06, inaplicáveis ao plano comercial,
e as 3 sondas do achado F-01). Rodada Gestor Money: 20/20.

### Achado F-01 (P2) — CORRIGIDO com autorização do Founder

`app/api/account/password/route.ts` comparava `Origin` com `new URL(req.url).origin`. Atrás do proxy TLS
(nginx do self-host) `req.url` chega como `http://…` e o navegador envia `Origin: https://…`: a troca de
senha respondia **403 "Origem inválida."**, bloqueando o primeiro acesso (senha temporária) na AWS. O
código veio da `main` (`52c01c3`).

Correção (autorizada pelo Founder em 2026-12-20, arquivo de auth): a rota passa a usar
`validarOrigemMutacao` (`lib/saas/plataforma/rbac-core.ts`), já usada pela plataforma, que deriva a
origem esperada de `X-Forwarded-Proto`/`X-Forwarded-Host`. Ela é **mais estrita** que a checagem
anterior: também recusa `Sec-Fetch-Site: cross-site` e `same-site` sem `Origin`/`Referer`. Sessão,
senha atual, política de senha e compare-and-swap permanecem iguais.

Teste novo `app/api/account/password/route.test.ts` (7 casos): 7/7 com a correção; contra o código
anterior falham 3 (proxy TLS aceito, cross-site e same-site sem origem recusados). Lint limpo.
A homologação no staging exige um novo artefato da CI (push), que não foi feito.

### Registros criados (todos no Neon de teste; nada apagado)

- Prefixo de e-mail `homolog006a-<tag>-*@staging.invalid`; lojas `Homolog 006A Loja …` (comerciais) e
  `Homolog 006A Piloto …` (sem organização, para o Gestor Money).
- Total acumulado das rodadas: 26 contas, 8 organizações em `trialing` (8 `trial_grants`),
  12 lojas (8 comerciais, 4 pilotos), 2 vendas, 2 produtos, 2 sessões de caixa, 11 perfis
  financeiros, 10 membros, 1 operação financeira, 12 eventos em `platform_audit_logs`, 0 cobranças.
- Rodada final principal (`c85644`): orgs `cmxvxf9wq001jo2xkzwr2qisr` (A) e `cmxvxfajp001xo2xkhn5q2rf8` (B);
  lojas `cliente-f5cea8eb-…` e `cliente-1122e3f9-…`; venda `VDA-HMLG-C85644-293C93`, SKU `HMLG-C85644`.
- Rodada final Gestor Money (`d8f57c`): lojas `cliente-7af3e14c-…` (C) e `cliente-d12cc447-…` (D),
  perfis `homolog006a-d8f57c-perfilC|D`.
- JSONs completos (sem senhas) no scratchpad da sessão: `homolog-006a-c85644.json` e `homolog-006a-gm-d8f57c.json`.

### Desativação

- `admin_users` do prefixo: **0 ativas / 26**, com `sessionVersion` incrementado (sessões abertas caem).
- `platform_operator_roles` sintéticos: todos com `revogadoEm`.
- `finance` removido do `moduleAccess` das lojas comerciais sintéticas (estavam com o módulo só para o teste).
- Preservados: `preview-loja-1` e os 2 usuários anteriores (ativos, intocados).

## 7. Travas (inalteradas)

`ATIVACAO_COMERCIAL_LIBERADA`, `COBRANCA_PRODUCAO_LIBERADA`, `REGUA_ENVIO_REAL_AUTORIZADO`,
`WHATSAPP_PLATAFORMA_ATIVO`, `TEXTOS_JURIDICOS_APROVADOS` = literais `false`. Migrations só no Neon de teste de Ohio; deploy só no staging; nenhum DNS, nenhuma cobrança ou mensagem real. Auth/proxy/schema: nada novo (o que existe veio da #468).
