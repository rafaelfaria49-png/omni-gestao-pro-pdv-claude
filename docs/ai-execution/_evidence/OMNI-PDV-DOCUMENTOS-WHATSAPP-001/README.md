# Evidências — OMNI-PDV-DOCUMENTOS-WHATSAPP-001

Run local em 2026-12-19, build de produção (`next start`), NextAuth real, PostgreSQL 17 descartável
(loopback), Meta = dublê local `scripts/aparelhos/meta-graph-stub.mjs` (só metadados).

| Suite | Resultado |
|---|---|
| `lib/vendas-documentos` + componente da central | 18/18 |
| PG `test/vendas-documentos` (estoque/caixa/financeiro/garantia idênticos antes×depois) | 11/11 |
| E2E `e2e/aparelhos` (7 cenários existentes + 08 central) | 8/8 |
| E2E `e2e/aparelhos-80mm` | 9/9 |

- `20-central-documentos.png` — central aberta pelo histórico de vendas.
- `21-confirmar-whatsapp.png` — confirmação do número antes do envio.
- `22-envios-registrados.png` — envios registrados no WhatsApp HUB (telefone mascarado) + reenvio.
- `meta-graph-stub.jsonl` — o que a "Meta" recebeu: PDF por upload de mídia e mensagens por `media id`, `link: false`.
