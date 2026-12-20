# OPS-V3-FOUNDATION-COMPLETENESS-A2-001 — Relatório final

> Branch `claude/ops-v3-foundation-completeness-a2-001`, **dependente** da A1
> (`claude/ops-v3-critical-integrity-a1-001` @ `3827b4f`, PR #434 draft).
> Planos e decisões de produto: `PLANOS_E_DECISOES_A2.md` (mesma pasta).
> Nada aqui foi publicado em Production; nenhuma migration; nenhum merge.

---

## 1. O que mudou (por etapa)

### Etapa 0 — Prontidão da A1

- N02 reavaliado com usuário **financeiramente autorizado** (GERENTE): o patch genérico
  `updateOSPayload` agora recusa `faturamento*`, `entregue` e `cancelada` para qualquer papel. Esses
  estados só mudam pelas actions oficiais (entrega, recusa, cancelamento), que têm guarda própria.
- A recusa de orçamento reenviado pelo HUB (`reprovar_orcamento`) cancelava o título **já recebido**
  (N02b). Corrigido: o callback de cancelamento trava o título (`travarTituloContaReceber`, ordem
  OS → título) e recusa quando há pagamento (`pago`/`estornado` ou soma do histórico > 0). Teste PG
  falha sem a guarda.
- A1 continua draft, com CI verde; a A2 vive numa branch dependente.

### Etapa 1 — N03 (guarda de entrega unificada)

- Todos os escritores de `entregue` (status legado `updateOSStatus`, patch genérico, HUB e V3/V4)
  passam pela entrega oficial (`registrarEntregaV3`). Cobertos: quitada, saldo aberto, parcial,
  a prazo autorizado, garantia e cortesia.
- Cancelamento legado usa `cancelContaReceber({ exigirSemRecebimento: true })`.

### Etapa 2 — F12 (DTO de listagem)

- `listOrdens` devolve `projetarOSListagem` (`lib/operacoes/os-listagem-dto.ts`): sem senha,
  credenciais, fotos e assinaturas.
- `getOrdem` (detalhe) exige `hubs.operacoes` na loja da sessão. O Caixa é negado.

### Etapa 3 — F13 / F14 / F15b / F18b

- **F13** — Erros legíveis em produção: `comResultadoV3` + `ResultadoAcaoV3`. Ações com resultado
  devolvido: status, entrega, retry de estoque e Atendimento Rápido. O cliente usa `valorOuErroV3`.
  Erros com `digest` (redirect/notFound) são relançados.
- **F14** — OS obsoleta: `useOrdemV3` prende a OS carregada à chave `loja:id`. Trocar de seleção
  nunca expõe a OS anterior como interativa. O PDV de Serviço não afirma "nenhuma OS" durante a
  primeira carga.
- **F15b** — Datas civis (sem −1 dia em UTC-3) e rascunho preservado quando só o `atualizadoEm`
  muda.
- **F18b** — `lib/operacoes-v3/limites-entrada-model.ts`: Zod e teto de bytes (256 KB) nas actions
  de checklist, senha/acessórios, diagnóstico, orçamento (salvar/corrigir), técnico e checklist
  técnico. Os limites ficam bem acima do uso real; a recusa é um `Error` simples com o campo.

### Etapa 4 — `baixaEstoqueV3` e retry

- Política **inalterada**. Teste de caracterização prova que o adapter ignora a flag.
- Plano tri-estado em `PLANOS_E_DECISOES_A2.md` (decisão D-ESTOQUE).
- **F11c** — Entrega com baixa falha devolve `aviso` (V3 `PosVendaV3` e V4 `runWrite`). O retry da
  V4 traz o motivo real. Prova PG: estoque 10 → aviso → retry → 9 → replay `already_consumed`.

### Etapas 5, 6 e 7 — Planos

- Caixa RBAC (D-CAIXA-1/2): só plano.
- Enum `Cancelada` (D-ENUM): plano de migration aditiva, backfill e rollback, sem migration.
- Atendimento Rápido:
  - integração ao fluxo oficial avaliada;
  - cliente duplicado no reenvio concorrente exige D-AR-CLIENTE;
  - fonte única de garantia e escrita em leitura: plano, **não removido** (inseguro hoje, ver plano).

### Etapa 8 — F05–F08, F10, F16

| Item | Estado na A2 |
|---|---|
| F05 Toolbar de impressão/recibo fora do skin V3 | Corrigido (`styles.skin` no toolbar `data-no-print`) |
| F06 Layout/densidade | **Pendente — Antigravity** (redesign) |
| F07 KPIs divergentes (`os-derive` × libs V3) | **Pendente — Antigravity** (exige unificar a fonte do KPI na tela nova) |
| F08 Índice de etapa fora do intervalo + `!` | Corrigido (`NovaOSEnterpriseModalV3`, `EdicaoCompletaOSDialog`) |
| F10 Atalho "Anexos" sem destino | Corrigido (vai para "Fotos" / prova de entrada) |
| F10b Editor de QC na V3 (a V4 tem) | Pendente — Antigravity |
| F16 Documento da OS | Corrigido: telefone zerado da loja some; nome da peça; declaração do cliente depende de entregue/não entregue; placeholder "fase futura" removido da etiqueta |
| F16b Cabeçalho da loja no recibo V3 | Pendente — Antigravity |

---

## 2. Gates

| Gate | Resultado |
|---|---|
| TypeScript (`npm run typecheck`) | ✅ exit 0 (rodada final). Uma rodada intermediária acusou 2 × TS2367 em `operacoes.ts`: comparações `effective !== "entregue"` que viraram redundantes depois do retorno antecipado da N03. As cláusulas foram removidas, sem mudança de comportamento |
| ESLint (arquivos alterados) | ✅ 0 erros (1 aviso pré-existente em `app/actions/operacoes.ts`) |
| Build (`npm run build`) | ✅ exit 0 (`Compiled successfully`; as 3 linhas `[auth] authentication_failed` do prerender também aparecem no build da A1) |
| Unit `lib/operacoes*` + `components/operacoes-v3` + `components/operacoes-v4-preview` | ✅ 2068 passam; as 3 falhas são dos 2 arquivos que exigem PG (`workspace-actions.pg`, `entrada-readback.integration`), que passam no runner PG |
| `limites-entrada-model.test.ts` | ✅ 3/3 (com os casos do P2-3) |
| `os-listagem-dto.test.ts` | ✅ 5/5 |
| `os-estoque.test.ts` (com caracterização) | ✅ 14/14 |
| PG — manifesto CI inteiro (`run-root-pg-suites.mjs`, cluster descartável loopback) | ✅ `SUITES_PG_OK`, cobertura 19/19 suítes. 12 grupos, **367/367**: fluxo 41, 006 18, 007 13, FRG 77, A1 17, A2 19, aparelhos 52, comercial 78, legacy-upgrade 5, pre-migration 7, trocas 32, gastos 8 |
| PG A1 + A2 depois das correções da revisão (bancos novos) | ✅ A1 17/17 · A2 19/19 |
| `hardening-p1-transitivos.pg.ts` (misto) | ✅ 19 falhas / 90 passam. Conjunto de falhas **idêntico** ao da base A1 (pré-existentes, `diff` vazio). As 13 falhas novas causadas pela N03 foram resolvidas na fixture |
| Raiz sem PG (`test:root:sem-pg`) × A1 | ✅ sem regressão. A2: 12714 passam / 369 falham. A1: 12707 / 365. Na comparação por nome, 4 falhas existem só na A2: varreduras estáticas `multi-loja-no-hardcoded-fallback` (3), `ops-inventory-sync-safety`, `whatsapp-legacy-quarantine`, todas por *timeout de 5 s* sob carga. Isoladas, passam 13/13. 1 falha existe só na A1 (`next/font/google`, flaky de fonte). O resto é o conjunto pré-existente |
| `git diff --check` | ✅ limpo (antes dos commits) |
| Revisão independente | ✅ APPROVE_WITH_NOTES, sem P0/P1. P2 tratados na §3 |
| CI da PR | ⏳ |

---

## 3. Revisão independente (subagente, somente leitura)

**Veredito: APPROVE_WITH_NOTES. Nenhum P0/P1.**

Conferido sem defeito: N03, recusas do patch genérico, cancelamento legado, N02 residual, F12 (sem
perda de dados nos writers V2; V3/V4 usam o detalhe), F15b, F13 (só `Error` simples atravessa;
`digest` relançado) e tokens.

| Achado | Tratamento |
|---|---|
| P2-1 `\D` virou `D` em 2 regex editadas por script (`operacoes.ts` telefone do Omni, `print-model.ts` `telefoneRealV3`) | **Corrigido**. Varredura de todas as linhas adicionadas: só essas duas tinham perdido a barra |
| P2-2 `GET /api/ops/ordens` e `GET /api/ordens-servico` ainda devolvem o payload inteiro | **Pendente explícito.** As duas exigem `hubs.operacoes`, o mesmo gate do detalhe, então não há escalonamento de papel. `/api/ops/ordens` tem `PUT` usado por leitura-e-regravação do store legado, e projetar o GET arrisca perda de dados. Tratar junto com a desativação das rotas legadas |
| P2-3 Limite F18b de 200 caracteres e sem `null` em `descricao`/`nome` de linha poderia travar orçamento legado | **Corrigido**: `textoLongo.nullish()` + teste de orçamento legado (nulo/300 caracteres) e do teto |
| P2-4 Reentrega após reabrir não recriaria a garantia operacional | **Não reproduzível**: `entregue` é final no fluxo legado (`assertOperacaoStatusTransition`) e na máquina V3 (`entregue: []`). Nenhum escritor reabre OS entregue. Sem mudança |
| P2-5 Corrida "recusa do orçamento × lote PDV que só trava o título" sem teste concorrente | **Pendente explícito.** A guarda usa o mesmo protocolo (`travarTituloContaReceber` sob a trava da OS) do cancelamento, provado nas duas ordens (`A_le_antes`/`B_trava_antes`) em `hardening-p1-transitivos`. Hoje só há teste sequencial para a recusa |
| Nit: `omni.chamadas.length <= 1` no duplo clique | **Corrigido** (`toHaveLength(1)`) |
| Nit: `OSWorkspaceV3` mostrava "OS não encontrada" por um render ao trocar de OS (efeito do F14) | **Corrigido**: `useOrdemV3` informa "carregando" até a resposta da nova chave; o erro também fica preso à chave |
| Nit: `faturarOS` (`lovable/api/os.ts`) cria a Venda antes da entrega, que agora pode ser recusada | Pendente (sem chamador na UI; pré-existente) |
| Nit: `entregarPeloContratoOficial` ignora `options.appendTimeline` | Documentado (a entrega oficial grava o próprio evento `entrega_cliente`) |
| Nit: vencimentos antigos (meia-noite UTC) continuam um dia antes na tela | Documentado (só os novos ficam certos; sem backfill) |
| Nit: impressão do V2 antes do `fetchOrdem` responder sai sem senha/assinaturas | Pendente (UI legada) |

---

## 4. Campos do relatório final

| Campo | Valor |
|---|---|
| A1_PUBLICATION_READY | **SIM** (técnico). PR #434 draft, CI verde (9 pass / 1 skip). N02 reavaliado com usuário autorizado. Merge depende de autorização |
| A2_BASE | `claude/ops-v3-critical-integrity-a1-001` @ `3827b4f` (branch dependente; mergear A1 → A2) |
| DELIVERY_GUARD_UNIFIED | **SIM**: Kanban, HUB, patch genérico e V3/V4 entregam só por `registrarEntregaV3`. Testado: quitada, saldo, parcial, a prazo, garantia, cortesia, duplo clique, isolamento |
| AUTHORIZED_FINANCIAL_PATCH_SAFE | **SIM**: patch genérico recusa `faturamento*`/`entregue`/`cancelada` até para ADMIN/GERENTE. A recusa do orçamento reenviado não cancela título recebido (N02b) |
| SENSITIVE_LIST_DTO | **SIM** para `listOrdens`/`listOS` (Server Actions da V2/V3/V4). Pendente: `GET /api/ops/ordens` e `GET /api/ordens-servico` (mesmo gate `hubs.operacoes` do detalhe; P2-2) |
| SERVER_ACTION_ERRORS | **SIM**: status, entrega, retry de estoque e Atendimento Rápido com resultado devolvido; F18b com mensagens operacionais |
| STALE_OS_PROTECTION | **SIM**: OS presa à chave `loja:id`, sem "OS não encontrada" transitório |
| CIVIL_DATES | **SIM** para gravações novas. Vencimentos antigos (meia-noite UTC) sem backfill |
| DRAFT_PRESERVATION | **SIM**: o rascunho sobrevive a mudança só de `atualizadoEm`; limpo após salvar com sucesso |
| STOCK_FLAG_PLAN | **PLANO** (D-ESTOQUE). Política inalterada, caracterizada por teste |
| STOCK_RETRY | **SIM**: aviso na entrega + retry com motivo real (V4). A V3 aponta para a execução (botão V3 = Antigravity) |
| CASHIER_RBAC_PLAN | **PLANO** (D-CAIXA-1/2), sem código |
| CANCELLED_STATUS_MIGRATION_PLAN | **PLANO** (D-ENUM): migration aditiva, backfill, flag e rollback. Nenhuma migration na A2 |
| QUICK_SERVICE_IDEMPOTENCY | **PARCIAL**: cobrança, OS e retomada idempotentes (A1). Cliente "novo" duplicado no reenvio **concorrente** depende de D-AR-CLIENTE |
| WARRANTY_INTEGRATION | **PLANO**: escrita em leitura mantida de propósito (escritores filtram `ativa` sem `dataFim`). Ordem segura documentada |
| FUNCTIONAL_P1_FIXED | N03, N02b, F11c, F12 (Server Actions), F13, F14, F15b, F18b, F05, F08, F10, F16 |
| P0_REMAINING | Nenhum conhecido no escopo |
| P1_REMAINING | F11b (D-ESTOQUE); F06/F07 (Antigravity); 19 falhas pré-existentes do `hardening-p1-transitivos` (já na base) |
| PREEXISTING_TEST_FAILURES | Misto: 19 (igual à base A1). Raiz sem PG: mesmo conjunto da A1, mais/menos flakies de timeout e de fonte (§2) |
| TESTS | Ver §2. Nenhum teste desabilitado ou enfraquecido. Asserções migradas para o caminho oficial ficaram mais fortes (revisão confirmou) |
| CI | PR #435: checagens em execução na abertura (ver a PR) |
| INDEPENDENT_REVIEW | APPROVE_WITH_NOTES (0 P0/P1; P2-1/P2-3 corrigidos; P2-4 não reproduzível; P2-2/P2-5 pendentes explícitos) |
| PR | #435 (draft, base `claude/ops-v3-critical-integrity-a1-001`) |
| PRODUCT_DECISIONS_REQUIRED | D-ESTOQUE · D-CAIXA-1 · D-CAIXA-2 · D-ENUM · D-AR-CLIENTE (detalhe em `PLANOS_E_DECISOES_A2.md`) · merge A1 → A2 |
| READY_FOR_ANTIGRAVITY | **SIM, depois do merge A1 → A2.** Contratos de ação, erros, DTO e limites estáveis. Itens visuais pendentes listados na Etapa 8 |
| FINAL_VERDICT | **A2 PRONTA PARA REVISÃO (draft).** Fundação funcional completa no escopo autorizado. O restante depende das 5 decisões de produto |
