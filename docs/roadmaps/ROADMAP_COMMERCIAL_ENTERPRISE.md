---
title: Roadmap — Evolução Comercial Enterprise (multissegmento)
goal: OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 (+ CONTINUATION, FINAL-CLOSURE-003)
status: PR 1 (#419) e PR 2 (#420) em draft, rollout pendente
last_update: 2026-11-29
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
| Gasto como origem | ✅ (PG G004 47/47) | `gestor_money_gasto` só LÊ o gasto (sem motor paralelo); título de gasto nunca é 2ª origem, com flag ligada ou desligada; estoque de título do gasto bloqueia; capacidade = valor LÍQUIDO (estorno parcial e parcelas canceladas saem; mudança depois do 1º rateio trava com `GASTO_ALTERADO`); vale para aparelho e OS com a mesma capacidade; desligado falha fechado |

## Ressalvas residuais — encerradas (FINAL-CLOSURE-003)

| Ressalva | Encerramento |
|---|---|
| Teto cumulativo do cenário D | Soma das unidades regularizadas por venda ≤ total registrado, sob `FOR UPDATE`; mesmo IMEI/série nunca em duas vendas (`REGULARIZACAO_EXCEDE_VENDA`, `APARELHO_JA_REGULARIZADO`) |
| Evento de criação alterado | Cadastro rápido grava evento ADICIONAL; nenhum `aparelhoEvento.update` no código |
| Custo desconhecido nunca limpo | Regularização auditada com evidência (unidade e produto); custo congelado de venda nunca reescrito; custo médio ainda diluído recusado (`CUSTO_MEDIO_DILUIDO`); relatório trata como desconhecido o que ocorreu até `desconhecidoAte` |
| Usado: venda "paga" × diferença pendente | Liquidação separa venda quitada / saldo a prazo do cliente e diferença pendente em Contas a Pagar; compra do usado fica `parcial`; nenhum pagamento inventado |
| Reversões impossíveis | Continuam fail-closed, agora com o próximo passo na mensagem (códigos estáveis) |
| Migration editada no lugar | Nunca aplicada fora de PG descartável — evidência em `docs/ai-execution/_evidence/OMNI-COMMERCIAL-ENTERPRISE-FINAL-CLOSURE-003/migration-never-applied.md`; a conferência de `_prisma_migrations` em Production fica para verificação humana |

## Revisão independente

- PR 1: rodadas 1–2 (APPROVE após 3 P1); rodada 3 APPROVE_WITH_FIXES → P2-1..P2-5, P2-8 e P3 corrigidos com teste.
- PR 2: REQUEST_CHANGES (P1-GM-1, P2-6, P2-7) → corrigidos com teste em `05eeb42`.
- P3 residuais da rodada 3: encerrados (tabela acima).
- FINAL-CLOSURE-003: APPROVE_WITH_FIXES nas duas PRs (P2-A margem da OS com custo regularizado depois; P2-B título como evidência fora da origem única; P2-C estorno parcial do gasto) → corrigidos com teste PG e revalidados: **APPROVE** em #419 e #420; P1-GM-1, P2-6 e P2-7 confirmados. P3 restantes: `GASTO_ALTERADO`/`TITULO_ALTERADO` são becos sem saída (falham fechado; falta caminho auditado de recálculo); apropriação acima do novo líquido não é sinalizada fora de um novo rateio.

## Homologação Playwright (build de produção + PG descartável)

`node scripts/comercial/run-comercial-e2e.mjs --build` · workflow `comercial-e2e.yml`. A rodada FINAL-CLOSURE-003 passou 36/36 cenários, com cadastro rápido, preparação, retroativa A/B/C/D, brindes, usado como pagamento, devolução por IMEI, custos de OS, relatórios e recursos multissegmento em desktop e mobile, nos temas claro e escuro.

## Correções antes do release (FIX-004)

- O cadastro rápido fica pendente até a conclusão da venda ou a liberação explícita por operador autorizado. Ao retirar a unidade da venda, o operador pode liberar para estoque, manter pendente ou cancelar com auditoria. Expiração e fechamento inesperado deixam a unidade pendente.
- O Cadastros HUB aguarda a unidade ativa e a leitura de configuração antes de abrir Aparelhos a partir de um atalho. A consulta de Contas a Pagar usa a autorização financeira da unidade e a permissão de leitura do papel.
- O prontuário do aparelho e o painel da OS mostram quando o valor apropriado ultrapassa o líquido atual da origem. A regularização registra motivo e ator, preserva o vínculo com a origem e respeita o custo congelado das vendas. O mesmo fluxo atende Contas a Pagar na #419 e gastos do Gestor Money na #420.

## Ordem segura de migration e deploy

1. **#405 (Gestor Money)** primeiro: as migrations `20261126*`–`20261127*` antes do código (o código da #405 sem o schema derruba o Financeiro), na janela prevista pela própria #405.
2. **#419 (núcleo comercial)**: aplicar `20261129120000_comercial_custos_preparacao` **e** `20261130120000_comercial_custos_os` juntas, antes do deploy. O código também é compatível sem elas (prova: `test/comercial/pre-migration.pg.test.ts`) — responde 503 `COMERCIAL_NAO_INSTALADO` e não toca venda/OS/liberação —, mas a ordem recomendada é migration → deploy. Upgrade de banco legado provado por `test/comercial/legacy-upgrade.pg.test.ts` (drift zero, colunas legadas intactas, recursos desligados).
3. **#420 (vínculo Gestor Money)**: sem migration própria; depois de #405 e #419 em Production.
4. Rollback do núcleo: desligar recursos; se preciso, `down.sql` na ordem inversa (`20261130120000` → `20261129120000`), que recusa reverter havendo dados comerciais.

## Evolução futura (fora desta consolidação)

- **VC-10**: vitrine (sem IMEI/aquisição), etiquetas de vitrine, interesse de clientes com consentimento de contato, consignação (só com contrato de propriedade/repasse). Não bloqueia o núcleo comercial.

## Rollout

1. Merge na ordem #405 → #419 → #420, somente com autorização.
2. Migrations `20261129120000` + `20261130120000` em Production somente com autorização, backup/PITR (Neon) e janela; rollback = `down.sql` (sem dados comerciais) ou desligar recursos.
3. Ligar recursos por loja (todos desligados por padrão; lojas legadas intactas).
4. Homologação física: prontuário, liberação, venda com custo congelado, regularização B/C, troca de usado, devolução, relatório.
5. Próximo: VC-10 (seção acima).
