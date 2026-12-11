# Autorização de supervisor por PIN — auditoria, contenção e proposta estrutural

GOAL: OPS-V3-A3-SECURITY-CLOSURE-003 (2026-12-08). Base: `main` 5071e68.
Escopo desta PR: contenção **sem migration**. A correção estrutural é proposta (§5) e **não foi executada**.

## 1. Mapa real (emissores e consumidores)

| Peça | Papel | Escopo verificado (antes → depois) |
|---|---|---|
| `POST /api/auth/admin` | **Único emissor** do token (`assistec_admin_session`, HMAC, 15 min) | sessão + `canAccessStore` + loja existente + PIN contra `users` (papel ADMIN) → **+ loja precisa estar em `SUPERVISOR_PIN_STORE_IDS` quando a lista existe** |
| `GET /api/auth/admin` | consulta genérica "há supervisor autorizado?" (PDV/OS legados: `payment-modal`, `pdv-supermercado`, `OsPageClient`) | aceitava **qualquer** token do usuário+loja, inclusive escopado → **só token genérico**, supervisor revalidado, lista de lojas |
| `isAdminSession()` (`lib/api-auth.ts`) → `GET /api/audit/logs` (trilha **global**, todas as lojas) | consumidor administrativo | aceitava **qualquer** token do usuário (escopado incluso), sem revalidar supervisor → **sessão de plataforma + token genérico + supervisor revalidado** |
| `requireEstornoStepUp` (`lib/vendas/guard-estorno-venda.ts`) | escopado (`estornar_venda`, venda) | não revalidava supervisor (autorizava com nome null) → **consumidor central**: supervisor revalidado, sessão corrente = solicitante, lista de lojas |
| `salvarEdicaoCompletaOSV3` | escopado (`edicao_os_v3`, revisão) | já revalidava na transação → **consumidor central** + revalidação na transação mantida |
| PR #438 (`caixa_os_sessao_compartilhada`, `os_entrega_sem_cobranca`) | escopados | migram para o consumidor central (PR #438 atualizada) |
| `proxy.ts` (`/logs-sistema`) | só presença do cookie (UX); a decisão real é da rota `audit/logs` | sem mudança |
| Caixa Seguro (`store-admin-reauth`) | **outro domínio** (senha da ADMIN da loja, cookie próprio) | não aceita o PIN global — sem mudança |
| `components/pdv-github-original/**` | cópia arquivada, fora de `app/` — não roteada | sem mudança |

Consumidor central novo: `lib/auth/supervisor-authorization.ts`
(`verifyScopedSupervisorAuthorization` / `verifyGenericSupervisorAuthorization`).

## 2. Achados e classificação

### F-1 · Token escopado aceito como autorização genérica e administrativa — **P1 (corrigido)**
Uma co-assinatura dada para UMA operação (estorno da venda X; sessão de caixa Y; entrega sem cobrança da
OS Z) respondia `authenticated: true` no `GET /api/auth/admin` (a UI legada passa a tratar o operador
como supervisor-autorizado para fluxos genéricos) e abria `GET /api/audit/logs` (trilha global) para
sessão de plataforma. Escalada de escopo comprovada no código. Corrigido: `genericOnly`.

### F-2 · Supervisor não revalidado no consumo — **P2 (corrigido)**
`isAdminSession` e o estorno aceitavam token de supervisor rebaixado/removido durante os 15 min. Corrigido:
revalidação central (`users` com papel ADMIN) — **mudança de contrato do estorno** (antes autorizava
com nome null; agora nega). Falha de banco na revalidação = nega (fail-closed).

### F-3 · PIN de supervisor GLOBAL, sem vínculo com loja/empresa — **P1 estrutural (ABERTO)**
Evidências:
- `model User` (supervisor do PIN) não tem `storeId`, empresa nem relação com `AdminUser`/`AdminUserStore`;
  o seed cria **um** supervisor; `/api/admin/supervisor-pin` (só plataforma) gira o **primeiro** ADMIN.
- Não existe entidade "empresa"/tenant no schema; `Store` não tem dono.
- `accessScope: "STORE"` **não** separa loja própria de loja de cliente: é o padrão de toda conta não-
  plataforma criada em `/api/admin/users`. Recusar STORE derrubaria a operação legítima da própria RafaCell.
