# INFRA-OMNI-AWS-STAGING-005: homologação do OmniGestão Pro na AWS

Data: 2026-12-18. Branch: `infra/omni-self-hosting-003`. Sem merge na main, sem alteração na
produção (Vercel e Neon de produção intocados). Nenhum segredo neste documento: valores ficam fora
do repositório, em `C:\Projetos\secrets\omni-staging-005\` na máquina do operador.

## 1. Resultado

| Item | Estado |
|---|---|
| URL | `https://staging.omnigestaopro.tech`, com basic auth (usuário `omni-staging`) antes do login do app |
| Release no ar | `88ddae83c54f` (run `50363071004`), pacote x64 do GitHub Actions, SHA-256 conferido no servidor |
| Banco | Neon de **teste** `omni-staging-selfhost-ohio-005` (us-east-2), papel de runtime só-DML |
| Produção | intocada (nenhum deploy, env, DNS ou migration) |

## 2. Infraestrutura

**Conta AWS (nova experiência)**
- Projeto Pixel Perfect, conta 9045…0082, plano gratuito.
- Créditos: US$ 110,88, 169 dias restantes (o plano termina em 2027-06-04).
- O plano **não** foi migrado para pago.

**Região us-east-2 (Ohio)**
- O projeto nega sa-east-1 por *service control policy* ("explicit deny").
- São Paulo exigiria sair do plano gratuito, o que é proibido pelo GOAL.

**Lightsail `omni-gestao-staging`**
- `medium_3_0`: US$ 24/mês, 2 vCPU (Xeon 8259CL), 4 GB RAM, 80 GB SSD, 4 TB de tráfego.
- Ubuntu 24.04.5 x86_64.
- IP estático `18.119.217.15`, gratuito enquanto anexado.
- Conferido via CloudShell: é a única instância Lightsail da conta.
- A EC2 do Marketplace QA (`i-0c39…fa36`, t3.small) continua `running` e não foi tocada.

**Firewall do Lightsail**
- 22 aberto só para o IP do operador (/32).
- 80 e 443 abertos.

**Hardening no host**
- ufw (OpenSSH, 80, 443) e fail2ban (sshd).
- sshd só com chave: sem senha, sem root, `MaxAuthTries 3`.
- `unattended-upgrades` ativo.
- Swap de 2 GB (swappiness 10).
- Sem Docker, Coolify ou PM2.

**Software**
- Node v24.24.0: tarball oficial com SHA-256 conferido.
- Nginx 1.24.0 e certbot 2.9.0.
- Unit systemd `omni-gestao.service` (template do repo), com preflight de datasource antes do start.

**DNS e TLS**
- Cloudflare: **um** registro novo `A staging → 18.119.217.15`, *DNS only*.
- Nenhum outro registro alterado.
- Let's Encrypt via webroot, renovação automática com reload do nginx. Vence em 2027-03-18.

**Proteção do acesso**
- `auth_basic` no nginx para todo o site, mais `X-Robots-Tag: noindex, nofollow`.
- HTTP redireciona para HTTPS.
- Sem credencial: 401.

## 3. Banco de teste

1. Branch Neon isolado do projeto de preview (`staging-selfhost-005`).
2. `prisma migrate deploy`, só nele: 45 migrations.
3. Cópia para um projeto Neon próprio em Ohio, co-localizado com o servidor.
   - `pg_dump`/`pg_restore` com PG 17.
   - 175 tabelas, contagens de linhas iguais.
4. Papel `staging_runtime` só-DML, com default privileges.

Atestado em `lib/db/datasource-policy.mjs` (perfil `preview`, endpoint `ep-aged-fire-bnmrbm4q`).
O preflight registra `SELFHOST_PREFLIGHT_OK datasource=nonproduction`.

| Medição (`select 1`, servidor → banco) | Latência |
|---|---|
| Ohio → Neon São Paulo | **130 ms** por consulta |
| Ohio → Neon Ohio | **1,6 ms** por consulta |

Com o banco em São Paulo as telas levavam de 15 a 53 s. Com o banco em Ohio, de 3 a 6 s.

**Ajuste de dados sintéticos:** a loja `preview-loja-1` recebeu os módulos `service` e `finance` em
`stores.moduleAccess`, para homologar OS e Financeiro. Só no banco de teste.

