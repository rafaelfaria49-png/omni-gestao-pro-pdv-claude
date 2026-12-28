# Produção self-host: publicação, rollback e corte para `app.omnigestaopro.tech`

> INFRA-OMNI-PRODUCTION-READINESS-006. Procedimento **preparado e homologado no staging**. Nada foi
> executado contra produção: DNS, Vercel, Neon produtivo, painéis Meta/Stripe/ML e Desktop intocados.
> Complementa `README.md` (pacote/servidor), `MIGRATIONS.md` (schema) e `DOMAIN_CHANGE.md` (inventário).

## 1. Garantia de consistência código × dados

O servidor nunca executa migration. Toda troca de código (publicação **e** rollback) passa antes por
`omni-deploy` → `schema_guard`, que lê `_prisma_migrations` numa transação `READ ONLY`:

| Situação | Resultado |
|---|---|
| A release conhece uma migration ainda não aplicada | **recusa** (“código à frente do schema”). Exceção explícita: `OMNI_MIGRATIONS_ALLOWED_PENDING=<nome>` no `runtime.env`, só para feature comprovadamente desligada (ex.: P03 Vestuário) |
| Rollback para release que não conhece uma migration marcada `CONTRACT` já aplicada | **recusa** (rollback atravessaria drop/rename) |
| Migration aditiva aplicada e desconhecida da release alvo | permitido: código antigo ignora coluna/tabela nova |
| Pacote sem inventário (`RELEASE.json` anterior ao GOAL 006) | **recusa**; override manual `sudo OMNI_SKIP_SCHEMA_GUARD=1 omni-deploy …` só depois de conferir à mão |
| Banco ilegível | **recusa**; nada é trocado. Com a loja no login restrito, um `omni-deploy` antigo cai aqui: atualizar pelo passo 2 de `LOJA_LOGIN_RESTRITO.md` |

Convenções que tornam o rollback seguro:

1. **Expand → migrate → contract.** Migrations novas são aditivas. Drop/rename só numa migration
   própria, em release posterior, marcada com o arquivo vazio `prisma/migrations/<nome>/CONTRACT`.
2. **Migration antes do código.** Aplicar pelo fluxo de `MIGRATIONS.md` (snapshot Neon antes), depois publicar.
3. **Rollback nunca desfaz migration** e nunca restaura snapshot por causa de código: snapshot é só
   para desastre de dados, porque perde as vendas feitas depois dele.
4. **Uma versão de código por vez contra o banco.** Durante a convivência Vercel × self-host (§4), as duas
   plataformas rodam o **mesmo commit**.

Homologado no staging (Ohio, banco de teste) em 2026-12-18:
- release `ced2e7907df3` publicada com a trava em 13 s (45/45 aplicadas);
- rollback para pacote sem inventário recusado sem derrubar o serviço;
- rollback com override feito e volta com a trava ativa, 0 reinícios inesperados;
- recusas simuladas: migration futura, CONTRACT atravessada, pendente permitida, banco inacessível.

## 2. Publicação de produção (quando autorizada)

Pré-requisitos (Founder):
- servidor de produção;
- `/etc/omni-gestao/runtime.env` conforme `ENV_MANIFEST.md`, com credenciais de produção que **não**
  são legíveis da Vercel (sensitive) e têm de ser fornecidas;
- `OMNI_DEPLOY_ENV=production`, `OMNI_DEPLOYMENT_ID=omni-gestao-pro-selfhost-production`, `OMNI_PUBLIC_URL=https://app.omnigestaopro.tech`;
- chave SSH `~/.ssh/omni_production_ed25519`.

```bash
# 1. Pacote de produção (só de commit já na main; o workflow precisa estar na main para dispatch)
gh workflow run selfhost-linux-release.yml --ref main -f arch=x64 -f deploy_env=production
# 2. Conferência sem trocar nada
OMNI_PRODUCTION_SSH=ubuntu@<host> scripts/selfhost/publish-production.sh applied
# 3. Publicar (recusa se o artefato não for *-production, se o commit não estiver na origin/main,
#    ou sem a confirmação explícita do sha12)
OMNI_PRODUCTION_SSH=ubuntu@<host> OMNI_CONFIRM_PRODUCTION=<sha12> scripts/selfhost/publish-production.sh <run-id>
# 4. Rollback (mesma trava de schema; se o alvo não subir, restaura a atual)
OMNI_PRODUCTION_SSH=ubuntu@<host> scripts/selfhost/publish-production.sh rollback
```

