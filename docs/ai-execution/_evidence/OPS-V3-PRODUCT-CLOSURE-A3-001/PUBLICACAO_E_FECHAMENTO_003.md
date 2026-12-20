# OPS-V3-A1-A2-PUBLICATION-AND-PRODUCT-CLOSURE-003

Registro de publicação, decisões de produto propostas, pendências técnicas e handoff
para o Antigravity (Fase B). Complementa `RELATORIO_OPS_V3_FOUNDATION_A2_001.md` e
`PLANOS_E_DECISOES_A2.md` (pasta `OPS-V3-FOUNDATION-COMPLETENESS-A2-001`). Escrito na GOAL 003,
atualizado e incorporado à A3 (`OPS-V3-PRODUCT-CLOSURE-A3-001`) depois da publicação.

## 0. Publicação realizada (confirmada em 2026-12-07)

| Item | Valor |
|---|---|
| Autorização | Founder, expressa (merges feitos pelo orquestrador direto no GitHub) |
| #434 (A1) | MERGED · merge commit `a2eace0` |
| #435 (A2) | MERGED · merge commit `41d9ed4` (= `origin/main` no início da A3) |
| Vercel Production | deployment `8354290483` do `41d9ed4`: `success`; o alias `omni-gestao-pro.vercel.app` serve o mesmo conjunto de chunks do deployment |

Smoke seguro em Production (somente leitura, sem login, sem criar/receber/entregar/movimentar):

| Rota | Esperado | Obtido |
|---|---|---|
| `/` e `/login` | 200 | 200 |
| `/dashboard`, `/dashboard/operacoes-v3` | redireciona ao login | 307 → `/login?callbackUrl=…` |
| `GET /api/ops/ordens`, `GET /api/ordens-servico` sem sessão | 401 | 401 |

O smoke **autenticado** (abrir a lista e uma OS) não foi feito pela IA: exige a senha real de
Production, que a IA não digita. Fica com o Founder (só leitura).

## 1. Revalidação pré-publicação (2026-12-07)

| Item | #434 (A1) | #435 (A2) |
|---|---|---|
| HEAD | `3827b4f` | `9e2224f` |
| Base | `main` (`c84849a`) | `claude/ops-v3-critical-integrity-a1-001` |
| CI | 9 pass · 0 fail · 1 skip | 9 pass · 0 fail · 1 skip |
| Mergeable | CLEAN | CLEAN |
| Ancestralidade | `main` não andou desde a base (0 commits à frente); A1 = 10 commits | A1 é ancestral exato da A2; A2 = 3 commits |

- Varredura do diff `main...A2`: nenhum arquivo em `prisma/`, migrations, auth, proxy,
  `next.config`, `tsconfig`, sidebar, Gestor Money, Marketplace, Padaria, Fiscal ou snapshots.
- Diff da A2 sobre a A1: 42 arquivos, todos da fundação V3 (actions/modelos V3, hooks e telas V3,
  DTO de listagem, suíte PG A2, manifesto CI, docs).

## 2. Sequência de publicação (somente após autorização expressa do Founder)

1. Revalidar HEAD/CI/`origin/main` imediatamente antes do merge.
2. Mergear #434 com **merge commit** (preserva os SHAs da A1, que são ancestrais da A2).
3. Rebasear a base da #435 para `main` (sem reescrever commits; o diff deve cair para os 3 commits da A2).
4. Conferir que o diff da #435 contra a nova `main` contém só os 42 arquivos acima.
5. Aguardar CI verde na #435 e merge readiness CLEAN.
6. Mergear #435 com merge commit.
7. Conferir o deployment Vercel de Production e rodar smoke seguro (somente leitura: login,
   listagem de OS, abertura de uma OS, sem criar/editar/receber/entregar em loja real).

Parar sem publicar se houver regressão, conflito ou arquivo inesperado.

## 3. Decisões de produto — APROVADAS pelo Founder (GOAL A3)

