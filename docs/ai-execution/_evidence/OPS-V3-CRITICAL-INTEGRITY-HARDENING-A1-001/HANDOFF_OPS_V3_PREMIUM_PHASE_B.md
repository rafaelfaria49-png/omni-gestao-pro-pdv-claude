# Handoff — Operações V3 Premium · Fase B

Origem: `OPS-V3-CRITICAL-INTEGRITY-HARDENING-A1-001` (Fase A: segurança, integridade,
permissões, privacidade). Este documento diz o que a Fase B (redesign premium + dívidas de
UX) herda, o que **não** pode desfazer e o que ainda depende de decisão humana.

## 1. Pré-condição

A Fase B começa **depois do merge da PR A1** (draft). Sem ela, o redesign herda 4 P0
confirmados (dinheiro recebido por perfil sem permissão, OS cancelada com dinheiro no caixa,
cobrança duplicada no reenvio, estado do servidor forjável pelo patch genérico).

## 2. Contratos novos que a Fase B deve preservar

| Contrato | Onde | Regra para a UI |
|---|---|---|
| `operacaoId` do Atendimento Rápido | `AtendimentoRapidoV3.tsx`, `AtendimentoRapidoModal.tsx` (V4), `operacaoParaEnvioAtendimentoRapidoV3` | Obter a operação por `operacaoParaEnvioAtendimentoRapidoV3` (reaproveita só para o MESMO pedido), guardá-la por loja FORA do componente (sobrevive a fechar/reabrir) e limpar só no sucesso. Uma tela redesenhada que gere id novo a cada clique reabre o P0 F01. |
| Mensagem "O pagamento foi registrado na OS X…" | `atendimento-rapido-actions.ts` | Mostrar ao operador e oferecer "finalizar novamente" (mesma operação). Nunca orientar refazer o atendimento. |
| Dinheiro exige `editarOs && gerarCobranca` | `pdv-servico-actions.ts`, `updateOSPayload` (`faturamento*`) | Esconder/desabilitar receber, estornar e a prazo para quem não tem `gerarCobranca` (hoje o servidor recusa; a UI ainda mostra os botões ao técnico — melhoria de Fase B, não de segurança). |
| Patch genérico não grava `*V<n>` nem `estoque*` | `os-payload-lock.ts` | Qualquer novo estado de domínio V3/V4 precisa de **action dedicada** com autorização própria. `aberturaV3` é a única exceção (merge guardado). |
| Status pelo patch genérico exige a permissão do status | `app/actions/operacoes.ts` | Cancelar/entregar pela UI genérica exige `cancelarOs`/`entregarOs`. |
| Foto/assinatura só raster base64 | `prova-entrada-model.ts` | Captura deve produzir png/jpeg/webp/gif. |
| Assinatura apagada no resize exige novo traço | `SignaturePadV3.tsx` | Não "otimizar" removendo o reset de `temTraco`. |

## 3. Itens da Fase B (sem decisão pendente)

Prioridade sugerida (risco operacional primeiro):

1. **F13** — erros de negócio das Server Actions viram digest genérico em produção → retorno discriminado `{ ok, error }` + `ErrorBlockV3`.
2. **F14** — OS anterior interativa ao trocar de OS; telas piscam "0 OS" na carga.
3. **F15b** — reset de rascunho por `atualizadoEm`; vencimento previsto −1 dia (UTC-3) em `NovaOSEnterpriseModalV3` (`new Date(input).toISOString()` → helpers civis de `datas-operacionais-model.ts`).
4. **F18b** — Zod/limites de tamanho nas actions V3 (`workspace-actions`, `orcamento-actions`, `producao-actions`).
5. **F11c** — retry visível da baixa de estoque best-effort.
6. **F12** — DTO de listagem sem credenciais do aparelho (exige revisar as 19 telas que leem `listOrdens`; plano antes de codar).
7. **F09b** — OS cancelada exibida como "Em aberto" na Lista.
8. **F17** — ADR de fonte única de garantia; tirar `updateMany` de dentro do `getOrdem`.
9. F05–F08, F10, F16 e P2/P3 de UX conforme `ROADMAP_EVOLUCAO_OPERACOES_V3.md`.
10. Atendimento Rápido não gera `entregaV3`/garantia/evento `os_entregue` como a entrega normal — decidir se deve (produto).

## 4. Dependem de decisão do Founder (não codar sem autorização)

| Item | Decisão |
|---|---|
| Perfil `caixa` operar o PDV de Serviço | Mudar a matriz `enterprise-permissions.ts` (`caixa` hoje sem `hubs.operacoes`). Nova política comercial. |
| `baixaEstoqueV3` (item "não baixa estoque") | Hoje o adapter baixa toda peça com produto. Honrar a flag altera custo e estoque comercial. |
| Enum `StatusOrdemServico` sem `Cancelada` | OS cancelada fica `Aberto` na coluna (convenção já usada pelo caminho oficial de status). Corrigir = migration. |
| "Entrega sem cobrança" exigir `gerarCobranca` | Hoje basta `entregarOs` (técnico autoriza retorno em garantia/cortesia de OS sem valor; a auditoria grava o ator real). Endurecer = regra comercial nova. |

## 5. Dívidas técnicas observadas fora do escopo (não tocadas)

- `lib/comercial/os-custos-estoque.ts` (`produtosDaOSTx`) também resolve produto pelo pool global dentro da transação — frente Comercial.
- `aplicarPatchOSPayloadSobTrava` chama `verificarPeriodoFechado` (pool global) dentro da transação.
- N03: `updateOSStatus` e o patch genérico com `status: "entregue"` não passam pela guarda financeira da entrega V3 (pré-existente; plano: rotear OS V3 para `registrarEntregaV3`).
- `orcamentoRevisaoAtual` pelo patch genérico ainda dispara `applyEstoqueDelta` (só `editarOs`, igual à edição de peças).
- Duplo envio do Atendimento Rápido em modo "novo" pode criar cliente duplicado (a OS excedente já é cancelada sem dinheiro).
- `test/ops-v3-recebimento-misto/hardening-p1-transitivos.pg.ts`: 19 falhas **idênticas** na `main` `c84849a` e nesta branch (contas-receber-persist / sync-legacy-financeiro / CLI, vários timeouts de 60 s) — investigar à parte.
- Suíte raiz sem PG: falhas pré-existentes fora de Operações (Fiscal XSD/xmllint, PDV offline etc.) — ver relatório.
