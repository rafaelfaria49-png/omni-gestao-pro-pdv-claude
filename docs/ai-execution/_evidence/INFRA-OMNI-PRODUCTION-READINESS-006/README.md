# INFRA-OMNI-PRODUCTION-READINESS-006 — candidata self-host pronta para a migração

Data: 2026-12-18 · Branch `infra/omni-self-hosting-003` (sem merge) · Staging `https://staging.omnigestaopro.tech`
(Lightsail us-east-2 `omni-gestao-staging`, 2 vCPU / 4 GB, **mantido** conforme o GOAL) · banco Neon **de teste**
`omni-staging-selfhost-ohio-005`.

**Não feito, por restrição:**
- nenhuma migration nem escrita no Neon de produção;
- nenhum DNS ou deploy na Vercel;
- nenhum merge na `main`;
- nenhuma contratação nem mudança do plano AWS;
- painéis Meta, Stripe e ML intocados.

Nenhum segredo aparece neste documento.

## Resultado por item do GOAL

| # | Item | Status | Evidência |
|---|---|---|---|
| 1 | Manter o Lightsail de 4 GB | OK | `medium_3_0` rodando, IP estático anexado |
| 2 | Rotacionar a credencial de teste exposta | **OK** | `ALTER ROLE` do owner do banco Ohio com senha aleatória nova. Login novo aceito, antigo recusado. Arquivo local de segredos atualizado sem imprimir |
| 3 | Seis falhas E2E | **OK, com 1 regressão de dados** | Causas reais abaixo. 01/02/04/06/10 verdes; 03 voltou a falhar por bug de layout de produto exposto por dados novos (não é hospedagem). Nenhum teste removido |
| 4 | Erros React em contas a pagar/receber | **OK** | React #310 reproduzido 3/3 e corrigido (`c6114e1`). 24/24 cargas sem erro |
| 5 | Carga e concorrência → memória | **OK** | Pico de 653 MB a 100 conexões. 2 GB bastam e a CPU é o limite (§Carga) |
| 6 | Reconciliação das migrations de produção (somente leitura) | **OK** | Transação `READ ONLY` provada. 44/45 aplicadas, 0 drift, 0 falhas. Pendente só a P03 (bloqueio conhecido) |
| 7 | Preparar o corte para `app.omnigestaopro.tech` | **OK (plano)** | `docs/deploy/selfhost/PRODUCTION_RUNBOOK.md` §4. Achado crítico do Desktop |
| 8 | Custo total real da AWS | **OK** | §Custos |
| 9 | SP Lightsail × VPS SP × consolidação | **OK (com lacunas)** | §Comparativo |
| 10 | Publicação e rollback automatizados sem inconsistência | **OK** | Trava código × schema homologada (`ced2e79`) |

## 3. E2E: causas e correções (`c6114e1`)

As seis falhas eram de ambiente ou de teste, não de hospedagem:

1. **Usuário errado.** Os specs 01 e 03 assumem um administrador de plataforma (InternalDashboard
   "Visão geral enterprise"; permissão em operacoes-v2). Correção: administrador de plataforma sintético
   **no banco de teste**.
2. **Wizard de primeiro acesso assíncrono.** Ele abria depois do `dismiss` e cobria a tela. Correção em
   `e2e/helpers.ts`: `page.addLocatorHandler` clica em "Voltar depois" sempre que o diálogo
   "Boas-vindas" aparece. Nada é escondido: a ação é a mesma de um usuário.
3. **Spec 06.** Faltava selecionar o terminal, e o teste esperava um heading obsoleto de
   `/dashboard/historico-vendas`, que hoje redireciona. Agora o teste afirma o redirect e o heading real;
   a asserção original do placeholder foi mantida.

Resultados:
- `--repeat-each 3`: 22/22;
- 01 e 06 repetidos 5 vezes: 11/11;
- na primeira rodada logo após uma publicação, 2 duplicidades intermitentes em modo estrito: o heading do
  spec 01 e o input de busca do spec 06. Não reproduziram em sondas de DOM isoladas (4/4 únicas). Registrado
  como **pendência de produto/teste, não mascarada** (ver bloqueios).

**Rodada final, depois do incidente do Nginx (abaixo) e da release `ced2e79`:**
- 01, 02, 04, 06 e 10 com `--repeat-each 2`: **13/13** (incluindo o setup).
- **03 agora falha de forma determinística, por dados e não por hospedagem.** O banco de teste passou a ter
  4 OS, criadas pela rodada do diretório inteiro de specs. Isso liga o ramo do teste que clica num cartão.
  No Operações V2 (legado), a 1280×720, as colunas do Kanban colapsam à altura do cabeçalho (dois banners
  no topo, grid com `overflow-hidden h-full`). Os cartões ficam recortados e o clique é interceptado pela
  própria coluna. O código é o mesmo da Vercel, portanto é **bug de layout de produto**. Não foi corrigido:
  é core de Operações, sem autorização.
