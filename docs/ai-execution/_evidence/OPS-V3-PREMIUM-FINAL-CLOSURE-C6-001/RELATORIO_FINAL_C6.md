# OPS-V3-PREMIUM-FINAL-CLOSURE-C6-001 — Relatório final

Data: 2026-12-10 · Branch: `feat/ops-v3-c5-closure-hardening` · PR #448 (DRAFT, sem merge)

## Estado de produto

- **Central de Correção pós-finalização:** escrita real implementada pelos serviços oficiais, mas
  **DESLIGADA por padrão** (`OPS_V3_CENTRAL_CORRECAO_ESCRITA` precisa ser exatamente `"1"`).
- **Garantias (19 modelos CDC):** continuam **bloqueadas** — `pendenteRevisaoJuridica: true` em todas;
  só a vitrine de Configurações importa as propostas (teste estático de isolamento). Matriz para o
  jurídico em `MATRIZ_REVISAO_JURIDICA_19_GARANTIAS.md`. **Não há aprovação jurídica.**
- Nenhuma migration, merge, deploy ou escrita em produção.

## O que foi corrigido (BE / SEC)

| Item | Correção | Prova PG |
|---|---|---|
| BE-02 | Reclassificar forma no caixa aberto: estorno + novo recebimento na **mesma sessão**, identidade do pagamento por índice + lote; recusa recebimento de outro caixa aberto | 5 + 1 testes |
| BE-03 | Desconto pós-pagamento: devolução pelo caixa só da **mesma sessão**; senão crédito ao cliente cadastrado (documento do cadastro); recebimento legado sem `loteId` recusado | 4 testes |
| BE-04 | Brinde pós-entrega pelo delta oficial de estoque (`applyEstoqueDeltaTx` + `OrdemServicoItem`); PIN cobre tipo, nome e custo | 4 testes |
| BE-05 | Ajuste compensatório com caixa original fechado lança na sessão aberta atual; **dinheiro físico nunca cruza gavetas** (dinheiro recusado nos dois lados) | 2 testes |
| BE-06 | Entrega sem cobrança de OS de retorno exige parecer técnico; garantia exige "procedente"; vale para cortesia/sem valor; autorização pré-gravada no payload não pula a regra; **um parecer = uma entrega gratuita** | 5 testes |
| BE-07 | Proposta isolada de `osConfig Json?` (aditiva, não aplicada) — `PROPOSTA_BE07_OSCONFIG_MIGRATION.md` | — |
| BE-08 | Sem definição de produto em nenhum documento — pendente de definição | — |
| SEC-02 | Quem não tem `operacoes.verCustos` nunca recebe custo (listProdutos, createOS, updateOSPayload, receber/estornar/a prazo, status, entrega, garantia); custo gravado pelo servidor (persistido por id, senão cadastro), custo enviado pelo cliente ignorado | 3 testes + unitários |
| Idempotência abertura | Nova OS com recebimento: retentativa e duplo envio → 1 OS, 1 cliente, 1 cobrança; rascunho diferente na mesma chave recusado; `createOS` descarta estado pós-abertura | 3 testes |
| Bug de produção | `nova-os-upfront-actions.ts` passava `splits` em vez de `linhas` — pagamento na abertura sempre falhava | coberto pelos testes de abertura |

## Revisão independente

Rodada 1 (antes desta retomada): 0 P0, 3 P1 (vazamento de custo no retorno do createOS; estorno
cruzando sessões; bypass do BE-06) e 7 P2 — todos os P1 e os P2-1/2/3/5/6 corrigidos e cobertos por
testes PG.

Rodada 2 (revisão final, contexto limpo, sobre o diff completo): **0 P0, 3 P1, 5 P2**. Todos os P1
corrigidos e provados em PG:

- **P1-1** BE-03 refazia o recebimento com outro índice; entrada de caixa ligada por `historicoIndex`
  (PDV F5 / correção anterior) perdia o vínculo e o próximo estorno sairia sem caixa → recusa.
- **P1-2** BE-04 com baixa física numa OS já entregue sem baixa registrada (só serviço) anunciava baixa
  que não acontecia → recusa com orientação (lançar sem movimentação + ajustar pelo HUB de Estoque).
- **P1-3** SEC-02 incompleto: produção, dados básicos, correção de datas e as ações V2
  (`listOS`, `updateOSStatus`, ação do HUB, intenção de orçamento, cobrança, checklist, retirada,
  garantia operacional) devolviam custo → todas redigidas para quem não tem `verCustos` (a gravação
  já ignora custo da tela, então reenvio do payload redigido não apaga custo).

P2 corrigidos: custo de produto inexistente na loja não é aceito da tela (P2-1); autorização sem
cobrança antiga não bloqueia entrega paga e a contagem "um parecer = uma entrega" só considera entregas
de fato sem cobrança (P2-2); a Central usa a sessão do próprio pagamento quando ela está aberta
(multi-caixa, P2-4); `listProdutos` usa a mesma fonte de permissão dos demais guardas (P2-5).

## Residuais aceitos / documentados

- **P2-3 (rodada 2) / P2-4 (rodada 1):** a verificação rápida de abertura fora da trava pode, em duplo envio concorrente, criar o
  cliente duas vezes antes de a trava deduplicar a OS (a OS e a cobrança não duplicam) e o
  perdedor emite um 2º evento `os_criada`. Busca por JSON sem índice — volume baixo por loja.
- Peça **manual** (sem produto) lançada por quem não vê custos mantém o custo digitado (decisão de
  produto anterior; sem vazamento — só integridade de margem).
- **P2-7:** supervisor resolvido globalmente (PIN global conhecido; frente A3 / #446).
- Agregador do fechamento limita totais de contas a ≥ 0 (comportamento deliberado, testado; não alterado).
- Testes pré-existentes falhando sem relação com C6: `fechamento-calculadora-modal.static.test.ts` (4)
  e `pdv-station.component.test.ts` (15) — nenhum arquivo dessas áreas foi tocado.
- E2E Playwright não executado nesta rodada.
