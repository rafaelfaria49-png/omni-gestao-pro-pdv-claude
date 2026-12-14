# SAAS-002 — Entitlement efetivo, teste de 7 dias, modo limitado e limite de usuários

> GOAL `OMNI-SAAS-002-ENTITLEMENT-TRIAL-USER-LIMIT-FULL-IMPLEMENTATION` · branch
> `feat/omni-saas-002-entitlement-trial-user-limit` (empilhada na #454 / 001B, que empilha na #398 / 001A).
> **Nada ligado em Production.** `SAAS_ENTITLEMENT_ENFORCE` desligada = comportamento idêntico ao de
> hoje para todas as lojas. Lojas com `organizationId = NULL` (todas as lojas reais hoje: RafaCell,
> Rafa Brinquedos, pilotos) são **legadas/plenas com ou sem a flag** — nenhuma foi vinculada.
> Nenhuma migration nova (o schema do 001A/001B bastou; drift zero provado em PG descartável).

## 1. Condições comerciais (inalteradas)

R$ 69,90/mês · 7 dias grátis · 2 usuários por loja · sem cobrança no cadastro · sem cartão.
Plano "Vendas e Estoque" = `home, pdv, sales, cash, catalog, stock, reports, settings`.
Preço, duração e catálogo **não** foram alterados.

## 2. Quem decide (servidor, sempre)

| Camada | Onde | O que faz |
| --- | --- | --- |
| Resolvedor puro | `lib/saas/entitlement.ts` | assinatura + relógio do servidor → `pleno` / `limitado` / `bloqueado` + `limitedSince`. Suspensão prevalece sobre cortesia. Cortesia encerrada empurra `limitedSince` para o fim da cortesia (a janela do caixa recomeça). |
| Claim no JWT | `auth.ts` (callback `jwt`) | recalculado do banco **a cada `auth()`** (JWT antigo não carrega decisão velha). Com enforcement efetivo, `storeModules` de loja comercial = interseção com os módulos do plano (`modulosDoPlano`). Loja legada: intacta. |
| Gate HTTP / Server Action | `requireModuleApi` / `requireModuleAction(storeId, módulo, classe)` | RBAC (inalterado) **e depois** o modo da loja × classe da escrita (`decidirPorModo`). Classe da rota vem do inventário (`entradaDaRequisicao`), nunca do método HTTP. |
| Gates de domínio | Pessoas, Identificação, Vestuário, importação de clientes, **OS V3/V4** (`lib/operacoes-v3/guard-os-comercial.ts`) | mesmo critério; OS: loja comercial sem `service` no plano é recusada (leitura e escrita). |
| Transação | `assertEscritaPermitida` (`lib/saas/escrita-permitida.ts`) | relê a assinatura `FOR SHARE` com `now()` **do banco** dentro da transação do escritor (venda, caixa, recebimento, troca, devolução). Uma suspensão concorrente espera a venda em curso; a próxima é recusada. |
| Vagas | `assertVagaUsuario` (`lib/saas/vagas.ts`) | trava consultiva por loja (ordem lexicográfica), modo + contagem na mesma transação do escritor. |

O JWT nunca é a única autoridade: escrita sensível é reconferida na transação; o gate lê o banco
quando o claim não foi calculado; erro de banco no gate = 503 `ASSINATURA_NAO_VERIFICADA` (nunca libera).

## 3. Inventário de escritas (R-P0-01)

`lib/saas/inventario-escritas.ts` — **560 pontos de entrada** (rotas × método + Server Actions
exportadas + GETs com efeito), gerados por `scripts/saas/inventario-escritas.mjs`. Formato:
`"<classe> | <aplicação>[ +tx:<contexto>] [| nota]"`.

| Classe × aplicação | Qtde |
| --- | ---: |
| escrita_operacional · fora_do_plano (finance, service, whatsapp, ai, marketplace, deviceCatalog…) | 288 |
| plataforma · requireModuleApi / sem_loja | 49 |
| leitura (consultas via POST, listagens de actions, impressão) | 85 |
| escrita_operacional · requireModuleApi / requireModuleAction / gate de domínio | 80 |
| operacao_caixa (venda, venda v2, caixa/operacao, abrir caixa, recebimento, lote, troca, devolução) | 8 |
| regularizacao (fechar caixa, cancelar venda, pendência local de troca, pedido LGPD) | 4 |
| conta / assinatura / externo / infraestrutura | 46 |

Guarda automática `lib/saas/inventario-escritas.test.ts` (12 testes) — **falha** quando:
- uma escrita nova não está classificada, ou uma classificada deixou de existir;
- `fora_do_plano:<m>` aponta para módulo do plano **ou não passa por gate que confere módulo/allowlist**
  (`requireModule*`, `resolveAparelhoApi`, `requireCatalogoLojaWrite`, `resolveComercial[OS]Api`,
  `guard-os-comercial`, `requireGestorMoneyApiContext`; ou delega a action irmã que passa);
- `requireModuleApi` não é chamado; a classe passada a `requireModuleAction` diverge do inventário;
- gate de domínio não aplica o modo; `+tx:` não existe no escritor transacional;
- `adminUser.create` aparece fora dos arquivos conhecidos.
Provas de mutação: reverter o import de uma action de OS, trocar uma classe de estoque para
`leitura` e criar uma action nova sem classificar — a guarda reprova nos três casos.

## 4. Teste, vencimento e transições

- Teste: `trialing` com `trialEndsAt = trialStartedAt + 7 dias`. Fronteira **semiaberta**: no instante
  exato de `trialEndsAt` já é limitado — sem depender de cron.
- `limitedSince` é o instante efetivo (`trialEndsAt`, fim da cortesia ou `suspendedAt`). O cron
  (`materializarTransicoes`, dentro do `executarCronSaas`) só **materializa**: `trialing → trial_expired`
  com `limitedSince` = instante derivado (não a hora do cron), CAS por `version`,
  `SKIP LOCKED`, histórico `sistema:cron-saas`. Cron atrasado 3 dias ⇒ mesmo `limitedSince`.
- Operações da plataforma (`lib/saas/assinatura-admin.ts`, todas com CAS + histórico + auditoria):
  suspender (limitado/bloqueado), reativar, conceder/revogar cortesia, estender teste.
  **Suspensão prevalece** sobre cortesia e extensão (ambas recusadas com `SUSPENSA`).

## 5. Modo limitado × bloqueado

| | limitado | bloqueado |
| --- | --- | --- |
| Origem | teste vencido, pagamento pendente, inadimplência, cancelamento, suspensão "limitado" | **só** suspensão administrativa com modo bloqueado, organização sem assinatura ou dado inconsistente |
| Leitura, relatórios, PDFs, exportações | ✅ | ❌ (exceto conta/assinatura) |
| Fechar caixa, regularizar, cancelar venda, pedido LGPD | ✅ | ✅ fechar caixa |
| Minha conta, senha, recuperação, sair, suporte, contratar | ✅ | ✅ |
| Nova venda, abrir caixa, produto, estoque, usuário novo | ❌ (venda só na janela do §6) | ❌ |

Inadimplência **nunca** vira bloqueado — dado do cliente não é escondido como tática de cobrança.
Nada é apagado. Módulo fora do plano nunca é concedido. Mensagens dizem o motivo e o próximo passo
("Fale com a equipe OmniGestão para contratar ou regularizar a assinatura").

## 6. Caixa aberto no vencimento (arquitetura §6.3)

- Sessão aberta **antes** de `limitedSince`: venda, recebimento, sangria, suprimento, troca e devolução
  continuam enquanto `now() < limitedSince + 24 h` (relógio do banco).
- Sessão aberta depois de `limitedSince`: `ASSINATURA_CAIXA_ABERTO_APOS_LIMITE`. Abrir caixa novo:
  `ASSINATURA_CAIXA_NOVO_BLOQUEADO`. Depois do teto: `ASSINATURA_JANELA_CAIXA_ENCERRADA`.
- **Fechar caixa é sempre permitido** (limitado e bloqueado).
- A checagem roda **depois** dos replays (idempotência) e **antes** de qualquer efeito (alocação de
  estoque, movimento, título): recusa nunca deixa mutação parcial (provado em PG: venda e
  movimentação de estoque inalteradas após a recusa). Nenhum motor novo de caixa/PDV.

### Offline e replay

- Replay (mesmo `clientSaleId`/`pedidoId`) devolve a venda original **mesmo depois do teto**.
- A prova de "venda legítima" é a **sessão de caixa** (aberta antes do limite, janela de 24 h), nunca
  `sale.at` do navegador: data forjada para antes do vencimento numa sessão nova é recusada.
- Venda pendente que não pode ser provada fica **pendente no aparelho** (códigos de assinatura são
  `ACTION_REQUIRED` em `pending-sync-classification.ts`, com orientação na tela; `ASSINATURA_NAO_VERIFICADA`
  = nova tentativa automática). A fila local nunca é descartada.
- Caminho de regularização auditado: cortesia concedida pela plataforma (auditoria `cortesia.conceder`)
  → a mesma venda entra uma vez, replay depois. Rotas de plataforma (`sync-legacy-vendas`, recuperação
  de quarentena) seguem com `entitlement: "plataforma"` — auditadas, sem bypass permanente.

## 7. Limite de usuários (2 por loja)

**Conta** (ativo, na loja por vínculo `admin_user_stores` ou por `lojaId` sem vínculos):
ADMIN da loja (D-04 proposta), GERENTE, OPERADOR, CAIXA… **Não conta**: usuário desativado,
usuário de plataforma (`accessScope = PLATFORM`, ou ADMIN/SUPER_ADMIN legado com escopo nulo).
Usuário multiloja ocupa uma vaga **em cada** loja.

Aplicado em: criar usuário (`POST /api/admin/users`), editar/reativar/trocar loja
(`PATCH /api/admin/users/[id]` — só o que **passa a ocupar** vaga: inativo→ativo, plataforma→loja,
loja nova), provisionamento assistido comercial e self-service (titular).
O titular da loja nova é criado mesmo quando ela nasce limitada (quem já usou o teste precisa de conta
para consultar e contratar) — só o limite é conferido (`titularDaLoja`).

Acima do limite preexistente: **nada é desativado**; só a próxima ocupação é recusada
(`ASSINATURA_LIMITE_USUARIOS`, com a contagem na mensagem). Loja legada: sem limite.

## 8. Faixa no topo (UI)

`components/saas/saas-trial-notice.tsx` no slot `topNotice` do AppShell, alimentado por
`GET /api/saas/assinatura/status` (no-store; loja da sessão verificada):
dias restantes e data de fim; aviso de 48 h em horas; modo limitado/bloqueado com a mensagem
do servidor; usuários usados/limite; "Falar com a equipe para contratar" (`/gestao-lojas`) —
**sem pagamento falso**. Sem pop-up: faixa no fluxo; a faixa informativa do teste pode ser ocultada
na sessão; as de 48 h e de restrição não. Tokens semânticos (`card`, `warning`, `destructive`).
Loja legada ou plataforma: nada aparece.

## 9. Provisionamento

- Administrativo de sempre (`POST /api/platform/provision`): **inalterado** (loja legada).
- Assistido comercial: mesmo endpoint com `modalidade: "comercial"`, atrás de
  `SAAS_PROVISIONAMENTO_COMERCIAL=on` (desligada = 403 `PROVISIONAMENTO_COMERCIAL_DESLIGADO`).
  Cria Organization (origem `assistido`), loja com módulos do plano, ADMIN com troca de senha
  obrigatória, OWNER, assinatura (teste se o email/WhatsApp/documento ainda não usou), TrialGrant,
  histórico e auditoria. Nenhum email é enviado.
- Self-service (001B): agora também confere a vaga do titular.

## 10. Resíduos do 001B

| Achado | Destino no SAAS-002 |
| --- | --- |
| F-01 griefing do cadastro pendente | **Bloqueador do SAAS-006** (abertura pública): exige vários pendentes por email ou senha escolhida na verificação. |
| F-04 aliases fora do Gmail | **Corrigido**: sufixo `+tag` removido em todos os domínios (pontos só no Gmail). Outros separadores/catch-all: risco comercial residual, registrado para o SAAS-006. |
| F-07 proxy confiável | **Gate de código**: `pendenciasAberturaPublica` exige `SAAS_PROXY_CONFIAVEL=vercel` **e** `VERCEL=1`, além do enforcement e do literal `ATIVACAO_COMERCIAL_LIBERADA = false`. Cadastro público continua **fechado** mesmo com todas as flags ligadas. |
| F-02, F-03, F-05, F-06, F-08, F-09 + F-04 (correções pós-revisão) | Re-revisados pela revisão independente final (ver evidência). |

## 11. Compatibilidade com frentes paralelas

- **#455 (estoque atômico/holds)**: toca `lib/ops-upsert-venda.ts`, `troca-service.ts`,
  `ops/devolucao`, `app/actions/estoque.ts`. A checagem do SAAS-002 fica depois de TODOS os replays
  e antes da alocação — a #455 acrescenta um replay durável antes da alocação; na integração, a
  checagem deve ficar **depois** do replay durável da #455 e antes de `allocate`/holds. Nenhum código
  da #455 foi importado; o motor de estoque não foi alterado. Conflito textual previsto em
  `ops-upsert-venda.ts` e `ops/devolucao` (ver evidência `merge-tree`).
- Marketplace (#430/#450/#452/GOAL 003), Integridade Financeira 005, PIN de supervisor, Desktop:
  não tocados. Cálculos financeiros: inalterados.

## 12. Decisões do Founder (PROPOSTAS — implementadas como padrão, revisáveis)

| ID | Proposta | Onde muda |
| --- | --- | --- |
| D-04 | ADMIN da loja conta entre os 2 usuários | `contarUsuariosDaLoja` |
| D-05 | Extensão de teste até 30 dias no total desde `trialStartedAt` | `TETO_TESTE_TOTAL_DIAS` |
| D-09 | Caixa aberto antes do limite opera por até 24 h | `TETO_CAIXA_APOS_LIMITE_MS` |

## 13. Rollout (nada disto foi feito)

1. Aplicar as migrations 001A/001B em Production (procedimento próprio, janela, backup).
2. Ligar `SAAS_ENTITLEMENT_ENFORCE=on` — lojas reais continuam legadas (nenhuma tem organização).
3. Provisionar loja comercial de teste com `SAAS_PROVISIONAMENTO_COMERCIAL=on`; observar logs
   `saas_entitlement_shadow`/recusas.
4. Cadastro público: só no SAAS-006 (literal + proxy + F-01).

## 13.1 Revisão independente — achados e tratamento

| Achado | Tratamento |
| --- | --- |
| P1-01 corrida no PATCH de usuário (estado "antes" lido fora da transação) | **Corrigido**: relido com `tx` depois do `FOR UPDATE`; teste com prova de mutação |
| P2-01 suspender/reativar empurravam `limitedSince` (reabriam as 24 h do caixa) | **Corrigido**: `limitedSince` nunca anda para frente; teste PG com prova de mutação. SAAS-003: restaurar o status anterior à suspensão quando existirem status pagos |
| P2-02 recorte de módulos falhava aberto se o claim não fosse calculado | **Corrigido**: loja com organização fica sem módulos naquele token (falha fechada); coluna ausente (P2022) cai na consulta de sempre |
| P2-03 `sessaoId` de caixa FECHADO abria a janela | **Corrigido**: sessão precisa estar ABERTA, salvo regularização explícita (`allowClosedOriginalSession` / `regularizacao`) |
| P2-04 `enrichVendaEnterprise` classificada como leitura, mas grava | **Corrigido**: `operacao_caixa` + checagem na transação; guarda nova reprova leitura que grava (1 exceção justificada: semente de terminais) |
| P2-05 guarda não exigia o gate da plataforma | **Corrigido**: `plataforma | requireModuleApi` exige `requireModuleApi(req, "platform")`; isenção por import de `api-auth` removida |
| P2-06 modo comercial avaliado em todas as lojas candidatas (inclusive cookie) | **Corrigido** em `requireModuleApi` (vale a loja alvo). No gate de Pessoas a loja do modo já é a loja onde os dados são gravados (loja ativa); o módulo segue atrás da própria flag de ambiente, desligada |
| P2-07 `abertaEm` no relógio da aplicação, checagem no relógio do banco | **Corrigido** com enforcement ligado: `abertaEm` = `now()` do banco lido na transação da checagem. A corrida de milissegundos entre checagem e INSERT é inofensiva (equivale a abrir logo antes do limite) |
| P2-08 leituras do caixa recusadas no bloqueado impediam fechar | **Corrigido**: leituras com acesso `cash` contam como `regularizacao` |
| P2-09 provisionamento comercial com enforcement desligado | **Corrigido**: exige `entitlementEnforceEfetivo` (`ENFORCEMENT_DESLIGADO`) |
| P2-10 chaves de teste antigas sem normalização de alias | Documentado: só existem em laboratório; o SAAS-006 deve recalcular antes de abrir o público |

### Revisão independente nº 2 (HEAD `a749542`)

| Achado | Tratamento |
| --- | --- |
| R-01 (P1) o "depois" do PATCH ainda saía da leitura velha (corridas reativar × acrescentar loja) | **Corrigido**: ativo, papel, escopo, lojas, loja principal e `toAdd`/`toRemove` saem da linha relida na transação; validações dependentes do estado refeitas sobre ela; 2 testes das duas ordens, ambos reprovam `a749542` |
| R-02 (P2) rotas do contador gravam na loja do cookie | Documentado: hoje fechado (RBAC confere todas as candidatas e `accountant` está fora do plano). **Antes de um plano incluir `accountant`**, passar a loja efetiva do `requireContadorScope` ao gate |
| R-03 (P2) guarda "leitura não grava" com falso negativo | Guarda reforçada (corpo não localizado reprova; SQL cru de escrita detectado); limite de escrita indireta documentado no teste; impressão de etiquetas mantida como leitura com justificativa no manifesto |
| R-04 (P3) loja só no corpo ainda soma o cookie | **Aceito de propósito** (erra para o lado restritivo; afrouxar abriria o R-02); fixado em teste |
| R-05 (P3) suspensão usa `limitedSince` cru, não o pós-cortesia | Documentado: só restringe, nunca reabre a janela |
| R-06 (P3) no limitado, a venda de sessão fechada recebe 403 de assinatura antes do 409 `CAIXA_ORIGINAL_FECHADO` | Documentado para o SAAS-003: mapear o código no cliente (a venda segue guardada no aparelho) |
| R-07 (P3) relógio do banco também em loja legada com a flag ligada | **Corrigido**: só loja com organização |
| R-08 (P3) `void enrichVendaEnterprise` sem `.catch` | **Corrigido no servidor**: recusa da assinatura devolve `{ ok: false }` |

CI da `a749542`: a suíte PG nova falhou no CI (0/20, `42883 vestuario_ident_lock_shared`) e passava localmente. Causa:
com base = branch da 001B, o preparo `scripts/saas/prepare-pg.mjs` monta o baseline só pelo datamodel e
aplica a P03 como pendente; as travas SQL da P02 (já no baseline) não existiam. Reproduzido localmente e
corrigido no preparo (recria só essas duas funções, copiadas da P02): 20/20 nas bases 001B e `origin/main`.
Os dois `validate` falharam na instalação de pacote do sistema (código 100, infraestrutura).

### Revisão independente nº 3 (HEAD `074e41e`) — APPROVE_WITH_NITS

R-01 fechado; nenhum P0/P1/P2; `prisma/` sem mudança. Nits: N-01 auditoria passa a usar a linha relida
como "antes"; N-02 JSDoc no lugar certo; N-03 texto da reimpressão (cria lote-cópia + auditoria);
N-05 com a flag desligada a abertura de caixa não abre transação extra — todos corrigidos. N-04
(guarda não enxerga escrita indireta via service) fica documentado: as 3 entradas de impressão
dependem da revisão humana do manifesto.

## 14. Handoff para o SAAS-003

- Cobrança/contratação real (Asaas): a transição `trial_expired → active` deve passar por
  `assinatura-admin`/CAS + histórico; `limitedSince` volta a `NULL` ao ficar pleno.
- Plano com `service` (OS): o gate de OS hoje só libera em pleno — dar classes por action
  (leitura no limitado) antes de vender esse plano.
- Contagem de vagas por papel/assento pago: trocar `limiteUsuariosPorLoja` fixo por assentos contratados.
- Gestor Money PESSOAL é por usuário (sem loja) e governado pela própria flag de ambiente — definir
  se entra no plano.
- Emails de aviso (48 h, vencimento) pelo outbox, ainda **sem envio real**.

## 15. Bloqueadores do SAAS-006

F-01 (griefing do pendente) · aliases além de `+tag`/Gmail · proxy confiável declarado (F-07) ·
`ATIVACAO_COMERCIAL_LIBERADA` (mudança de código revisada) · aprovação do Founder.