Nginx: `nginx-omni-gestao.conf` (sintaxe validada no Nginx 1.24 do Ubuntu 24.04), com `no-store` nos
webhooks como no `vercel.json`. Monitor: `monitor/` (timer de 5 min, sem banco).

**Armadilha do Nginx (ocorreu no staging no GOAL 006).** Validar sintaxe só com `sudo nginx -t` na config
real. `nginx -t -c <arquivo mínimo>` sem `user www-data;` refaz o dono de `/var/lib/nginx/*` para `nobody`.
O worker deixa de gravar temporários e as respostas grandes saem truncadas: `ERR_HTTP2_PROTOCOL_ERROR`,
página sem CSS, e no E2E elementos "duplicados", porque as versões mobile e desktop aparecem juntas.

- **Correção:** `chown -R www-data:root /var/lib/nginx/{body,fastcgi,proxy,scgi,uwsgi}`.
- **Prevenção nos templates:** `proxy_max_temp_file_size 0` (streaming sem temporário). Provado: com o dono
  errado de propósito, o CSS de 499 KB chega inteiro.

## 3. Dimensionamento medido (GOAL 006, staging 2 vCPU / 4 GB)

- **Memória:** pico do processo 653 MB (RSS) e `MemoryPeak` 629 MB do serviço, a 100 conexões
  simultâneas mistas (SSR + GET + POST), 0 erros e 0 reinícios. **2 GB de RAM bastam**; 4 GB dá folga
  para o sistema, o Nginx e um build de emergência que nunca deve ocorrer no servidor.
- **CPU é o limite:** cerca de 50 req/s mistas saturam 2 vCPU. A latência sobe linearmente:
  p50 ~200 ms a 5 conexões, ~700 ms a 15, ~1,5 s a 30.
- **Escrita íntegra sob carga:** 687 POST = 687 produtos = 687 movimentos de estoque.
- Lightsail/t3 são *burstable*: carga sustentada acima do baseline consome créditos de CPU.
  Monitorar e, se a operação passar de ~15 conexões simultâneas constantes, escolher uma instância de CPU dedicada.

## 4. Corte para `app.omnigestaopro.tech` (ordem)

**Achado que muda a ordem (Desktop):** o app Desktop instalado (≤ 1.0.x) só aceita navegar em
`https://omni-gestao-pro.vercel.app` (`url-policy.ts` → `classifyNavigation`; o handler `will-redirect`
também é guardado). Um **redirect 301 da origem antiga para o domínio novo seria bloqueado** e aberto no
navegador externo: o caixa sairia do app. Por isso, a origem antiga **continua servindo o app** (Vercel
intocada) até os Desktops serem atualizados, e só então passa a redirecionar.

| Fase | O quê | Sessões / PWA / dados |
|---|---|---|
| F0 | Domínio `app.omnigestaopro.tech` no servidor self-host de produção, TLS, `runtime.env` de produção, mesmo commit que a Vercel. Smoke com usuário real fora do horário | Mesmo banco Neon de produção (sa-east-1). Mesmo `AUTH_SECRET` da Vercel |
| F1 | Desktop **1.1.0 já preparado (GOAL 007)**: `PRODUCTION_ORIGIN = https://app.omnigestaopro.tech`, com drenagem do legado (§7.3). No commit da janela: `HOST_CALLBACK_FINANCEIRO_PADRAO` e `WSDL_CANONICAL_SELFHOST_HOST` (não antes: quebrariam a Vercel). `scripts/smoke-production.mjs` já aceita `BASE_URL` | O Desktop novo abre o domínio novo: novo login. A mesma partição Electron guarda o localStorage das duas origens, e o 1.1.0 lê a antiga antes de trocar |
| F2 | Adicionar **sem remover** os antigos: endpoint Stripe novo (com segredo próprio) e redirect URI do Mercado Livre | Os dois endpoints coexistem |
| F3 | Janela sem venda: sincronizar vendas offline pendentes em cada caixa (PWA/Desktop), trocar o callback do Meta (único por App), divulgar o domínio novo | Sessões não atravessam origens: login novo uma vez. Instalação PWA nova no domínio novo |
| F4 | Convivência: Vercel (origem antiga) e self-host servem o mesmo commit e o mesmo banco. Publicar nos dois sempre juntos | Sem divergência de schema: a trava (§1) vale nos dois lados porque as migrations são as mesmas |
| F5 | Quando todos os Desktops estiverem na release nova: a origem antiga vira redirect 308 para o domínio novo (vercel.json ou projeto mínimo) | Links antigos (comprovantes, QR) continuam funcionando |
| F6 | Depois de estável: remover o endpoint Stripe antigo e a URI antiga do ML; reduzir a Vercel ao redirect | — |

