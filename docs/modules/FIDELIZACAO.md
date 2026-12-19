# Fidelização — Omni Loyalty (Clube) · especificação técnica

> **Estado (13/12/2026):** C0, C1, C2 e a parte isolada do C3 concluídos na branch
> `claude/omni-loyalty-c0-contracts` (worktree `.worktrees/omni-loyalty-goal-003`, PR #456 rascunho).
> Migration aplicada **só** em PostgreSQL descartável local. **Nada ligado, nenhuma rota, nenhuma tela,
> nenhuma loja ativa, nada em produção.** Próximo gate: **C4 (core do PDV, autorização específica)**.
>
> Decisões: Gate 0 / GOAL 002 · design aprovado no HUMAN GATE 1 (PDV Variante A, portal Variante B,
> HUB em 6 áreas, Configurações Essencial/Completo) · [ADR-0027](../decisions/ADR-0027-loyalty-resgate-desconto-tipado.md).
> Handoff do Codex: [FIDELIZACAO_HANDOFF_CODEX.md](FIDELIZACAO_HANDOFF_CODEX.md).

---

## 1. Princípios que não mudam

1. **Servidor é a autoridade.** O PDV mostra uma prévia; o commit recalcula com o mesmo motor
   (`computeQuote`). Se o máximo caiu: `QUOTE_STALE` e o operador confirma de novo (padrão ADR-0026).
2. **Saldo promocional não é dinheiro.** Resgate = desconto tipado e rateado (ADR-0027). Nunca forma de
   pagamento, nunca caixa/sangria/fechamento/recebível, nunca `ClienteCredito`/vale-troca (tPag 21).
3. **Fail-closed.** Sem env, desligado em todas as lojas. Resgate real também espera D1 (contábil/fiscal).
4. **Tudo configurável e versionado.** Regras publicadas são imutáveis; a venda grava a versão; a
   versão antiga continua valendo para documentos antigos.
5. **Dinheiro em centavos, taxas em bp, hora do servidor, dia civil no fuso do programa.**
6. **Uma loja por programa na V1** (`storeId` em toda tabela e toda consulta).

## 2. Estrutura do módulo

| Caminho | Conteúdo | Dono |
|---|---|---|
| `lib/loyalty/contracts/rules.ts` | `LoyaltyRulesV1` (zod) · N níveis · categorias · overrides · tetos · validade · liberação · Margin Guard · orçamento · matriz de combinações · funcionário · benefícios do nível · `PILOT_DEFAULT_RULES` | Claude Code |
| `lib/loyalty/contracts/errors.ts` | 20 códigos `LoyaltyErrorCode` + mensagem ao operador · `isLoyaltyError` (por `code`, nunca `instanceof`) | Claude Code |
| `lib/loyalty/contracts/ledger.ts` | lotes, lançamentos, chaves idempotentes `loyaltyKeys`, eventos, `AccrualRequest` (outbox) | Claude Code |
| `lib/loyalty/contracts/quote.ts` | `QuoteInput` / `QuoteResult` / `SaleLoyaltyRequest` | Claude Code |
| `lib/loyalty/contracts/campaigns.ts` | 5 campanhas do piloto (zod), uso, indicações | Claude Code |
| `lib/loyalty/contracts/member.ts` | membro, consentimentos, adesão, sessão do portal | Claude Code |
| `lib/loyalty/contracts/hub.ts` | DTOs de leitura do HUB, Configurações, OS e portal | Claude Code (consumido pelo Codex) |
| `lib/loyalty/contracts/permissions.ts` | `LoyaltyPermissions` derivadas de `EnterprisePermissions` (sem tocar `lib/auth`) | Claude Code |
| `lib/loyalty/contracts/index.ts` | **import único para o Codex** | Claude Code |
| `lib/loyalty/engine/*` | motor puro: `quote`, `wallet` (FEFO, tetos, datas), `tiers`, `guards`, `reversal`, `perks`, `versions`, `money`, `time`, `hash` | Claude Code |
| `lib/loyalty/engine/engine.test.ts` | 30 testes dos critérios de aceite | Claude Code |
| `lib/loyalty/fixtures/demo.ts` | dados de **demonstração** tipados (`origin: "DEMO"`, ids `demo-*`) | Claude Code |
| `lib/loyalty/flags.ts` | `isLoyaltyEnabledForStore`, `loyaltyHubNavEnabled` | Claude Code |
| `lib/navigation/dashboard-nav-items.ts` | atalho "Fidelização" só com `NEXT_PUBLIC_LOYALTY_HUB_NAV=1` | Claude Code |

## 3. Flags e acesso

| Controle | Padrão | Efeito |
|---|---|---|
| `LOYALTY_ENABLED_STORE_IDS` | vazio | allowlist de `storeId` (vírgula); `*` é ignorado |
| `LOYALTY_KILL_SWITCH=1` | — | desliga tudo, inclusive lojas da allowlist |
| `NEXT_PUBLIC_LOYALTY_HUB_NAV=1` | — | só mostra o atalho; não abre a rota |
| `canAccessPage("/dashboard/fidelizacao")` | `false` (rota desconhecida) | só autoridade de plataforma; **regra para admin/gerente da loja exige autorização (arquivo de auth)** |
| recurso `loyalty.program` em `store-business-capabilities` | **adiado** | adicioná-lo hoje mostraria um interruptor em Configurações com o módulo desligado |

## 4. Regras do motor (resumo executável)

Ordem do `computeQuote`: travas → linhas → base resgatável → tetos/FEFO/rateio → base de acúmulo →
taxa (nível ou produto → campanha maior substitui → Margin Guard) → cashback e pontos.

- **Base resgatável:** linhas de mercadoria elegível **com custo conhecido**, depois de cupom/troca/benefício.
- **Tetos:** normal `redeemPctBp` (25%); campanha `campaignRedeemPctBp` (50%); combinado
  `combinedRedeemCapBp` (50%) — nunca a soma. Arredonda para baixo ("até R$ 24,97").
- **Rateio:** maior resto, empate pelo menor índice; soma exata.
- **Margin Guard:** `(receita − custo − cashback)/receita ≥ 35%`, receita = linha após descontos de
  campanha; o cashback **usado** não entra (já foi custo da venda que o gerou). Taxa limitada desce em
  passos de 1 p.p. Sem custo = sem cashback e sem resgate (`SEM_CUSTO`).
- **Campanha de cashback:** substitui a taxa do nível quando maior, limitada a 20%. Nunca soma.
- **Cashback por linha:** meio para cima. **Pontos:** milésimos por real, somados e arredondados uma
  vez, teto diário de 150 no dia civil do fuso do programa (hora do servidor).
- **A prazo:** só a parte paga no ato pontua (R$ 40 PIX + R$ 60 a prazo → base R$ 40).
- **Níveis:** quantidade livre; meta de pontos **e** dias distintos de compra na janela de 12 meses;
  promoção vale a partir da compra seguinte; revisão cai no máximo 1 nível.
- **Lotes:** validade conta da **liberação** (venda +7 dias; bônus da OS na entrega; indicação +7 após a
  liberação do indicado). Consumo FEFO. Estado por data (sem job).
- **Estorno:** primeiro do lote gerado, depois do saldo disponível (FEFO); o resto é `PERDA_ABSORVIDA`.
  Cashback usado volta no lote original, ou em lote novo de 30 dias se faltam menos de 15.
- **OS:** um acúmulo só, quando quitada **e** entregue, na maior das duas datas (`osAccrualEffectiveAt`),
  pelos 3 caminhos de pagamento (PDV, recebimento misto, F9).
- **Funcionário:** pode ser membro (`allowStaffMembers`); nunca concede nem aprova benefício para a
  própria carteira (`SELF_BENEFIT_FORBIDDEN`); outro supervisor com PIN individual libera.
- **Estados do programa:** ATIVO · ACUMULO_PAUSADO (resgata, não acumula) · ENCERRANDO (só resgate) · ENCERRADO.
- **Offline:** sem uso de saldo, cupom ou troca (`OFFLINE_BLOCKED`); pontuação no sync.
- **Benefícios do nível** (§2): película, check-up, limpeza, prioridade, ofertas, kit. Configuração
  simples por nível (`perks`), sem automação: o atendente registra o uso (`beneficio:{perk}:{membro}:{uso}`).
  Benefício manual nunca vira saldo nem dinheiro.

### 4.1 Critérios de aceite cobertos por teste (`engine.test.ts`)

| Critério (§2 / Gate 0) | Teste |
|---|---|
| Base R$ 100: até R$ 25 normal; até R$ 50 com campanha; nunca R$ 75 | "base R$ 100…" |
| Combinação negada por padrão | "cupom + troca de capinha não combinam" |
| Cliente novo adere e usa a troca na mesma visita | "cliente novo adere…" |
| Funcionário sem autobenefício | "funcionário não concede…" |
| 23:50 e 00:10 em dias diferentes | "23:50 e 00:10…" |
| Devolução após liberação: estorna até o saldo, resto é perda | "devolução depois da liberação…" |
| N níveis sem migration | "N níveis…" |
| Versão antiga vale para venda antiga; diff do rascunho | "rascunho v4…", "vale a versão vigente…" |
| A prazo: só o pago no ato | "a prazo…" |
| OS R$ 400 → 200 → 150 pontos → Bronze + bônus R$ 15 na entrega | "OS de R$ 400…" |
| Hidrogel R$ 60 com R$ 15 → paga R$ 45, ganha R$ 4,50 | "Marina…" |
| Canvas: máx R$ 24,97 · caixa R$ 129,70 · previsto R$ 8,15 | "versão vigente v3…" |
| Quote desatualizado/expirado | "saldo usado em outro caixa…", "quote expirado…" |
| Flag fail-closed | "flag fail-closed…" |

> **Por que R$ 8,15 e não R$ 8,47:** a demo roda na versão vigente **v3** (cabos Gold VIP 6%). O
> rascunho **v4** sobe para 7% (a matriz mostra "ALTERADO"), que daria R$ 8,47. Os padrões do piloto
> (`PILOT_DEFAULT_RULES`) já usam 7%. Não há correção a fazer no canvas.

## 5. C1–C3 — persistência, fila e reconciliação (entregue em 13/12/2026)

### 5.1 C1 — schema e migration aditiva

Migration `prisma/migrations/20261214090000_omni_loyalty_foundation/` (+ `down.sql`), ordenada depois
de todas as migrations abertas (#398, #450, #452, #453, #454, #455 — aplicada em cada uma, rc=0).
**Só aditiva:** 17 tabelas novas, nenhuma tabela existente muda, nenhuma linha é criada para lojas
existentes (programa só nasce por `createProgram`, desligado). Dinheiro em centavos `Int`.

| Tabela | Papel | Integridade no banco |
|---|---|---|
| `loyalty_programs` | um por loja | `enabled=false` ao nascer |
| `loyalty_rules_versions` | regras versionadas | publicada exige `effectiveFrom`, `publishedAt` e `simulatedChecksum = checksum` (NOT NULL); gatilho: só rascunho muda; publicada → cancelada só se ainda não começou |
| `loyalty_members` | membro sobre `Cliente` da mesma loja | gatilhos: sem DELETE, loja/programa/cliente imutáveis, cliente da mesma loja |
| `loyalty_consents` | consentimentos versionados | append-only |
| `loyalty_lots` | lotes de cashback/campanha | `0 ≤ remaining ≤ amount`; gatilho: só `remainingCentavos`/`reversedAt` mudam; sem DELETE |
| `loyalty_ledger_entries` | ledger | append-only (inclui TRUNCATE); sinal por tipo; `AJUSTE` exige motivo e aprovador ≠ ator; único `(storeId, programId, idempotencyKey)` |
| `loyalty_tier_history` | promoções, renovações, rebaixamentos | append-only, idempotente |
| `loyalty_campaigns` | 5 tipos, motor único | `granted ≤ budget`, `uses ≤ maxUses`, formato do cupom |
| `loyalty_benefit_uses` | cupom, troca, benefício do nível | `PERK` ⇔ `perkCode`; mesmo escopo (gatilho) |
| `loyalty_referrals` | indicações | não indica a si mesmo; mesmo escopo (gatilho) |
| `loyalty_portal_codes` / `loyalty_portal_sessions` | portal (C9) | só estrutura; sem rota |
| `loyalty_accrual_requests` | fila de acúmulo/estorno | único `(storeId, sourceKey)` |
| `loyalty_events` | eventos de domínio | único `(storeId, eventKey)`; sem consumidor na V1 |
| `loyalty_audit_logs` | auditoria | append-only |
| `loyalty_alerts` / `loyalty_reconciliation_runs` | observabilidade | alerta único por `(programId, fingerprint)` |

FKs compostas `(memberId, programId, storeId)` e `(programId, storeId)` impedem misturar lojas.
`scripts/loyalty/prepare-pg.mjs` (só loopback, banco `loyalty_*`) monta a base da `origin/main`, aplica,
confere drift zero, tabelas existentes intactas, 17 tabelas vazias, 11 gatilhos, CHECKs e `--down-up`.

### 5.2 C2 — serviços (`lib/loyalty/server/**`, sem rota nem tela)

| Arquivo | Conteúdo |
|---|---|
| `db.ts` | transação READ COMMITTED; `lockMember` (`FOR UPDATE`, escopo da loja); `utc()` para SQL cru |
| `program.ts` | programa, rascunho → simulação → publicação (checksum), agendada cancelável, `versionInEffect`, `loadActiveContext` fail-closed |
| `wallet.ts` | crédito em lote, resgate FEFO, estorno total/proporcional + `PERDA_ABSORVIDA`, restauração do resgate, ajuste com 2º supervisor, extrato por data |
| `tiers.ts` | promoção, revisão no vencimento (renova, promove ou cai ≤ 1 nível) |
| `members.ts` | adesão idempotente (trava consultiva), consentimentos, bloqueio auditado |
| `campaigns.ts` | 5 campanhas, orçamento por `UPDATE` condicional (esgota sozinho), cupom/troca/benefício, indicação com antifraude |
| `quote.ts` | quote do servidor; `commitSaleRedeem` recalcula com o membro travado (`QUOTE_STALE`) |
| `events.ts` | eventos idempotentes, auditoria, alertas, log sem PII |

### 5.3 C3 — fila, recuperação e reconciliação

- `accrual-snapshot.ts` (puro): no commit congela taxa/pontos por linha com a versão vigente; o
  processador aplica as mesmas fórmulas (teste: snapshot = motor do PDV).
- `accrual.ts`: `enqueueSaleAccrual` / `enqueueOsAccrual` / `enqueueReversal` são chamados **dentro da
  transação do commit** (hook para o C4). OS deduplicada entre PDV, misto e F9 por `os:{osId}`; data
  efetiva = maior entre quitação e entrega. `processAccrualQueue`: claim `FOR UPDATE SKIP LOCKED`,
  recupera `PROCESSANDO` parado, erro com backoff (30 s → 6 h, 8 tentativas), loja desligada adia sem
  gastar tentativa, `requeueAccrual` auditado. Cancelamento antes do acúmulo marca o original como
  `IGNORADO`; devolução antes do acúmulo espera.
- `reconcile.ts`: lote × lançamentos, pedidos travados/com erro/atrasados, evento ausente, nível vencido,
  orçamento mensal; alertas deduplicados que se resolvem sozinhos; `runTierReviews` por data.
- **Sem cron obrigatório:** saldo, vencimento e liberação são calculados por data na leitura. A fila e a
  reconciliação são funções chamáveis por rota, ação ou job quando existirem (C4+).

### 5.4 Testes de persistência (PostgreSQL 17 descartável, migrations reais)

| Suíte | Casos |
|---|---|
| `test/loyalty/c2-carteira.pg.test.ts` | 22: resgate concorrente (8 caixas, 1 vence), mesma chave em paralelo, orçamento concorrente (10 → 3), cupom `maxUses`, rollback, vencimento/pendente, tetos 25/50%, `QUOTE_STALE`, estorno total e proporcional, restauração, ajuste, bloqueio, ledger/lote imutáveis, isolamento por loja, versões |
| `test/loyalty/c3-fila.pg.test.ts` | 11: dedupe, OS por 3 caminhos, teto diário 23:50/00:10, 4 workers em paralelo, cancelamento antes/depois, devolução parcial, recuperação/reprocesso, kill switch, campanha sem orçamento, indicação, reconciliação |
| `lib/loyalty/server/accrual-snapshot.test.ts` | 7 (unitário, sem banco) |

Rodar local: `LOYALTY_TEST_DATABASE_URL=postgresql://user@127.0.0.1:PORTA/loyalty_x node scripts/loyalty/prepare-pg.mjs`
e depois vitest com `LOYALTY_TEST_DATABASE_URL`, `DATABASE_URL` e `DIRECT_URL` no mesmo banco. Na CI o
grupo `loyalty_pg_ci` está no manifesto de `scripts/ci/run-root-pg-suites.mjs` (preparo "aparelhos").

- **Ordem de locks** na transação da venda (C4): estoque → `ClienteCredito` → carteira do membro.
- **Merge de clientes:** V1 bloqueia quando os dois são membros.

## 6. Pontos de integração e gates

| Checkpoint | Arquivos | Gate | Conflito conhecido |
|---|---|---|---|
| C1 schema ✅ | `prisma/schema.prisma`, `prisma/migrations/*` | autorizado só para banco descartável; **produção: autorização própria** | ordem com #450/#452/#453/#454/#455/#398 (aplicada sobre cada uma; conflito só textual no `schema.prisma`) |
| C2 regras/ledger/campanhas ✅ | `lib/loyalty/server/**` (rotas `app/api/loyalty/**` ainda não) | — | — |
| C3 fila + OS + conciliação ✅ (parte isolada) | `lib/loyalty/server/accrual.ts`, `reconcile.ts`; **chamada nos 3 caminhos da OS e na venda = C4** | — | — |
| C4 resgate no PDV | `lib/ops-upsert-venda.ts`, `app/api/ops/venda-persist/**`, sync offline | **autorização específica (core PDV)** + D1 para ativar | **#455 também altera `lib/ops-upsert-venda.ts`; #431 altera `venda-persist`** → C4 só depois deles |
| C5 estornos e merge | cancelamento, devolução, merge | — | — |
| C7 painel PDV e recibo | PDV piloto | após C4 | PDV piloto **não confirmado** (desenho no PDV Assistência) |
| C9 portal auth | `app/(public)/clube/**` (auth), sessão | D7 + homologação | — |
| Ativação em loja | env da loja | **autorização de produção** | — |
| WhatsApp automático | consumidor de `loyalty_events` | **homologação** | — |

### 6.1 Pendências do C4 em diante (nada disto foi feito)

- **Venda (C4, core do PDV):** chamar `commitSaleRedeem` e `enqueueSaleAccrual` dentro da transação de
  `lib/ops-upsert-venda.ts` / `app/api/ops/venda-persist/**`, depois de #455 e #431; sincronização
  offline (resgate offline continua bloqueado pelo motor; acúmulo entra pelo enfileiramento ao sincronizar).
- **OS (C4/C5, Operações/Financeiro):** chamar `enqueueOsAccrual` nos 3 caminhos (PDV, recebimento misto,
  F9) e `enqueueReversal` em cancelamento e devolução. A deduplicação já está pronta.
- **Rotas e acesso:** `app/api/loyalty/**`, regra de acesso de `/dashboard/fidelizacao` (arquivo de auth)
  e o chamador de `processAccrualQueue` / `reconcileProgram` / `runTierReviews`.
- **PDV (C7):** recibo e desconto do indicado no PDV.
- **Orçamento mensal do programa:** a reconciliação só alerta (`ORCAMENTO_MENSAL`); pausa automática não existe.
- **Implantação:** papel de runtime e GRANTs das 17 tabelas (gate separado, como nas migrations
  anteriores); migration em produção só com autorização; D1 contábil/fiscal antes de ligar o resgate.

PR aberta que toca arquivo deste C0: **#273** (rascunho de 23/10, `dashboard-nav-items.ts`). O C0 só
acrescenta um bloco antes de "Relatórios"; conflito, se houver, é textual e trivial.

## 7. Desktop Windows, teclado e foco

- Janela do OmniGestão Desktop: 1366×860 (mín. 1024×640). Em tela 1366×768 maximizada sobram
  **~689 px** de altura: a Variante A cabe com totais e pagamento visíveis; o carrinho rola (já previsto).
- O desktop só captura Ctrl+Shift+Alt+(V/R/I). F1–F12 e Ctrl+letra ficam com a página.
- **Atalho do Clube:** escolher no C7 uma combinação livre do mapa de teclas do PDV (ex.: Alt+C), sem
  reusar F-key do PDV. Foco: cliente → Clube → pagamento; Enter confirma "Usar"; Esc fecha sem aplicar.
- Estado `QUOTE_STALE`: pagamento travado (`aria-disabled`) até o operador escolher; anunciar em `aria-live`.
- Alvos de toque: nada menor que 24 px; checkbox nativo do canvas vira `Checkbox` do shadcn com a linha
  inteira clicável; botões ≥ `h-8`.

## 8. Tema e gráficos

- Séries por papel fixo: **emitido = `--chart-1`**, **usado = `--purple`** (aliases
  `--loyalty-series-emitido` / `--loyalty-series-usado` a criar no C6, no escopo do HUB).
- Validado (validador de paleta): claro passa tudo; Black Edition passa separação e contraste.
- **Lacuna pré-existente:** `.midnight` não define `--chart-1…5` e herda os vermelhos do tema claro
  (emitido com contraste 2,41:1). Mitigação no HUB: valores escritos e "Ver tabela". Correção definitiva
  = tokens de gráfico no `.midnight` = infraestrutura global de tema → **autorização própria**.
- Saldo por vencimento: sequencial de uma cor (`--chart-1` 100/60/30% sobre o card), rótulos diretos.

## 9. Pendências de decisão (não bloqueiam o C0)

- **D1** contábil/fiscal do desconto e do passivo — bloqueia ativar o resgate.
- **PDV piloto** — confirmar com o Founder (desenho no PDV Assistência).
- **Calibração** — consulta de calibração em produção só com autorização.
- **Regra de acesso** da rota `/dashboard/fidelizacao` — arquivo de auth, autorização.
- **Tokens de gráfico no `.midnight`** — infra global de tema, autorização.
