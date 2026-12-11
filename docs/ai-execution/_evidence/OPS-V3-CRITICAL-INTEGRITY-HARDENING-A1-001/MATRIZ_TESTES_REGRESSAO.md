# Matriz de testes de regressão — OPS-V3-CRITICAL-INTEGRITY-HARDENING-A1-001

Ambiente: PostgreSQL 17.10 descartável em loopback (`127.0.0.1:55491` e `:55439`), schema
gerado do datamodel vigente (`prisma migrate diff --from-empty`), dados 100% sintéticos
(`qa-a1-*`). Sessão simulada (`@/auth`), **matriz de permissões real**. Falhas injetadas no
delegate do Prisma (uma vez, por predicado) — nunca mock de serviço.

"Falha na main" = o mesmo arquivo de teste rodado numa worktree destacada em `c84849a`
(sem as correções), mesmo PostgreSQL, banco próprio.

## Testes novos

| # | Teste | Arquivo | Achado | Main `c84849a` | Branch |
|---|---|---|---|---|---|
| 1 | Técnico forja `entregaSemCobrancaV3` (em nome do gerente) pelo patch → descartado; OS sem valor segue exigindo autorização; o técnico autoriza pelo caminho próprio e a auditoria grava o ator real | `test/ops-v3-critical-integrity-a1-001/integridade.pg.test.ts` | F04 | **FALHA** (campo gravado) | PASSA |
| 2 | `operacaoStatusV3`, `estoqueConsumido`, `entregaV3`, `comercialV4`, `atendimentoRapidoV3`, `pagamentoV3` forjados não entram | idem | F04 | **FALHA** (`operacaoStatusV3` virou `entregue`) | PASSA |
| 3 | Status pelo patch genérico: técnico não cancela; gerente cancela | idem | N01 | **FALHA** (técnico cancelou) | PASSA |
| 4 | Técnico: receber, a prazo, estorno e `faturamento*` pelo patch → negados, foto da loja idêntica | idem | F02 + N02 | **FALHA** (técnico recebeu) | PASSA |
| 5 | Caixa e vendedor negados (sem módulo de OS) | idem | F02 (preservação) | passa | PASSA |
| 6 | Gerente autorizado: recebe, estorna, lança a prazo, autoriza sem cobrança | idem | F02 (preservação) | passa | PASSA |
| 7 | Isolamento: OS da loja A não é recebida pela loja B; fotos de A e B intactas | idem | multi-loja | passa | PASSA |
| 8 | Atendimento Rápido de técnico negado antes de qualquer efeito (0 cliente/OS/dinheiro) | idem | F03 | **FALHA** (fluxo concluído) | PASSA |
| 9 | Caixa fechado: recusa sem cliente nem OS | idem | F03 (preservação) | passa | PASSA |
| 10 | Sucesso: payload `entregue` **e** coluna `Entregue` | idem | F01 | **FALHA** (coluna `EmAnalise`) | PASSA |
| 11 | Falha injetada no caixa (antes do recebimento): OS cancelada (payload + coluna), sem dinheiro, caixa intocado | idem | F01 | **FALHA** (coluna divergente) | PASSA |
| 12 | Falha injetada na conclusão (depois do recebimento): OS **mantida**, `conclusaoPendente`; reenvio com a mesma operação conclui sem 2ª cobrança | idem | F01 | **FALHA** (OS cancelada com R$ 35 no caixa) | PASSA |
| 13 | Reenvio após sucesso (mesma operação): mesma OS, 1 recebimento | idem | F01 | **FALHA** (2ª OS) | PASSA |
| 14 | Duplo clique concorrente: 1 recebimento; OS excedente cancelada sem dinheiro | idem | F01 | **FALHA** (2 recebimentos) | PASSA |
| 15 | Mesma operação em outra loja não retoma OS alheia | idem | multi-loja | passa | PASSA |
| 16 | Patch genérico remove todo `*V<n>`/`estoque*` forjado | `lib/operacoes-v3/os-payload-lock.test.ts` | F04 | **FALHA** | PASSA |
| 17 | Patch genérico preserva campos operacionais legítimos | idem | F04 (preservação) | **FALHA** (campos forjados presentes) | PASSA |
| 18 | `aberturaV3` segue merge guardado (garantias do servidor não trocam) | idem | preservação | passa | PASSA |
| 19 | Classificador de campos do servidor | idem | F04 | **FALHA** (função inexistente) | PASSA |
| 20 | Patch de entrada não é mutado | idem | preservação | passa | PASSA |
| 21 | SVG (base64 e texto) rejeitado em foto e assinatura | `lib/operacoes-v3/prova-entrada-model.test.ts` | F12 | **FALHA** | PASSA |
| 22 | Raster sem base64 / tipo fora da lista rejeitado | idem | F12 | **FALHA** | PASSA |
| 23 | png/jpeg/webp/gif base64 aceitos | idem | preservação | passa | PASSA |
| 24 | Orçamento Rápido de técnico: falha na materialização não deixa OS órfã | `lib/operacoes-v3/orcamento-rapido-actions.test.ts` | F18 | **FALHA** | PASSA |
| 25 | Orçamento Rápido: quando o status cancela, a compensação do sistema não roda | idem | preservação | passa | PASSA |
| 26 | Consumo de estoque resolve produto pela transação (pool global proibido) | `lib/operacoes/adapters/os-estoque.test.ts` | F11 | **FALHA** | PASSA |
| 27 | Delta de revisão resolve produto pela transação | idem | F11 | **FALHA** | PASSA |
| 28 | `faturamento*` pelo patch (cancelar título pago / reescrever valor) negado ao técnico (isolado) | `integridade.pg.test.ts` | N02 | **FALHA** (patch aceito sobre OS paga) | PASSA |
| 29 | Falha antes do recebimento + reenvio da mesma operação conclui numa OS nova; 1 recebimento | idem | R-P1-1 | n/a (contrato novo desta fase; falhava no código pré-revisão) | PASSA |
| 30 | Pedido diferente com a operação de pagamento pendente é recusado sem efeito; o pedido certo conclui | idem | R-P2-1 | n/a (idem) | PASSA |
| 31–33 | Chave do pedido: mesmo pedido reaproveita; serviço/valor/forma/cliente diferente gera operação nova; clientes distintos | `lib/operacoes-v3/atendimento-rapido-model.test.ts` | R-P2-1 | n/a (função nova) | PASSA |

Resultado agregado dos novos testes na `main`: 13/20 do PG+lock falham, 2/3 SVG falham,
1/2 Orçamento Rápido falha, 2/2 estoque falham — todos os que provam vulnerabilidade
falham sem a correção; os de preservação passam nos dois lados.

## Teste existente ajustado (alinhamento de política, sem enfraquecer)

| Arquivo | Antes | Depois |
|---|---|---|
| `test/ops-v4-financeiro-retirada-garantia-002/recebimento-elegivel.pg.test.ts` ("aprovação ok + recebimento falho…") | Técnico aprovava **e recebia** (comentário: "aprova e recebe (editarOs)") — codificava o P0 F02. | Técnico aprova; **receber agora é asserido como negado** (`/Sem permissão/`) e o misto continua negado; o recebimento (caixa fechado → reaberto, replay com a mesma chave, 1 operação de caixa) é feito por GERENTE. Todas as asserções financeiras originais mantidas; uma asserção nova. |

## Suítes existentes (regressão V3/V4, financeiro, estoque)

Preenchido em `RELATORIO_OPS_V3_CRITICAL_INTEGRITY_A1_001.md` § Gates (números finais).
