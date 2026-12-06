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
| `VIDEO_SCRIPTS.md` | Roteiro operacional definitivo dos vídeos A e B (GOAL 009) e por que não há vídeo C |
| `TEXTOS_LEGAIS_PARA_APROVACAO.md` | Texto integral das três páginas (gerado do código), com checklist de aprovação e decisões pendentes (GOAL 009) |
| `ACOES_DO_FOUNDER.md` | Lista de ações do GOAL 009 (substituída pelo GOAL 010) |
| `EXECUCAO_010.md` | GOAL 010: evidências incorporadas, decisões D1–D6, demo de custo líquido negativo, viabilidade dos vídeos, auditoria Vercel e handoff H1–H8 para o Codex |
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

## GOAL 009 — FINAL-GATE (2026-12-06)

CI do HEAD 6938294 conferida pelo orquestrador: 8 aprovados, 0 falhas, 1 skip. Custo adicional autorizado: R$ 0,00.

**Segunda revisão independente:** REQUEST_CHANGES — 1 P1, 3 P2, 5 P3; nenhum P0. Todos tratados:

- **P1-1** — a análise de IA do HUB dispara **sozinha ao abrir a conversa** (`components/whatsapp/use-whatsapp-ai-analysis.ts:109-123`; confirmado no navegador: `POST …/ai-analysis` ao abrir), mas os textos diziam "sob demanda". Corrigido em `/privacy` §4 e tabela (PT/EN), `DATA_PROCESSORS.md` e `META_APP_REVIEW_FINAL_ANSWERS.md` §5, citando o desligamento em "Sugerir respostas" (`ai-conversation-analysis.ts:292`).
- **P2-1** — `prisma db execute` não imprime SELECT: trocado por `psql -tAc` com comparação e `throw` antes do `migrate deploy`.
- **P2-2** — `/data-deletion` prometia acesso restrito e eliminação automática: agora "mantidos pelo prazo legal e, após, excluídos ou anonimizados mediante revisão".
- **P2-3** — base do art. 33: redação neutra (hipóteses do art. 33 + cláusulas contratuais com cada fornecedor); revisão jurídica recomendada.
- **P3** — papel de controlador no perfil Pessoal; direitos completos (revogação, não consentir, oposição, art. 20); "quarentena" → documentos sem vínculo marcados para revisão em 30 dias; `store:false` citado com precisão; entidade tratada como "hoje operado por" (sem titularidade).

**Demo sem segredo de produção:** a demo passa a só enviar (sem `WHATSAPP_APP_SECRET`, sem override de webhook). Script ganhou `META_REVIEW_TEST_RECIPIENT_DIGITS` (contato + conversa vazia, sem mensagem fabricada); validado em PG17 descartável e no navegador (DEMO_ENVIRONMENT §3).

**Custos (somente leitura):** Vercel Pro com crédito mensal já consumido → demo sem build (prebuilt, sem Git) ≈ US$ 0,01–0,10/mês; plano Neon não legível por SQL (DEMO_ENVIRONMENT §0).

**Re-verificação da segunda revisão:** APPROVE — P0/P1/P2 abertos: nenhum. P3 remanescentes: revisão jurídica do art. 33 antes de publicar; instrução §7 ao analista avisa que o envio pode ser recusado pela Meta fora da janela.

**Validações GOAL 009:** `npm run typecheck` OK · ESLint (arquivos alterados) OK · Vitest focado (Node 24) 31 arquivos, 437 passaram + 1 falha esperada · `npm run build` (Node 24, heap 8 GB) Compiled successfully, `/privacy` `/terms` `/data-deletion` geradas.

## GOAL 010 — EXECUTION (2026-12-06)

Evidências dos painéis incorporadas (R2 ENAM/privado, Cloudflare, Inc.; Neon Launch, Databricks, Inc.; Config ID
`1323305813272939` com as duas permissões). Única mudança de código: tabela de operadores de `/privacy` (PT+EN).
Auditoria Vercel somente leitura: `omni-gestao` é cópia sombra da `main` sem tráfego (≈ US$ 12,5/mês de uso só em
builds). Detalhes, decisões e handoff em `EXECUCAO_010.md`.

## GOAL 011 — BROWSER-FINALIZATION (2026-12-06)

Verificações somente leitura (Vercel, Neon, Cloudflare, Meta) e plano reordenado com autorizações A1–A6 em `EXECUCAO_011.md`. Corrige o §5 do GOAL 010 (o legado constrói só previews; a produção dele, de 15/10, é pública).
