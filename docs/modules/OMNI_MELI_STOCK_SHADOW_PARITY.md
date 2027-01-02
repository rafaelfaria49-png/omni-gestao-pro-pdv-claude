# Paridade de estoque do Mercado Livre em laboratório

O GOAL `OMNI-MELI-STOCK-SHADOW-PARITY-003` reúne as cadeias das PRs #452 e #455 sobre a main `2f15e484d95e4f3421f69ce5e29e6a1045e5836e`. A autoridade do estoque é o núcleo de posições e holds. A quantidade comercial efetiva continua zero. O simulador não tem transporte comercial.

## Admissão e conciliação

- A transação recebe o snapshot do vendedor e da aplicação e toma o lock da loja antes de tocar os documentos do pedido e as posições. O evento, a revisão, a reserva, a baixa e os identificadores de integração ficam na mesma fronteira. O lock de conexão do Marketplace fica acima do lock do núcleo. O recebimento físico valida pedido, linha, depósito, entrega da devolução e capacidade ainda disponível na saída original.
- O cadastro físico exige a confirmação M02 e uma posição de uma coorte atestada. Cada vínculo registra loja, vendedor, aplicação, anúncio, variação, SKU, GTIN, User Product, posição, medida e referência de evidência. Mudanças nesses identificadores exigem conciliação. O depósito principal ativo é o padrão. Outros depósitos exigem política da loja e posição explícita.
- A referência M05–M07 guarda o hold e a linha física de despacho. Os contadores históricos não recebem novas escritas. Pendências legadas com saldo ou baixa precisam de conciliação explícita e suspendem a admissão do produto. A recomposição usa a linha original e gera uma reversão no mesmo ledger. Uma devolução avariada é registrada sem recompor o estoque.
- Pedidos pagos ficam reservados até confirmação de despacho ou cancelamento comprovado. Um cancelamento com evidência de despacho, sem baixa conciliada, preserva o hold para revisão. Uma redução de quantidade em snapshot validado pode liberar o excedente. Aumento, troca de identidade ou retirada inesperada de linha com compromisso entram em revisão. O fluxo de pedido pago não define TTL. O núcleo mantém seu contrato de expiração com confirmação recente de não pagamento para modalidades futuras que usem esse estado.
- Uma posição elegível usa `max(0, físico − holds ativos − margem canônica)`. A mesma margem do GOAL 002 protege a venda local e a admissão online. Política antiga com margem diferente entra em revisão. Pausar bloqueia admissão e projeção e preserva holds vigentes.

## Projeção, limites e operação

A projeção distribui cada posição habilitada entre destinos ordenados, dentro da loja. Divide o saldo-base inteiro em partes iguais e distribui o resto por ordem estável. Em massa cada oferta exige conversão explícita para a quantidade exata em gramas. A fração de uma embalagem permanece na posição. A custódia de aparelhos continua no núcleo. Admissão por anúncio serializado depende de rastreabilidade do aparelho e de contrato de despacho. User Products, Seller Warehouse e Full exigem aceite da localização e permanecem bloqueados.

O PostgreSQL registra uma linha de outbox por posição e revisão na mesma transação do saldo. O worker usa lease, contador de tentativa como fence e reconcilia o ACK perdido pela aceitação persistida. Em cada aceitação simulada lê a revisão atual sob a trava do núcleo e avança o checkpoint do destino se os dados mudaram. Worker com lease vencido não aceita trabalho. Projeções e métricas ficam na unidade da posição e no número de embalagens de cada anúncio. O HUB mostra posição, depósito, variante, margem, reserva, divergência de quantidade, pendências, falhas, conflitos e última aceitação local. A aplicação aceita somente o provedor de fixture, banco literal em loopback, token atestado, aplicação sintética fixa e gates de estoque. Preview e produção não ativam essa fronteira.

A migração é aditiva. O rollback tranca produtores e tabelas de evidência, recusa downgrade após gravação de evidência e mantém as proteções do GOAL 002. Banco descartável deve testar retirada e reaplicação em vazio e recusa quando há histórico. Uma pausa operacional preserva holds e checkpoints.

## Roteiro para autorização separada do GOAL 004

1. Obter aceite oficial por capacidade no [checklist M01–M09](MARKETPLACE_MELI_ACEITE_OFICIAL_M01_M09.md), com vendedor, autorização, loja, ambiente e contratos mínimos registrados.
2. Fechar lacunas de checkout pendente, custódia serializada, remapeamento com pedidos em aberto e modalidades de estoque por localização. Validar o contrato de reconciliação, versão e estado desconhecido antes de propor transporte autorizado.
3. Matricular uma coorte de homologação por posição somente após contagem revisada e reconciliação com catálogo, PDVs e ledger. Exigir simulações concorrentes por variante e depósito, relógio operacional, defasagem de eventos, conflitos, oversell igual a zero e ausência de holds órfãos não tratados.
4. Apresentar evidência por posição e destino, métricas, responsáveis e plano de interrupção. Em pausa, suspender novas admissões e envio, preservar holds e resolver os eventos em voo. Discutir rollout somente após aprovação separada.

[Fundação](OMNI_STOCK_POSITION_FOUNDATION.md) · [Holds transacionais](OMNI_STOCK_PDV_ATOMIC_HOLDS.md) · [Arquitetura omnicanal](MARKETPLACE_MELI_ESTOQUE_OMNICANAL.md)
