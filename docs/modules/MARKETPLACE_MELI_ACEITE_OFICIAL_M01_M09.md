# Checklist de aceite oficial do Marketplace M01–M09

Em 13/12/2026 a consulta somente leitura do DevCenter mostrou **OmniGestão Pro — Marketplace QA** em **Em revisão**, com o rótulo **Aplicativo não certificada**. A aprovação oficial segue pendente. A CI tem provedor simulado e PostgreSQL descartável. O Preview Vercel verifica build e bloqueios, sem capacidade comercial. O ambiente EC2 M01/M02 permanece no release ativo.

## Antes de iniciar uma sessão oficial

- [ ] Confirmar aprovação do app no DevCenter e registrar status, data e responsável pelo aceite, sem copiar tokens, segredo, código OAuth, CPF, logs brutos ou dados de compradores.
- [ ] Identificar o vendedor de teste e a loja de QA. Validar consentimento mínimo, segregação entre lojas, ingresso TLS e destino de callbacks. Registrar autorização separada para cada capacidade, conta e ambiente.
- [ ] Fixar HEAD, configuração permitida, base isolada, versão das migrations e plano de recuperação. Preparar regressão de rotação e revogação. A QA atual aceita apenas as permissões existentes de leitura e acesso offline.
- [ ] Anexar evidências sanitizadas com identificador de execução, data, cenário, resultado esperado/observado, operador e aprovador. Repetir controle negativo em loja/vendedor errados e manter pausa disponível.
- [ ] Qualquer autorização de OAuth adicional, escrita em conta de teste, mudança de ingresso, rollout ou troca de release requer decisão própria. Este checklist registra condições para uma execução futura.

## Aceite por capacidade

| Capacidade | Permissão e ambiente para futuro aceite | Evidência e critério |
|---|---|---|
| M01/M02 · Conexão e importação | App certificado, vendedor oficial de teste, QA isolada e permissões de leitura já autorizadas. | Provar conectar, renovar, revogar, falhar fechado com outro vendedor, importar páginas e variantes, reconectar e preservar vínculos confirmados. Diferenciar vínculo confirmado e sugestão, sem criar ou alterar anúncio ou produto no canal. |
| M03/M04 · Notificações e pedidos | Tópicos e leituras de vendas/envios confirmados para a aplicação. Ingresso oficial de QA autorizado separadamente. | Registrar eventos repetidos e fora de ordem, vincular ao vendedor reservado e reler pedido/pack/envio. Provar PII minimizada, retries, expiração, fila concorrente, replay e tratamento de pedidos parciais. |
| M05/M07 · Estoque e pós-venda | Confirmar leitura de reclamações, devoluções e transportes. Reserva, baixa e recomposição exigem ledger e posições canônicas integrados ao PDV. Começar em banco descartável e, após autorização, usar somente conta de teste. | Provar venda física concorrente, desdobramento por depósito/variante, cancelamento antes/depois do envio, devolução parcial, produto avariado, evidência física, estorno idempotente e recuperação. |
| M06 · Disponibilidade | Confirmar contrato clássico ou User Products por seller/site e mapa de depósitos elegíveis. Escrita própria só depois do aceite em sombra e autorização. | Comparar quantidade calculada e snapshot do canal por anúncio/localização. Provar partilha de estoque compartilhado, proteção contra versão antiga, resultados ambíguos, pausa, reconciliação da deriva e proteção de Full. |
| M08 · Preços, tarifas e conciliação | Começar com leitura autorizada de tarifas, custos, envios e repasses. Capacidade de preço separada. | Explicar estimado versus realizado por pedido/variante e por rubrica, centavos de rateio, custo histórico, tarifa, frete, ajustes e repasse. Repetir sem lançamentos duplicados. Escritura de preço somente após operação em sombra, validação de automação concorrente e aprovação explícita. |
| M09 · Publicação e edição | Revisar permissões de itens e contrato de categoria, atributos, variantes, imagens, modalidade clássica e User Products. Uma janela de escrita em conta teste precisa de autorização separada. | Validar rascunho e alterações permitidas, aprovação individual, versão, reentrega e recuperação entre etapas do item e da descrição. Demonstrar ausência de duplicatas e comércio real. Ativação de anúncio real exige aceite distinto. |

## Evidências mínimas para aprovação

- Conexão e leitura oficiais têm trilha própria. Resultado sintético ou status do deploy não concede autorização.
- Bloqueio comercial depende do aceite M01/M02, de conta e loja explicitamente autorizadas, do contrato por capacidade, da integração transacional do PDV e do saldo por variante/depósito.
- O rollout futuro precisa de revisão de permissões mínimas, rollback seguro, plano de pausa, conciliação das reservas e ações em voo, monitoramento e aceite do responsável. Uma pausa deve preservar reservas vigentes.
- O EC2 existente, dados reais, migrations compartilhadas/produtivas e flags atuais permanecem fora da execução deste GOAL.

Referências oficiais para revisão por capacidade. [API do Mercado Livre](https://developers.mercadolivre.com.br/pt_br/api-docs-pt-br) · [Estoque multiorigem](https://developers.mercadolivre.com.br/pt_br/autenticacao-e-autorizacao/gestao-de-estoque-multiorigem-user-products) · [Custos por vender](https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-pagamentos/comissao-por-vender) · [Validador de publicações](https://developers.mercadolivre.com.br/pt_br/api-docs-pt-br/validador-de-publicacoes)

Documentação de implementação. [M01/M02](MARKETPLACE_MELI_M01_M02_PUBLICACAO.md) · [M03–M07](MARKETPLACE_MELI_M03_M07_OPERACAO.md) · [M08/M09](MARKETPLACE_MELI_M08_M09_OPERACAO.md) · [Arquitetura de estoque](MARKETPLACE_MELI_ESTOQUE_OMNICANAL.md)
