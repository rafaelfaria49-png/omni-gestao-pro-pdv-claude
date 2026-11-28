---
title: Roadmap — Evolução Comercial Enterprise (multissegmento)
goal: OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 (+ CONTINUATION)
status: PR 1 (#419) e PR 2 (#420) em draft, CI verde, sem merge; recursos desligados
last_update: 2026-11-28
decisoes: [ADR-0025, ADR-0026]
---

# Roadmap — Evolução Comercial Enterprise

Ciclo alvo: aquisição → cadastro → estoque → avaliação → preparação → custos → precificação →
negociação → venda → pagamento → entrega → garantia → pós-venda → relatórios, para lojas de
qualquer ramo. **Ramo sugere, não autoriza.** Hierarquia: plano contratado → recurso disponível →
configuração da loja → permissão do usuário.

Fontes de verdade reutilizadas (nada paralelo): Produto canônico, StockLedger
(`applyStockMutationTx`), motor de vendas (`upsertVendaInTransaction`), Contas a Pagar canônico,
ClienteCredito, domínio Aparelhos (`AparelhoFisico` + lifecycle), motor de trocas (#401),
Capabilities V1 (`StoreSettings.printerConfig.capabilities`), Central de Relatórios, motor do
Gestor Money (#405, só leitura).

Legenda: ✅ implementado e validado (testes reais em PG) · 🟡 implementado, aguardando homologação
física · 🔒 dependência externa · ⬜ não implementado.

## PR 1 — #419 (núcleo comercial)

| Frente | Estado | O que existe | Arquivos principais |
|---|---|---|---|
| VC-00 Recursos multissegmento | ✅ | Recursos comerciais no MESMO registry, só ativação manual; dependências reais (`missing`); busca/agrupamento; limite retroativo configurável | `lib/store-business-capabilities.ts`, `BusinessResourcesCard.tsx` |
| VC-01 Custos (P2-2 sem dupla apropriação) | ✅ | 5 origens; regra de origem única (ADR-0025 §2.1): compra que gerou estoque só por consumo do estoque (`ORIGEM_COM_ENTRADA_ESTOQUE`, verificação reversa `CONSUMO_ORIGEM_JA_APROPRIADA` por documento/fornecedor ±30 d); compra sem estoque exige declaração; preexistente recusado com saldo > 0; nova compra = uma obrigação canônica; capacidade sob advisory lock; idempotência por `operationId` | `lib/comercial/custos/*` |
| Custo desconhecido | ✅ | Saldo inicial com custo desconhecido marcado (`metadata.comercialCustoEstoque`) e propagado como desconhecido — nunca congelado como zero conhecido | `lib/comercial/implantacao.ts`, `composicao.ts` |
| Custo histórico | ✅ | Congelado na venda da unidade, imutável (trigger append-only) | `congelamento.ts`, `lib/aparelhos/sale-hook.ts` |
| VC-04 Aquisição avariada / preparação progressiva | ✅ · 🟡 UI | Entrada sem preço final, prontuário completo, etapas, peças/custos/fotos/testes, trava de liberação (`PREPARACAO_PENDENTE`, `IDENTIFICACAO_PENDENTE`) | `lib/aparelhos/service.ts`, `components/aparelhos/comercial/*` |
| Cadastro rápido na venda | ✅ · 🟡 UI | Unidade criada no diálogo da Venda Completa (IMEI/série/código interno), nunca estoque fictício | `lib/comercial/cadastro-rapido.ts` |
| VC-02 Retroativa A/B/C/D | ✅ · 🟡 UI | A pagamento hoje; B regularização em sessão fechada com evento auditado `caixa_regularizacoes` (fechamento original intacto; total original / ajustes / regularizado em dinheiro); C vínculo a recebimento manual avulso já registrado (allowlist, sem sessão, nunca duplica caixa); D aparelho vendido antes da implantação sem entrada fictícia | `lib/comercial/venda/*`, `lib/ops-upsert-venda.ts`, `ajustes-retroativos-sessao.tsx` |
| VC-05 Brindes | ✅ · 🟡 UI | Linha preço zero, baixa/custo pelo motor canônico, sem receita fictícia | `contrato.ts` |
| VC-06 Usado como parte do pagamento | ✅ · 🟡 UI | Uma transação: aquisição confirmada + ClienteCredito + venda pelo motor (`creditoValeCreditoId`) + diferença opcional em Contas a Pagar | `lib/comercial/negociacao/service.ts` |
| VC-07 Garantias / devoluções | ✅ · 🟡 UI | Garantias por item (legal + contratual + fabricante/peça/serviço/fornecedor); devolução/troca da unidade exata pelo motor de trocas; cenário D bloqueado em cancelar/trocar/devolver | `lib/comercial/garantias/*`, `lib/aparelhos/sale-reversal.ts`, `lib/pdv/trocas/*` |
| VC-08 OS | ✅ (recurso desligado; migration 20261130120000 não aplicada) | Aparelho de cliente da OS → aquisição formal (IMEI da prova de entrada). Custos e margem por OS (`commercial.osCosts`): peças do orçamento LIDAS do razão do adapter oficial (sem 2ª baixa), peça extra do estoque, preexistente, compra registrada (capacidade compartilhada com aparelhos), nova compra, terceirizado/frete e mão de obra interna; receita pela projeção financeira V4; painel no Financeiro da OS V4 | `lib/comercial/os-aquisicao.ts`, `lib/comercial/os-custos*.ts`, `lancarCustoOS` em `lib/comercial/custos/service.ts` |
| VC-09 Relatórios | ✅ | Kind `comercial`: capital imobilizado, preparação, margem histórica, pós-venda, negociação, retroativos, custo por origem | `lib/relatorios/comercial.ts` |
| Pré-migration | ✅ | Sem a migration: 503 `COMERCIAL_NAO_INSTALADO` para B/C; venda e liberação legadas intactas (teste aplica `down.sql`) | `test/comercial/pre-migration.pg.test.ts` |

## PR 2 — #420 (Gestor Money, dependente de #405 e #419)

| Frente | Estado | O que existe |
|---|---|---|
| Gasto como origem | ✅ (PG G004 45/45) | `gestor_money_gasto` só LÊ o gasto (sem motor paralelo); título de gasto nunca é 2ª origem, com flag ligada ou desligada; estoque de título do gasto bloqueia; gasto estornado/cancelado recusado; desligado falha fechado |

## Revisão independente

- PR 1: rodadas 1–2 (APPROVE após 3 P1); rodada 3 APPROVE_WITH_FIXES → P2-1..P2-5, P2-8 e P3 corrigidos com teste.
- PR 2: REQUEST_CHANGES (P1-GM-1, P2-6, P2-7) → corrigidos com teste em `05eeb42`.
- P3 residuais (não bloqueiam): migration editada no lugar (nunca aplicada); teto de preço cumulativo do cenário D; reversões impossíveis ficam fail-closed; troca de usado marca a venda paga com título da diferença pendente; marcador de custo desconhecido nunca é limpo; cadastro rápido atualiza o evento de criação.

## Rollout

1. Merge na ordem #405 → #419 → #420, somente com autorização.
2. Migration `20261129120000_comercial_custos_preparacao` em Production somente com autorização, backup/PITR (Neon) e janela; rollback = `down.sql` (sem dados comerciais) ou desligar recursos.
3. Ligar recursos por loja (todos desligados por padrão; lojas legadas intactas).
4. Homologação física: prontuário, liberação, venda com custo congelado, regularização B/C, troca de usado, devolução, relatório.
5. Próximo: apropriação de custos de peças/serviço à OS; vitrine/etiquetas/interesse (VC-10).
