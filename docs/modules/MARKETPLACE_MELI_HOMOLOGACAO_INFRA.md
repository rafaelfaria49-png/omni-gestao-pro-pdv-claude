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
| VM gratuita em nuvem nova | R$ 0 | Sim | Exige criar conta em serviço novo: **fora da autorização** desta GOAL. |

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

## VM gratuita dedicada (levantamento de 03/12/2026, nada criado)

Recomendação: **Oracle Cloud Always Free + hostname sslip.io + Let's Encrypt**, com o Node do
`serve-meli-qa.mjs` como primeiro terminador TLS. Custo R$ 0; exige que o proprietário crie a conta (fora da
autorização desta GOAL). Não usa o Windows da assistência nem altera o DNS da HostGator.

| Camada | Escolha | Fonte oficial / observação |
|---|---|---|
| VM | `VM.Standard.A1.Flex` (Arm), até 2 OCPU e 12 GB no total, Ubuntu, na **região-casa** (escolher São Paulo `sa-saopaulo-1` no cadastro; não muda depois). A `E2.1.Micro` (1 GB) não comporta o Next.js com folga. | [Always Free Resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) |
| IP | IP público da VNIC da instância. Hostname derivado do IP: o mesmo enquanto o IP não mudar. | idem |
| DNS | `meli-qa.<ip-com-traços>.sslip.io`: o resolvedor devolve o IP embutido; sem conta, sem tocar no DNS existente. O serviço vê só o nome consultado, nunca caminho ou query. | [sslip.io](https://sslip.io/) |
| TLS | Let's Encrypt por HTTP-01 (porta 80 aberta só durante a emissão/renovação, a cada ~60 dias). O certificado fica na VM e é lido pelo `serve-meli-qa.mjs`. | sslip.io documenta emissão por HTTP-01 |
| Rede | Security List com 443 (e 80 só na emissão); SSH por chave a partir de IP do proprietário. Sem balanceador, WAF ou proxy HTTP no caminho. | — |
| Banco | Branch Neon schema-only + `meli_qa_app` (seção abaixo). | — |

Riscos e mitigação:

- **Reclamação por ociosidade**: a Oracle pode reciclar instância Always Free ociosa (CPU p95, rede e memória
  abaixo de 20% por 7 dias). Tratar a VM como descartável: criar para a janela de homologação e recriar por roteiro.
- **Capacidade**: A1 pode retornar "out of host capacity"; tentar outro domínio de disponibilidade ou outro horário.
- **Conta**: o cadastro pede verificação de cartão; **não** fazer upgrade para Pay as You Go.
- **Redirect URI** muda se o IP mudar: cadastrar no DevCenter só depois de o IP estar estável.

Alternativa descartada: Google Cloud e2-micro (Always Free) só em regiões dos EUA, 1 GB de RAM e 1 GB de saída por
mês ([recursos gratuitos](https://cloud.google.com/free/docs/free-cloud-features#compute)).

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