## 4. Publicação automatizada e rollback

**Scripts**
- `scripts/selfhost/publish-staging.sh <run_id>` roda na máquina do operador. O **servidor** baixa o
  artefato do GitHub (URL assinada e temporária) e confere o SHA-256. Nenhum build roda no servidor.
- `/usr/local/sbin/omni-deploy` (= `scripts/selfhost/deploy-release.sh`) cuida do servidor:
  - recusa pacote com `.env` ou com estrutura inesperada;
  - troca o symlink de forma atômica;
  - reescreve `OMNI_GIT_COMMIT_SHA`;
  - faz health check pelo `buildId`;
  - faz rollback automático;
  - mantém as 5 últimas releases.

| Teste | Resultado |
|---|---|
| Publicar `35be9b2b544a` | OK em ~2 s após o download |
| Publicar `88ddae83c54f` | OK em ~2 s |
| `rollback` 88ddae8 → 35be9b2 | OK, 2,4 s |
| Rollback de volta 35be9b2 → 88ddae8 | OK, 2,4 s |
| `rollback` para `67e6c44` (release antiga, que só conhece o banco de SP) | O preflight **recusou** o datasource (`DATASOURCE_POLICY_REFUSED`) e o script **restaurou sozinho** a release atual (~63 s fora do ar nesse cenário) |

**Bug encontrado e corrigido no commit `88ddae8`:** sob `set -e`, uma falha de
`systemctl restart` abortava o script antes do health check, então o rollback automático não rodava.

## 5. Homologação funcional

Feita com Playwright contra o staging, como admin sintético da loja de teste.

| Fluxo | Resultado | Tempo |
|---|---|---|
| Login | OK | /login 3,4–5,2 s; login → /dashboard 1,6–2,8 s |
| Produto (API `/api/produtos`, ProductWriteService) | 201 | ~3–4 s |
| PDV: seleção de terminal (lock no servidor) | OK | ~3–5 s |
| Caixa: abertura | OK | 0,6 s |
| Venda em dinheiro (valor exato → confirmar → "Sim, finalizar") | **Persistida** | ~12 s no fluxo inteiro |
| Comprovante não fiscal | Diálogo "Venda registrada com sucesso" com "Imprimir agora" | — |
| Histórico de caixa | OK | ~3 s |
| Operações V3 (dashboard de OS e modal "Novo atendimento": Nova OS, Orçamento, Retorno) | OK | ~4,5 s |
| Financeiro HUB v2 | OK | ~3 s |
| Estoque, Relatórios, Configurações, Vendas, Arquivo geral de vendas | 200, sem 5xx | 3–6 s |
| PWA: manifest, `sw.js`, registro e precache | OK | — |

Provas da venda, conferidas no banco:
- `vendas` 1 e `venda_itens` 1;
- estoque do produto 10 → 9;
- `movimentacoes_estoque` registrada;
- `sessoes_caixa` 1.

**Impressão:** o comprovante é gerado e o botão de impressão aparece. A impressão física depende da
estação (spooler ou app Desktop) e não do servidor; não houve impressora neste teste.

**Testes de PWA**

| Teste | Vercel | Staging |
|---|---|---|
| Service worker `ready` | 56 s | 137 s |

- A causa é o precache de cerca de 660 arquivos (comportamento já existente no produto),
  multiplicado pela latência até Ohio.
- Offline sem o service worker ativo: a navegação falha, como esperado.

**Suíte E2E oficial (`e2e/specs` 01/02/03/04/06/10) contra o staging:** 2 de 8 passaram, contando o
setup de autenticação. As falhas são de ambiente, não do servidor:
- o banco sintético não tinha os dados de seed;
- os módulos estavam fechados na loja;
- textos esperados pela suíte não existem nesta versão da UI (ex.: "Visão geral enterprise");
- houve violação de *strict mode* com o aviso duplicado no spec 10.

O fluxo dedicado acima cobre os mesmos módulos com dados reais de teste.

**Observações a investigar fora deste GOAL** (não foi possível comparar com a produção sem uma
credencial de loja):
- React #310 no console ao abrir `/dashboard/financeiro/contas-a-receber` e `/contas-a-pagar`. Ambas
  redirecionam para `financeiro-v2`, que carrega.
