# Fundação de estoque canônico omnicanal

## Base e escopo

A branch parte de `origin/main` em `2f15e484d95e4f3421f69ce5e29e6a1045e5836e`. Essa base já contém `Produto`, `Deposito`, `ProdutoDeposito`, `VestuarioVariante`, `AparelhoFisico`, `MovimentacaoEstoque` e o contrato de unidade comercial. A fundação usa esses contratos para atender todo o OmniGestão Pro. As extensões do Marketplace na #452 ficam na cadeia original. O plano que orientou esta entrega está no [documento de arquitetura da #452](https://github.com/rafaelfaria49-png/omni-gestao-pro-pdv-claude/blob/62fa8d18c5f55b0e272e845e443bc082288c4018/docs/modules/MARKETPLACE_MELI_ESTOQUE_OMNICANAL.md).

O PDV mantém as transações e o estoque agregado atuais. A fundação registra evidência física em banco descartável e compara o resultado por produto, depósito e identidade. O contrato de leitura retorna `commercialAvailableBase: null`, mesmo quando a comparação fecha. `ACTIVE` e `CONSUMED` são proibidos pelo PostgreSQL nesta fase. Nenhuma rota, fila ou writer operacional chama os serviços novos.

## Contratos

| Elemento | Regra |
| --- | --- |
| Perfil | Uma classificação e uma unidade-base por loja e produto. O serviço confere o catálogo atual e devolve posições que precisam de revisão à quarentena. |
| Posição | A chave inclui loja, produto, unidade estocável e depósito. Produto simples usa a chave `simple`, vestuário usa a chave da variante e serializados usam o ID do aparelho. FKs compostas comprovam o pertencimento de depósito, variante e aparelho. |
| Unidade | Unidades inteiras ou gramas inteiras em `BIGINT`. A entrada usa decimais em texto, com até três casas em kg. O registro guarda a unidade original. |
| Evidência | Origem documental, SHA-256, instantes, contador e revisor distintos. O comando valida a revisão esperada e mantém o histórico imutável. Uma chave repetida com outra identidade ou conteúdo é conflito. |
| Serializado | O aparelho é a unidade estocável. Seus IMEIs são identificadores do mesmo aparelho. Exige IMEI relacional válido, quantidade zero ou um e apenas um depósito com observação positiva por aparelho. |
| Ledger | Cada atribuição preserva loja, produto, posição, movimento legado, origem, quantidade com sinal, unidade, prova e responsável. A soma das atribuições respeita o total do movimento. Cancelamentos, devoluções e correções que recompõem saldo exigem vínculo com a atribuição original da mesma venda e posição. A devolução usa a ponte pelo registro de devolução da loja. Devoluções parciais acumuladas respeitam o limite original. |
| Reserva | Chave de origem por loja, canal, conta, solicitação, linha e posição da alocação. Há índices para consultas por posição/estado/vencimento e por loja/estado/vencimento. Os estados que afetam disponibilidade estão bloqueados. |

[Schema](../../prisma/schema.prisma) · [Migração](../../prisma/migrations/20261213103000_omni_stock_position_foundation/migration.sql) · [Contratos](../../lib/estoque/position/contracts.ts) · [Serviço](../../lib/estoque/position/service.ts) · [Reconciliação](../../lib/estoque/position/reconciliation.ts)

As atribuições qualificam movimentos existentes. Elas não lançam débitos, créditos ou ajustes e não alteram a última contagem. A reconciliação expõe separadamente cobertura do ledger, total observado, agregado legado, divergência e situações de quarentena. Um movimento histórico em massa fica sem atribuição quando sua unidade original é ambígua. Uma contagem comprovada de 1,275 kg mantém KG como unidade de origem e exatamente 1.275 gramas na unidade-base. Se a unidade de catálogo mudar, o relatório mantém as duas unidades explícitas e suspende deltas entre valores incompatíveis.

## Escritores na base