Rollback de plataforma em F3–F4: devolver o callback do Meta e divulgar a origem antiga, que nunca saiu do ar. Não há DNS a reverter, porque a origem antiga é `*.vercel.app`.

---

# Parte II — preparação do corte definitivo (INFRA-OMNI-PRODUCTION-CUTOVER-007)

> Preparado em 2026-12-18/19. Nada foi ativado, contratado ou alterado em produção, AWS (plano), DNS,
> Vercel, Meta ou main. Evidência: `docs/ai-execution/_evidence/INFRA-OMNI-PRODUCTION-CUTOVER-007/`.

## 5. AWS: liberar São Paulo (decisão do Founder)

**Por que São Paulo está bloqueada.** A conta Pixel Perfect está na *nova experiência* AWS (plano
gratuito, projeto com uma região). O Brasil é mapeado para `us-east-2`. A SCP gerenciada `p-6xs4owhw`
(organização da AWS, `describe-policy` = AccessDenied para a conta) contém a instrução **`RegionFloor`**: nega
tudo fora de us-east-1, us-west-2 e a região do projeto.

**Como liberar (fonte: docs oficiais AWS, *Activate advanced features* e *SCPs and RCPs for projects*):**
ativar **Advanced Features** dá acesso a regiões adicionais. A política passa a ser editável e basta incluir
`sa-east-1` na instrução `RegionFloor`. Caminho: console → Billing → *Upgrade plan* (a documentação diverge
sobre exigir o upgrade antes; tratar como exigido).

| Fato | Consequência |
|---|---|
| A ativação **é irreversível** | Não há volta ao plano gratuito |
| **Remove os limites de gasto** do plano gratuito; a conta vira administradora de uma AWS Organization | Uso acima do crédito é **cobrado automaticamente** no cartão |
| **Créditos preservados**: “remaining Free Tier credits will automatically apply to future AWS bills until they expire” | US$ 110,88 hoje; o plano registra expiração em 2027-06-04 (a documentação cita 6 ou 12 meses, varia por texto) |
| Sem ativar: o plano gratuito **encerra** aos 6 meses ou quando os créditos acabam | Conta suspensa e dados retidos 90 dias. O plano não pode ser prorrogado |

**Preço Lightsail São Paulo (Pricing API, 2026-12-18): igual a Ohio.**

| Bundle | US$/h | ≈ US$/mês |
|---|---|---|
| 1 GB | 0,0094 | 7 |
| **2 GB (2 vCPU, 60 GB SSD)** | **0,01612** | **12** |
| 4 GB | 0,03225 | 24 |
| 8 GB | 0,05913 | 44 |

A página de preços informa que os bundles de São Paulo incluem **metade** da franquia de transferência.
EC2 t3.small em SP: US$ 0,0336/h.

**Riscos de cobrança após ativar:**
1. Consumo hoje ≈ US$ 44,4/mês (QA EC2 15,18 + EBS 1,60 + IPv4 3,65 + staging Lightsail 24). Com a
   produção 2 GB, ≈ US$ 56/mês: os créditos acabam em ~2 meses e a cobrança passa ao cartão.
2. Transferência acima da franquia (reduzida em SP) é cobrada por GB.
3. Snapshots e IPs estáticos sem instância anexada são cobrados.
4. Mitigação **antes** de ativar: AWS Budgets com alerta em US$ 1 e em 80% do crédito. Consolidar QA +
   staging (§8) para o consumo voltar a ≈ US$ 36/mês.

## 6. Produção em Lightsail 2 GB (validação real)

Medido no staging com **limite de 2 GB imposto ao serviço** (`MemoryMax=1700M`, `MemoryHigh=1500M` no
systemd; drop-in removido depois). Release `ced2e7907df3`, 30 s por nível, carga mista (SSR + GET + POST),
**0 erros e 0 reinícios em todos os níveis**:

| Conexões | SSR p50 | API p50 | POST p50 | RSS pico | CPU |
|---|---|---|---|---|---|
| 5 | 241 ms | 287 ms | 356 ms | 453 MB | 79% |
| 15 | 698 ms | — | — | 482 MB | — |
| 30 | 1,5 s | — | — | 445 MB | — |
| 60 | 2,3 s | — | — | 527 MB | — |
| 100 | 4,0 s | 5,4 s | 5,9 s | 577 MB | 82% |

