# Precificação e publicação em modo sombra

GOAL MARKETPLACE-MELI-M08-M09-FEES-MARGIN-PUBLISHING-001. Base sintética M03–M07 na PR #450, com a conexão e os vínculos da PR #430.

## Contratos de referência

| Recurso documentado | Exercício no laboratório |
|---|---|
| [Custos por vender](https://developers.mercadolivre.com.br/pt_br/comissao-por-vender) | O contrato de `listing_prices` usa site, categoria, moeda, tipo do anúncio, preço e contexto logístico. A tarifa total informada pelo provedor já inclui os componentes. O cálculo e os limites da fixture têm valores fictícios e não representam tarifas oficiais brasileiras. |
| [Custos de envio](https://developers.mercadolivre.com.br/pt_br/convivencia-me1-me2/gerenciamento-de-envios) | A observação de frete lê `senders[].cost` pela identidade do vendedor. O rateio local distribui centavos entre linhas pelo valor bruto. Frete compartilhado em pack fica pendente. |
| [Provisões](https://developers.mercadolivre.com.br/pt_br/recurso-visits/provisoes) | Venda, comissão e frete são rubricas distintas. A fonte do valor realizado neste GOAL é a fixture. A conciliação futura precisa de repasses, reversões e descontos comprovados por identificadores do Mercado Pago. |
| [Publicação](https://developers.mercadolivre.com.br/pt-br/publicacao-de-produtos) · [Validador](https://developers.mercadolivre.com.br/pt_br/api-docs-pt-br/validador-de-publicacoes) | A revisão preserva os parâmetros de item e a descrição em texto simples. A fila ensaia a validação do item e a etapa de descrição separadamente. Ambas são operações locais. |
| [Atributos](https://developers.mercadolivre.com.br/pt_br/atributos) · [Variações](https://developers.mercadolivre.com.br/pt_br/produto-consulta-de-usuarios/variacoes) · [Edição](https://developers.mercadolivre.com.br/pt_br/publicacao-de-produtos/produto-sincronizacao-de-publicacoes) | Categorias QA têm regras versionadas, com atributos obrigatórios, limites de imagens e contrato clássico de variantes. A edição exige vínculo confirmado. Título permanece igual ao importado até provar elegibilidade para alteração. User Products e famílias exigem contrato e homologação próprios. |

## Exercitar o fluxo

1. Use a conta e o catálogo sintéticos preparados pelo runner Playwright Meli, com PostgreSQL descartável.
2. Em **Comercial do Mercado Livre**, escolha produto e variante. Preencha preço, frete, despesas e margem mínima, em reais e percentual. Compare comissão, custo, margem bruta, margem de contribuição e lucro. Para levar um preço à fila, selecione um vínculo M02 da unidade.
3. Em **Rascunhos de anúncios**, selecione o produto de catálogo e um vínculo para editar, quando aplicável. Confira título, descrição, condição, marca, modelo, imagens de catálogo e SKUs e GTINs das variantes. Valide e salve a revisão.
4. Em **Propostas e auditoria**, abra **Ver histórico** para conferir a revisão persistida. Aprove ou rejeite individualmente. Cada ação registra operador, data, revisão e resultado. A produção de uma nova revisão exige a versão atual.
5. Reconcilie uma etapa por vez. A primeira grava o checkpoint e a segunda conclui a simulação. Uma decisão depende da revisão e do estado esperado. Repita a mesma chave somente com o mesmo conteúdo. Alterações no catálogo ou vínculo devolvem a proposta para revisão.
6. Em **Valores realizados no simulador**, confira estimativa e observação sintética por linha. O custo é referência atual do catálogo, sem retroagir custos do PDV. Cancelamentos, recebimentos físicos e ajustes geram rubricas separadas no cenário. O demonstrativo marca o repasse como pendente.

A disponibilidade efetiva na prévia é zero. A quantidade solicitada é apenas uma entrada da simulação. O HUB guarda propostas e auditoria próprias e reutiliza o catálogo, os vínculos e os pedidos existentes. Os lançamentos financeiros e o ledger de estoque ficam fora deste fluxo.

## Interrupção, recuperação e rollout

Pare o avanço da fila e preserve os checkpoints para investigação. Se catálogo, regra ou vínculo mudar, consulte o histórico, gere nova revisão e peça nova aprovação. Uma conclusão simulada não produz identificador de anúncio publicado.

A migration adiciona as duas tabelas comerciais e seus índices, FKs de escopo e checks. Em QA, o papel de runtime tem leitura e inserção nas tabelas de proposta e auditoria. Apenas o estado e o timestamp de atualização podem ser atualizados na proposta. Aplicação, rollback e reaplicação usam exclusivamente o banco descartável do CI. O rollback remove as tabelas comerciais vazias e recusa a operação se houver propostas ou eventos. Reverta o runtime e preserve a trilha até arquivamento autorizado.

O Preview hospedado valida o build e o bloqueio da rota comercial. A navegação autenticada com dados sintéticos é validada no Playwright do CI, com base descartável. A rota requer o fixture de transporte registrado no processo, vendedor reservado e banco PostgreSQL local, com bloqueio na Vercel.

A ativação exigirá aceite oficial M01/M02, homologação dos contratos de precificação e publicação por capacidade e conta, autorização comercial, integração transacional de reservas com o PDV, saldo canônico por variante e depósito e validação da conciliação do Mercado Pago. O ambiente EC2 anterior permanece sob a operação M01/M02.