| Entrada | Caminho de escrita e limite observado |
| --- | --- |
| PDV Classic, Assistência, Supermercado, Next e Venda Completa | Os clientes convergem em `OperationsProvider.finalizeSaleTransaction`. O writer V2 e a compatibilidade legada chegam a `upsertVendaFromSale`. A baixa de catálogo usa o depósito principal no ledger agregado. A identidade comercial da linha, mesmo quando informa variante, não comprova um saldo por variante e depósito. [OperationsProvider](../../lib/operations-store.tsx) · [Next](../../components/pdv-next/PdvBlackEdition.tsx) · [Writer V2](../../lib/vendas/sale-writer-v2.ts) · [Venda](../../lib/ops-upsert-venda.ts) |
| Cancelamento, correção e devolução | Escrevem deltas no ledger agregado. A referência à venda identifica o fato comercial, porém a posição de retorno precisa de prova própria. [Cancelar](../../app/api/vendas/%5Bid%5D/cancelar/route.ts) · [Corrigir itens](../../app/api/vendas/%5Bid%5D/corrigir-itens/route.ts) · [Devolução](../../app/api/ops/devolucao/route.ts) |
| Trocas | O serviço usa movimentos de entrada e saída e integra casos serializados. Cada etapa demanda sua posição e, quando compensatória, o movimento físico de origem. [Trocas](../../lib/pdv/trocas/troca-service.ts) |
| Aparelhos e negociação de usados | O serviço de aparelhos usa o ledger e conserva o vínculo com o registro do aparelho. A venda usa o hook de aparelho. Negociação pode compor entrada e saída dentro da transação comercial. IMEIs adicionais não representam unidades adicionais. [Aparelhos](../../lib/aparelhos/service.ts) · [Hooks de venda](../../lib/aparelhos/sale-hook.ts) · [Negociação](../../lib/comercial/negociacao/service.ts) |
| Peças e ordens de serviço | O adaptador de operações passa pelo ledger. O helper antigo `os-itens-stock` contém escrita direta no espelho `Produto.stock`; as referências encontradas estão na árvore arquivada de PDV. O helper fica fora dos caminhos operacionais ativos auditados. [Adaptador](../../lib/operacoes/adapters/os-estoque.ts) · [Helper antigo](../../lib/os-itens-stock.ts) |
| Ajuste manual, cadastro e importação | Ações de estoque e cadastro, edição de produto e importação passam pelo ledger. O depósito só é comprovado quando o comando e a evidência o demonstram. A criação e alteração de grade também podem tornar uma posição observada obsoleta, detectada na reconciliação. [Estoque](../../app/actions/estoque.ts) · [Cadastros](../../app/actions/cadastros.ts) · [Serviço de cadastro](../../lib/cadastros/product-write-service.ts) · [Produto](../../app/api/produtos/%5Bid%5D/route.ts) · [Importar catálogo](../../app/api/stores/import-catalog/route.ts) · [Vestuário](../../lib/vestuario/catalog-service.ts) |
| Custo e implantação | Recebimentos e regularizações de quantidade passam por `applyStockMutationTx`. Regularização estritamente financeira e alteração de dados do produto não são prova de estoque físico. [Custos](../../lib/comercial/custos/service.ts) · [Implantação](../../lib/comercial/implantacao.ts) |
| Espelho, depósitos e manutenção | `stock-ledger-service` trava o produto, atualiza depósito, espelho agregado e ledger. `deposito-core` e o backfill legado gravam diretamente os saldos daquele modelo, inclusive a alocação histórica no depósito principal. Essa alocação é mantida somente na comparação. [Ledger](../../lib/estoque/stock-ledger-service.ts) · [Depósitos](../../lib/estoque/deposito-core.ts) · [Script existente](../../scripts/backfill-deposito.mjs) |

A auditoria usou as referências a `applyStockMutation`, `applyStockMutationTx`, escritas Prisma de produto, depósito, aparelho e ledger, SQL de atualização e chamadas de finalização. O pipeline do Marketplace está na cadeia separada. Eventuais migrações futuras devem também verificar scripts operacionais e a matriz de writers vigente antes do dual-write.

## Backfill, quarentena e rollback

1. Rode a comparação somente leitura por loja e produto. Separe catálogo incompatível, posição inativa, depósito legado fora do escopo, saldo sem evidência, quantidade incomparável e diferença entre espelho, depósitos e observações.
2. Colete evidência por produto simples, variante ou aparelho e depósito. Para massa, exija unidade original explícita. Vincule cada evidência a seu contador e a um revisor distinto. Reproduza primeiro em PostgreSQL descartável e compare resultados por identidade.
3. Mantenha a parcela não atribuída em quarentena. O saldo agregado e a alocação legada no depósito principal servem para detectar diferença. Eles não autorizam materializar posições, copiar valores para variantes ou deslocar aparelhos.
4. Preserve a transação atual. A cobertura física e as observações são independentes dos valores de venda, devolução e inventário legados. As funções de gravação exigem URL literal de loopback, banco específico e token de fixture pré-atestado no próprio banco. Aplicação em banco compartilhado e backfill real precisam de autorização e desenho de rollout separados.
5. O SQL aditivo é transacional e limita a espera de lock. Em banco vazio da fundação, `down.sql` remove somente os novos objetos e índices da etapa. Com registros de fundação, o rollback recusa qualquer remoção. Planeje retenção e exportação verificável antes de discutir eventual rollback em ambiente autorizado.

A validação verifica desvio do schema Prisma, constraints SQL por comportamento, reversões cumulativas, replays, holdings bloqueados, isolamento entre lojas e rollback/reaplicação. GOAL 002 deve tratar disciplina comum de locks entre todos os writers, disponibilidade atômica por posição, reservas, expiração, reversões de venda e telemetria de corte. Permanece necessária a homologação da posição física e do backfill antes de usar o saldo em canais comerciais.
