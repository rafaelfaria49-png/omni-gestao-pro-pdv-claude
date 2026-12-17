# Plano exato: staging self-host na AWS

> INFRA-OMNI-LINUX-RELEASE-004. **Plano, não execução.** Cada passo marcado com 🔒 exige
> autorização específica do Founder: criação de recurso AWS, push, disparo de workflow ou DNS.
> Sem Docker, sem Coolify.

## 0. Decisões pendentes (Founder)

| Decisão | Recomendação | Motivo |
|---|---|---|
| Arquitetura | **arm64 (Graviton, t4g.small 2 GB)** | Mais barata por vCPU. Runner `ubuntu-24.04-arm` é grátis em repo público. Se preferir x64: t3.small |
| Região | **sa-east-1** | Mesma região do Neon (o perfil preview `c-2.sa-east-1` está atestado) |
| SO | Ubuntu Server 24.04 LTS | OpenSSL 3 = engine Prisma `linux(-arm64)-openssl-3.0.x` gerada pelo runner 24.04 |
| Banco staging | Endpoint Neon **preview já atestado** em `lib/db/datasource-policy.mjs` | Um endpoint novo exige um perfil novo em código, por commit revisado. Nunca usar produção |
| Domínio staging | subdomínio próprio, ou `sslip.io`/DuckDNS como já usado no Marketplace QA | HTTPS válido é obrigatório: o preflight recusa `OMNI_PUBLIC_URL` http fora do loopback |

> Custo: t4g.small sa-east-1 ≈ US$ 0,02/h. Tem cobrança — 🔒 decisão financeira do Founder.
> Free tier AWS só cobre t2/t3.micro (1 GB), insuficiente para `node server.js` com 1,5 GB de heap.

## 1. 🔒 Push da branch e build Linux (GitHub Actions)

```powershell
git push -u origin infra/omni-self-hosting-003
```
```powershell
gh workflow run selfhost-linux-release.yml --ref infra/omni-self-hosting-003 -f arch=arm64 -f deploy_env=preview
```
Saída: artefato `omni-selfhost-<sha12>-linux-arm64-preview`, com `.tar.gz`, `.sha256` e
`RELEASE.json`, retido 3 dias. O workflow já roda os testes de contrato, o gate do bundle público,
a varredura de segredos, a checagem da engine Linux e o smoke de inicialização sem Vercel.

> Repositório público ⇒ minutos de Actions e armazenamento de artefato sem custo em runners padrão.
> A cota/billing da conta não pôde ser lida (o token `gh` não tem o escopo `user`). Por isso **não
> disparei nada**.

## 2. 🔒 Host

1. Criar EC2 t4g.small (Ubuntu 24.04, 20 GB gp3), com Security Group 22 (só o IP do operador), 80 e 443.
2. Instalar a base:
   ```
   apt install nginx certbot python3-certbot-nginx
   ```
   e Node 24 (NodeSource, ou tarball oficial em `/opt/node24`).
3. `useradd --system --home /srv/omni-gestao omni`, depois
   `mkdir -p /srv/omni-gestao/releases /etc/omni-gestao`.

## 3. Publicar a release

1. Baixar o artefato (`gh run download`) **na estação** e conferir com `sha256sum -c`.
2. Copiar para o host com `scp`, e extrair em `/srv/omni-gestao/releases/<sha12>`.
3. `/etc/omni-gestao/runtime.env` (0600 root:omni), com nomes conforme `ENV_MANIFEST.md`:
   - `OMNI_DEPLOY_ENV=preview`
   - `OMNI_DEPLOYMENT_ID=omni-gestao-pro-selfhost-staging` (**nunca** o canônico)
   - `OMNI_GIT_COMMIT_SHA=<sha40>`
   - `OMNI_PUBLIC_URL` e `NEXTAUTH_URL` = `https://<staging-host>`
   - `AUTH_SECRET` **novo** (não o da produção)
   - `DATABASE_URL`/`DIRECT_URL` = par preview atestado (porta 5432, `sslmode=require`)
   - `HOSTNAME=127.0.0.1`, `PORT=3000`, `TZ=UTC`, `AUTH_TRUST_HOST=true`
   - **Nenhum** segredo produtivo: sem Stripe live, sem token Meta, sem certificado fiscal
4. `ln -sfn releases/<sha12> /srv/omni-gestao/current`
5. Instalar `omni-gestao.service` e `nginx-omni-gestao.conf` (`docs/deploy/selfhost/`), rodar
   `certbot --nginx -d <staging-host>`, depois `systemctl enable --now omni-gestao`.
6. Conferir `journalctl -u omni-gestao`: deve conter `SELFHOST_PREFLIGHT_OK datasource=nonproduction`.

## 4. Homologação

Dentro de `/srv/omni-gestao/current`, com o env do serviço:
```
sudo -u omni env $(sudo cat /etc/omni-gestao/runtime.env | xargs) node scripts/selfhost/homologate-staging.mjs --public
```
O script recusa contexto que não seja staging. Ele faz uma transação READ ONLY de metadados e os
probes HTTP local e público. Esperado: `HOMOLOGATION_OK`.

Depois, roteiro manual com usuário de teste do banco preview:
- login
- PDV: venda sintética na loja de teste
- Caixa
- OS
- Financeiro: listagens
- PWA: instalar e testar offline → online
- impressão pelo navegador

Fiscal, WhatsApp, Stripe e ML ficam **fora** do staging: sem credenciais, e eles falham fechado.

## 5. Critério de saída do staging → produção

- `HOMOLOGATION_OK` e o roteiro manual aprovados.
- Latência medida (p95) comparável ao gru1 da Vercel.
- `MIGRATIONS.md` resolvido: reconciliação do histórico desbloqueada.
- Domínio canônico decidido e `DOMAIN_CHANGE.md` executado até o passo 3.
- Release `deploy_env=production` construída do **mesmo SHA** homologado.

## 6. Rollback / desmontagem

- Release: trocar o symlink `current` para a anterior e reiniciar.
- Staging inteiro: parar a instância. 🔒 Terminar a instância elimina o custo.
