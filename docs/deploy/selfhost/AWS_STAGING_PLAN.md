# Plano exato: staging self-host na AWS

> **EXECUTADO em 2026-12-18 (GOAL INFRA-OMNI-AWS-STAGING-005), com desvios:**
> - Região **us-east-2 (Ohio)**: a conta Pixel Perfect (plano gratuito) bloqueia sa-east-1 por SCP.
> - Banco: um projeto Neon de teste em Ohio.
> - Instância: Lightsail `medium_3_0` (4 GB).
>
> Estado real, medições e plano definitivo:
> `docs/ai-execution/_evidence/INFRA-OMNI-AWS-STAGING-005/README.md`.
> O texto abaixo é o plano original.

> INFRA-OMNI-LINUX-RELEASE-004. **Plano, não execução.** Cada passo marcado com 🔒 exige
> autorização específica do Founder: criação de recurso AWS, push, disparo de workflow ou DNS.
> Sem Docker, sem Coolify.

## 0. Decisões pendentes (Founder): atualizado em 2026-12-18 com preços reais

Preços e evidência estão em `docs/ai-execution/_evidence/INFRA-OMNI-LINUX-RELEASE-004/README.md` §H.

| Decisão | Recomendação | Motivo |
|---|---|---|
| Host staging | **Lightsail São Paulo 2 GB x86 (≈ US$ 12/mês, IPv4 + 60 GB + tráfego incluídos)** | Mais barato que qualquer EC2 de 2 GB em SP (t3a.small ≈ US$ 30 com disco e IPv4). Usa o **pacote x64 já gerado**, sem build ARM |
| Host produção (depois) | Lightsail SP 4 GB (≈ US$ 24) ou EC2 t3a.medium (≈ US$ 52) | 4 GB dá folga para o heap de 1,5 GB e picos. EC2 traz Security Group, EBS snapshots e Savings Plans |
| Arquitetura | **x64** | Lightsail é só x86. ARM (t4g) só se a escolha final for EC2 Graviton |
| Região | **sa-east-1** | Mesma região do Neon. O servidor do Marketplace QA (Ohio) está descartado (§H.4) |
| SO | Ubuntu 24.04 LTS | OpenSSL 3, compatível com a engine `debian-openssl-3.0.x` do pacote |
| Banco staging | Par Neon **preview já atestado** em `lib/db/datasource-policy.mjs` (de preferência um `c-2.sa-east-1`) | Endpoint novo exige perfil novo em código. Nunca usar produção |
| Domínio | `staging.omnigestaopro.tech` (e depois `app.omnigestaopro.tech`) | Domínio próprio (Hostinger, DNS na Cloudflare), hosts livres, sem CAA |
| Créditos | conferir em Billing → Credits → *Applicable products* | Elegibilidade não verificável sem acesso ao Billing |

## 1. Pacote Linux (já existe; regenerar se expirado)

O pacote x64 é gerado por **push** em `infra/omni-self-hosting-003` (o dispatch só funciona depois
de o workflow existir na `main`). Run `50196770263` → artefato
`omni-selfhost-524481e9e8d7-linux-x64-preview`, SHA-256 `232179b0…11ae8a3`, que **expira em
2026-12-21**.

Para regenerar: um novo push na branch, ou "Re-run" do run no GitHub, que é gratuito em repositório
público.

## 2. 🔒 Host

1. Criar a instância (recomendado: Lightsail SP 2 GB, Ubuntu 24.04, IP estático gratuito anexado), com firewall 22 (só o IP do operador), 80 e 443. Alternativa: EC2 t3a.small com 30 GB gp3, em modo *standard* de CPU.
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
