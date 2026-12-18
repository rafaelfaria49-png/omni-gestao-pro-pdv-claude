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
| Banco ilegível | **recusa**; nada é trocado |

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
| F1 | Commit revisado: `PRODUCTION_ORIGIN` (Desktop), `HOST_CALLBACK_FINANCEIRO_PADRAO`, `WSDL_CANONICAL_SELFHOST_HOST`, `scripts/smoke-production.mjs`. Release nova do Desktop | O Desktop novo abre o domínio novo: novo login e novo armazenamento local do Electron |
| F2 | Adicionar **sem remover** os antigos: endpoint Stripe novo (com segredo próprio) e redirect URI do Mercado Livre | Os dois endpoints coexistem |
| F3 | Janela sem venda: sincronizar vendas offline pendentes em cada caixa (PWA/Desktop), trocar o callback do Meta (único por App), divulgar o domínio novo | Sessões não atravessam origens: login novo uma vez. Instalação PWA nova no domínio novo |
| F4 | Convivência: Vercel (origem antiga) e self-host servem o mesmo commit e o mesmo banco. Publicar nos dois sempre juntos | Sem divergência de schema: a trava (§1) vale nos dois lados porque as migrations são as mesmas |
| F5 | Quando todos os Desktops estiverem na release nova: a origem antiga vira redirect 308 para o domínio novo (vercel.json ou projeto mínimo) | Links antigos (comprovantes, QR) continuam funcionando |
| F6 | Depois de estável: remover o endpoint Stripe antigo e a URI antiga do ML; reduzir a Vercel ao redirect | — |

Rollback de plataforma em F3–F4: devolver o callback do Meta e divulgar a origem antiga, que nunca saiu do ar. Não há DNS a reverter, porque a origem antiga é `*.vercel.app`.
