# OPS-V3-A1-A2-PUBLICATION-AND-PRODUCT-CLOSURE-003

Registro de publicação, decisões de produto propostas, pendências técnicas e handoff
para o Antigravity (Fase B). Complementa `RELATORIO_OPS_V3_FOUNDATION_A2_001.md` e
`PLANOS_E_DECISOES_A2.md` (mesma pasta). Nada aqui implementa código novo.

## 1. Revalidação pré-publicação (2026-12-07)

| Item | #434 (A1) | #435 (A2) |
|---|---|---|
| HEAD | `3827b4f` | `9e2224f` |
| Base | `main` (`c84849a`) | `claude/ops-v3-critical-integrity-a1-001` |
| CI | 9 pass · 0 fail · 1 skip | 9 pass · 0 fail · 1 skip |
| Mergeable | CLEAN | CLEAN |
| Ancestralidade | `main` não andou desde a base (0 commits à frente); A1 = 10 commits | A1 é ancestral exato da A2; A2 = 3 commits |

- Varredura do diff `main...A2`: nenhum arquivo em `prisma/`, migrations, auth, proxy,
  `next.config`, `tsconfig`, sidebar, Gestor Money, Marketplace, Padaria, Fiscal ou snapshots.
- Diff da A2 sobre a A1: 42 arquivos, todos da fundação V3 (actions/modelos V3, hooks e telas V3,
  DTO de listagem, suíte PG A2, manifesto CI, docs).

## 2. Sequência de publicação (somente após autorização expressa do Founder)

1. Revalidar HEAD/CI/`origin/main` imediatamente antes do merge.
2. Mergear #434 com **merge commit** (preserva os SHAs da A1, que são ancestrais da A2).
3. Rebasear a base da #435 para `main` (sem reescrever commits; o diff deve cair para os 3 commits da A2).
4. Conferir que o diff da #435 contra a nova `main` contém só os 42 arquivos acima.
5. Aguardar CI verde na #435 e merge readiness CLEAN.
6. Mergear #435 com merge commit.
7. Conferir o deployment Vercel de Production e rodar smoke seguro (somente leitura: login,
   listagem de OS, abertura de uma OS, sem criar/editar/receber/entregar em loja real).

Parar sem publicar se houver regressão, conflito ou arquivo inesperado.

## 3. Decisões de produto — PROPOSTAS, aguardando aprovação

Nenhuma está aprovada nem implementada. Detalhe técnico em `PLANOS_E_DECISOES_A2.md`.

| ID | Proposta | Entrega prevista |
|---|---|---|
| D-ESTOQUE | `movimentaEstoqueV3` explícito (sim/não/ausente); ausente = comportamento histórico; sem reprocessar estoque antigo; custo comercial separado da movimentação física | PR própria após aprovação |
| D-CAIXA-1 | Caixa pode receber integral e parcial, só na própria loja e na sessão de caixa autorizada | PR própria (RBAC) |
| D-CAIXA-2 | Caixa pode entregar só OS tecnicamente liberada e com guarda financeira integral; sem permissões administrativas, técnicas ou dados sensíveis | Mesma PR de RBAC |
| D-ENUM | PR independente: migration aditiva `Cancelada`, compatibilidade entre versões do Prisma, backfill, testes e rollback; nenhuma migration em Production sem autorização específica | PR própria, sem aplicar |
| D-AR-CLIENTE | Correção cirúrgica na criação de clientes (Cadastros) com idempotência por loja + operação; sem fundir clientes distintos nem tocar outros fluxos | PR própria (toca Cadastros) |

## 4. Pendências técnicas — registradas, NÃO resolvidas

| # | Pendência | Plano |
|---|---|---|
| P-1 | Sem teste concorrente de recusa de orçamento × recebimento | Suíte PG com duas transações (recusa e recebimento) disputando a mesma OS; esperado: uma vence, a outra recusa com mensagem operacional |
| P-2 | `/api/ops/ordens` e `/api/ordens-servico` (GET) devolvem payload completo | DTO de leitura separado do contrato de escrita: o PUT continua lendo o payload completo no servidor, nunca do GET |
| P-3 | Atendimento Rápido fora da entrega oficial e da garantia | Rotear a finalização por `entregarPeloContratoOficial` (marcador `efeitosEntregaLegadoEm`) |
| P-4 | Garantia sem fonte única; há escrita durante leitura | Tabela `GarantiaOrdemServico` como fonte; leitura vira pura; backfill controlado |
| P-5 | Vencimentos antigos ainda podem deslocar dia (fuso) | Correção por data civil só na escrita nova + script de diagnóstico read-only para os antigos; correção de dados só com autorização |
| P-6 | 19 falhas preexistentes da suíte `ops-v3-recebimento-misto` (idênticas na base A1) | Triagem dedicada (drift de fixture × regra real) |
| P-7 | Demais falhas locais preexistentes (scans estáticos com timeout de 5 s sob carga; arquivos só-PG rodando sem PG) | Ajustar o runner/timeout sem enfraquecer asserção |
| P-8 | Nits: `faturarOS` pode deixar `Venda` órfã; `OSDetalhe` imprime antes do fetch | Entram no backlog §7.1 |

## 5. Handoff Antigravity — Fase B (sem redesign neste GOAL)

Escopo visual a executar pelo Antigravity sobre a `main` com A1+A2:

- Limpeza visual; unificação de KPIs; consolidação de duplicidades; navegação simplificada.
- Layout alvo 1366×768; workspace em abas.
- Controle de qualidade editável (editor V3 inexistente hoje).
- Retry de estoque acessível na UI (a action e a caracterização já existem).
- Impressões e recibos (cabeçalho de loja no recibo; F06/F07).

Contratos que a Fase B **não pode** quebrar:

- Ações V3 retornam `ResultadoAcaoV3` (`comResultadoV3`); o cliente usa `valorOuErroV3`.
  Não voltar a `throw` cru para a UI (Next em produção oculta a mensagem).
- Entrega só por `entregarPeloContratoOficial`; `entregue` é estado final.
- Ordem de lock OS → título; cancelamento de cobrança com `exigirSemRecebimento`.
- Listagens usam o DTO de `lib/operacoes/os-listagem-dto.ts` (sem senha/dados sensíveis).
- Entrada das actions passa por `exigirEntradaValidaV3` (limites F18b).
- `use-ordem-v3` descarta resposta de OS antiga (proteção de OS obsoleta).
- Datas civis via helpers V3; rascunho preservado nos modais.
- Tokens semânticos, `min-w-0`, AppShell como único dono do scroll; sidebar global intocada.