Todas aprovadas na GOAL `OPS-V3-PRODUCT-CLOSURE-A3-001`, com as restrições dela (resumidas no
relatório da A3). Estado de implementação em `RELATORIO_FINAL_A3_001.md` (mesma pasta).
Texto original da proposta mantido abaixo para rastreabilidade.

| ID | Proposta | Entrega prevista |
|---|---|---|
| D-ESTOQUE | `movimentaEstoqueV3` explícito (sim/não/ausente); ausente = comportamento histórico; sem reprocessar estoque antigo; custo comercial separado da movimentação física | PR própria após aprovação |
| D-CAIXA-1 | Caixa pode receber integral e parcial, só na própria loja e na sessão de caixa autorizada | PR própria (RBAC) |
| D-CAIXA-2 | Caixa pode entregar só OS tecnicamente liberada e com guarda financeira integral; sem permissões administrativas, técnicas ou dados sensíveis | Mesma PR de RBAC |
| D-ENUM | PR independente: migration aditiva `Cancelada`, compatibilidade entre versões do Prisma, backfill, testes e rollback; nenhuma migration em Production sem autorização específica | PR própria, sem aplicar |
| D-AR-CLIENTE | Correção cirúrgica na criação de clientes (Cadastros) com idempotência por loja + operação; sem fundir clientes distintos nem tocar outros fluxos | PR própria (toca Cadastros) |

## 4. Pendências técnicas (registradas na 003; andamento em `RELATORIO_FINAL_A3_001.md`)

