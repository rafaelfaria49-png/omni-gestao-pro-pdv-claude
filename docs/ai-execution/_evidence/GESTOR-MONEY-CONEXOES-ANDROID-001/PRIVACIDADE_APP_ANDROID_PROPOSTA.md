# Proposta de cláusula — Política de Privacidade (`/privacy`) · app Android do Gestor Money

**Dono das páginas:** PR #433 (sessão "Integração WhatsApp Rafacell OmniGestão"). Este arquivo só **propõe** o
texto; a edição de `app/privacy/page.tsx` fica com aquela PR, para não existirem duas versões.
**Quando é necessária:** antes de ligar `GESTOR_MONEY_DISPOSITIVOS` em produção (janela da #477). Não é
exigida pelo App Review da Meta (o app Android não usa nenhuma permissão da Meta).

## Texto proposto (PT) — nova subseção em "Dados que tratamos"

**App Gestor Money para Android (opcional).** Se você instalar o app e conectá-lo à sua conta:

- **Conexão do celular:** guardamos o nome e o modelo do aparelho, a versão do app, datas de acesso e um código
  irreversível (hash) que identifica a instalação, usado só para desconectar automaticamente o registro antigo
  quando o app é reinstalado no mesmo celular. O código de conexão vale 10 minutos e só pode ser usado uma vez.
- **Captura de notificações (desligada por padrão):** só funciona se você ligar e só nos apps que você escolher.
  A leitura acontece no próprio celular. Notificações com códigos, senhas ou mensagens pessoais são descartadas
  no aparelho. Para cada movimentação reconhecida, enviamos apenas: instituição, tipo (ex.: Pix recebido,
  compra no cartão), valor, data/hora e uma descrição curta sem números de conta, cartão ou documentos.
- **Nada é lançado sozinho:** cada movimentação fica pendente até você confirmar ou descartar.
- **O que o app não faz:** não abre nem lê apps de banco, não pede senhas bancárias e não faz pagamentos ou transferências.
- **Controle:** você pode desligar a captura ou desconectar o celular a qualquer momento, no app ou no painel; o
  acesso do celular é cortado na hora. Excluir a conta apaga celulares conectados e movimentações capturadas.
- **Base legal:** execução do serviço contratado e consentimento (captura de notificações), revogável a qualquer momento.

## Ponto para decisão do Founder
- **Retenção das capturas descartadas/pendentes:** hoje ficam até a exclusão da conta. Opção mais enxuta (LGPD):
  apagar descartadas após 30 dias e pendentes após 90. Exige um job de limpeza com o papel owner (o papel de
  runtime não tem DELETE nessas tabelas). Recomendação: adotar 30/90 antes de ampliar o piloto.
