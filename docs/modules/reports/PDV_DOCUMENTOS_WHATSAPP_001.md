# OMNI-PDV-DOCUMENTOS-WHATSAPP-001 — Central de documentos da venda (PDF + WhatsApp)

## O que é

Uma central única, aberta no pós-venda dos PDVs (clássico, Assistência, Venda Completa) e no
histórico de vendas (menu da venda, ficha e cupom), para:

- imprimir em A4 / 80 mm (rotas existentes de `/api/aparelhos/documentos`, sem mudança);
- baixar em PDF — um documento por arquivo ou os selecionados num PDF único;
- enviar pelo WhatsApp oficial da loja (Meta Cloud API) — PDF único ou um arquivo por documento;
- ver os envios já feitos e reenviar.

Documentos: comprovante único da venda (toda venda) e, quando a loja tem Aparelhos por IMEI ligado,
termo de garantia e termo de entrega de cada aparelho (inclusive vendido sem IMEI).

## Garantias

| Regra | Como |
|---|---|
| Sem efeito em estoque, caixa, financeiro, garantia | Só lê a venda e os snapshots. Escritas: contador de emissão de documento de aparelho (já existente), contato/conversa/mensagem do WhatsApp HUB, `logs_auditoria`. Provado em PG (`test/vendas-documentos`) e no E2E (`estadoProtegido` antes = depois). |
| Arquivos privados e temporários | PDF gerado na hora, em memória (nunca em disco). Download por link assinado (HMAC com `AUTH_SECRET`), válido 10 min, só para a mesma sessão e loja. WhatsApp: PDF sobe como **mídia privada** da Meta (`/{phone_number_id}/media`) e a mensagem usa o `media id` — nenhum link público. |
| Sem CPF / IMEI / telefone em links | Token leva só ids técnicos (loja, usuário, venda, documentos) + expiração. Nome de arquivo = tipo + número da venda. Legenda e registro no HUB = tipo + número da venda + loja. |
| Telefone confirmado | Pré-preenchido do cadastro do cliente; envio só após diálogo de confirmação (`confirmado: true` exigido no servidor). Reenvio vai sempre para o número do envio original. |
| Documentos da própria venda | Toda referência é validada contra o catálogo da venda (nunca mistura termo de outra venda). |
| Impressão A4/80 mm preservada | Renderizadores e rotas de impressão intocados; o PDF usa o mesmo HTML A4. |

## Janela de 24 h da Meta

Documento livre só é aceito se o cliente falou com a loja nas últimas 24 h (última mensagem
`inbound` do contato no HUB, com margem de 10 min). Fora da janela:

- com `WHATSAPP_TEMPLATE_DOCUMENTOS_VENDA` (nome de um modelo **aprovado** na WABA da loja, com
  cabeçalho DOCUMENTO e uma variável `{{1}}` = número da venda; idioma em
  `WHATSAPP_TEMPLATE_DOCUMENTOS_VENDA_IDIOMA`, padrão `pt_BR`) → envia pelo modelo;
- sem o modelo → recusa sem enviar nada e orienta usar “Baixar PDF” ou pedir ao cliente uma mensagem.

O modelo precisa ser criado e aprovado no Meta Business pelo dono da conta (fora do código).

## Arquivos

- `lib/vendas-documentos/` — contrato (refs, link, telefone), HTML→PDF (`pdf-lib` + Noto Sans), serviço, gate HTTP.
- `app/api/vendas/documentos/` — `GET` catálogo · `POST pdf` (link) · `GET arquivo` (PDF) · `POST whatsapp`.
- `lib/whatsapp.ts` — `uploadMedia`, `sendDocumentByMediaId`; `WHATSAPP_GRAPH_BASE_URL_LOOPBACK` (só `http://127.0.0.1`, usado pelo dublê do E2E).
- `components/dashboard/vendas/documentos-venda/central-documentos-venda.tsx` — UI.

## Testes

- Unit: `lib/vendas-documentos/*.test.ts`, componente `central-documentos-venda.component.test.ts`.
- PG real: `test/vendas-documentos/documentos-whatsapp.pg.test.ts` (manifesto `vendas_documentos_pg_ci`).
- E2E: `e2e/aparelhos/documentos-whatsapp.spec.ts` (runner `scripts/aparelhos/run-aparelhos-e2e.mjs` com dublê local da Graph API).
