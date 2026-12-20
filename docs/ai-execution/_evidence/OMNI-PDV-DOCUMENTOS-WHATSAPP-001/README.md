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

## Staging (2026-12-20 01:35 UTC) — release `187930fea1ba` (run 50560635304)

Publicado só com `publish-staging.sh` (schema check: 45 migrations, nenhuma executada; anterior `7534379eb8c8`).
Loja sintética `preview-loja-1`, venda existente `VDA-PV01-2026-000008` (2 aparelhos) — nenhuma venda criada.

- `30-staging-central-historico.png` — central aberta pelo histórico: comprovante + 2 termos de garantia + 2 de entrega.
- PDF único baixado: `Documentos-VDA-PV01-2026-000008.pdf`, 7 páginas A4; link `arquivo?t=…&storeId=…` (sem CPF/IMEI/telefone); o mesmo link sem sessão → 401.
- WhatsApp: a loja de staging não tem número Meta configurado → a central mostra "não configurado" e não oferece envio
  (envio real coberto pelo E2E com dublê local e pelo PG).
