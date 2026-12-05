# Mercado Livre · Infraestrutura de homologação M01

`GOAL=MARKETPLACE-MELI-M01-CLOSURE-M02-FOUNDATION-002` · Frente A · levantamento de 03/12/2026

O requisito da PR #415 continua valendo sem flexibilização: o processo `scripts/marketplace/serve-meli-qa.mjs`
precisa ser o **primeiro terminador TLS** (ou receber TCP sem inspeção HTTP), com sessão, HUB e callback na mesma
origem HTTPS e DNS estável. O Preview da Vercel continua permitido apenas para testes com provedor simulado.

## Conclusão

Nenhuma infraestrutura **já existente** atende hoje ao requisito com custo zero e sem novas autorizações. Há um caminho
de custo zero viável, que depende de ações do proprietário (rede doméstica e DNS). Nada foi exposto, nenhuma porta foi
aberta e nenhum túnel foi criado.

| Opção | Custo | Atende ao requisito? | Situação |
|---|---|---|---|
| Preview Vercel | R$ 0 | **Não**: a Vercel termina o TLS e registra query (`code`, `state`) nos metadados de requisição (prova da #404). | Só testes simulados. |
| Cloudflare Tunnel (conta existente) | R$ 0 | **Não**: a borda da Cloudflare termina o TLS e vê a URL completa. Hostname estável exige zona DNS na Cloudflare; hoje **nenhum domínio do proprietário está na Cloudflare** (DNS de `rafacellassistec.com.br` na HostGator). Quick Tunnel tem hostname temporário. TCP sem inspeção na borda (Spectrum) é pago. | Descartada. |
| Mover o DNS de `rafacellassistec.com.br` para a Cloudflare | R$ 0 | Não resolve o ponto acima e arrisca a loja Tray e o e-mail do apex. | Não recomendada. |
| Máquina Windows do Founder como host | R$ 0 | **Sim, se houver IPv4 público alcançável**: o Node termina TLS; roteador e provedor só encaminham TCP. | Bloqueada pela rede (abaixo). |
| VM em nuvem | créditos AWS | Sim | **Escolhida**: EC2 `omni-marketplace-qa` (seção abaixo). |

### Rede da máquina do Founder (medição local, sem abrir portas)

- Dois NATs em sequência: `192.168.0.1` → `192.168.2.1`.
- Os saltos seguintes estão na faixa não pública `198.18.0.0/15`.
- Só há IPv6 ULA (`fd00::/8`), sem IPv6 global.

Receber conexões externas exige liberar a porta 443 nos dois roteadores **e** que o roteador de borda tenha IPv4
público. Se o provedor usar CGNAT, a entrada é impossível sem mudança contratual. Confirmação pelo proprietário: comparar
o IP WAN mostrado no roteador `192.168.2.1` com o IP público visto de fora. Se forem iguais, a opção é viável.

### Riscos da opção Windows, se o proprietário autorizar

- **Exposição da estação de trabalho**: executar com um usuário Windows dedicado, sem acesso a `C:\Projetos\secrets`, ao
  repositório principal ou a sessões de navegador; apenas o build de QA e o certificado.
- **Disponibilidade**: só existe com a máquina ligada; homologação deve ser em janela marcada.
- **Logs**: o ingresso grava apenas método, rota conhecida, status e ID; o roteador não inspeciona HTTP. Conferir que
  antivírus/firewall do Windows não faz inspeção TLS (alguns produtos fazem).
- **Certificado**: Let's Encrypt com validação DNS-01 por registro TXT manual na HostGator (sem expor a porta 80).
  Renovação manual a cada 90 dias.
- **Encerramento**: remover o encaminhamento de porta e o registro DNS ao fim da janela.

## Host QA real · AWS EC2 (GOAL MARKETPLACE-MELI-AWS-QA-FULL-SETUP-004, 05/12/2026)

Substitui a recomendação Oracle Always Free (nunca criada). A instância foi criada pelo Founder; esta GOAL configurou só
o sistema operacional e o runtime. Kit versionado em `scripts/marketplace/qa-host/`.

| Item | Valor |
|---|---|
| Instância | `omni-marketplace-qa` · `t3.small` (2 vCPU, créditos Standard, 2 GB) · `us-east-2` |
| Disco / SO | gp3 20 GiB criptografado · Ubuntu 24.04.5 LTS x86-64 (sem `do-release-upgrade`, sem Ubuntu Pro) |
| Rede | IPv4 público dinâmico `18.221.181.137` (NAT 1:1 para o privado `172.31.5.132`) · Security Group dedicado |
| SSH | só chave (`ubuntu`); `PermitRootLogin no`, senha e keyboard-interactive desligados (`/etc/ssh/sshd_config.d/90-omni-qa.conf`). Fingerprint ED25519 conferido com o registrado pelo Founder (fora do repositório) |
| Pacotes | atualizações aplicadas; `unattended-upgrades` ativo; swap 2 GiB (`/swapfile`, 0600, fstab, `swappiness=10`) |
| Node | 24.x (NodeSource, repositório apt assinado), mesmo major do `engines` e do CI |
| Usuário de serviço | `omni-qa` (sistema, sem shell, sem sudo). Release `root:omni-qa` 0750, somente leitura para o serviço |
| Runtime | `omni-meli-qa.service`: `serve-meli-qa.mjs` termina TLS em `172.31.5.132:443`; Next.js só em `127.0.0.1:3120`. `CAP_NET_BIND_SERVICE` como única capability, `ProtectSystem=strict`, `MemoryMax=1400M`, `Restart=on-failure`. `systemd-analyze security` = 3.0 OK |
| Logs | journald (`SystemMaxUse=200M`, 14 dias). O ingresso grava só `{requestId, method, route, status}`; a saída do Next é descartada pelo supervisor |
| Segredos | `/etc/omni-meli-qa/qa.env` 0600 `root:root` (lido pelo systemd); `owner.url` 0600 `root:root` (só manutenção manual, o serviço nunca o lê); `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` própria do host (a do build fica no artefato público); TLS 0640 `root:omni-qa`. Gerados no host e nunca impressos |
| Banco QA | PostgreSQL 16 do próprio host, **só loopback** (`omni_meli_qa`), dados 100% sintéticos, papel `meli_qa_app` com a matriz de `qa-datasource.mjs`. O Datasource Guard aceita loopback no perfil Preview sem catalogar endpoint novo |

### Artefato e implantação (sem build no host de 2 GB)

1. O job `marketplace-meli` do CI (Ubuntu 24.04, Node 24) faz checkout do **head** da PR, roda typecheck, lint, unit,
   build e E2E e então (só em runs do próprio repositório, nunca de forks) empacota `.next` + `generated/prisma` no
   artefato `meli-qa-runtime-linux-x64` (com `head` e **tree**) e assina a proveniência (`attest-build-provenance`).
2. Na máquina do operador: `gh run download <run> -n meli-qa-runtime-linux-x64` e `gh attestation verify` (comando no
   cabeçalho de `deploy-release.sh`, com `--signer-workflow`, conferindo que a atestação pertence ao `<run-id>`); depois `scp` para `~/stage/art`.
3. No host: `scripts/marketplace/qa-host/deploy-release.sh <sha-completo> <run-id> ~/stage/art`. Confere pela API pública
   que o run é do workflow oficial, deste repositório, concluído com sucesso para o SHA; o SHA-256; que o tarball só tem
   `.next/` e `generated/prisma/` (sem links nem `..`); que head e tree do artefato são os do checkout. Roda
   `npm ci --ignore-scripts` (só instalação), extrai apenas os dois diretórios, limpa o cache do Next, recusa
   sobrescrever uma release existente e troca o link `/srv/omni-meli-qa/current` de forma atômica.
4. `sudo systemctl restart omni-meli-qa` e aguardar `MARKETPLACE_QA_HTTPS_LISTENING` no journal. Se a atestação do
   datasource falhar, o serviço registra só `MARKETPLACE_QA_START_BLOCKED`.

### Banco QA do host (ensaio do Neon QA)

`scripts/marketplace/qa-host/provision-db.mjs` (loopback apenas; rodar de um clone completo com `origin/main`, URLs lidas de arquivo 0600) cria o schema da `main`, registra as 43 migrations da
base com `migrate resolve --applied`, aplica a M02 pelo **executor oficial `prisma migrate deploy`**, exige
`migrate diff --exit-code` = 0, cria `meli_qa_app` e semeia 2 lojas, 2 usuários, 5 produtos e 2 variantes sintéticos.
Execução de 05/12/2026: `BASELINE_OK (43 registradas; pendente só a M02)` → `MIGRATE_DEPLOY_OK` → `DRIFT_ZERO` →
`ROLE_MATRIX_OK` → `SYNTHETIC_SEED_OK`. Um branch Neon schema-only também chega **sem** linhas em
`_prisma_migrations`: o mesmo registro `migrate resolve --applied` das 43 anteriores é necessário antes do deploy.

### HTTPS e hostname estável — pendentes de autorização

| Passo | Situação |
|---|---|
| Elastic IP | **Recomendado, não criado.** Sem custo adicional com a instância ligada (o IPv4 público já é cobrado a US$ 0,005/h); com a instância parada custa US$ 0,005/h (~US$ 3,65/mês). Ao associar, o IP muda: atualizar `MELI_QA_ORIGIN` e emitir o certificado depois. |
| Hostname | `meli-qa.<ip-com-traços>.sslip.io` (hoje `meli-qa.18-221-181-137.sslip.io` → `18.221.181.137`). **Risco:** `sslip.io` não está na Public Suffix List; todos os nomes dividem o limite do Let's Encrypt (50 certificados por domínio registrado a cada 7 dias) e a emissão pode ser recusada. Fallback: subdomínio DuckDNS (`duckdns.org` está na PSL; exige conta do Founder). Nomes `*.compute.amazonaws.com` não servem. |
| Certificado | Hoje há um **autoassinado provisório** (7 dias) só para o smoke interno. Emissão: liberar TCP 80 no SG e rodar `sudo certbot certonly --standalone -d <host>` (o hook já instalado em `renewal-hooks/deploy/` roda sozinho); conferir com `openssl x509 -enddate`. |
| Renovação | `certbot.timer` (2×/dia) + hook de deploy instalado (copia o par para `/etc/omni-meli-qa/tls` e reinicia o serviço). Renovação automática exige TCP 80 aberto (nada escuta na 80 fora dos segundos da renovação). Sem 80 permanente: abrir a 80 a cada ~60 dias e rodar `sudo certbot renew`. |
| Porta 443 | Só depois do certificado válido e de autorização: regra TCP 443 `0.0.0.0/0` no SG. O processo já escuta no IP privado; nada muda no host. |
| Cache | ISR/escritas do Next em `.next/server` falham em silêncio (release somente leitura); o HUB Marketplace é dinâmico e não depende disso. |
| Proibido | Proxy/CDN/balanceador na frente (registrariam a query do callback), DNS da HostGator, portas 3120/5432 públicas. |

### Custos (estimativa us-east-2 on-demand, conferir no Billing)

| Item | 24×7 (730 h) |
|---|---|
| `t3.small` Linux (~US$ 0,0208/h) | ~US$ 15,18 |
| IPv4 público (US$ 0,005/h) | ~US$ 3,65 |
| gp3 20 GiB (~US$ 0,08/GB-mês) | ~US$ 1,60 |
| Tráfego de saída (homologação, < 1 GB) | ~US$ 0 |
| **Total** | **~US$ 20,4/mês** em créditos. Parada: ~US$ 1,60 (+ US$ 3,65 se houver Elastic IP) |

Créditos Standard do `t3`: acima da linha de base a CPU é limitada, sem cobrança extra. Alertas: AWS Budgets com
orçamento mensal de US$ 25 (avisos em 50/80/100%) e alertas de Free Tier no Billing — ação do Founder.

### Parar, retomar e encerrar

- **Parar** (fora das janelas): console EC2 → Stop. Sem Elastic IP o IP público muda na retomada.
- **Retomar**: iniciar a instância; `omni-meli-qa` e `postgresql` sobem sozinhos. Se o IP mudou, atualizar
  `MELI_QA_ORIGIN`, certificado e Redirect URI no DevCenter.
- **Encerrar o QA**: desconectar o app no DevCenter, `sudo systemctl disable --now omni-meli-qa`, terminar a instância
  (o disco é apagado junto), liberar o Elastic IP e remover as regras 80/443 do SG.

## Procedimento · papel restrito no Neon QA

O cluster de produção não recebe nenhum papel novo. O QA usa um **branch schema-only** (recurso beta do Neon, disponível
no plano Free): um branch raiz com compute próprio, cópia apenas da estrutura e **nenhum dado**. Um papel criado por SQL
nesse branch não existe no branch de produção, logo não consegue conectar nele.
[Schema-only branches](https://neon.com/docs/guides/branching-schema-only)

1. Neon Console → projeto do OmniGestão → **Branches** → **New branch**. Parent: branch de produção. Nome:
   `qa-marketplace-meli`. Marcar **Schema only**. Desmarcar a expiração automática apenas durante a janela de
   homologação. Plano Free: no máximo 3 branches raiz por projeto, 1 GB no total.
2. No SQL Editor **com o branch `qa-marketplace-meli` selecionado**, confirmar o alvo antes de qualquer comando:

   ```sql
   SELECT current_database(), inet_server_addr(), (SELECT count(*) FROM stores) AS lojas;  -- lojas deve ser 0
   ```

3. Criar o papel por SQL (Console/API concedem `neon_superuser` automaticamente; SQL não) e a senha no cofre:

   ```sql
   CREATE ROLE meli_qa_app LOGIN PASSWORD '<gerada no cofre>' NOINHERIT;
   GRANT CONNECT ON DATABASE <banco do branch> TO meli_qa_app;
   GRANT USAGE ON SCHEMA public TO meli_qa_app;
   GRANT SELECT ON admin_users, admin_user_stores, stores, marketplace_sync_logs, marketplace_product_links,
     estoque_produtos, vestuario_produtos_grade, vestuario_variantes, vestuario_cores, vestuario_grade_tamanhos TO meli_qa_app;
   GRANT SELECT, INSERT, UPDATE, DELETE ON admin_sessions TO meli_qa_app;
   GRANT SELECT, INSERT, UPDATE ON marketplace_connections TO meli_qa_app;
   GRANT SELECT, INSERT ON logs_auditoria TO meli_qa_app;
   GRANT UPDATE ("updatedAt") ON stores TO meli_qa_app;             -- só para o FOR KEY SHARE da M01
   -- M02 (após aplicar a migration 20261203100000 no branch):
   GRANT SELECT, INSERT, UPDATE ON marketplace_imports, marketplace_external_listings TO meli_qa_app;
   GRANT SELECT, INSERT, DELETE ON marketplace_listing_links TO meli_qa_app;
   ```

4. Atestar com `scripts/marketplace/qa-datasource.mjs`. Na branch de integração M01 + M02 a matriz já inclui as três
   tabelas M02 e as quatro de vestuário, e a atestação nega `DELETE` em importações e anúncios importados, `UPDATE` em
   vínculos e qualquer escrita em `estoque_produtos` e `vestuario_variantes`.
5. Catalogar o endpoint novo em `lib/db/datasource-policy.mjs` (perfil `preview`, endpoint, região, banco e
   `meli_qa_app`) em PR própria. Sem esse perfil, o Datasource Guard recusa a conexão.
6. Dados: somente lojas, usuários e produtos sintéticos criados no branch. Nunca restaurar o branch a partir da
   produção (o restore copia dados).

## Configuração final do DevCenter

Documentação oficial conferida em 05/12/2026 (páginas "Autenticação e Autorização", atualizada em 29/12/2025, e
"Gerenciar IPs", 30/12/2025): `redirect_uri` precisa ser **exatamente** igual à cadastrada e sem partes variáveis; com
PKCE habilitado, `code_challenge` passa a ser obrigatório (`S256` recomendado); escopos aceitos `offline_access`, `read`
e `write`; nenhuma restrição de domínio documentada para a Redirect URI — a aceitação do hostname `sslip.io` só se
confirma ao salvar a aplicação. A lista de IPs permitidos é exclusiva de integradores habilitados (opcional; exigiria
Elastic IP).

Redirect URI do host AWS (muda se o IP mudar; com Elastic IP, recalcular):
`https://meli-qa.18-221-181-137.sslip.io/api/marketplace/mercado-livre/callback`.

Depois do aceite do ingresso (nunca antes), na aplicação **de QA** do Mercado Livre:

| Campo | Valor |
|---|---|
| Formulário de solicitação | Enviar em <https://forms.gle/2Q39SStHLJNQLjuK9> (análise de até 10 dias; limite de 5 aplicações por conta) |
| Conta | Administradora da solução (colaborador recebe `invalid_operator_user_id`) |
| Redirect URI | `https://<host-qa-certificado>/api/marketplace/mercado-livre/callback`, exatamente igual a `MELI_OAUTH_REDIRECT_URI` |
| PKCE | Ativado (S256) |
| Permissões funcionais | **Usuários** (padrão) e **Publicação e sincronização** em **Somente leitura** |
| Escopos | `read` + `offline_access` (o backend recusa qualquer outra combinação) |
| Notificações | Desligadas nesta fase |
| Vendedor | Usuário de teste `MLB` (`POST /users/test_user` com `{"site_id":"MLB"}`), credenciais no cofre |

Variáveis do processo QA: `MELI_OAUTH_ENABLED=1`, `MELI_OAUTH_CLIENT_ID`, `MELI_OAUTH_CLIENT_SECRET`,
`MELI_OAUTH_REDIRECT_URI`, `MELI_OAUTH_ENCRYPTION_KEY` (32 bytes base64url), `MELI_OAUTH_STORE_ALLOWLIST` (loja
sintética), `VERCEL_ENV=preview`, `MELI_QA_ORIGIN`, `MELI_QA_TLS_CERT_FILE`, `MELI_QA_TLS_KEY_FILE`,
`MELI_QA_LISTEN_HOST`, `DATABASE_URL` e `DIRECT_URL` do papel `meli_qa_app`, e `AUTH_SECRET` exclusivo do QA.
