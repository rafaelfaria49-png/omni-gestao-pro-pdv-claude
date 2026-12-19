# Mercado Livre · Roadmap técnico comercial (M03–M09)

`GOAL=MARKETPLACE-MELI-M01-CLOSURE-M02-FOUNDATION-002` · Frente C · nenhuma escrita externa implementada nesta fase

Base existente: OAuth e leitura oficial (M01, #399/#403), ingresso de QA (#415), importação e vínculos (M02). Simulações
ainda presentes e rotuladas na UI: exportação/publicação (`SIM-*` em `marketplace_product_links`) e sync de vínculo da
Fase 2. Cada fase abaixo reaproveita serviços reais do OmniGestão e só começa com a anterior homologada.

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
