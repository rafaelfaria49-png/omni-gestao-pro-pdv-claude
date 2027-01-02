# Mercado Livre · M02 · Importação e vínculos

`GOAL=MARKETPLACE-MELI-M01-CLOSURE-M02-FOUNDATION-002` · Frente B

A M02 grava localmente os anúncios do vendedor conectado e permite associá-los, com confirmação humana, a produtos ou
variantes da mesma unidade. Tudo é **somente leitura no Mercado Livre**: nenhuma chamada de escrita ao canal, nenhum
produto criado, nenhum estoque, preço ou anúncio alterado. A leitura usa os contratos oficiais já entregues na M01
(`/users/{id}/items/search` com `search_type=scan` e consulta em lote `/items/bulk?ids=` com `include_attributes=all`), incluindo renovação de token, limites e
cursor selado.

## Dados (migration `20261203100000_marketplace_meli_m02_importacao_vinculos`, só aditiva)

| Tabela | Conteúdo |
|---|---|
| `marketplace_imports` | Uma importação por execução: status (`running`/`completed`/`failed`), páginas, contadores, cursor selado, lease e código de erro. |
| `marketplace_external_listings` | Uma linha por anúncio sem variações ou por variação de anúncio clássico. Chave única: loja + provedor + vendedor + item + variação. `syncState` = `active` ou `not_seen`; `version` sobe a cada mudança. |
| `marketplace_listing_links` | Vínculo confirmado: anúncio externo → produto (e variante, se houver grade). FKs compostas com `storeId` impedem vínculo entre lojas no próprio banco. |

As tabelas simuladas da Fase 2 (`marketplace_product_links`, `marketplace_listings`) não são usadas nem alteradas.

## Fluxo

1. **Importar** (`POST /api/marketplace/mercado-livre/importacoes`, ações `status`, `start`, `continue`). O servidor
   processa **uma página por chamada**. O cliente informa quantas páginas já viu (`page`); repetir a chamada depois do
   sucesso devolve o estado sem consultar o canal. Uma importação por loja (lock transacional); um worker por página
   (lease de 45 s). Lease vencido ou cursor parado por mais de 4 min encerra a importação como interrompida.
2. **Falhas**: qualquer erro do canal no meio da importação a encerra como `failed` e exige recomeçar da primeira
   página, porque o scroll do provedor pode ter avançado. Uma importação incompleta **nunca** marca anúncios como
   ausentes; só a importação completa marca `not_seen` o que não apareceu.
3. **Sugestões** (`POST /api/marketplace/mercado-livre/vinculos`, ação `list`): calculadas a cada leitura, nunca
   gravadas nem aplicadas sozinhas. SKU comparado sem caixa e espaços extras; GTIN aceito só com dígito verificador GS1
   válido, comparando as grafias com zeros à esquerda (GTIN-8/12/13/14). Quando o canal manda vários GTINs no mesmo
   campo, separados por vírgula, qualquer um deles serve. Variação única sem GTIN usa o do anúncio principal; com duas ou
   mais variações, cada uma usa só os próprios códigos. Variante de vestuário encontrada tem prioridade
   sobre o produto-pai. Estados: `suggested` (um alvo único), `ambiguous` (vários alvos ou produto com grade sem
   variante identificada), `no_match`, `linked`.
4. **Confirmar** (ação `confirm`): exige a `version` exibida (`listing_changed` se o anúncio mudou), anúncio ativo,
   produto ativo da mesma loja, variante obrigatória e válida quando o produto tem grade, e confirmação expressa
   (`acknowledgeExistingLinks`) quando o mesmo produto/variante já está vinculado a outro anúncio do vendedor (ex.:
   clássico e premium). A origem (`sku`, `gtin` ou `manual`) é calculada pelo servidor. Repetir a mesma confirmação é
   idempotente; outro alvo exige desfazer antes.
5. **Desfazer** (ação `remove`): remove apenas o vínculo exibido (`linkId`); repetir é inofensivo.
6. **Buscar produto** (ação `search`): produtos ativos da loja por nome, SKU ou código de barras, com as variantes
   ativas quando há grade.

Concorrência: confirmação usa lock por anúncio e por alvo, mais `SELECT … FOR UPDATE` na linha do anúncio, que
serializa com a importação. A chave única do vínculo cobre a última corrida.

Conclusão da importação exige duas confirmações: o vendedor do grant usado em cada página é o vendedor da importação
(`account_mismatch` caso contrário) e, quando o canal informa `paging.total`, itens vistos + indisponíveis precisam
alcançá-lo. Scan que termina antes encerra como `import_interrupted`, sem marcar ausentes.

## Isolamento

- Toda rota passa por `requireModuleApi`, `requireMarketplaceApi` (sessão, assinatura, membership, `hubs.marketplace`)
  e `requireMeliConfig` (allowlist, cabeçalho da loja e `Origin` exata).
- Leitura e vínculo filtram por loja **e** pelo vendedor reservado à loja na M01 (permanente). Linhas de outro vendedor
  na mesma loja ficam fora.
- FKs compostas `(produtoId, storeId)`, `(varianteId, storeId, produtoId)` e `(externalListingId, storeId)`.

## Auditoria

`logs_auditoria`, `source = marketplace`: `import_started`, `import_completed`, `import_failed`, `link_confirmed`,
`link_removed`, com loja, vendedor, IDs externos, produto, variante, origem e versão. Sem tokens, cursores ou payload do
provedor.

## Interface

No cartão Mercado Livre do HUB (`MercadoLivreImportPanel`): importar com progresso real, filtros (todos, sem vínculo,
vinculados, não vistos), busca, sugestão com motivo, revisão manual, busca de produto com escolha de variante e
desfazer. Os textos dizem explicitamente que nada é alterado no canal nem no estoque.

## Provas

- `lib/marketplace/mercado-livre/import-core.test.ts`: normalização, GS1, variações, classificação.
- `test/marketplace/meli-m02.pg.test.ts` (manifesto PG, migrations reais e drift zero): importação paginada,
  idempotência, lease, falha, reimportação, sugestões, grade/variante, versão, concorrência, desfazer, isolamento por loja
  e vendedor, FKs compostas.
- `e2e/marketplace-meli/m02-import.spec.ts`: HUB real com NextAuth, PostgreSQL descartável e provedor simulado.

## Revisão independente de segurança (03/12/2026)

Sem achado crítico, alto ou médio. Tratados: conferência do vendedor por página, guarda de `paging.total` e
`lock_timeout = 5s` na migration (as FKs travam `stores`, `estoque_produtos` e `vestuario_variantes` por instantes;
aplicar em janela de baixo movimento). Decisões registradas:

- Exclusão física de produto ou variante remove o vínculo em cascata sem evento `link_removed` (mesmo comportamento de
  `marketplace_product_links`); o histórico de confirmação permanece em `logs_auditoria`.
- Leitura e escrita de vínculos usam a mesma permissão do HUB Marketplace; perfil só-leitura fica para decisão de produto.
- Busca usa `contains` do Prisma (curingas `%`/`_` não escapados), sempre restrita à loja e ao vendedor.

## Pendências desta camada

- Grants M02 na matriz do QA (`qa-datasource.mjs`, PR #415) ao juntar as duas PRs.
- Homologação com vendedor de teste oficial depende do ingresso (ver `MARKETPLACE_MELI_HOMOLOGACAO_INFRA.md`).
- Agrupar famílias de User Products e mostrar o estoque por origem ficam para a M03.
