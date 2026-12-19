# OMNI-SAAS-004B — Painel Administrativo Comercial (Integração Backend Real)

- **Trilha:** `OMNI-SAAS-004B-PLATFORM-COMMERCIAL-HUB-BACKEND-FULL-INTEGRATION`
- **Base canônica:** PR #461 (`SAAS-004A`, HEAD `58de6f33dd44c9365ed4b5aacf4437e7e42fe36e`)
- **Status comercial:** Laboratório homologado · Cobrança real **DESLIGADA** · Cadastro público **DESLIGADO** · Nenhum papel produtivo atribuído automaticamente.

---

## 1. Cobertura de Endpoints (`/api/platform/saas/*`)

Todos os 15 endpoints exigem sessão autenticada de plataforma (`exigirOperadorPlataforma`), retornam exclusivamente DTOs mínimos (sem objetos Prisma completos, sem `password`, `senhaHash`, `tokenHash`, `linkCifrado`, payloads brutos ou dados de cartão), aplicam `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`, `Vary: Cookie`, validação estrita Zod `.strict()`, e validação CSRF (`Origin`/`Referer`/`Sec-Fetch-Site` + `Content-Type: application/json`) nas mutações.

### Consultas (4 — `PLATFORM_ADMIN` e `PLATFORM_SUPORTE`)
1. `GET /api/platform/saas/resumo` — KPIs reais com relógio do banco (`now()`), `resolverEntitlement`, fronteira `mes_atual` alinhada a `America/Sao_Paulo` (`03:00Z`) e isolamento estrito por `ambiente` (`laboratorio` / `sandbox` / `producao`).
2. `GET /api/platform/saas/clientes` — listagem paginada com busca no servidor, filtros de situação/alerta, ordenação e contagem unificada de usuários ativos por organização.
3. `GET /api/platform/saas/clientes/:organizationId` — ficha completa de 8 abas (Resumo, Organização e lojas, Usuários, Assinatura, Cobranças, Histórico comercial, Notificações, Auditoria com papel real do ator).
4. `GET /api/platform/saas/pendencias` — agregação sanitizada das 8 categorias operacionais (`signup_requests`, `notification_outbox`, `billing_charges`, `billing_events`, `billing_operations`, testes vencendo em 48h).

### Ações Administrativas (11 — motivo 10..500 chars + confirmação explícita + `PlatformAuditLog` + `ipHash`)
5. `POST /api/platform/saas/clientes` — criação manual comercial via `provisionarComercialAssistido` (`PLATFORM_ADMIN`, atrás de `SAAS_PROVISIONAMENTO_COMERCIAL=on` + `SAAS_ENTITLEMENT_ENFORCE=on`, com `+tx:vagas`).
6. `GET` (prévia) / `POST /api/platform/saas/pilotos/vincular` — vinculação de loja piloto **somente em laboratório** (`PLATFORM_ADMIN`).
7. `POST /api/platform/saas/clientes/:organizationId/estender-teste` — CAS `expectedVersion` (`>= 0`) dentro da transação após `FOR UPDATE` (`PLATFORM_ADMIN` até 30d; `PLATFORM_SUPORTE` até 7d por operação respeitando teto total de 30d).
8. `POST /api/platform/saas/clientes/:organizationId/cortesia` — `PLATFORM_ADMIN`, CAS + auditoria atômica.
9. `POST /api/platform/saas/clientes/:organizationId/cortesia/revogar` — `PLATFORM_ADMIN`, CAS + auditoria atômica.
10. `PATCH /api/platform/saas/clientes/:organizationId/preco` — `PLATFORM_ADMIN`, preço personalizado em centavos inteiros por loja.
11. `POST /api/platform/saas/clientes/:organizationId/desconto` — `PLATFORM_ADMIN`, desconto comercial com tipo, escopo (`por_loja` | `total_assinatura`), validade e motivo.
12. `POST /api/platform/saas/clientes/:organizationId/suspender` — `PLATFORM_ADMIN`, preserva `statusAntesSuspensao` e `limitedSince`.
13. `POST /api/platform/saas/clientes/:organizationId/reativar` — `PLATFORM_ADMIN`, recalcula modo pelas datas reais sem criar novo teste.
14. `POST /api/platform/saas/clientes/:organizationId/notificacoes/reenviar` — `PLATFORM_ADMIN` e `PLATFORM_SUPORTE`; idempotente via `Idempotency-Key`/`dedupeKey`, trava `signup_requests FOR UPDATE`, cancela envios pendentes obsoletos e sempre gera novo token (nunca reutiliza link expirado).
15. `POST /api/platform/saas/clientes/:organizationId/conciliar` — **restrito a `PLATFORM_ADMIN`** (pode alterar direito de uso); I/O externo fora de transação e auditoria registrada inclusive em falhas.

---

## 2. RBAC D-12 no Servidor e Mecanismo de Revogação Imediata

