# Checklist objetivo de publicação — Operações V3 Premium

GOAL: OPS-V3-PREMIUM-PRE-RELEASE-CLOSURE-002 · 2026-12-11. Legenda: 🔒 = só o Founder · 🛠 = executor técnico
(Claude/Codex) com autorização já dada · ✅ = já feito.

## 0. Estado de partida
- ✅ #438 com o corretivo de concorrência do cadastro (`7d65615`); #445/#446 seguem MERGEABLE/CLEAN sobre ela.
- ✅ Branch de integração preservada: `claude/ops-v3-premium-integration-lab-001` (árvore homologada + corretivos).
- ✅ Follow-up da #448 pronto e ensaiado: `claude/ops-v3-premium-448-followup-001` (árvore idêntica ao lab).
- ✅ Central de Correção desligada por padrão; 19 textos novos de garantia bloqueados.

## 1. Antes de começar
- [ ] 🔒 Autorizar por escrito a sequência #443 → #438 → #444 → #440 → #445 → #446 → #448 e a data da janela.
- [ ] 🔒 **Transição do PIN global** (a Edição completa e a Central passam a exigir política explícita):
      para cada loja que hoje usa o PIN global, escolher **(a)** provisionar supervisor(es) individual(is) (runbook 004 §2,
      só depois da #446) **ou (b)** listar a loja em `SUPERVISOR_PIN_STORE_IDS` no projeto Vercel canônico + redeploy.
      Sem (a) nem (b), a Edição completa recusa com "PIN global não habilitado para esta loja".
- [ ] 🔒 Comunicar às lojas: fechar os caixas antes da janela; depois, **cada operador abre o próprio caixa**
      (a co-assinatura nas telas legadas fica para evolução posterior).

## 2. Janela (na ordem)
| Passo | Ação | Quem |
|---|---|---|
| 1 | Consulta de caixas abertos (SQL do `CHECKLIST_CAIXAS_LEGADOS.md`) | 🛠 (leitura) / 🔒 credencial |
| 2 | Cada operador fecha o próprio caixa pelo fluxo normal; repetir a consulta até 0 abertos | 🔒 lojas |
| 3 | Merge #443 → deploy → smoke | 🔒 merge · 🛠 smoke |
| 4 | Merge #438 → deploy → smoke (receber 1 OS no caixa próprio) | 🔒 · 🛠 |
| 5 | Merge #444 | 🔒 |
| 6 | **Backup Neon** (branch/restore point novo, anotar id) | 🔒 |
| 7 | Pré-check P1–P5 (`RUNBOOK_MIGRATIONS_440_446.md` §3) | 🛠 leitura |
| 8 | Merge #440 → deploy aplica a migration → pós-check A. **Flag `OS_STATUS_CANCELADA_COLUNA` continua OFF** | 🔒 · 🛠 |
| 9 | Trocar a base da #445 e da #446 para `main`; CI verde | 🛠 |
| 10 | Merge #445 → deploy → smoke (PDV F5 no caixa próprio) | 🔒 · 🛠 |
| 11 | Merge #446 → deploy aplica a migration → pós-check B | 🔒 · 🛠 |
| 12 | Atualizar a #448 com a `main` e aplicar o follow-up (5 commits de `claude/ops-v3-premium-448-followup-001`); CI verde | 🛠 |
| 13 | Merge #448 → deploy → smoke (OS, PDV de Serviços, Edição completa, Central em leitura) | 🔒 · 🛠 |
| 14 | Lojas reabrem o caixa pelo PDV, logadas, com terminal; conferir autoria (SQL do checklist) | 🔒 lojas · 🛠 leitura |

## 3. Depois (cada um é decisão separada do Founder — nada disso é automático)
- [ ] 🔒 Provisionar supervisores individuais e fazer o cutover do PIN global por loja (runbook 004 §2–3).
- [ ] 🔒 Ligar `OS_STATUS_CANCELADA_COLUNA=1` + redeploy; backfill do histórico (runbook D-ENUM §7).
- [ ] 🔒 Ligar a Central (`OPS_V3_CENTRAL_CORRECAO_ESCRITA=1`) — gate em `ORDEM_DE_MERGE_E_GATES.md` §4.
- [ ] 🔒 Liberar os 19 textos de garantia — só após revisão jurídica profissional.
- [ ] BE-07 / BE-08 e a UI de co-assinatura do caixa nas telas legadas: trilhas independentes.

## 4. Impacto operacional da regra "caixa próprio" (mantida nesta publicação)
- Cada operador que recebe dinheiro (OS na V3, PDV F5, lote, sangria/suprimento) precisa do **próprio** caixa aberto.
- Caixa aberto por outra pessoa ou antes do deploy (legado): a V3 não libera o botão ("Abra o caixa para liberar o
  recebimento"); as rotas legadas respondem `403 sessao_caixa_nao_autorizada`. Saída: abrir o próprio caixa.
- Turno compartilhado numa mesma gaveta deixa de existir na prática até a UI de co-assinatura.
- Financeiro HUB: a baixa sempre grava no financeiro; o espelho na gaveta só vai para o caixa da própria pessoa.

## 5. Rollback rápido
Comportamento: flags OFF + redeploy. Código: instant rollback/revert da PR. Dados: restore Neon do passo 6.
Schema #446: `down.sql` só com o código sem 004 no ar (runbook). Nenhum rollback por SQL manual em `payload`.