- **Fora dos seis do GOAL, achados na rodada do diretório inteiro:**
  - 05 espera o heading `WhatsApp`, mas a tela mostra `WhatsApp HUB` (teste desatualizado);
  - 08 tem o mesmo recorte de Kanban do 03;
  - 09 falha na verificação de etiquetas.

## 4. React #310 (`c6114e1`)

**Causa.** Páginas que só fazem `redirect()` no Server Component levavam o roteador do Next 16.2, no
carregamento inicial, a renderizar com outro número de hooks (`useActionQueue`/`useMemo`, chunk 58928).

**Rotas afetadas:**
- `/dashboard/financeiro/contas-a-pagar`
- `/dashboard/financeiro/contas-a-receber`
- `/dashboard/historico-vendas`
- `/dashboard/os`
- `/dashboard/produtos`
- e os demais aliases

**Correção.** Os aliases legados agora são redirects HTTP 307 em `next.config.mjs` (`redirects()`). As
`page.tsx` ficam como fallback idêntico.

**Validação:**
- `npm run typecheck` exit 0, eslint ok, vitest 66/66;
- publicado no staging, 24/24 carregamentos com 0 erros de página.

## 5. Carga e concorrência (staging 2 vCPU / 4 GB, banco de teste em Ohio a 1,6 ms)

| Conexões (misto SSR + GET + POST) | p50 | Pico RSS | Observação |
|---|---|---|---|
| 5 | ~200 ms | — | ~55 req/s |
| 15 | 650–850 ms | 532 MB | CPU user 77% |
| 30 | 1,1–1,8 s | 599 MB | |
| 60 | 2,2–3,6 s | 618 MB | |
| 100 | 3,8–6,3 s (POST p99 13 s) | 653 MB | 0 erros, 0 reinícios, `MemoryPeak` 629 MB |

Linha de base: `/api/version` 352 req/s; `/api/produtos` 84 req/s.

**Integridade de escrita:** 687 POST = 687 produtos = 687 ids únicos = 687 movimentos de estoque.

**PDV concorrente (3 terminais):** o estoque fica consistente (30 → 25 = 1+1+3). Porém o número da venda é
gerado no cliente e colide entre terminais (`pedido-id-conflito-mesma-loja`, fail-closed). A venda fica
retida localmente para revisão do administrador. É **limitação de produto, idêntica na Vercel**: a numeração
no servidor (migration 0016) existe, mas o `pedidoId` ainda vem do cliente (GOAL 002C pendente).

**Conclusão de memória:** 2 GB de RAM bastam (pico de ~650 MB); 4 GB é folga confortável. O dimensionamento
de produção é por **CPU**.

## 6. Migrations de produção (somente leitura)

**Garantia de leitura.** `SET TRANSACTION READ ONLY` dentro de uma transação interativa Prisma. Provado:
`transaction_read_only=on`, e uma escrita de sonda foi recusada com SQLSTATE 25006.

**Banco:** `omnigestao_prod`, PostgreSQL 17.12, sa-east-1.

| Item | Resultado |
|---|---|
| Migrations no repositório | 45 |
| Aplicadas em produção | 44 |
| Checksum igual após normalizar LF | 42 |
| Checksum igual aos bytes CRLF originais | 2: `20261113120000_admin_session_revocation` e `20261118120000_solicitacoes_teste_comercial`, aplicadas a partir de arquivo CRLF. **Sem drift de conteúdo** |
| Falhas ou rolled back | 0 |
| Em produção e ausentes do repositório | 0 |
| Pendente | `20261116090000_identificadores_etiquetas_p03` (Vestuário P03), bloqueada de propósito pelo problema de ACL do OMNI-VESTUARIO-P03-PRODUCTION-PREFLIGHT-012. O código roda com a feature OFF |

**Consequência para a publicação:** com a trava nova, uma release de produção só sobe com
`OMNI_MIGRATIONS_ALLOWED_PENDING=20261116090000_identificadores_etiquetas_p03` registrado no `runtime.env`,
ou depois de aplicar a P03.

## 7. Corte para `app.omnigestaopro.tech`

Plano completo em `docs/deploy/selfhost/PRODUCTION_RUNBOOK.md` §4 e inventário em `DOMAIN_CHANGE.md`.

