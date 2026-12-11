# B-2 — posse da sessão de caixa fora da Operações V3

GOAL: OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004 (2026-12-08). Base: `claude/ops-v3-a3-caixa-rbac-001` (#438) `f28dec1`.
PR separada da migration do PIN (004). **Sem migration, sem schema.** Não publicada.

## 1. Regra (reaproveitada, nada inventado)
É o contrato canônico da V3 (`lib/operacoes-v3/caixa-sessao-autorizacao.ts`), agora aplicado às rotas legadas pelo
helper `lib/caixa/sessao-caixa-autorizada.ts`:
- **sessão própria** (autoria gravada por `/api/ops/caixa/abrir` em `payload.aberturaV3.usuarioId`) ⇒ liberada;
- **sessão de outro operador ou legada** (sem autoria) ⇒ só com o token de supervisor escopado a **esta** sessão
  (`caixa_os_sessao_compartilhada` / `sessao:<loja>:<sessão>`). O token é revalidado **dentro da transação**, e o
  PIN global só vale em loja listada (`SUPERVISOR_PIN_STORE_IDS`, regra B-1);
- **sessão fechada, de outra loja ou inexistente** ⇒ recusada;
- o servidor **nunca** escolhe "a sessão aberta mais recente da loja" para lançar dinheiro.

## 2. Auditoria dos consumidores

| Consumidor | Antes | Agora |
|---|---|---|
| `POST /api/pdv/receber-conta` (F5) | `sessaoId` do cliente; status e loja conferidos sob `FOR SHARE`; **qualquer** operador lançava em qualquer sessão aberta | posse decidida na transação, depois da trava e do replay; recusa `403 sessao_caixa_nao_autorizada` sem escrever nada |
| `POST /api/pdv/receber-conta-lote` → `executarRecebimentoLote` | idem (sessão `FOR UPDATE`) | hook `autorizarSessao` no service, depois do replay e da trava; chamadores sem o hook mantêm o contrato anterior |
| `POST /api/ops/caixa/operacao` (sangria / suprimento / devolução) | `sessaoId` do cliente, aberta e da loja; sem posse | posse exigida depois do dedupe por `localId`; o Caixa Seguro (aprovação da ADMIN) continua igual |
| `PATCH /api/financeiro/receber` op `vincular-caixa` → `registrarRecebimentoCrSeCaixaAberto` | **sem `sessaoId` pegava a sessão aberta mais recente da loja**, inclusive a de outra pessoa | sem `sessaoId`: só o caixa **próprio** (no terminal, se informado). Se só há caixa de outra pessoa, não vincula e responde `caixa_de_outro_operador`, com toast próprio na tela. Com `sessaoId` de outro operador, vale a mesma regra do supervisor. A idempotência agora vem antes da escolha da sessão. |
| `lib/ops-upsert-venda.ts` (sincronização de venda) | sem `sessaoId`: só **confere** que há caixa aberto; a venda carrega a própria sessão; fechada só com `allowClosedOriginalSession` | **sem mudança, por desenho.** É um contrato próprio de venda offline ou retroativa (a venda feita em outro turno sincroniza depois); nenhum dinheiro é lançado na sessão "mais recente". |
| `POST /api/ops/devolucao` | `sessaoId` opcional; fechada com override auditado | **sem mudança**: contrato próprio de devolução/estorno |
| Cancelamento/estorno de venda (`/api/vendas/[id]/cancelar`, `/api/vendas/[id]`) | sessão original da venda | **sem mudança**: estorno segue a sessão da venda (contrato próprio) |
| Operações V3 (receber, misto, a prazo, estorno) | já usa o contrato (#438) | sem mudança |
| `lib/omni-agent/executor.ts`, `store-admin-reauth`, `abrir`/`fechar`/`sessao-detalhe` | leitura ou abertura e fechamento da sessão | fora do escopo (não lançam recebimento em sessão escolhida) |

**Replays.** Uma operação já gravada é devolvida sem nova escrita antes de qualquer checagem de posse, então o
retry de uma resposta perdida continua funcionando mesmo depois que o token expira ou a sessão fecha.

## 3. Impacto no deploy (comunicar à loja)
- Sessões abertas **antes** da rota oficial gravar a autoria são **legadas**. Receber nelas pelo PDV F5, pelo
  lote ou por sangria/suprimento passa a pedir supervisor. Procedimento: fechar o caixa e reabrir pelo PDV
  **com terminal** (o mesmo procedimento da #438, §5.2 do handoff).
- Operador que hoje lança no caixa aberto por outra pessoa (turno compartilhado) passa a precisar do supervisor
  para **aquela** sessão, ou do próprio caixa.
- Financeiro HUB: a baixa sempre grava no financeiro; o espelho na gaveta só vai para o caixa da própria
  pessoa. Se o caixa aberto for de outra pessoa, o toast avisa.
- **UI pendente** (Fase B/Antigravity): pedir o PIN do supervisor quando a rota responder
  `403 sessao_caixa_nao_autorizada`, com `action = "caixa_os_sessao_compartilhada"` e
  `resource = "sessao:<loja>:<sessão>"`. Hoje as telas legadas mostram a mensagem de erro.

## 4. Integração com a 004 (supervisor individual)
A 004 muda a assinatura de `exigirSessaoCaixaAutorizadaV3` (`supervisorDoToken: SupervisorRef`). Ao integrar as
duas PRs, `lib/caixa/sessao-caixa-autorizada.ts` passa a repassar o `ref` do token (`pin.ref`) em vez do
`supervisorId`. Com isso, o supervisor individual vinculado à loja também autoriza a sessão compartilhada nas
rotas legadas, sem depender da env. A adaptação foi validada na integração local (ver relatório do GOAL).

## 5. Evidência
- PG real: `test/caixa-sessao-b2/sessao-posse.pg.test.ts`, **7/7**, cobrindo:
  - dono, outro operador, supervisor escopado e token de outra sessão;
  - sessão legada, fechada e de outra loja;
  - replay; lote; sangria;
  - espelho do Financeiro (própria × mais recente de outro × sem caixa × `sessaoId` explícito).
- Mutação: 6/6 mortas. Os casos removem a posse no F5, no lote, na operação e no espelho com `sessaoId`, voltam o
  espelho à "mais recente" e testam um token não escopado à sessão.
- Regressão: Caixa V3 PG 36/36; lote lock PG 6/6; unitários de caixa/financeiro/PDV 285/285. Nos testes de banco
  fake, a posse é liberada explicitamente por mock rotulado, porque eles não modelam autoria.
