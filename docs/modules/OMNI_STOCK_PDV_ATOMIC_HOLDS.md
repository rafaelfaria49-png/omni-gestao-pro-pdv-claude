# Estoque e holds atômicos no PDV

GOAL OMNI-STOCK-PDV-ATOMIC-HOLDS-002. A branch parte do HEAD da [PR #453](https://github.com/rafaelfaria49-png/omni-gestao-pro-pdv-claude/pull/453). A matriz complementa a [fundação](OMNI_STOCK_POSITION_FOUNDATION.md) e a [arquitetura omnicanal da #452](https://github.com/rafaelfaria49-png/omni-gestao-pro-pdv-claude/blob/62fa8d18c5f55b0e272e845e443bc082288c4018/docs/modules/MARKETPLACE_MELI_ESTOQUE_OMNICANAL.md).

## Fronteira e identidade

A matrícula da coorte exige contagem revisada por posição, depósito ativo e perfil atual. Para unidades, o agregado e cada depósito precisam fechar com as contagens. Em massa o saldo histórico ambíguo fica isolado da nova projeção. A posição da #453 continua como evidência de abertura. O saldo operacional é a abertura mais as linhas atômicas do mesmo ledger físico. O PostgreSQL verifica a projeção, cobertura de holds e vínculo com a projeção legada no commit.

A ordem no laboratório é loja (advisory transacional), documento comercial, produtos e posições. O lock da loja serializa transferências em sentidos opostos e operações V1/V2 antes de numeração, caixa e unidade serializada. Operações multiproduto novas ordenam a entrada no ledger. Guardas de estoque dos writers antigos tentam a trava sem esperar quando já seguram uma linha. V2 e trocas refazem a transação inteira nos conflitos reconhecidos de concorrência.

O ledger do negócio grava saldo agregado, depósito, linha legada aplicável, posição, baixa ou retorno do hold e recibo na mesma transação. A decisão de consumo desconta a própria reserva uma vez. A margem é fixada na matrícula por posição e vale para a saída local e para a admissão de uma reserva. Assinaturas incluem identidade, depósito, direção, quantidade, revisão aplicável e origem. O writer V1/V2 guarda recibo original, consultado antes da numeração e dos efeitos contábeis.

Movimentos em massa usam `BigInt` em gramas e preservam a medida informada. O PDV desta base conserva as tabelas de venda com quantidade inteira e o guard de nenhuma coerção de frações. Os movimentos fracionados da fronteira de laboratório usam a mesma trilha física, sem alimentar as colunas inteiras legadas. O aparelho se resolve pelo ID da unidade e pelos IMEIs vinculados. O retorno de aparelho vendido encerra o vínculo anterior e segue para a revisão ou devolução operacional conforme o fluxo existente.

## Escritores revalidados

| Caminho | Fronteira e evidência |
| --- | --- |
| Classic, Assistência, Supermercado, Next e Venda Completa | `OperationsProvider.finalizeSaleTransaction` chega a V1/V2 e `upsertVendaInTransaction`. Sync legado usa este mesmo motor. O ledger consulta a coorte, desativa o escape histórico de negativo e ignora o atalho de baixa já absorvida na coorte. [Writer](../../lib/ops-upsert-venda.ts) · [V2](../../lib/vendas/sale-writer-v2.ts) |
| Troca, devolução, cancelamento e correção | Usam a trava por venda de origem. Cancelamento e correção recusam o snapshot obsoleto. A devolução agrega produto e participa da mesma transação do lançamento financeiro. Atribuições físicas usam o movimento negativo original e capacidade remanescente. Uma devolução parcial ambígua entre posições exige identidade de origem explícita. [Troca](../../lib/pdv/trocas/troca-service.ts) · [Devolução](../../app/api/ops/devolucao/route.ts) |
| OS V3/V4 | A entrega V3 ou encaminhada pela V4 aplica a baixa antes do commit no laboratório. Cancelamento compõe restauração com status e cancelamento do título. O adaptador relê payload após a trava. Correção pós-entrega reaproveita o mesmo boundary. [Adaptador](../../lib/operacoes/adapters/os-estoque.ts) · [Entrega](../../lib/operacoes-v3/entrega-actions.ts) · [Status](../../lib/operacoes-v3/status-actions.ts) |
| Aparelho e negociação | Venda aplica baixa física e atualização de status na mesma transação. O módulo de aparelhos passa a unidade ao ledger. Status legado de garantia e encerramento permanece como fonte da operação. Mudança de identificador ou status por writer sem prova transacional é recusada na coorte. [Aparelhos](../../lib/aparelhos/service.ts) |
| Estoque manual, inventário, catálogo, implantação e importação | Os caminhos que chamam `applyStockMutationTx` passam pelo controle da coorte. Posições sem identidade resolvível falham explicitamente. Scripts diretos, reclassificação e helpers de depósito são cercados no PostgreSQL. [Ações](../../app/actions/estoque.ts) · [Cadastro](../../lib/cadastros/product-write-service.ts) · [Importação](../../app/api/stores/import-catalog/route.ts) · [Depósitos](../../lib/estoque/deposito-core.ts) |
| Transferência | Comando da fixture valida duas posições da mesma unidade estocável em depósitos distintos. Uma falha em qualquer perna reverte ambas. [Comando de laboratório](../../lib/estoque/position/atomic-lab.ts) |

## Expiração e convivência com Marketplace

O vencimento continua comprometendo saldo enquanto o hold estiver ativo. A expiração exige leitura simulada recente e confirmada como não paga, registrada sob a revisão do hold e com revisão crescente do provedor. Uma confirmação posterior de pagamento invalida a leitura anterior. Cancelamento explícito usa referência de reconciliação.

A #452 usa a identidade loja, vendedor, aplicação, pedido, linha e depósito. O core mapeia loja diretamente, compõe vendedor/aplicação em `accountRef`, preserva pedido e linha em `requestRef` e `lineRef` e atrela a posição ao depósito e unidade estocável. A futura convergência deve reter os IDs M03–M09 como referências da fila e do readback. Holds, consumo e compensação passam a existir no core com uma única autoridade. Os bancos habilitados por cada fixture têm nomes disjuntos. A autoridade comercial permanece desativada.

A homologação conjunta executou as 14 provas PostgreSQL M03–M09 da #452, com os schemas combinados num banco novo. A ordem usada foi migrações Marketplace de M03–M09, fundação 001 e fronteira 002. PostgreSQL pode escolher um índice único de depósito equivalente ao criar a FK. Ao preparar o laboratório a partir de um datamodel combinado, reverta a camada Marketplace antes de reconstituir as migrações nessa ordem. Os quatro HEADs publicados foram preservados.

## Rollback e homologação

A migração estende as tabelas da #453 e instala o fence persistente. O rollback vazio restaura o schema anterior. O rollback povoado recusa a remoção para preservar holds e a trilha. O downgrade do aplicativo deixa as constraints e triggers do banco protegendo a coorte. A ativação exige opt-in de fixture, DSNs idênticas no loopback e atestação pelo banco. O preview executa apenas build e smoke de versão com migrações desabilitadas.
