# Mercado Livre · Roadmap técnico comercial (M03–M09)

`GOAL=MARKETPLACE-MELI-M01-CLOSURE-M02-FOUNDATION-002` · Frente C · nenhuma escrita externa implementada nesta fase

Base existente: OAuth e leitura oficial (M01, #399/#403), ingresso de QA (#415), importação e vínculos (M02). Simulações
ainda presentes e rotuladas na UI: exportação/publicação (`SIM-*` em `marketplace_product_links`) e sync de vínculo da
Fase 2. M03–M07 em desenvolvimento sintético sobre a PR #430. Homologação oficial e ativação dependem do aceite de M01/M02.

| Fase | Entrega | Reaproveita | Pré-requisitos e travas |
|---|---|---|---|
| **M03 · Notificações** | Endpoint público `POST` para `orders_v2`, `items`, `user_products` e `questions`. A notificação traz só `resource`, `user_id` e `topic`: grava em fila idempotente (`application_id` + `topic` + `resource` + `sent`), responde 200 imediatamente e busca o recurso com o token da loja dona do `user_id`. Notificação nunca é fonte de verdade. | Roteamento por identidade externa do WhatsApp (`phone_number_id → storeId`, descarte auditado de origem não mapeada); vendedor reservado da M01. | Callback URL estável (mesmo ingresso certificado). Notificação de vendedor não mapeado é descartada e auditada. |
| **M04 · Pedidos (leitura)** | Importar `GET /orders/{id}` e packs para tabela própria por loja e vendedor, com itens resolvidos pelos vínculos M02. Sem baixa de estoque. | Vínculos M02; padrão `localKey` idempotente do Financeiro. | Permissão **Vendas e envios** em leitura no DevCenter; nova autorização do vendedor. |
| **M05 · Reserva e baixa de estoque** | Pedido pago gera reserva; envio/entrega confirma a baixa pelo ledger, com `localKey` `meli-order:{storeId}:{orderId}:{item}`. Cancelamento devolve. | `applyStockMutationTx` (`lib/estoque/stock-ledger-service.ts`); variantes de vestuário. | Decisão de quando baixar (pago × enviado); bloqueio de baixa sem vínculo confirmado. |
| **M06 · Disponibilidade e prevenção de venda acima do estoque** | Cálculo de disponível por anúncio = estoque da loja − reservas − margem de segurança, dividido entre anúncios do mesmo alvo (clássico/premium). Primeira escrita externa: `PUT /items/{id}` só de `available_quantity`, com fila, retry com `Retry-After` e trava por anúncio. | Confirmação expressa de alvo compartilhado da M02; estoque multiorigem/User Products. | Escopo `write` na aplicação; autorização formal de escrita; modo sombra (calcula e audita sem enviar) antes de ativar. |
| **M07 · Cancelamentos, devoluções e reclamações** | Ler `claims`/`returns`; devolução recebida volta ao estoque pelo ledger; cancelamento antes do envio libera reserva. | Motor de trocas/devoluções do PDV (`lib/pdv/trocas`), ledger. | Permissão **Comunicação pré e pós-venda** em leitura. |
| **M08 · Preço, tarifas e margem real** | Ler `listing_prices` (custo por vender por categoria e tipo de anúncio), frete e taxas do pedido; margem por pedido = venda − tarifa − frete − custo do produto. Sincronização de preço só depois, com regra explícita por anúncio. | Custo do produto (`precoCusto`, custos comerciais), Contas a Receber para o repasse do Mercado Pago, conciliação. | Escrita de preço exige a mesma esteira da M06 (sombra → autorização). |
| **M09 · Publicação e edição** | Criar e editar anúncios a partir do catálogo interno: categoria, atributos obrigatórios, variações, imagens HTTPS próprias, validador oficial antes de publicar. | Catálogo e variantes de vestuário; mídia de produto. | Usuário de teste com título "Item de Teste – Por favor, NÃO OFERTAR!" na homologação; autorização separada para conta real. |
| **Múltiplos marketplaces** | Generalizar `MarketplaceReadOnlyAdapter` em capacidades (leitura, pedidos, estoque, publicação) por provedor; tabelas M02 já têm `provider`. Shopee/Amazon/Magalu entram como novos adapters. | Contratos `read-only-adapter.ts`, gate por loja e módulo. | Um provedor por vez, cada um com sua homologação oficial. |

## Regras transversais

- Toda escrita externa nasce em **modo sombra** (calcula, audita, não envia) e só é ligada por flag por loja depois
  de comparação com o canal.
- Idempotência por `localKey`; nada é apagado — mudanças de estado com histórico em `logs_auditoria`.
- Isolamento por loja e vendedor reservado (M01), FKs compostas com `storeId` (M02).
- Nenhuma automação cria produto interno sem confirmação humana.
- Produção só com aplicação aprovada no DevCenter, ingresso certificado e autorização explícita do proprietário.

## GOAL A · MARKETPLACE-MELI-M03-M07-ORDER-STOCK-LIFECYCLE-001

**Entrada para homologação oficial:** aceite M01/M02, app com as permissões mínimas e runtime isolado. O laboratório usa o provedor simulado, a reserva de vendedor e os vínculos confirmados da base #430.

| Fase | Estado de implementação |
|---|---|
| M03 | Ingresso, fila persistida e releitura por grant, lease recuperável, limitação e dead-letter disponíveis no laboratório. Cadastro do destino oficial pendente. |
| M04 | Busca inicial e incremental por janela, pedido/pack/envio, pagamentos e vínculo por variante no HUB. Capacidade Vendas e envios em leitura pendente de homologação. |
| M05 | Reserva, conversão em baixa, cancelamento e conferência parcial pelo ledger em banco descartável. Ativação depende do Founder, da disponibilidade transacional no PDV e do saldo canônico por variante. |
| M06 | Propostas e auditoria em modo sombra, com margem, reservas e partilha para anúncios do mesmo alvo. Escrita externa, stock multiorigem e autorização comercial em entrega futura. |
| M07 | Claims e returns em leitura no laboratório. Reposição controlada após recebimento físico e classificação, restrita a dados sintéticos. Aceite de pós-venda pendente. |

Procedimentos e matriz de permissões em [Operação e publicação M03–M07](../modules/MARKETPLACE_MELI_M03_M07_OPERACAO.md).

1. **M03** Receber notificações e enfileirar com deduplicação, descarte auditado de vendedor desconhecido, retentativa limitada e reprocessamento. Rebuscar o recurso do canal sob o grant da loja. Exercitar entrega repetida e fora de ordem.
2. **M04** Importar pedidos e packs, resolver itens e variantes pelo vínculo, registrar eventos e estados e conciliar totais. Exercitar item sem vínculo e pedido já importado.
3. **M05** Modelar reserva e baixa no ledger uma vez por item. Decidir com o Founder quando baixar. Cobrir cancelamento antes e depois da baixa, falha parcial, concorrência e estoque por variante.
4. **M06** Calcular disponibilidade por loja, variante e anúncio em modo sombra. Comparar com o canal e verificar conflitos entre anúncios do mesmo produto, margem de segurança e limites de tráfego. A primeira escrita externa tem autorização e flag próprias.
5. **M07** Processar cancelamento, devolução e reclamação com evidência de recebimento. Garantir liberação e estorno únicos, com conciliação de estoque e trilha de auditoria.

**Aceite:** nenhuma baixa duplicada, vazamento entre lojas ou ajuste sem vínculo confirmado. CI inclui testes de reentrega, desordem, concorrência, recuperação e E2E. Entregar runbook de desligamento e reconciliação.

## GOAL B · MARKETPLACE-MELI-M08-M09-FEES-MARGIN-PUBLISHING-001

**Entrada:** aceite oficial M01/M02, vínculos confiáveis e leitura de pedidos M04 para margem realizada. A escrita exige homologação da esteira da M06 e autorização independente por capacidade, loja e conta.

1. **M08** Importar tarifas estimadas por categoria e tipo de anúncio, confrontar tarifas e frete realizados com repasse e custo do produto. Calcular margem auditável por pedido e variante, incluindo cancelamentos e devoluções. Gerar proposta de preço com regra, limites e aprovação do operador. Rodar em sombra antes de habilitar qualquer envio.
2. **M09** Montar rascunho a partir do catálogo, mapear atributos e variantes, validar categoria, imagens HTTPS e regras oficiais. Exigir aprovação humana por publicação ou edição. Exercitar em conta de teste oficial com chave idempotente, versionamento, falha parcial e reconciliação. Conta real exige autorização própria.

**Aceite:** diferença entre estimativa e valor realizado explicável por rubrica, rastreabilidade de cada proposta ao pedido e catálogo, nenhum anúncio duplicado, nenhuma atualização fora da loja ou da permissão concedida. Entregar evidência de modo sombra e procedimento para pausar o envio.

### Implementação sintética sobre a #450

| Fase | Estado |
|---|---|
| M08 | Simulador com rubricas, margem mínima, custos do catálogo e observação sintética por pedido. Propostas de preço aprovadas individualmente e reconciliadas em sombra. Repasse e custos históricos oficiais pendentes. |
| M09 | Rascunho do catálogo, validação de categoria QA, imagens e variantes, prévia e revisões aprovadas individualmente. Publicação e edição ensaiadas em fila local com checkpoints. A disponibilidade efetiva na proposta é zero. |

A homologação e a ativação comerciais seguem condicionadas aos gates M01/M02, à integração transacional com o PDV e ao saldo canônico por variante e depósito. Consulte [Precificação e publicação em modo sombra](../modules/MARKETPLACE_MELI_M08_M09_OPERACAO.md).

A consolidação M01–M09 registra as condições separadas de [aceite oficial](../modules/MARKETPLACE_MELI_ACEITE_OFICIAL_M01_M09.md) e de [integração do estoque omnicanal](../modules/MARKETPLACE_MELI_ESTOQUE_OMNICANAL.md). A proposta transacional aguarda um GOAL próprio.