- Na loja sem os módulos, as rotas `pdv`, `caixa`, `os` e `financeiro` redirecionam para
  `/dashboard?access=denied`. É o comportamento correto do gate enterprise.
- Console: "authjs Failed to fetch" esporádico e um recurso 403.

## 6. Recursos do servidor

Medido com a app no ar, após a homologação.

| Métrica | Valor |
|---|---|
| RAM do processo Node | atual ~131 MB, **pico 201 MB** (systemd MemoryPeak) |
| RAM do host | 681 MB usados, 3,1 GB disponíveis, swap 0 |
| CPU | média de 2,8% (sar); pico de 4,3% nos 10 min da homologação; load 0,14 |
| Disco | 4,9 GB usados de 77 GB (7%); cada release ocupa 153 MB |
| Restarts da unit | todos provocados pelos testes de rollback e publicação; nenhum espontâneo |

**Monitoramento**
- `omni-healthcheck.timer` a cada 5 min. Templates em `docs/deploy/selfhost/monitor/`.
- Verifica `/api/version` (sem banco, não acorda o Neon), nginx, disco abaixo de 85%, memória
  disponível acima de 300 MB e validade do certificado acima de 14 dias.
- Falhas vão para o journal: `journalctl -t omni-health -p err`.
- Também ficam disponíveis o `sysstat` (sar) e o journal da unit.

## 7. Comparação com a Vercel

Medida da rede do operador no Brasil, só com GETs.

| | Staging AWS (Ohio) | Vercel produção (gru1) |
|---|---|---|
| TCP connect | 168 ms | 24 ms |
| TLS pronto | 406 ms | 66 ms |
| `/api/version` (TTFB) | 579 ms | 145 ms |
| `/login` (TTFB) | ~1.016 ms | ~160 ms (servido pelo edge) |
| Service worker pronto | 137 s | 56 s |

**Leitura**
- O servidor em si está ocioso: CPU baixa e RAM sobrando.
- A diferença vem da **distância Brasil ↔ Ohio**: ~145 ms a mais por ida e volta, mais o TLS sem edge.
- Para o usuário final em produção, o host precisa estar em São Paulo junto com o Neon de produção,
  ou atrás de uma CDN.

## 8. Custos

| Item | Custo | Coberto por |
|---|---|---|
| Lightsail `medium_3_0` | US$ 24/mês (~US$ 0,033/h) | créditos |
| IP estático anexado, 4 TB de tráfego, certificado, Cloudflare DNS | US$ 0 | — |
| Neon (projeto de teste em Ohio, plano Free) | US$ 0 | limite de 100 CU-h/mês; o monitor não acorda o banco |
| GitHub Actions (repositório público) | US$ 0 | — |

**Previsão**
- US$ 110,88 / US$ 24 ≈ **4,6 meses**: os créditos acabam por volta de **início de maio de 2027**,
  antes do fim do plano gratuito (2027-06-04).

**Recomendação**
- A medição mostra pico de 201 MB de RAM, então o staging cabe em `small_3_0` (2 GB, US$ 12/mês).
- Nesse plano os créditos duram ~9 meses, ou seja, até o fim do plano gratuito.
- Trocar de plano no Lightsail exige snapshot e nova instância. É decisão do Founder; nada foi feito.
- **Atenção:** quando o plano gratuito termina ou os créditos acabam, a AWS exige upgrade para plano
  pago. Sem upgrade, os recursos são encerrados. Decidir antes de maio de 2027.

## 9. Capacidade para outros projetos

Com 4 GB e 2 vCPU, e a app usando ~200 MB de pico e ~3% de CPU:
- cabem com folga mais 2 a 4 apps Node/Next de porte similar ou sites estáticos (RafaCell landing,
  OmniFood/Na Chapa, Marketing Studio), cada um com sua unit systemd e seu `server_name` no nginx;
- o limite prático é a RAM: reservar ~1,5 GB de heap só para o Omni em produção.

**Ressalvas**
- Isolamento fraco: mesmo host e mesmo kernel; um incidente afeta todos.
- Staging e produção nunca devem dividir o host.
- Os burst credits de CPU do Lightsail limitam carga sustentada. Para produção com tráfego, preferir
  instância dedicada.

## 10. Plano de migração definitiva

