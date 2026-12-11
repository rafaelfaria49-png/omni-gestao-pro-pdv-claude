# OPS-V3-PREMIUM-PRODUCTION-INTEGRATION-C1-C5-001 — Fechamento C5 (Claude Code)

Base: `main` `6c45d14`. PR única de merge: #448 (DRAFT). Sem migration, sem `prisma/schema.prisma`,
sem escrita/deploy em Production.

## Commits

| Onda | Commit | Autor |
|---|---|---|
| C1 | `da1af98` | Antigravity |
| C2 | `8ba76cc` | Antigravity |
| C3 | `73f332b` | Antigravity |
| C4 | `520541a` | Antigravity |
| C5 | `7e76184` | Claude Code — Central de Correção fail-closed + SEC-02 |
| C5 | `2749c4e` | Claude Code — contratos reais das APIs de catálogo |
| C5 | `252945a` | Claude Code — impressão, skin, modelo (achados da homologação) |
| C5 | `3035d4e` | Claude Code — brinde de película, cabeçalho do hub |

## Revisão independente (subagente, contexto limpo, leitura de código)

Os writers da Central de Correção pós-finalização (BE-02/03/04/05) foram reprovados.

**P0:**
- usam `CaixaOperacao(devolucao)`, que o fechamento de caixa não agrega;
- BE-02 não localiza a entrada original, o que fura a trava de caixa/período fechado;
- BE-03 devolve em dobro e não baixa título nem carteira;
- BE-04 faz dupla baixa de estoque fora de `OrdemServicoItem`.

**P1:** BE-05 aceita valor e forma livres.

**Correção:** os 4 writers recusam no servidor antes de guarda, PIN ou banco
(`CORRECAO_POS_FINALIZACAO_ESCRITA_V3.habilitada = false`), e a UI mostra o aviso.

**Correção certa (pendente):** compor `estorno-recebimento-service` + novo recebimento e
`applyStockMutationTx`. Isso mexe em core Financeiro/Estoque e depende de autorização explícita.

## Homologação no Next real

Ambiente: `next start` (build de produção), `localhost:3005`, PostgreSQL 17 descartável em loopback,
loja e usuário sintéticos.

| Fluxo | Resultado |
|---|---|
| Login, hub, 7 destinos | OK |
| Nova OS — busca de modelo | **Quebrava o hub** (contrato plano da API) → corrigido `2749c4e`; capturas 01, 08 |
| Nova OS — marca duplicada ("Samsung Samsung Galaxy A54") | corrigido `252945a` (OS nova grava "Apple / iPhone 13") |
| Padrão 3×3 | 1-5-9 registrado; captura 02 |
| Totais/lucro da etapa 4 | **ilegíveis** (variantes fora da skin) → corrigido `252945a`; capturas 03 (antes), 09 (depois) |
| Brinde de película | aviso de compatibilidade antes nunca aparecia (`2749c4e`); lista abria vazia por acento (`3035d4e`); capturas 10, 11 |
| Estoque na abertura | `movimentaEstoqueV3: "sim"` gravado; estoque 20 → 20, 0 movimentações (baixa só na entrega, #437) |
| Criar OS "Receber posteriormente" | OS-2026-00001 (R$ 350) e OS-2026-00002 (só brinde) persistidas |
| Central de Correção | somente leitura, com aviso; botão desabilitado; captura 05 |
| Via do cliente | **Total R$ 0,00 numa OS de R$ 350** → corrigido `252945a`; capturas 06 (antes), 07 (depois) |
| Viewports | 1920×1080 e 768×1024 sem overflow; 375×812 sem overflow; 1280/1366: "Nova OS" cortado → corrigido `3035d4e` |
| Tema | Black (padrão do teste) e Light ok; a skin do hub é clara nos dois |

### Observações sem correção (fora do escopo ou pré-existentes)
- Cabeçalho impresso usa a config da empresa salva no **navegador** (`assistec-pro-config-v2`).
  No teste apareceram CNPJ/e-mail de uma sessão antiga. Não vem dos dados da loja no servidor.
- `listProdutos` (Cadastros) busca sem normalizar acento e devolve custo a todos (SEC-02 residual).
- A garantia da OS fica "Sem garantia" quando a etapa 5 é pulada, mesmo com item de 90 dias.
- A senha do aparelho fica em `payload.senhaEquipamento` (padrão legado); o mascaramento é na saída (SEC-01).
- Em 768 px o grupo direito do cabeçalho do hub depende de rolagem horizontal.
- Não executado: impressão física, E2E Playwright, edição completa e retorno no navegador.

## Pendências para merge
1. Autorização para o contrato financeiro/estoque dos writers BE-02..05 (ou manter desligado).
2. BE-06 (bloqueio de entrega por classificação), BE-07 (`osConfig` exige migration), BE-08.
3. SEC-02 residual: `listProdutos`, `receberOSV3`, ações de status/entrega/garantia.
4. Idempotência da abertura com recebimento (resposta perdida pode duplicar OS e cobrança).
5. Revisão jurídica dos 19 modelos de garantia.
6. Dependências A3: #438, #440, #443, #444, #445, #446.

## Rollback
Reverter o merge commit da #448. Sem schema e sem migration: o rollback é só de código.