**Achado crítico.** O Desktop instalado guarda também o `will-redirect`. Um redirect da origem antiga para o
domínio novo jogaria o caixa para fora do app. Por isso a origem Vercel continua **servindo** o app (não
redirecionando) até uma release nova do Desktop chegar a todos os caixas.

**Demais pontos:**
- Sessões não atravessam origens: um login novo, mesmo `AUTH_SECRET`.
- PWA: instalação nova; sincronizar as vendas offline antes do corte.
- Stripe: endpoint novo coexistindo, com segredo próprio.
- Meta: callback único, trocado na janela.
- ML: redirect URI adicional.
- Constantes em código (Desktop, Gestor Money, WSDL, smoke): um commit revisado antes do corte.

**Incidente no staging, causado por esta sessão e corrigido.**

- **Causa.** A validação de sintaxe do template (`nginx -t -c` com config mínima sem `user`) refez o dono de
  `/var/lib/nginx/*` para `nobody`.
- **Efeito.** Das 22:13:49 às 22:2x UTC (34 ocorrências no log), CSS e chunks grandes saíram truncados
  (`ERR_HTTP2_PROTOCOL_ERROR`), e o E2E falhou com página sem CSS.
- **Correção e prevenção.** Dono restaurado e `proxy_max_temp_file_size 0` nos dois templates e no servidor.
  Imunidade provada com o dono errado de propósito: 499 KB inteiros. Armadilha registrada no runbook.
- **Fora do incidente.** As duplicidades intermitentes vistas antes das 22:05 continuam sem explicação; ver bloqueios.

**Paridade do Nginx de produção.** Recebeu os cabeçalhos `no-store`/`nosniff` dos webhooks que hoje estão no
`vercel.json`. Sintaxe validada no Nginx do Ubuntu 24.04. `vercel.json` não tem cron.

## 8. Custos AWS (conta Pixel Perfect, plano gratuito com créditos)

**Fonte:** CloudShell, somente leitura. Comandos: `ce get-cost-and-usage` com `RECORD_TYPE=Usage`,
inventário EC2/EBS/EIP/snapshots em todas as regiões, `lightsail get-*`, `freetier get-account-plan-state`
e `pricing get-products`.

**Inventário completo:**
- EC2 `i-0c3990094aa76fa36` t3.small (Marketplace QA, intocado);
- gp3 20 GB;
- 1 EIP;
- Lightsail `omni-gestao-staging` medium_3_0 com IP estático anexado;
- **0 snapshots**, 0 discos extras, nenhum recurso em outra região.

| Recurso | Uso bruto em dez/2026 (até 17/12, CE com ~24 h de atraso) | Projeção mensal |
|---|---|---|
| EC2 t3.small (Marketplace QA) | US$ 6,78 | US$ 15,18 |
| EBS gp3 20 GB | US$ 0,70 | US$ 1,60 |
| IPv4 público (EIP em uso) | US$ 1,65 | US$ 3,65 |
| Lightsail medium_3_0 (staging, desde 18/12; ainda não aparece no CE) | — | US$ 24,00 (IP estático anexado e 4 TB de transferência inclusos) |
| CloudShell / Cost Explorer API | US$ 0 | ~US$ 0,01 por chamada de CE |
| **Total** | **US$ 9,12 bruto, coberto 100% por crédito (líquido US$ 0,00)** | **≈ US$ 44,4/mês** |

**Créditos:**
- saldo informado US$ 110,88, que ainda não desconta dezembro;
- plano FREE expira em 2027-06-04;
- no ritmo de US$ 44,4/mês, o crédito acaba por volta de **início de março de 2027**, antes do fim do plano;
- no plano gratuito, crédito esgotado significa conta encerrada ou exigência de upgrade, o que é um **bloqueio**.

**Fora da AWS (não medido aqui):**
- Vercel Pro: a API não expõe a fatura; ver Dashboard → Usage;
- Neon de produção e o projeto Neon de teste em Ohio (plano gratuito);
- domínio `omnigestaopro.tech`.

## 9. Comparativo para produção em São Paulo (perto do Neon sa-east-1)

**Restrição.** Uma SCP da organização **nega sa-east-1**: `lightsail:GetBundles` retornou AccessDenied por
*explicit deny in a service control policy*. Lightsail ou EC2 em São Paulo exigem sair do plano gratuito
ou remover a SCP, e as duas coisas dependem do Founder.