Resumo do andamento na A3: P-1 coberta (#436) · P-2 coberta (#441) · P-3 coberta (#439) ·
P-4 **parcial** (#442: leitura pura; fonte única **não** feita) · P-5, P-6, P-7, P-8 seguem registradas.

| # | Pendência | Plano |
|---|---|---|
| P-1 | Sem teste concorrente de recusa de orçamento × recebimento | Suíte PG com duas transações (recusa e recebimento) disputando a mesma OS; esperado: uma vence, a outra recusa com mensagem operacional |
| P-2 | `/api/ops/ordens` e `/api/ordens-servico` (GET) devolvem payload completo | DTO de leitura separado do contrato de escrita: o PUT continua lendo o payload completo no servidor, nunca do GET |
| P-3 | Atendimento Rápido fora da entrega oficial e da garantia | Rotear a finalização por `entregarPeloContratoOficial` (marcador `efeitosEntregaLegadoEm`) |
| P-4 | Garantia sem fonte única; há escrita durante leitura | Tabela `GarantiaOrdemServico` como fonte; leitura vira pura; backfill controlado |
| P-5 | Vencimentos antigos ainda podem deslocar dia (fuso) | Correção por data civil só na escrita nova + script de diagnóstico read-only para os antigos; correção de dados só com autorização |
| P-6 | 19 falhas preexistentes da suíte `ops-v3-recebimento-misto` (idênticas na base A1) | Triagem dedicada (drift de fixture × regra real) |
| P-7 | Demais falhas locais preexistentes (scans estáticos com timeout de 5 s sob carga; arquivos só-PG rodando sem PG) | Ajustar o runner/timeout sem enfraquecer asserção |
| P-8 | Nits: `faturarOS` pode deixar `Venda` órfã; `OSDetalhe` imprime antes do fetch | Entram no backlog §7.1 |

## 5. Handoff Antigravity — Fase B (sem redesign neste GOAL; atualizado na A3)

Escopo visual a executar pelo Antigravity sobre a `main` com A1+A2 (+ as PRs da A3 que o Founder
mergear). Fonte da auditoria original (preservada, não mover): `docs/ai-execution/_evidence/
OPS-V3-PREMIUM-FULL-MATURITY-AUDIT-001/` — 7 documentos versionados na `main` + 36 screenshots
**não versionados**, só no checkout principal (`screenshots/`).

- Consolidação de duplicidades (`MATRIZ_DUPLICIDADES_OPERACOES_V3.md`) e navegação simplificada.
- Fonte única de KPIs (as abertas passam a excluir canceladas quando a D-ENUM for ativada; não duplicar a regra no cliente).
- Workspace compacto em abas; layout alvo 1366×768.
- Controle de qualidade editável (editor V3 inexistente hoje).
- Retry de estoque acessível na UI (a action e a caracterização já existem).
- Impressões e recibos (cabeçalho de loja no recibo; F06/F07; comprovante do caixa da D-CAIXA).
- Refinamento visual premium (`PROPOSTA_VISUAL_OPERACOES_V3_PREMIUM.md`).
- **Novos da A3 (backend pronto, sem UI):** telas do Caixa para buscar OS, ver resumo, receber e
  entregar (`lib/operacoes-v3/caixa-os-actions.ts`, `receberOSNoCaixaV3`, `entregarOSNoCaixaV3`);
  controle "movimenta estoque" (sim/não) nos painéis de orçamento V3/V4 (hoje só na Nova OS).

Contratos que a Fase B **não pode** quebrar:

- Ações V3 retornam `ResultadoAcaoV3` (`comResultadoV3`); o cliente usa `valorOuErroV3`.
  Não voltar a `throw` cru para a UI (Next em produção oculta a mensagem).
- Entrega só por `entregarPeloContratoOficial`; `entregue` é estado final.
- Ordem de lock OS → título; cancelamento de cobrança com `exigirSemRecebimento`.
- Listagens usam o DTO de `lib/operacoes/os-listagem-dto.ts` (sem senha/dados sensíveis).
- Entrada das actions passa por `exigirEntradaValidaV3` (limites F18b).
- `use-ordem-v3` descarta resposta de OS antiga (proteção de OS obsoleta).
- Datas civis via helpers V3; rascunho preservado nos modais.
- Tokens semânticos, `min-w-0`, AppShell como único dono do scroll; sidebar global intocada.
- (A3) Caixa só por `receberOSNoCaixaV3`/`entregarOSNoCaixaV3`/`caixa-os-actions` (nunca pelas actions do HUB);
  resultados sem payload da OS.
- (A3) Leitura de OS é pura: status efetivo da garantia vem da hidratação; não reintroduzir escrita em leitura.
- (A3) `movimentaEstoqueV3`: ausente = legado; só gravar quando o operador escolher.
- (A3) Atendimento Rápido conclui pela entrega oficial; não criar caminho paralelo de entrega.

### 5.1 Atualização OPS-V3-A3-FINAL-RECONCILIATION-002 (2026-12-08) — contratos definitivos para a Fase B

Estado funcional real (backend pronto, **sem UI**; nada disto está na `main` até o merge de #437/#438):

| Frente | PR | Estado |
|---|---|---|
| Caixa recebe/entrega OS | #438 | servidor + testes PG reais; UI a fazer |
| "Movimenta estoque" sim/não | #437 | servidor + Nova OS; painéis de orçamento a fazer |
| `Cancelada` na coluna | #440 | DRAFT, **bloqueada** (migration); runbook em `docs/deploy/RUNBOOK_OS_STATUS_CANCELADA_D_ENUM.md` |

**Ações que a UI do Caixa usa** (sempre as versões `…ComResultado`, que devolvem `{ ok, valor | mensagem, aviso? }`
e preservam o texto da recusa em produção — `lib/operacoes-v3/acoes-resultado-actions.ts`):

| Ação | Uso |
|---|---|
| `buscarOSNoCaixaV3(storeId, termo)` / `resumoOSNoCaixaV3(storeId, osId)` | localizar OS e mostrar total, recebido, saldo, `entregavel` e `motivoBloqueioEntrega` (sem dados sensíveis) |
| `sessoesCaixaParaReceberOSV3(storeId)` | sessões ABERTAS da loja: `sessaoId`, `terminalId`, `operador`, `abertaEm`, `propria` (sem valores) |
| `receberOSNoCaixaV3ComResultado(storeId, osId, { linhas, sessaoId, operacaoId, saldoEsperado, intencao?, observacao? })` | recebimento integral ou parcial |
| `entregarOSNoCaixaV3ComResultado(storeId, osId, { recebidoPor?, observacao?, assinaturaRetirada? })` | entrega; pode vir `aviso` (baixa de estoque pendente) |
| `comprovanteOSNoCaixaV3(storeId, osId)` | reimpressão do comprovante vigente |
| `autorizarEntregaSemCobrancaV3ComResultado(storeId, osId, { categoria, motivo })` | **tela do gerente/bancada, não do Caixa** |

**Seleção de sessão autorizada (D-CAIXA-1):**
- A UI **sempre** envia o `sessaoId` escolhido; o servidor nunca escolhe. Com uma única sessão `propria`, pré-selecionar;
  com várias, o operador escolhe explicitamente (mostrar terminal + operador + horário de abertura).
- Sessão `propria: true` → recebe direto.
- Sessão de outro operador (ou sessão antiga sem autoria) → pedir o PIN do supervisor pelo fluxo canônico
  `/api/auth/admin` com `action = "caixa_os_sessao_compartilhada"` e `resource = "sessao:<storeId>:<sessaoId>"`
  (constantes em `lib/operacoes-v3/caixa-sessao-autorizacao.ts`); a autorização vale ~15 min (TTL do token) e
  só para aquela sessão. Pertencer à loja **não** basta.
- Sem sessão aberta → estado "Caixa fechado: abra o caixa no PDV" (não oferecer receber).
- Abrir caixa: a UI **sempre** envia `terminalId` para `/api/ops/caixa/abrir`; sem ele, a rota devolve qualquer
  sessão ABERTA da loja (`alreadyOpen`), possivelmente de outro operador — e o recebimento então pede supervisor.
- Sessões abertas pela rota oficial a partir desta versão gravam a autoria; sessões abertas antes ficam "sem
  operador registrado" e exigem supervisor (comunicar isso na UI).

**Recebimento integral e parcial:** valor ≤ saldo; enviar `saldoEsperado` (o saldo que a tela mostrou) — se mudou,
a recusa "O saldo desta OS mudou…" pede para atualizar. `operacaoId` gerado UMA vez por confirmação e reenviado em
retry (replay não cobra de novo; resposta traz `jaRegistrado`). Split de formas permitido. Sem desconto, estorno,
a prazo ou data retroativa no Caixa (essas ações recusam o perfil).

**Entrega com dispensa autorizada (D-CAIXA-2):**
- Só OS Pronta/Recebida e aprovada pela guarda financeira oficial (`entregavel` do resumo é a fonte; não recalcular no cliente).
- OS sem valor a cobrar só sai pelo Caixa com dispensa **pré-autorizada pelo gerente** (PIN de supervisor,
  `action = "os_entrega_sem_cobranca"`, `resource = "os:<storeId>:<osId>"`), feita antes, fora do Caixa.
  O resumo mostra "Entrega sem cobrança no caixa só com a dispensa autorizada pelo gerente" quando falta.
- O gerente da dispensa é revalidado na entrega: se perdeu o papel, o Caixa recebe "não tem mais um gerente
  autorizado" e é preciso nova autorização. Não há (ainda) revogação nem validade da dispensa.
- A dispensa **não perdoa saldo**: OS com valor a cobrar recusa a pré-autorização.
- O Caixa nunca envia `semCobranca` nem `dataEntrega` (o tipo de entrada nem tem esses campos).

**Controle de estoque por peça (#437):** `movimentaEstoqueV3` por peça — `true` movimenta, `false` nunca movimenta
(custo comercial fica separado, fonte `sem_movimento_os`), ausente = legado. Só gravar quando o operador escolher;
validado no servidor (Edição completa recusa valor inválido).

**Dados sensíveis:** respostas do Caixa não trazem payload da OS, senha, credenciais, fotos, checklist, diagnóstico,
custos ou peças; não buscar a OS completa por outras actions na tela do Caixa (`getOrdem` recusa o perfil).

**Estados de erro e bloqueios operacionais a desenhar:** caixa fechado · sessão de outro operador (pedir supervisor)
· sessão sem operador registrado · saldo mudou · período financeiro fechado · OS não liberada pela bancada · saldo
pendente · dispensa ausente · OS de outra loja (não encontrada) · perfil sem permissão · falha genérica com retry
seguro (mesmo `operacaoId`) · aviso pós-entrega de baixa de estoque pendente.

**Dependência da ativação futura de `Cancelada` (#440):** enquanto a migration não for autorizada, OS cancelada
continua com coluna `Aberto`; status exibido vem sempre do payload/hidratação (`statusV3FromOS`). KPIs de abertas e
filtros não devem duplicar regra no cliente — passam a excluir canceladas sozinhos quando a flag for ligada.

Fora do escopo desta atualização: protótipos B1/B2 (não modificados), C1–C5 (não iniciados).

### 5.2 Atualização OPS-V3-A3-SECURITY-CLOSURE-003 (2026-12-08) — muda contratos da Fase B

O estado mudou desde a 5.1:
- **#437 já está na `main`** (6c45d14).
- **#438 agora depende da #443** (consumo central do PIN de supervisor) — merge na ordem **#443 → #438**.
- Backend pronto, **sem UI**.

**Sessão de caixa — a MESMA regra vale no Caixa E no HUB de Operações** (imediato, misto/a prazo com entrada, estorno):
- sessão **própria** (aberta pelo usuário, autoria gravada por `/api/ops/caixa/abrir`) → direto;
- sessão de **outro operador** ou **legada** (sem autoria) → só com o PIN do supervisor escopado àquela sessão
  (`caixa_os_sessao_compartilhada` / `sessao:<storeId>:<sessaoId>`), consumido pelo helper central;
- `getCaixaSessaoAbertaV3` (HUB, Atendimento Rápido) devolve **só a sessão própria**; sem ela, `{ aberta: false }`
  ("abra o caixa"). A HUB **não** oferece mais a sessão de outro operador. Para usar uma sessão compartilhada, a
  Fase B precisa do pedido de PIN na HUB (hoje só existe o contrato no servidor);
- recusa no misto: `code: "sessao_caixa_nao_autorizada"` (nova); no imediato/estorno, mensagem "outro operador" /
  "não tem operador registrado".

**Impacto no deploy, para comunicar à loja:** sessões abertas **antes** do deploy ficam sem autoria. Receber em
qualquer uma delas, pela HUB ou pelo Caixa, passa a pedir supervisor.

Procedimento recomendado no dia:
1. Fechar o caixa e reabrir pelo PDV **com terminal**.
2. Sem `terminalId`, o `/abrir` devolve a sessão já aberta da loja (`alreadyOpen`) — mesmo a de outro operador — e
   ela **não** vira própria.

**Crédito no Caixa — `AUTHORIZED_CREDIT_DELIVERY=APPROVED` (Founder, GOAL OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004):**
- OS com saldo **já formalizado a prazo** por quem concede crédito (`lancarOSAPrazoV3` / recebimento misto —
  `operacoes.editarOs && gerarCobranca`; o perfil Caixa não tem) **sai pelo Caixa**: o resumo mostra
  `entregavel: true` e o novo campo `saldoAPrazo: { valor, vencimento }` — a UI precisa deixar claro que esse
  saldo **continua em aberto** (a entrega não quita, não cria movimento de caixa e não altera `aPrazoV3`).
- A decisão é a da guarda oficial recalculada sob a trava da OS: estorno/baixa que deixe o saldo acima do crédito
  autorizado, espelho `aPrazoV3` sem o marcador do servidor no título, ou título ausente ⇒ bloqueado.
- O Caixa continua sem formalizar crédito, ampliar limite, dispensar saldo ou mudar condições.
- Trilha: o evento `entrega_cliente` grava `canalEntrega` e, com crédito, `entregaAPrazo` (saldo, valor autorizado,
  vencimento, quem autorizou e quando).

**Revogação da dispensa** — `revogarEntregaSemCobrancaV3ComResultado(storeId, osId, { motivo })`. É tela do
gerente/bancada, com o gate `operacoes.entregarOs`, sem PIN (revogar só restringe).
- Só vale para dispensa **ativa e ainda não usada**. Dispensa usada (OS entregue / snapshot gravado) é recusada:
  nada retroativo.
- A dispensa fica `status: "revogado"` com `revogadoPorId/Nome`, `revogadoEm` e `motivoRevogacao`.
- A revogação gera uma cópia em `entregaSemCobrancaHistoricoV3` e o evento `entrega_sem_cobranca_revogada` na timeline.
- Corre sob a MESMA trava da entrega: ou entrega, ou revoga — nunca os dois.
- Uma nova autorização posterior substitui a dispensa revogada sem apagar o histórico.

**Lojas do PIN global (`SUPERVISOR_PIN_STORE_IDS`):**
- Com a lista definida, fora dela o PIN não emite e não é aceito. Isso vale para sessão compartilhada,
  pré-autorização e entrega pela dispensa (o resumo mostra `entregavel: false`).
- **Sem a lista, as duas ações NOVAS ficam DESLIGADAS em todas as lojas** (revisão independente, B-1):
  sessão de caixa de outro operador (HUB e Caixa) e dispensa de cobrança (pré-autorizar e entregar no
  caixa). O caixa PRÓPRIO e a entrega pela Operações não dependem da lista. Os consumidores ANTIGOS do PIN
  (estorno, descontos etc.) mantêm o contrato anterior sem a lista (F-3, decisão do Founder pendente).
- O resumo do caixa (`buscarOSNoCaixaV3`/`resumoOSNoCaixaV3`) revalida o supervisor da dispensa: supervisor
  rebaixado/removido → `entregavel: false` (B-3).
- Entrega pela Operações com nova dispensa por cima de uma pré-autorização ATIVA: a anterior vai para
  `entregaSemCobrancaHistoricoV3` com `substituidaEm`/`substituidaPorId` (B-5).
- Definir a variável em Production é decisão do Founder — ver `docs/security/SUPERVISOR_PIN_AUDITORIA_E_PROPOSTA_003.md` (#443).

**Novos estados a desenhar:** sessão de outro operador **na HUB** · entrega com saldo a prazo no Caixa (`saldoAPrazo`, saldo segue em aberto) · dispensa
revogada · loja sem PIN de supervisor habilitado.

### 5.3 Riscos residuais e decisões pendentes (SECURITY-CLOSURE-003)

| Item | Estado | Próximo passo |
|---|---|---|
| F-3 · PIN global sem vínculo supervisor↔loja | **P1 estrutural, contido** — ações novas exigem loja listada; consumidores antigos seguem abertos sem a lista | Founder: definir `SUPERVISOR_PIN_STORE_IDS` em Production e/ou autorizar a migration de vínculo (proposta em `docs/security/SUPERVISOR_PIN_AUDITORIA_E_PROPOSTA_003.md` §5, #443) |
| B-2 · posse da sessão fora da V3 | P2 pré-existente | PR própria: levar a regra própria/compartilhada/recusa (de `caixa-sessao-autorizacao.ts`) para `/api/pdv/receber-conta`, `/api/ops/caixa/operacao`, `recebimento-lote-service` e `lib/caixa/recebimento-cr-caixa.ts`, decidida dentro da transação |
| Crédito no caixa (`ALLOW_AUTHORIZED_CREDIT`) | **APPROVED** (Founder, SECURITY-004) — #438 entrega OS com saldo já formalizado a prazo | UI: mostrar `saldoAPrazo` (saldo segue em aberto) |
| Token escopado reutilizável por 15 min (mesmo usuário, loja, ação e recurso) | por desenho | — |
| Sessões abertas antes da rota oficial (sem `aberturaV3`) | deixam de ser "próprias" no deploy | Fechar e reabrir o caixa depois do deploy |

Nenhuma migration, flag ou backfill em Production neste GOAL.

### 5.4 Atualização OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004 (2026-12-08) — supervisor individual

Backend pronto em PR **DRAFT** (`claude/supervisor-pin-structural-004`). A migration aditiva **não** foi aplicada em
Production. Desenho: `docs/security/SUPERVISOR_PIN_ESTRUTURAL_004.md`; operação: `docs/security/RUNBOOK_SUPERVISOR_PIN_INDIVIDUAL_004.md`.
Protótipo 004 do Antigravity **não modificado**.

**O que muda para a UI:**
- O pedido de PIN (`POST /api/auth/admin`) aceita `supervisorId` opcional. A tela pode listar quem co-assina na loja
  com `GET /api/admin/supervisores` → `supervisores: [{ id, nome }]` (sem dados sensíveis).
  - Fluxo recomendado: escolher a pessoa e depois digitar o PIN.
  - Sem escolha também funciona quando o PIN casa com um único supervisor.
- **Novos estados a desenhar** no pedido de PIN:
  - `409 supervisor_required`: o PIN casa com mais de um supervisor, ou a loja tem muitos. A tela pede a escolha
    de quem está assinando e reenvia com `supervisorId`.
  - `423 supervisor_locked`: supervisor bloqueado por 15 min após erros seguidos.
  - `429`: muitas tentativas deste usuário; mostrar `retryAfterSeconds`.
  - `403 store_forbidden`: a loja não tem quem co-assine. Indicar ao ADMIN o cadastro de supervisor.
- As cinco rotas `app/api/vendas/[id]/corrigir*` aceitam `supervisorId` no corpo e devolvem os mesmos 401/409/423/429.
- **Tela nova de gestão** (Configurações → Segurança / Supervisores; layout a definir), sobre `GET/POST /api/admin/supervisores`
  com o header da loja:
  - "Meu PIN de supervisor": definir ou trocar com a **senha da conta**; 6–12 dígitos; validade e status em
    `minhaCredencial`.
  - "Supervisores da loja" (ADMIN): conceder vínculo, opcionalmente por ação, e revogar com motivo.
  - "PIN global nesta loja": `pinGlobalAceitoNaLoja`; ADMIN pode desligar com ao menos um supervisor válido (`loja_sem_supervisor`). Só a plataforma pode religar em loja própria explicitamente listada.
  - A própria pessoa pode revogar a credencial. A plataforma autoriza a redefinição. Mostrar a credencial como inativa até a pessoa confirmar a senha da conta e salvar outro PIN. Autorizações emitidas antes da revogação continuam inválidas.
- Crédito no Caixa (#438): o resumo traz `saldoAPrazo: { valor, vencimento }` com `entregavel: true`. Mostrar que o
  saldo **segue em aberto** (a entrega não quita).

**Contratos que a UI não pode quebrar:**
- O PIN nunca é guardado nem logado no cliente.
- `supervisorId` só escolhe **quem** assina; o servidor continua validando PIN, vínculo, pertença e papel.
- Não exibir se um PIN "já existe".
- Sessão compartilhada e dispensa no Caixa passam a funcionar **sem** `SUPERVISOR_PIN_STORE_IDS` quando a loja tem
  supervisor individual. Com o PIN global, continuam exigindo a loja listada.
- A mesma regra cobre F5, recebimento em lote, sangria, suprimento e o vínculo no Financeiro com sessão explícita (#445). Quando o servidor devolver `sessao_caixa_nao_autorizada` ou `sessao_nao_autorizada`, oferecer seleção de supervisor para aquela sessão. Reenviar a mesma chave de idempotência ao retomar. Ações com sessão fechada exigem que o operador selecione uma sessão aberta.

**Achados novos corrigidos (backend):** as rotas `corrigir*` ignoravam a lista de lojas (N-1) e não tinham limite de
tentativas de PIN (N-2).
