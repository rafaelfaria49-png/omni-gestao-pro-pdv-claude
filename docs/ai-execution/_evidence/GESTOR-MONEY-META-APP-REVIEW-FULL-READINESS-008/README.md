# GESTOR-MONEY-META-APP-REVIEW-FULL-READINESS-008

Preparação do OmniGestão Pro para o App Review da Meta e a qualificação como Tech Provider.
Base: `main` c84849a (#428 e #432 já mergeadas). Branch `claude/meta-app-review-readiness-008`.
Data: 2026-12-06.

Nada foi escrito na Meta, nada foi enviado ao App Review, nenhuma variável/migration/merge em
Production, 8812 e 0730 intocados, nenhum token gerado ou revogado.

## Documentos

| Arquivo | Conteúdo |
| --- | --- |
| `META_APP_REVIEW_FINAL_ANSWERS.md` | Documento único para preencher o painel: negócio, KEEP/REMOVE, Facebook Login, justificativas PT/EN, tratamento de dados, instruções do analista, campos a mudar, checklist |
| `DATA_PROCESSORS.md` | Operadores que recebem dados da Meta, países, retenção, fontes (confirmado × a confirmar) |
| `DEMO_ENVIRONMENT.md` | Ambiente demo isolado: desenho, script, validação local, validade de 12 meses, autorizações |
| `VIDEO_SCRIPTS.md` | Roteiros dos vídeos A e B (PT/EN) e por que não há vídeo C |
| `docs/compliance/PROCEDIMENTO_SOLICITACOES_AUTORIDADES.md` | Procedimento + modelo de registro de pedidos de autoridades (proposta) |

## Código desta PR

- Páginas públicas `/privacy` (reescrita), `/terms` e `/data-deletion` (novas), PT + EN, componente
  `components/legal/LegalDocument.tsx`, dados institucionais centralizados em `lib/legal/entidade.ts`.
- Rotas exatas `/terms` e `/data-deletion` liberadas sem sessão em `lib/auth/proxy-session-gate.ts` e
  no layout raiz (`app/layout.tsx`) — sub-rotas continuam exigindo login (testes).
- `scripts/meta-review/provision-demo-tenant.ts` (+ teste das travas).

## Revalidação Meta (somente GET, Graph v25.0)

| Item | Resultado |
| --- | --- |
| Token de leitura | System User do app 1474…2791, válido, sem expiração |
| WABA financeira 3321… | APPROVED, verified, SELF, 0 números, 0 apps inscritos, só `hello_world`, **BLOCKED 141006** |
| WABA comercial 2212… (8812) | inalterada: `subscribed_apps` vazio, 141006 + 141007, número …8812 DISCONNECTED/ON_PREMISE (só leitura) |
| WABA de teste 2424357994736049 | "Test Number" …3865 CLOUD_API CONNECTED, app OmniGestao Pro inscrito, modelos de exemplo aprovados; BLOCKED 141006 só para conversas iniciadas pela empresa |
| App Review / Tech Provider | não verificável por Graph; painel informado pelo Founder: solicitação não enviada |
| Embedded Signup | Config ID `1323305813272939` não legível sem token de app; conferir no painel. A Meta informa que v2/v3 foram descontinuadas (sessões rodam como v4); o código pede `extras.version: "v5"` — conferir no painel do Config ID |

Ordem segura de ativação (inalterada): App Review + Tech Provider → pagamento nas WABAs →
ambiente/flags do Gestor Money → onboarding do 0730 escolhendo a WABA 3321… → worker oficial.

## Gate de rascunhos Pessoal (PR #432)

Consulta somente leitura em `omnigestao_prod` (transação READ ONLY): **0** pendentes; tabela
`gm_assist_conversas` vazia (2026-12-06 10:53 e 17:17 UTC).

## Worker Windows

- Checkout estável `C:\ProgramData\OmniGestao\worker\omni-gestao` (detached em c84849a, `npm ci` com Node 24).
- Arquivo de ambiente futuro: `%ProgramData%\OmniGestao\gestor-money-worker.env` (ACL só do usuário da tarefa).
- Smoke isolado a partir do checkout estável: sem arquivo de ambiente → 2; Node 26 → 4 (`SUPERVISOR_NODE_RECUSADO`); `Instalar… -WhatIf` só mostra o registro.
- Tarefa agendada **não registrada**; Node 26 do sistema e Node 24 isolado preservados.
- Gate Gestor Money × Padaria KG: quando as migrations KG (inclusive o REVOKE `20261205120000`) forem
  aplicadas, o worker precisa estar parado na janela (J0) e só volta com o REVOKE aplicado — nada desta PR toca KG.

## Validações

| Verificação | Resultado |
| --- | --- |
| `npm run typecheck` | OK (exit 0) |
| ESLint nos arquivos alterados | OK (0 problemas) |
| Vitest focado (Node 24): `scripts/meta-review`, `lib/auth`, `lib/gestor-money-assistente/whatsapp`, `lib/whatsapp`, `app/api/whatsapp` | 31 arquivos, 437 passaram + 1 falha esperada (`expected fail`) |
| `pwa-cache-privacy` (jsdom) | falha só no Node 26 do sistema (localStorage); passa no Node 24 — pré-existente, sem relação |
| `npm run build` (Node 24, heap 8 GB) | OK — "Compiled successfully", rotas `/privacy`, `/terms`, `/data-deletion` geradas |
| E2E local (revisor demo, PG17 descartável) | ver `DEMO_ENVIRONMENT.md` §3 |
| Revisão independente | REQUEST_CHANGES → 2 P1 + P2 corrigidos (abaixo) |

### Achados da revisão independente e correções

- **P1-A** — fluxo HUB WhatsApp → OpenAI (análise/sugestão) não declarado: declarado em `/privacy` §4 e tabela de operadores, `DATA_PROCESSORS.md` e `META_APP_REVIEW_FINAL_ANSWERS.md` §5.
- **P1-B** — `prisma migrate deploy` sem alvo explícito no roteiro da demo: `DATABASE_URL`/`DIRECT_URL` explícitos + conferência `current_database()` em `DEMO_ENVIRONMENT.md` §2.
- **P2** — "isolamento" → separação lógica; promessa de exclusão suavizada + `docs/compliance/RUNBOOK_EXCLUSAO_DADOS.md`; níveis de título na versão EN; `next-env.d.ts` revertido; aviso do `WHATSAPP_APP_SECRET` compartilhado; script de provisionamento (exceção `Recusa`, checagens antes da transação, timeout, diretório da credencial, raiz via git, verificação exata de módulos/ativo/token, exit 3, nota `icacls`).