| Opção | Configuração | Preço mensal | Fonte / confiança |
|---|---|---|---|
| EC2 t3.small SP | 2 vCPU burst / 2 GB | US$ 24,5 + EBS + IPv4 ≈ US$ 30 | API Pricing (US$ 0,0336/h), confirmado |
| Lightsail SP 4 GB | 2 vCPU / 4 GB / 80 GB, 2 TB em SP | página pública mostra US$ 24 global e transferência pela metade em SP; **preço específico de SP não confirmado** | aws.amazon.com/lightsail/pricing |
| Lightsail Ohio (atual) | 2 vCPU / 4 GB | US$ 24 | API, confirmado. **Inadequado para produção**: ~130 ms por query até o Neon SP |
| Locaweb VPS 4 GB | 2 vCPU / 4 GB / 70 GB, "infraestrutura no Brasil" (cidade não informada) | R$ 32,90 promo (24 meses) · **R$ 63,92 na renovação** | locaweb.com.br, confirmado |
| Hostinger KVM 2 | 2 vCPU / 8 GB / 100 GB | R$ 43,99 promo · R$ 77,99 na renovação | **data center em SP não confirmado** |
| Magalu Cloud, Vultr SP | — | não lidos: a calculadora carrega em runtime e o fetch foi bloqueado | pendente |

**Consolidação.**

- **Possível:** Marketplace QA (t3.small, ~US$ 20/mês) e staging podem dividir uma máquina de 4 GB.
  O staging usa ~650 MB de pico e o QA é leve; consolidar economiza ~US$ 20/mês.
- **Não recomendado:** produção junto com QA ou staging. A CPU é o recurso que satura (~50 req/s em 2 vCPU),
  e uma carga de QA concorreria com o caixa.
- **Recomendação:**
  1. produção sozinha em SP, 2 vCPU / 4 GB (2 GB é o mínimo medido);
  2. staging + QA consolidados numa só máquina fora do horário crítico.

## 10. Publicação e rollback sem inconsistência (`ced2e79`)

**Inventário no pacote.** `RELEASE.json` agora leva `migrationSet` e `contractMigrations`.

**Trava no servidor.** `omni-deploy` lê `_prisma_migrations` em transação READ ONLY e recusa:
- código à frente do schema;
- rollback atravessando migration CONTRACT;
- pacote sem inventário;
- banco ilegível.

**Scripts de publicação.** `publish-release.sh staging|production`:
- produção exige artefato `*-production`, commit contido em `origin/main` e `OMNI_CONFIRM_PRODUCTION=<sha12>`;
- `publish-staging.sh` e `publish-production.sh` são atalhos.

**Testes:** `scripts/selfhost/selfhost.test.mjs` 11/11.

**Homologação no staging:**
- publicação com trava em 13 s;
- rollback para pacote sem inventário recusado com o serviço no ar;
- rollback com override e retorno com a trava ativa (0 reinícios);
- recusas simuladas: migration futura, CONTRACT, pendente permitida, banco inacessível;
- `runtime.env` restaurado após cada teste.

## Bloqueios que restam (todos dependem de decisão ou credencial do Founder)

1. **Credenciais de produção.** As env sensíveis da Vercel não são legíveis: `DATABASE_URL`/`DIRECT_URL`
   de `omni_runtime_v2`, `AUTH_SECRET`, Stripe, Meta, R2, OpenAI…
2. **Hospedagem em SP.** A SCP nega sa-east-1 no plano gratuito. Opções: upgrade (pago), remover a SCP ou VPS
   brasileira. Nenhuma foi executada.
3. **Créditos AWS acabam por volta de mar/2027** no ritmo atual (≈ US$ 44/mês).
4. **DNS** `app.omnigestaopro.tech`: sem autorização, não criado.
5. **Desktop:** release nova com `PRODUCTION_ORIGIN` novo antes de qualquer redirect da origem antiga.
6. **Webhooks e OAuth:** endpoint Stripe novo, callback Meta e URI do ML, na janela de corte.
7. **Merge na `main`:** o workflow de produção só pode ser disparado a partir da `main`.
8. **P03 Vestuário pendente em produção:** registrar `OMNI_MIGRATIONS_ALLOWED_PENDING` ou aplicar.
9. **Produto:** numeração de venda gerada no cliente colide entre terminais simultâneos (GOAL 002C).
10. **Produto:** Kanban do Operações V2 (legado) recorta os cartões a 720 px de altura. Afeta o E2E 03/08
    quando há OS. Specs 05 e 09 estão desatualizadas.
11. **Teste:** duplicidade intermitente de heading/input logo após uma publicação (E2E 01/06).
12. **PWA:** precache de ~660 entradas. O SW fica pronto em 137 s no staging de Ohio contra 56 s na Vercel;
    melhora em SP, mas vale reduzir.
