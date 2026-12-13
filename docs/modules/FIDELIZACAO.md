# Fidelização — Omni Loyalty (Clube) · especificação técnica

> **Estado (13/12/2026):** C0 concluído na branch `claude/omni-loyalty-c0-contracts` (worktree
> `.worktrees/omni-loyalty-goal-003`). Só contratos, motor puro, testes, atalho de menu oculto e
> documentação. **Nada ligado, nada persistido, nenhuma loja ativa.** Próximo gate: **C1 (schema)**.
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

## 5. C1 — rascunho do schema (SÓ DOCUMENTO; gate de autorização)

Aditivo, nenhuma tabela existente muda. Toda tabela com `storeId` e índice por loja. Centavos `Int`,
`CHECK` de não negativo, `GRANT` para o papel de runtime (padrão das migrations recentes).

| Tabela | Campos essenciais | Restrições |
|---|---|---|
| `loyalty_programs` | id, storeId, status, timezone, currentVersionId | único por `storeId` (V1) |
| `loyalty_rules_versions` | programId, number, status, effectiveFrom, rules JSONB, checksum, publishedAt/By | único (programId, number); versão publicada imutável |
| `loyalty_members` | storeId, programId, clienteId, status, tierCode, tierSince, tierExpiresAt, staffUserId, enrolledVia, referralCode | único (programId, clienteId); único (storeId, referralCode) |
| `loyalty_consents` | memberId, kind, granted, textVersion, channel, at, actorUserId | só inserção |
| `loyalty_lots` | memberId, kind, origin, sourceKey, amount, remaining, releaseAt, expiresAt, rulesVersionId, reversedAt | `0 ≤ remaining ≤ amount`; índice (memberId, expiresAt) |
| `loyalty_ledger_entries` | storeId, programId, memberId, kind, centavos, points, dayKey, idempotencyKey, sourceKey, rulesVersionId, lotAllocations JSONB, actor/approver, reason, at | **único (storeId, programId, idempotencyKey)**; só inserção |
| `loyalty_accrual_outbox` | storeId, sourceKey, request JSONB (`AccrualRequest`), status, attempts, processedAt | único (storeId, sourceKey) |
| `loyalty_events` | storeId, event, payload JSONB, occurredAt, consumedAt | sem consumidor na V1 |
| `loyalty_campaigns` / `loyalty_campaign_usage` | def JSONB (zod), status, contadores | orçamento esgotado → `ESGOTADA` |
| `loyalty_referrals` | referrer, referee, code, status, blockedReason | |
| `loyalty_perk_uses` | memberId, perkCode, usedAt, sourceKey, actorUserId | idempotente por `beneficio:*` |
| `loyalty_portal_activations` | memberId, codeHash, expiresAt, usedAt | C9 |

- **Ordem das migrations:** abertas hoje (#450, #452, #453, #454, #455, #398) vão até
  `20261213120000_saas_cadastro_self_service`. A do Clube nasce **depois** de todas
  (ex.: `20261214…_omni_loyalty_foundation`) e é reconferida no dia do C1.
- **Ordem de locks** na transação da venda: estoque → `ClienteCredito` → carteira do membro.
- **Merge de clientes:** V1 bloqueia quando os dois são membros.

## 6. Pontos de integração e gates

| Checkpoint | Arquivos | Gate | Conflito conhecido |
|---|---|---|---|
| C1 schema | `prisma/schema.prisma`, `prisma/migrations/*` | **autorização específica** | ordem com #450/#452/#453/#454/#455/#398 |
| C2 regras/ledger/campanhas | `lib/loyalty/server/**`, `app/api/loyalty/**` | — (após C1) | — |
| C3 outbox + OS + conciliação | adaptadores nos 3 caminhos da OS | — | — |
| C4 resgate no PDV | `lib/ops-upsert-venda.ts`, `app/api/ops/venda-persist/**`, sync offline | **autorização específica (core PDV)** + D1 para ativar | **#455 também altera `lib/ops-upsert-venda.ts`; #431 altera `venda-persist`** → C4 só depois deles |
| C5 estornos e merge | cancelamento, devolução, merge | — | — |
| C7 painel PDV e recibo | PDV piloto | após C4 | PDV piloto **não confirmado** (desenho no PDV Assistência) |
| C9 portal auth | `app/(public)/clube/**` (auth), sessão | D7 + homologação | — |
| Ativação em loja | env da loja | **autorização de produção** | — |
| WhatsApp automático | consumidor de `loyalty_events` | **homologação** | — |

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