Impacto: quem conhece o PIN co-assina em **qualquer** loja onde tenha sessão (o token continua preso à loja
e ao solicitante — não há leitura cross-tenant direta). Se o PIN foi entregue a mais de um cliente, um
segredo único passa a valer em todos, e um ex-funcionário de um cliente o leva para outro.
Contenção entregue (sem migration): `SUPERVISOR_PIN_STORE_IDS` — com a lista, o PIN global só emite e só
é aceito nas lojas listadas (emissor, consumidor escopado e genérico). **Sem a lista, o comportamento
anterior continua** (para não derrubar a operação no deploy). Definir a variável em Production é decisão
do Founder (não feito).
**Ações NOVAS que movem dinheiro sob o PIN** (#438: sessão de caixa de outro operador, entrega sem cobrança
no caixa) **não herdam o contrato aberto**: `exigirLojaListada` / `globalSupervisorPinListedForStore`. Sem a
lista, ficam DESLIGADAS. Recebimento na sessão própria e entrega de OS paga não dependem do PIN e seguem
normais (revisão independente, B-1).

### F-4 · Rate limit e emissão — sem achado novo
Orçamento por usuário (v3), loja canônica provada no banco, PIN legado bloqueado, log sem PIN: conferidos.

## 3. Consultas somente-leitura para o Founder (Production, console Neon)

```sql
-- Quantos supervisores de PIN existem (espera-se 1)
SELECT count(*) AS supervisores, count("pinHash") AS com_hash FROM users WHERE role IN ('ADMIN','admin');
-- Em quais lojas o PIN foi usado nos últimos 90 dias (define SUPERVISOR_PIN_STORE_IDS)
SELECT metadata::jsonb->>'storeId' AS loja, count(*) AS usos
  FROM logs_auditoria
 WHERE source = 'api/auth/admin' AND action = 'PIN_SUPERVISOR_AUTORIZADO' AND "createdAt" > now() - interval '90 days'
 GROUP BY 1 ORDER BY 2 DESC;
```
(Ação de sucesso conferida em `app/api/auth/admin/route.ts`: `PIN_SUPERVISOR_AUTORIZADO`.)

## 4. Ativação da contenção (quando autorizada)
1. Rodar §3; listar as lojas **próprias** em que o PIN global é legítimo.
2. Vercel (projeto canônico, Production): `SUPERVISOR_PIN_STORE_IDS=<ids separados por vírgula>` + redeploy.
3. Lojas fora da lista: PIN global recusado (403 `store_forbidden`, auditoria `SUPERVISOR_PIN_STORE_IDS`).
   Fluxos afetados nessas lojas: estorno de venda, edição completa da OS, autorizações genéricas do PDV e,
   com a #438, sessão compartilhada e dispensa de cobrança. Até a §5 existir, elas ficam sem co-assinatura.
   Sem a variável, sessão compartilhada e dispensa no caixa (#438) ficam desligadas em TODAS as lojas.
4. Rollback: remover a variável + redeploy (volta ao contrato anterior).

## 5. Proposta estrutural (migration — NÃO executada; exige autorização)
Supervisor com vínculo real, reaproveitando a identidade e a pertença que já existem:
- `AdminUser` ganha `pinHash` (aditivo, nulo) — o supervisor passa a ser uma conta real, com
  `role` (ADMIN/GERENTE), `active`, `sessionVersion` e `AdminUserStore` (lojas).
- Emissão: PIN casa com `AdminUser` **que tem `AdminUserStore` da loja pedida**, ativo e com papel de
  supervisor; token leva `supervisorKind: "store_admin"`.
- Consumo: revalida `active` + papel + pertença à loja + `sessionVersion` (revogação imediata).
- Transição: o `User` global continua aceito só nas lojas de `SUPERVISOR_PIN_STORE_IDS`; depois é aposentado.
- Unicidade: o PIN deixa de ser `@unique` global (hoje uma rotação pode colidir com o PIN de outra conta);
  a busca passa a ser por loja.
Alternativa sem PIN (já existe para o Caixa Seguro): a ADMIN da loja confirma a própria senha
(`store-admin-reauth`) — exige a conta dela logada no terminal.

## 6. Fora desta PR (registrado)
- Seleção de sessão de caixa fora da Operações V3: `lib/caixa/recebimento-cr-caixa.ts` (sem `sessaoId`, pega a
  sessão aberta mais recente — usado por `/api/financeiro/receber`, `/api/pdv/receber-conta`,
  `lib/ops-upsert-venda.ts`). A V3 é tratada na #438; o resto do ERP precisa de PR própria.
- `isAdminSession` segue sem `storeId` (trilha global por desenho; agora só plataforma).
