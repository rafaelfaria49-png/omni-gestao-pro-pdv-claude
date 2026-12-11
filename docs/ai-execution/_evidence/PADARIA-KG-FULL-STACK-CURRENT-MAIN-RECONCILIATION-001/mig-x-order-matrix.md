# MIG-X — ordem das migrations KG × main 73f2ac3 (PG 17.10 descartável, 127.0.0.1:55479, 2026-12-04)

Bases: schema.prisma de 52c01c3 (migration 23) e 7d6c1eb (migration 24) via 'prisma migrate diff --from-empty'.

## Caminhos
- prodpath: base24 + main 25..43 (psql) + KG 20261025/20261029/20261106/20261108 → OK
- lexpath: base23 + todas em ordem de nome (KG intercaladas) → OK
- deploydb: base24 + main 25..43 + _prisma_migrations com as 43 da main (sha256 dos arquivos) → 'prisma migrate deploy':

```
Datasource "db": PostgreSQL database "deploydb", schema "public" at "127.0.0.1:55479"
47 migrations found in prisma/migrations
Database schema is up to date!
```

## Diferença prodpath × lexpath (pg_dump -s, ordenado)
```
2278a2279
>     CONSTRAINT "catalogo_aparelhos_loja_modelos_modelKey_check" CHECK (("modelKey" ~~ 'manual\_%'::text))
2295c2296,2299
<     CONSTRAINT catalogo_aparelhos_loja_modelos_lancamento_check CHECK ((lancamento = ANY (ARRAY['lancado'::text, 'aguardando_lancamento'::text])))
---
>     CONSTRAINT catalogo_aparelhos_loja_compat_acao_check CHECK ((acao = ANY (ARRAY['adicionar'::text, 'suprimir'::text]))),
>     CONSTRAINT catalogo_aparelhos_loja_compat_categoria_check CHECK ((categoria = ANY (ARRAY['pelicula_tela'::text, 'capinha'::text]))),
>     CONSTRAINT catalogo_aparelhos_loja_compat_par_ordenado_check CHECK ((("modelKeyA" COLLATE "C") < ("modelKeyB" COLLATE "C")))
>     CONSTRAINT catalogo_aparelhos_loja_modelos_lancamento_check CHECK ((lancamento = ANY (ARRAY['lancado'::text, 'aguardando_lancamento'::text]))),
3269c3273
<     origem text DEFAULT ''::text NOT NULL
---
>     origem text DEFAULT ''::text NOT NULL,
```
Única diferença: CHECKs de catalogo_aparelhos_loja* (o baseline por migrate diff não emite CHECK). Nenhum objeto KG difere.

## Drift prodpath × prisma/schema.prisma da branch
```
prisma migrate diff --from-url prodpath --to-schema-datamodel prisma/schema.prisma --script → 0 linhas (vazio)
```

## Objetos KG no caminho de Production
```
check itens_devolucao_venda_quantity_contract
check venda_itens_quantity_contract
column estoque_produtos.stock double precision null=NO
column itens_devolucao_venda.quantidade integer null=YES
column itens_devolucao_venda.quantidadeKg numeric null=YES
column movimentacoes_estoque.estoqueAntes double precision null=NO
column movimentacoes_estoque.estoqueDepois double precision null=NO
column movimentacoes_estoque.quantidade double precision null=NO
column produto_depositos.quantidade double precision null=NO
column venda_itens.quantidade integer null=YES
column venda_itens.quantidadeKg numeric null=YES
function f8_kg_return_require_writer
function f8_kg_return_saldo_disp
function manual_kg_finance_reference_protected
function manual_kg_guard_credit_use
function manual_kg_guard_finance_sale
function manual_kg_guard_item
function manual_kg_guard_return
function manual_kg_guard_return_item
function manual_kg_guard_stock_sale
function manual_kg_guard_title
function manual_kg_guard_venda
function manual_kg_reference_protected
function manual_kg_require_writer
function manual_kg_title_protected
function manual_kg_venda_protected
trigger manual_kg_guard_credit_use on usos_credito_cliente
trigger manual_kg_guard_finance_sale on movimentacoes_financeiras
trigger manual_kg_guard_item on venda_itens
trigger manual_kg_guard_return on devolucoes_venda
trigger manual_kg_guard_return_item on itens_devolucao_venda
trigger manual_kg_guard_stock_sale on movimentacoes_estoque
trigger manual_kg_guard_title on contas_receber_titulos
trigger manual_kg_guard_venda on vendas
```
