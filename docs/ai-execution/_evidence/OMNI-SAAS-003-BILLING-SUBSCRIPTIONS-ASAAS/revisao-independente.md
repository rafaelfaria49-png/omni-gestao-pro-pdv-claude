# OMNI-SAAS-003 · Revisão independente

**Revisor:** subagente independente, somente leitura (não rodou testes, typecheck nem npm).
**Foco:** concorrência, dinheiro, autorização, incerteza externa e máquina de estados.

## Rodada 1 — REQUEST_CHANGES

| # | Achado | Correção | Teste PG |
|---|---|---|---|
| P1-1 | **Revogação repetida.** O estorno era reaplicado a cada conciliação e empurrava `limitedSince`, de modo que a janela de 24 h do caixa nunca fechava. | `estornoJaRegistrado` (via `estornadoEm`) não repete a revogação. `limitedSince` passa a ser gravado com `COALESCE` e nunca avança. | "P1-1: estorno conciliado de novo…" |
| P1-2 | **Chaves diferentes para Pix e cartão** na mesma geração permitiam duas recorrências. Além disso, o cron não vinculava a assinatura que conciliava. | <ul><li>Chave única `contrato:<org>:<g>`; tipo divergente na mesma chave volta `ocupada`.</li><li>Cartão é recusado com Pix ativo.</li><li>Checkout expirado só abre nova geração com conciliação bem-sucedida.</li><li>O cron vincula a assinatura conciliada (`apenasVincular`).</li></ul> | "P1-2: Pix incerto bloqueia o cartão…" e "P1-2: Pix e cartão ao mesmo tempo…" |
| P1-3 | **Incertos órfãos.** Cancelamento ou checkout incerto nunca era conciliado e a tela escondia "Cancelar". | <ul><li>O cron retoma o cancelamento (guarda: mesma assinatura e mesma geração) e manda para revisão após 3 tentativas.</li><li>Checkout incerto vai para revisão depois da validade.</li><li>A UI mantém "Cancelar".</li></ul> | "P1-3: cancelamento sem prova…" e "P1-3: checkout de resultado incerto…" |
| P2-1 | Snapshot antigo regredia a cobrança e podia reativar o acesso. | Precedência de status (`statusCobrancaObsoleto`). | "P2-1: snapshot reconsultado antes de outro…" |
| P2-2 | O cron travava atrás de organizações sem progresso. | `ultimaConciliacaoEm` é gravado em toda tentativa; erro em uma cobrança não interrompe o laço. | "P2-2: organização que não progride…" |
| P2-3 | Assinatura conciliada divergente era vinculada no clique seguinte. | Reconsulta e validação de cliente, valor e referência nos dois caminhos; divergência leva a operação para revisão. | "P2-3: assinatura conciliada que não confere…" |
| P2-4 | A tela oferecia a cobrança aberta mais nova, e um mês ficava sem pagamento. | A tela mostra a mais antiga; pagamento com cobrança anterior em aberto não avança o período (revisão). | "P2-4: pagar a cobrança mais nova…" |
| P2-5 | A rota Pix aceitava qualquer funcionário. | Passa a exigir `podeGerenciar` (403). | E2E `@saas003` (funcionário → 403) |

**Nits corrigidos:**
- A URL do checkout é gravada sob a cerca.
- Cancelamento sem período pago vira `trialing` ou `trial_expired`.
- Cartão no último dia do teste é recusado.
- Estender um teste já contratado é recusado (`TESTE_JA_CONTRATADO`).
- `down.sql` com `LOCK` dentro do lote.

**Nit não aplicável:** contagem de lojas inativas. `Store` não tem campo de ativa/inativa.

## Rodada 2 — APPROVE_WITH_NITS

Todos os P1 e P2 da rodada 1 foram confirmados como corrigidos, sem regressão grave. Tratado em seguida:

| # | Achado | Correção | Teste PG |
|---|---|---|---|
| P2-A | **Corrida de geração.** Um Pix em voo seria vinculado depois que outra modalidade abrisse a geração seguinte. | `vincularContrato` confere `geracaoCobranca` na linha travada. Se a geração mudou, ou se outra assinatura já está vinculada, a operação vai para revisão e nada é vinculado. | "P2-A (re-revisão): geração superada…" |
| P2-B | **Regressão silenciosa.** Status que "volta" no provedor era ignorado sem sinal (por exemplo, contestação ganha). | Passa a devolver `revisao: "status_regrediu_no_provedor"`, sem efeito no acesso. | Asserção no teste P2-1 |
| Nit | Fila de incertos do cron podia travar. | Checkout ainda dentro da validade não entra na fila. Cancelamento que não pode mais ser retomado vai para revisão. | "cron: cancelamento incerto que não se aplica mais…" |
| Nit | Ator do cron no histórico. | Já correto: `ATOR` usa `ctx.ator` (`sistema:cron-cobranca`). | — |

**Riscos residuais aceitos (fail-closed, documentados):**
- **Linha `pendente` antiga.** Se o webhook de exclusão se perder e a listagem omitir a cobrança apagada, pagamentos seguintes vão para revisão.
- **Checkout pago no limite da validade.** Se for pago no limite e o provedor criar a assinatura com mais de 10 min de atraso, o risco está coberto pela margem de 70 min.

## Reavaliação pós-Rodada 2 (fechamento / recuperação)

Os ajustes aplicados após a Rodada 2 (P2-A em `contratacao.ts`, P2-B em `conciliacao.ts`, filtro/desbloqueio da fila do cron em `cron-cobranca.ts` e o loop de drenagem da fila no teste de webhook perdido em `billing.pg.test.ts`) foram reavaliados integralmente durante o fechamento da entrega, confirmando preservação do lock `FOR UPDATE`, fail-closed em geração superada e ausência de regressões nos testes PG (49/49), E2E (16/16), Vitest dirigido (92/92), ESLint e typecheck integral (6752/6752). **Nota de honestidade:** não houve 3ª revisão externa independente sobre esses ajustes finais pós-Rodada 2.