`MemoryPeak` do serviço: 546 MB. **Memória sobra em 2 GB; CPU é o limite**, igual ao 4 GB (mesmos 2 vCPU).

**Créditos de burst** (Lightsail `BurstCapacityPercentage`): os testes de carga drenaram o staging a
~22%, com recuperação de ~4 pontos/hora. Operação real de 1–3 lojas fica muito abaixo de 5 conexões
contínuas, mas:
- **nunca** rodar teste de carga na produção;
- criar alarme de métrica do Lightsail em `BurstCapacityPercentage` < 20%;
- se a operação passar de ~15 conexões simultâneas constantes, migrar para um bundle maior. Snapshot →
  instância maior é suportado; para menor, não.

**Plano de produção:** Lightsail `sa-east-1`, bundle 2 GB (US$ 12), Ubuntu 24.04, IP estático
(gratuito quando anexado). Portas 80/443 abertas; 22 só para o IP do Founder. Provisionamento idêntico ao
staging (`README.md`, `bootstrap`, `omni-deploy`, monitor). Banco: Neon produção `sa-east-1`, a mesma região,
o que reduz a latência em relação à Vercel `gru1`.

## 7. Corte definitivo

### 7.1 Credenciais (sem expor segredo)

`scripts/selfhost/transfer-runtime-env.sh` (homologado no staging: recusa local, recusa do preflight
sem tocar no arquivo atual, validação OK; nenhum candidato fica no servidor):

```bash
# 1. Founder: pull fresco da Vercel (o arquivo local de 2026-07 está velho: faltam R2, Gestor Money, flags)
vercel env pull --environment=production C:/Projetos/secrets/vercel-production-pull.env
# 2. Validar (só nomes; nada é trocado)
OMNI_TARGET_SSH=ubuntu@<host-prod> OMNI_SSH_KEY=~/.ssh/omni_production_ed25519 \
  scripts/selfhost/transfer-runtime-env.sh production C:/Projetos/secrets/vercel-production-pull.env
# 3. Aplicar (backup 0640, restart, restaura sozinho se não subir)
…mesmo comando… --apply
# 4. Conferir o serviço e apagar o backup `runtime.env.bak-*` (contém os mesmos segredos)
```

Regras: `VERCEL*`/`TURBO_*`/`NX_*`/`MIGRATION_AUTHORITY_ENABLED` são descartadas. `OMNI_*`, `NEXTAUTH_URL`,
`AUTH_URL`, `NEXT_PUBLIC_APP_URL` e `AUTH_TRUST_HOST` são do servidor (provisionados no bootstrap). Variáveis
**sensitive** da Vercel vêm vazias no pull: o script lista as vazias, e o Founder as preenche no arquivo
local antes do envio.

**Obrigatórias no `runtime.env` de produção, além do pull:**
- `SALE_SERVER_NUMBERING_ENABLED=true`. O preflight recusa sem ela: a produção numera 100% das vendas no
  servidor (writer v2, conferido read-only em 2026-12-18).
- `OMNI_MIGRATIONS_ALLOWED_PENDING=20261116090000_identificadores_etiquetas_p03`. É a única pendente em
  produção (44/45 aplicadas, 0 falhas).
- `VESTUARIO_P03_ENABLED` **ausente**. O preflight recusa P03 ligado com a migration tolerada como
  pendente. Todas as 13 entradas P03 (12 server actions + 1 rota) passam por `identificationEnabled`,
  então o código roda sem as tabelas P03.

### 7.2 Webhooks e integrações (estado real de produção)

| Integração | Em produção? | Ação no corte |
|---|---|---|
| WhatsApp / Meta | **sim** | Meta App → WhatsApp → Configuration → Callback URL `https://app.omnigestaopro.tech/api/webhooks/whatsapp`, **mesmo** verify token. A troca é atômica (um callback por App). Antes, `curl` do handshake GET no host novo com o token |
| Gestor Money (coexistência) | sim, desligado | Commit da janela: `HOST_CALLBACK_FINANCEIRO_PADRAO = "app.omnigestaopro.tech"` |
| Stripe | **não** (nenhuma `STRIPE_*` na Vercel) | Nenhuma. Quando ativar, registrar o endpoint já no domínio novo |
| Mercado Livre | **não** (só QA) | Nenhuma na produção. A URI de QA continua no host de QA |
| Fiscal WSDL | dormente | Commit da janela: `WSDL_CANONICAL_SELFHOST_HOST` |

### 7.3 Vendas offline