**Bloqueio principal**
- O banco de produção (Neon) está em **São Paulo**.
- O plano gratuito da AWS só permite Ohio.
- Um app em Ohio com banco em SP soma 130 ms por consulta, o que é inviável.

**Opções (decisão do Founder)**

| Opção | Custo | Latência | Observação |
|---|---|---|---|
| **A. AWS plano pago, Lightsail SP 4 GB** | ~US$ 24/mês (créditos restantes valem no pago) | banco 1–2 ms, usuário ~25 ms | **Recomendada.** Mesmo procedimento homologado aqui, trocando só a região. |
| B. Mover o Neon de produção para Ohio | US$ 0 a mais | usuário +145 ms | Exige janela de migração de dados. Piora a experiência dos lojistas no Brasil. |
| C. Outro provedor com região SP (ex.: VPS em SP) | variável | similar a A | Fora dos créditos AWS. |
| D. Continuar na Vercel | atual | atual | A contenção do GOAL 002 já reduz o custo. |

**Sequência para A (após aprovação)**
1. Upgrade do plano AWS.
2. Lightsail SP 4 GB e IP estático.
3. Repetir o bootstrap (mesmos scripts e units).
4. Atestar o par runtime/direto de produção em `datasource-policy.mjs` (perfil `production`) e
   marcar `OMNI_DEPLOY_ENV=production`.
5. Publicar a mesma release da main que está na Vercel.
6. Smoke com login real.
7. Janela de corte: DNS `app.` ou domínio principal para o IP, TTL baixo. Rollback = voltar o DNS
   para a Vercel, que segue intacta.
8. Migrations continuam aditivas e fora do servidor (procedimento em `MIGRATIONS.md`).
9. Webhooks (Stripe, Meta/WhatsApp) e `NEXTAUTH_URL` só mudam no corte.
10. Snapshots automáticos do Lightsail (~US$ 0,05/GB-mês), Lightsail alarms e backup do
    `/etc/omni-gestao`.

## 11. Previews inesperados da Vercel (somente leitura, sem novos builds)

| Deployment | Branch | Commit | Momento (UTC) | Estado |
|---|---|---|---|---|
| `dpl_BJ2H1y3NbQnZrrkqyL52CPMfSqnx` | `feat/omni-saas-006a-release-readiness-candidate` | `1987ec93` | 2026-12-17 19:45:34 | READY |
| `dpl_2fnSGpwt6Jp72RWkBwutQEYqbkys` | `integ/saas-006a-plus-469-candidate` | `2b56d286` | 2026-12-17 19:45:37 | READY |

**O que mostram os metadados**
- Ambos vieram de push do Git, região gru1, com `projectSettings.commandForIgnoringBuildStep = null`
  no momento do build.
- O snapshot "antes" do GOAL 002 (`omni-gestao-pro.before.json`) foi capturado às **20:33:19Z** e
  ainda mostra `commandForIgnoringBuildStep: null`. O Ignored Build Step foi gravado logo depois.

**Conclusão**
- Os dois previews foram disparados **~48 min antes** da contenção existir. Não a contornaram.
- Desde 2026-12-18 todos os pushes de branches comuns aparecem como **CANCELED** pelo Ignored Build
  Step, inclusive os 4 pushes desta branch e `release/omni-loyalty-stock-consolidated`.
- Constroem só `main`/produção e branches `preview/*`, como previsto. Exemplo:
  `preview/omni-loyalty-pr467-demo` às 18:16Z, disparado por terceiro.

## 12. Pendências e recomendações

- **Rotacionar** a senha do papel owner do projeto Neon de Ohio: foi exibida uma vez numa saída de
  ferramenta durante a criação. O runtime usa outro papel.
- SSH liberado só para o IP residencial atual do operador. Se o IP mudar, atualizar a regra 22 no
  Lightsail (CloudShell `put-instance-public-ports`).
- O artefato do GitHub expira em 3 dias. Para republicar depois disso, gerar um novo run (push na
  branch ou re-run).
- O branch Neon SP `staging-selfhost-005` (expira em 2027-01-16) pode ser apagado: o staging usa o
  projeto de Ohio.
- Decidir entre `medium_3_0` e `small_3_0` (§8) e entre as opções de migração (§10).