- **Persistência aditiva:** tabela `platform_operator_roles` (migration `20261216120000_saas_platform_rbac_d12`), que nasce **vazia** (nenhum usuário real recebe papel automático).
- **Resolução no servidor:** `auth.ts` (`jwt` callback) e `resolverOperadorPlataforma` (`lib/saas/plataforma/rbac-core.ts`) consultam `admin_users` e `platform_operator_roles` no banco a cada requisição — nunca confiam em papel enviado pelo cliente.
- **Bloqueio de escalada:**
  - Contas com `accessScope = 'STORE'` (incluindo `ADMIN` de loja) **nunca** podem acessar o painel comercial nem receber papel D-12 (`USUARIO_DE_LOJA_PROIBIDO`).
  - `PLATFORM_SUPORTE` recebe `platformAuthority = false`, `storeAccess = "restricted"`, `allowedStoreIds = []` e acesso de página limitado exclusivamente a `/dashboard/plataforma` (e `/conta/seguranca`). Fica bloqueado (`403`) em `/api/admin/users`, `/api/admin/users/[id]`, `/api/platform/provision`, `PATCH /api/platform/solicitacoes-teste`, `PATCH /api/platform/stores/[id]/access`, `/dashboard/master-console`, `/dashboard/unidades` e em todas as ações `admin_comercial` (incluindo conciliação manual).
- **Revogação imediata (`revogarPapelPlataforma`):**
  1. Grava `platform_operator_roles.revogadoEm = now()` e `revogadoPorId` com motivo auditado.
  2. Incrementa `admin_users.sessionVersion` na mesma transação, invalidando imediatamente todos os JWTs ativos.
  3. Registra `plataforma.papel_revogar` em `PlatformAuditLog`.
  4. Mesmo que o operador revogado tente novo login, `auth.ts` e `resolverOperadorPlataforma` mantêm `platformAuthority = false` e respondem `403 PAPEL_REVOGADO` imediatamente.

---

## 3. Preço Personalizado, Descontos e Handoff de Homologação Sandbox

- Motor puro em centavos inteiros: `lib/saas/preco-comercial.ts` (`calcularPrecoEfetivoAssinatura`), utilizado de forma canônica por `assinatura-admin.ts`, `contratacao.ts`, `servidor.ts` (`montarPainelAssinatura`) e `consultas.ts`.
- **Bloqueios seguros até homologação oficial no Sandbox Asaas:**
  1. `RECORRENCIA_ATIVA_NO_PROVEDOR` (`409`): alterar preço ou conceder desconto é recusado quando `provedorSubscriptionId IS NOT NULL` (evita divergência entre o valor contratado no OmniGestão e a cobrança recorrente no Asaas).
  2. `OPERACAO_COBRANCA_EM_ANDAMENTO` (`409`): recusado também se houver operação em `executando`/`desconhecida`/`revisao`, assinatura criada aguardando vínculo ou checkout de cartão dentro da janela de 70 min (previne `checkout_divergente`).
  3. `DESCONTO_TEMPORARIO_NAO_HOMOLOGADO` (`409`): contratar recorrência com desconto que possui `descontoValidoAte !== null` é bloqueado até a homologação de atualização remota/agendada de recorrência no Sandbox Asaas (impede que um desconto temporário se torne permanente no provedor).

---

## 4. Vinculação de Pilotos (Restrita ao Laboratório)

- Tripla trava de segurança em `vincularPilotoComercial`:
  1. `VERCEL_ENV !== "production"` (bloqueio literal em Production).
  2. `SAAS_VINCULAR_PILOTO_LABORATORIO=on`.
  3. `atestarBancoLaboratorio(db)` (exige marca `OMNI_SAAS_LABORATORIO=<id>` gravada no banco descartável em loopback — impede execução acidental via túnel para banco real).
- Lojas legadas protegidas (`loja-1` / `loja-2` / RafaCell) são explicitamente recusadas (`403 LOJA_LEGADA_PROTEGIDA`).
- A prévia de impacto (módulos restringidos sob enforcement, usuários ativos vs limite, caixas abertos, vendas 30d) é recalculada **dentro da transação após `SELECT ... FROM stores FOR UPDATE`**, eliminando TOCTOU. Nenhum usuário é desativado e nenhum dado operacional ou `moduleAccess` é apagado.

---

## 5. Decisões Pendentes do Founder (Propostas D-12 / Comercial)

1. **Ratificação formal D-12:** aprovar o escopo de `PLATFORM_SUPORTE` (consultas, reenvio de comunicação, extensão de teste ≤ 7d; conciliação manual restrita a `PLATFORM_ADMIN`) e decidir se o limite de 7 dias do suporte é **por operação** (implementado hoje, sujeito ao teto total de 30d) ou **cumulativo** por organização.
2. **Homologação Asaas Sandbox (SAAS-003/004B):** comprovar atualização remota de valor de assinatura recorrente e descontos temporários antes de remover os bloqueios `RECORRENCIA_ATIVA_NO_PROVEDOR` e `DESCONTO_TEMPORARIO_NAO_HOMOLOGADO`.
3. **Política de migração de pilotos reais:** definir data, janela e plano de comunicação para eventual vinculação futura (RafaCell e Rafa Brinquedos permanecem 100% intocadas e protegidas).
