# Modelo Meta — `documentos_venda` (OMNI-PDV-DOCUMENTOS-WHATSAPP-001)

Usado pela Central de documentos **somente fora da janela de 24 h** (cliente não falou com a loja
nas últimas 24 h). Dentro da janela o PDF vai como documento livre e o modelo não é usado.
Sem o modelo aprovado, o envio fora da janela é recusado e nada é registrado.

## Cadastro no WhatsApp Manager

Meta Business Suite → WhatsApp Manager → **Modelos de mensagem** → **Criar modelo**, na WABA
do número da loja.

| Campo | Valor |
|---|---|
| Categoria | **Utilidade** (mensagem transacional sobre uma compra já feita) |
| Nome | `documentos_venda` |
| Idioma | Português (BR) — `pt_BR` |
| Cabeçalho | **Mídia → Documento** (exemplo: qualquer PDF de comprovante) |
| Corpo | ver abaixo |
| Rodapé | `Mensagem automática da loja.` |
| Botões | nenhum |

Corpo (exatamente **uma** variável — o código envia só o número da venda):

```
Olá! Segue em anexo o comprovante da sua compra {{1}}, com os termos de garantia e de entrega quando houver. Guarde este arquivo para consultas e para acionar a garantia.
```

Exemplo da variável `{{1}}`: `VDA-2026-0042`.

Não incluir nome, CPF, IMEI, valor ou link no texto: o documento já vai como mídia privada.

## Depois da aprovação

Definir a mesma variável nos **dois** servidores de produção (Vercel e AWS `runtime.env`) e
reiniciar/redeployar para valer:

```
WHATSAPP_TEMPLATE_DOCUMENTOS_VENDA=documentos_venda
WHATSAPP_TEMPLATE_DOCUMENTOS_VENDA_IDIOMA=pt_BR   # opcional; pt_BR é o padrão
```

Componentes que o código envia (`lib/vendas-documentos/service.ts`):

```json
[
  { "type": "header", "parameters": [{ "type": "document", "document": { "id": "<media id>", "filename": "Documentos-VDA-….pdf" } }] },
  { "type": "body",   "parameters": [{ "type": "text", "text": "<número da venda>" }] }
]
```

Se a Meta reprovar como Marketing ou pedir outro texto, o corpo pode mudar livremente desde que
mantenha **uma** variável e o cabeçalho de **documento**.