- **Desktop 1.1.0:** ao abrir, sonda em janela oculta o localStorage da origem antiga
  (`assistec-pro-ops-v1[-<loja>]`, `sales[].syncPending`; quarentenas ignoradas; valor corrompido conta
  como pendente). Havendo pendente, **abre a origem antiga** (modo `drain-legacy` no log) para sincronizar.
  Só troca de origem quando zera. Instala por cima do 1.0.x, com o mesmo appId e a mesma partição
  `persist:omnigestao-production`.
- **PWA / navegador:** na origem antiga, antes do corte, cada caixa precisa estar online e sem pendência
  (indicador de sincronização do PDV). Conferência no console da origem antiga (só leitura):
  `Object.keys(localStorage).filter(k=>k.startsWith('assistec-pro-ops-v1')&&!k.includes(':quarentena')).reduce((n,k)=>{try{return n+(JSON.parse(localStorage[k]).sales||[]).filter(s=>s.syncPending===true).length}catch{return n+1}},0)` → precisa ser `0`.
- **Servidor:** a origem antiga continua no ar (Vercel intocada) e no mesmo banco. Venda sincronizada
  tarde **não se perde**: o writer v2 é idempotente por `clientSaleId`.

### 7.4 Sequência da janela (fora do horário de loja)

1. Pré: release de produção do **mesmo commit** da Vercel no servidor (`publish-production.sh`); runtime
   via §7.1; Desktop 1.1.0 publicado; TLS ativo no host novo; Budgets ativos.
2. Smoke: `BASE_URL=https://app.omnigestaopro.tech node scripts/smoke-production.mjs`, mais login real,
   uma venda de R$ 0,01 estornada e `/api/version` com o sha esperado.
3. Meta callback → host novo (§7.2). Mensagem de teste chega no HUB.
4. Divulgar o domínio novo; instalar o Desktop 1.1.0 nos caixas (o 1.1.0 drena o legado sozinho).
5. Convivência (F4) até todos os Desktops estarem no 1.1.0; só então F5 (origem antiga vira redirect).

### 7.5 Rollback

| Momento | Ação | Perda |
|---|---|---|
| Código ruim no self-host | `publish-production.sh rollback` (trava de schema) | nenhuma |
| Self-host inteiro fora (F3–F4) | Devolver o callback Meta para a Vercel; usuários voltam à origem antiga (nunca saiu do ar, mesmo banco) | nenhuma: mesmo banco |
| Desktop 1.1.0 sem servidor novo | Reinstalar o instalador 1.0.x em uso (guardar o Setup atual antes de distribuir o 1.1.0; o GitHub só tem rascunhos até 1.0.3) **ou** apontar o DNS `app.omnigestaopro.tech` para a Vercel. A segunda opção exige o domínio pré-verificado no projeto Vercel: autorização à parte | nenhuma |
| Dados | Nunca restaurar snapshot por problema de código (§1.3) | — |

## 8. Consolidação Marketplace QA + staging (plano; não executado)

Hoje: QA em EC2 t3.small (`omni-marketplace-qa.duckdns.org`, ≈ US$ 20,4/mês com EBS e IPv4) e staging
em Lightsail 4 GB Ohio (US$ 24).

**Recomendado:** levar o QA para **dentro do Lightsail de staging existente** (4 GB, sem servidor novo).
- segunda unit systemd (`omni-marketplace-qa`, porta 3001, usuário próprio, `runtime.env` próprio com o
  banco/papel Neon QA e as flags ML);
- segundo `server` no Nginx com certificado próprio (certbot `--nginx`; `certonly` não roda deploy hooks);
- trocar o IP no DuckDNS (DNS de QA, não de produção);
- conferir o callback ML do DevCenter (mesmo host, sem mudança).

Memória: 2 × ~550 MB de pico cabe em 4 GB.
**Pré-requisito de código:** parametrizar `omni-deploy`/`deploy-release.sh` por instância
(`/srv/<instancia>`, unit, porta).

**Ordem segura:**
1. Snapshot do EBS do QA.
2. Subir o QA no Lightsail em paralelo.
3. Validar OAuth/import no host novo.
4. Trocar o DuckDNS.
5. 7 dias de observação.
6. **Parar** (não excluir) a EC2.
7. Só depois liberar a EIP e excluir.

**Economia:** ≈ US$ 20/mês. Total AWS com produção ≈ US$ 36/mês.
Reduzir o staging para 2 GB exigiria **outra instância** (Lightsail não reduz bundle) e deixaria pouca folga
para dois apps: não recomendado agora.
