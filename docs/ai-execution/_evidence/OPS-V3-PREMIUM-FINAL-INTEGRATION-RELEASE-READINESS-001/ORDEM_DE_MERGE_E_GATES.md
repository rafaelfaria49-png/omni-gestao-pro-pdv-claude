# Ordem de merge e gates — Operações V3 Premium (árvore integrada)

GOAL: OPS-V3-PREMIUM-FINAL-INTEGRATION-RELEASE-READINESS-001 · 2026-12-11 · base `origin/main` `bfeb49d`.
Laboratório: worktree `.worktrees/ops-v3-release-lab-001`, branch local `lab/ops-v3-premium-release-readiness-001`
(**não publicada**). A ordem abaixo é **exatamente a ordem testada** no laboratório.

## 1. Ordem exata

| # | PR | Head auditado | Migration | Pré-condição do merge |
|---|---|---|---|---|
| 1 | #443 A3 security PIN scope | `bb73583` | — | CI verde; autorização |
| 2 | #438 A3 caixa RBAC + posse da sessão | `7d65615` (corretivo createClient) | — | #443 na main; **janela sem caixa aberto** (checklist) — a posse começa aqui |
| 3 | #444 harness transitivos do misto | `42e5151` | — | CI verde |
| 4 | #440 enum `Cancelada` | `1623b2a` | `20261207120000` | **ponto Neon novo**; pré-check P1–P5; flag `OS_STATUS_CANCELADA_COLUNA` OFF |
| 5 | #445 B-2 posse nas rotas legadas | `14db0ac` | — | base trocada de `claude/ops-v3-a3-caixa-rbac-001` para `main` depois do #2; CI verde na nova base |
| 6 | #446 supervisor PIN individual | `c463e80` | `20261208120000` (+`down.sql`) | base trocada para `main`; pré-check P3; runbook 004 §0–1 |
| 7 | #448 Premium C1–C6 **+ follow-up de integração** | `d0eafce` → novo head | — | #1–#6 na main; follow-up aplicado (abaixo); CI verde; Central OFF; 19 textos de garantia bloqueados |

Uma PR por vez; cada merge só depois do deploy anterior estável + smoke. Nunca mergear #448 antes de #446.

## 2. Follow-up obrigatório da #448 (commits do laboratório)
Estes commits dependem de APIs da #438/#446 e por isso só cabem na #448 **depois** do merge #6 (atualizar a branch
`feat/ops-v3-c5-closure-hardening` com a `main` e aplicar):

| Commit lab | Conteúdo | Destino |
|---|---|---|
| `fc220ee` | Central de Correção no contrato canônico (`verifyScopedSupervisorAuthorization` + `revalidarSupervisor` strict) e só no caixa PRÓPRIO; testes de integração | #448 |
| `a0b8c52` | Central: ordem de travas OS → supervisor (P2-1 da revisão independente) | #448 |
| `e95a601` | Homologação PG da Edição completa na árvore integrada | #448 |
| (este GOAL) | E2E: seletor "Receber" → "PDV de Serviços" (renomeado pela C1) em 4 specs + spec `ops-v3-premium-release-integracao-001` | #448 |
| `b0bff67` | `createClient` idempotente: replay tardio (corrida real do `ar-cliente-entrega.pg`) | ✅ **aplicado na #438** (`7d65615`, CLOSURE-002) — sai do follow-up |
| `07808c6` | Edição completa no contrato ESTRITO (PIN global só em loja listada + política) — CLOSURE-002 | #448 |

Sequência pronta e ensaiada (sobre a #438 nova): `claude/ops-v3-premium-448-followup-001` — 5 commits; árvore
resultante **idêntica** à do lab homologado. Branch de preservação: `claude/ops-v3-premium-integration-lab-001`.

**Sem o follow-up a #448 NÃO pode ser mergeada**: a Central (mesmo desligada) usaria o contrato antigo de PIN
global sem escopo de loja — a ativação futura quebraria o isolamento.

## 3. Gates de aprovação (humanos)
| Gate | Quem | Quando |
|---|---|---|
| G1 Autorização escrita da sequência e da janela | Founder | antes do #1 |
| G2 Janela sem caixa aberto + comunicação às lojas | Founder/lojas | antes do deploy do #2 |
| G3 Ponto de recuperação Neon novo | Founder (credencial prod) | antes do #4 |
| G4 Pós-check A (#440) e B (#446) | executor autorizado | após #4 e #6 |
| G5 Revisão do follow-up da #448 + CI | revisor | antes do #7 |
| G6 Jurídico — 19 textos novos de garantia | advogado | **independente**; enquanto pendente os textos ficam bloqueados (já é o padrão) |
| G7 Ativação da Central (`OPS_V3_CENTRAL_CORRECAO_ESCRITA=1`) | Founder | **independente**, depois do #7; ver §4 |
| G8 Transição do PIN global (Edição completa agora estrita) | Founder | antes do #7: listar lojas em `SUPERVISOR_PIN_STORE_IDS` ou provisionar supervisor individual |

## 4. Gate de ativação da Central de Correção (não faz parte da publicação)
1. #7 publicada com o follow-up; 2. supervisores individuais provisionados nas lojas (runbook 004 §2) **ou** loja
listada em `SUPERVISOR_PIN_STORE_IDS`; 3. operadores com caixa próprio (a Central não co-assina gaveta alheia);
4. smoke em descartável com a flag ON (suíte C6 39/39 já cobre); 5. env só no projeto canônico + redeploy;
6. rollback = flag OFF + redeploy (sem migration).

## 5. Trilhas independentes (fora desta publicação)
BE-07 e BE-08 (propostas da C6) — não entram; sem dependência desta sequência.
