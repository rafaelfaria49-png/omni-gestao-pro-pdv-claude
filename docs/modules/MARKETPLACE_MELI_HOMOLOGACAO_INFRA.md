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
| Rede | **Elastic IP `18.190.227.243`** (GOAL 005; NAT 1:1 para o privado `172.31.5.132`; o IP dinâmico anterior `18.221.181.137` foi liberado) · Security Group dedicado |
| SSH | só chave (`ubuntu`); `PermitRootLogin no`, senha e keyboard-interactive desligados (`/etc/ssh/sshd_config.d/90-omni-qa.conf`). Fingerprint ED25519 conferido com o registrado pelo Founder (fora do repositório) |
| Pacotes | atualizações aplicadas; `unattended-upgrades` ativo; swap 2 GiB (`/swapfile`, 0600, fstab, `swappiness=10`) |
| Node | 24.x (NodeSource, repositório apt assinado), mesmo major do `engines` e do CI |
| Usuário de serviço | `omni-qa` (sistema, sem shell, sem sudo). Release `root:omni-qa` 0750, somente leitura para o serviço |
| Runtime | `omni-meli-qa.service`: `serve-meli-qa.mjs` termina TLS em `172.31.5.132:443`; Next.js só em `127.0.0.1:3120`. `CAP_NET_BIND_SERVICE` como única capability, `ProtectSystem=strict`, `MemoryMax=1400M`, `Restart=on-failure`. `systemd-analyze security` = 3.0 OK |
| Logs | journald (`SystemMaxUse=200M`, 14 dias). O ingresso grava só `{requestId, method, route, status}`; a saída do Next é descartada pelo supervisor, exceto as falhas do Mercado Livre (`marketplace.mercado_livre.permission_denied` e `marketplace.mercado_livre.communication_error`), remontadas só com motivo, rota sem ID, status e nomes de escopo ou de campo, nunca valores |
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

### HTTPS público (GOAL MARKETPLACE-MELI-AWS-PUBLIC-HTTPS-005)

| Passo | Situação |
|---|---|
| Elastic IP | `18.190.227.243`, um único, associado à `i-0c3990094aa76fa36` pelo Founder no console. Ligada: sem custo extra além do IPv4 (US$ 0,005/h); parada: US$ 0,005/h. |
| Hostname | `omni-marketplace-qa.duckdns.org` (DuckDNS, conta do Founder; `duckdns.org` está na Public Suffix List, então o limite do Let's Encrypt é só deste nome). O token DuckDNS nunca vai ao host nem ao repositório: o IP é fixo, não há cliente de DNS dinâmico. `sslip.io` descartado (fora da PSL). DNS da HostGator intocado. |
| Certificado | `scripts/marketplace/qa-host/enable-https.sh <host> <email|-> staging` (ensaio `--dry-run` no staging do Let's Encrypt) e depois `... production`. `certbot --standalone`, chave ECDSA, cert-name `omni-meli-qa`. O hook de deploy copia o par para `/etc/omni-meli-qa/tls` (0640 `root:omni-qa`) e reinicia o serviço; o script grava `MELI_QA_ORIGIN=https://<host>` e valida a cadeia sem `-k`. |
| TLS | O Node (`serve-meli-qa.mjs`) continua o **primeiro terminador TLS**, só TLS 1.2+; Next.js e PostgreSQL só no loopback; nenhum proxy. |
| Porta 80 | Aberta no SG (`0.0.0.0/0`, exigência da validação HTTP-01 feita de vários pontos). No host **nada escuta na 80** além do servidor embutido do certbot nos segundos da emissão/renovação; não há login, sessão nem callback em HTTP (conexão recusada). |
| Renovação | `certbot.timer` (2×/dia) renova a partir de 30 dias do vencimento; o hook de deploy reinicia o serviço. Prova: `sudo certbot renew --dry-run`. |
| Porta 443 | Aberta no SG somente depois de `HTTPS_CERT_OK`. |
| Contas sintéticas | Antes da exposição, senhas trocadas para valores aleatórios **distintos** de 28 caracteres (bcrypt 12), guardados só no host (`~/stage/qa-admin.txt` 0600); sessões anteriores apagadas. Nenhuma credencial no repositório. |
| Cache | ISR/escritas do Next em `.next/server` falham em silêncio (release somente leitura); o HUB Marketplace é dinâmico e não depende disso. |
| Proibido | Proxy/CDN/balanceador na frente (registrariam a query do callback), DNS da HostGator, portas 3120/5432 públicas. |

Ordem executada em 05–06/12/2026: Elastic IP → regra 80 (o SG `launch-wizard-1` tinha uma 3ª regra SSH no lugar da
HTTP; corrigida pelo Founder) → `enable-https.sh … staging` (`HTTPS_STAGING_OK`) → `… production` → regra 443.
Na primeira emissão o certbot **não** roda os hooks de `renewal-hooks/deploy/` (só no `renew`); o script chama o hook
e exige que o par instalado seja idêntico ao de `live/`.

### Homologação externa (06/12/2026, de rede fora da AWS, sem `-k`)

| Verificação | Resultado |
|---|---|
| DNS | 1.1.1.1 e 8.8.8.8 → `18.190.227.243` |
| Cadeia | `CN=omni-marketplace-qa.duckdns.org` ← Let's Encrypt YE2 ← ISRG Root YE ← ISRG Root X2 ← X1; `-verify_return_error -verify_hostname` OK; ECDSA; válido até 06/03/2027 |
| Protocolos | TLS 1.0/1.1 recusados pelo servidor (`alert protocol version`, mesmo com cliente em `SECLEVEL=0`); TLS 1.2 (ECDHE-ECDSA-AES128-GCM) e 1.3 aceitos |
| Host divergente | IP direto → 421 |
| Sem sessão | HUB → 307 `/login`; status/importações/vínculos/anúncios/iniciar OAuth → 401 |
| Login | senha errada → `CredentialsSignin`; os 2 gestores sintéticos entram; cookie de sessão `Secure` |
| Isolamento | gestor de outra loja → 403 em status, importações, vínculos e produtos da `meli-qa-loja` |
| Origem | `status` é leitura (POST só para fugir do cache do SW): com Origin alheia responde sem capacidades; sem `Access-Control-Allow-*`, o navegador de outra origem não lê a resposta. Mutações exigem Origin = origem QA (`http.ts`) |
| Callback | `code`+`state` sintéticos → 403; sem `state` → 403 (OAuth oficial desligado). Fluxo completo com `state`, PKCE S256, replay, expiração e isolamento coberto pelo E2E com provedor simulado no CI do mesmo SHA |
| Logout | replay do cookie antigo → 307 `/login` (revogação de sessão) |
| Logs | journal: 0 ocorrências dos marcadores de `code`/`state`, 0 de senha/segredo/token/cookie/URL de banco; o ingresso grava só `{requestId, method, route, status}` |
| Portas | 443 aberta; 80 recusa (nada escuta fora da emissão); 22 só para os IPs do Founder; 21, 25, 3000, 3120, 5432, 6543, 8080, 8443 filtradas |
| Rotas fora do Marketplace | 275 rotas de API estáticas varridas sem sessão (GET+POST): 2xx só em health/versão/verificação de webhook; nenhuma devolve dado de loja; `pg_stat_user_tables` sem escrita. O papel `meli_qa_app` só escreve em sessões, auditoria e tabelas Marketplace |
| Restart | `systemctl restart` → 200 externo em segundos, `NRestarts=0` |
| Renovação | `certbot renew --dry-run` OK; `certbot.timer` 2×/dia |

Auditoria SSH (journal desde 04/12 21:21 UTC; `wtmp` desde o boot): nenhuma tentativa falha ou usuário inválido; logins só
com a chave do projeto (operador) e duas chaves efêmeras do **EC2 Instance Connect** (`3.16.146.3`, faixa us-east-2,
05/12 03:08 e 04:31 UTC, acessos do Founder pelo console). `authorized_keys` só com a chave do projeto.

Pendências não bloqueantes: sem HSTS (a 80 não serve nada); 22 aberta só a IPs do Founder, a varredura de outra rede não é
possível daqui.

### Custos (estimativa us-east-2 on-demand, conferir no Billing)

| Item | 24×7 (730 h) |
|---|---|
| `t3.small` Linux (~US$ 0,0208/h) | ~US$ 15,18 |
| IPv4 público (US$ 0,005/h) | ~US$ 3,65 |
| gp3 20 GiB (~US$ 0,08/GB-mês) | ~US$ 1,60 |
| Tráfego de saída (homologação, < 1 GB) | ~US$ 0 |
| **Total** | **~US$ 20,4/mês** em créditos. Parada: ~US$ 1,60 (+ US$ 3,65 se houver Elastic IP) |

Créditos Standard do `t3`: acima da linha de base a CPU é limitada, sem cobrança extra. Alertas: AWS Budgets com
orçamento mensal de US$ 25 (avisos em 50/80/100%), **sem** deduzir créditos (Billing → Budgets → Cost budget → desmarcar
*Credits* nas opções de custo), e alertas de Free Tier no Billing — ação do Founder pelo console (sem chave IAM).

### Parar, retomar e encerrar

- **Parar** (fora das janelas): console EC2 → Stop. Sem Elastic IP o IP público muda na retomada.
- **Retomar**: iniciar a instância; `omni-meli-qa` e `postgresql` sobem sozinhos. Se o IP mudou, atualizar
  `MELI_QA_ORIGIN`, certificado e Redirect URI no DevCenter.
- **Backup do banco QA** (sintético, loopback): `sudo -u postgres pg_dump -Fc omni_meli_qa > ~/omni_meli_qa-$(date +%F).dump`
  (o arquivo fica 0600). **Restaurar**: `sudo systemctl stop omni-meli-qa`, `sudo -u postgres pg_restore --clean
  --if-exists -d omni_meli_qa <arquivo>`, reiniciar (o serviço reatesta o datasource com `qa-datasource.mjs` na partida):
  `sudo systemctl start omni-meli-qa`. Nunca restaurar dump de Production.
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
e `write`; nenhuma restrição de domínio documentada para a Redirect URI — a aceitação do hostname DuckDNS só se
confirma ao salvar a aplicação. A lista de IPs permitidos é exclusiva de integradores habilitados (opcional; exigiria
Elastic IP).

Redirect URI do host AWS (hostname estável, independe do IP):
`https://omni-marketplace-qa.duckdns.org/api/marketplace/mercado-livre/callback`.

Depois do aceite do ingresso (nunca antes), na aplicação **de QA** do Mercado Livre:

| Campo | Valor |
|---|---|
| DevCenter | Acesso à criação confirmado em 11/12/2026. Formulário de acesso enviado em 06/12/2026. Cadastro e revisão da aplicação seguem o [runbook de publicação](MARKETPLACE_MELI_M01_M02_PUBLICACAO.md). |
| Conta | Administradora da solução (colaborador recebe `invalid_operator_user_id`) |
| Redirect URI | `https://<host-qa-certificado>/api/marketplace/mercado-livre/callback`, exatamente igual a `MELI_OAUTH_REDIRECT_URI` |
| PKCE | Ativado (S256) |
| Permissões funcionais | **Usuários** (padrão) e **Publicação e sincronização** em **Somente leitura** |
| Escopos | `read` + `offline_access` + URNs funcionais `:/read-only` + escrita padrão da permissão **Usuários** (`urn:global:admin:{info,oauth,users}:/read-write` e o `write` que a acompanha); o backend recusa escrita em qualquer outra área e escopos desconhecidos |
| Notificações | Desligadas nesta fase |
| Vendedor | Usuário de teste `MLB` (`POST /users/test_user` com `{"site_id":"MLB"}`), credenciais no cofre |

Variáveis do processo QA: `MELI_OAUTH_ENABLED=1`, `MELI_OAUTH_CLIENT_ID`, `MELI_OAUTH_CLIENT_SECRET`,
`MELI_OAUTH_REDIRECT_URI`, `MELI_OAUTH_ENCRYPTION_KEY` (32 bytes base64url), `MELI_OAUTH_STORE_ALLOWLIST` (loja
sintética), `VERCEL_ENV=preview`, `MELI_QA_ORIGIN`, `MELI_QA_TLS_CERT_FILE`, `MELI_QA_TLS_KEY_FILE`,
`MELI_QA_LISTEN_HOST`, `DATABASE_URL` e `DIRECT_URL` do papel `meli_qa_app`, e `AUTH_SECRET` exclusivo do QA.
