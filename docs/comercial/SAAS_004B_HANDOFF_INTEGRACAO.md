# SAAS-004B — Handoff de Integração Backend do Painel Administrativo Comercial

> **Origem:** `OMNI-SAAS-004A-PLATFORM-COMMERCIAL-HUB-PREMIUM-UI` (camada visual, contratos locais e fixtures DEMO isoladas, empilhada sobre a PR #460 / SAAS-003).
> **Destino:** Claude Code / Sonnet (`SAAS-004B`) — implementação real dos endpoints `/api/platform/saas/*`, RBAC server-side D-12, consultas agregadas em Prisma e conexão com os serviços já existentes.
>
> **Aviso de honestidade:** NENHUM endpoint `/api/platform/saas/*` descrito abaixo existe ainda no código. Tudo o que está listado na §3 é **contrato proposto para implementação no SAAS-004B**. No SAAS-004A não há mutação real, não há consulta Prisma nova e os botões de execução dos modais permanecem explicitamente desabilitados.

---

## 1. Componentes entregues (SAAS-004A)

| Arquivo | Responsabilidade | Observação de integração |
|---|---|---|
| `app/dashboard/plataforma/page.tsx` | Server Component protegido por `isPlatformSession(await auth())`; calcula `demoPermitido` (sempre `false` em `VERCEL_ENV=production`) e passa `abaInicial` (`pilotos` padrão \| `comercial`). | Preservar `isPlatformSession` e passar dados iniciais/papel efetivo no SAAS-004B. |
| `components/platform/SolicitacoesTeste.tsx` | Shell `PlataformaComercial` com 2 abas de nível superior: **Solicitações e pilotos** (padrão — 100% preservada com `SolicitacoesTeste` e `PilotProvisioning`) e **Comercial SaaS**. | Mantém compatibilidade integral com `e2e/platform-pilot/first-access.spec.ts` e `gestao-lojas.spec.ts`. |
| `components/platform/comercial/contratos.ts` | Contratos TypeScript de dados, filtros, paginação, ações administrativas, matriz D-12 e helpers puros. | Fonte canônica de tipos para os endpoints `/api/platform/saas/*`. |
| `components/platform/comercial/demo-fixtures.ts` | Fixtures sintéticas `DEMO_SINTETICO` (completamente isoladas dos contratos reais). | No SAAS-004B, trocar o provedor de dados em `PainelComercialHub` pelas respostas reais da API; manter fixtures apenas para testes/Storybook/lab. |
| `components/platform/comercial/painel-comercial-hub.tsx` | Orquestrador da área Comercial SaaS (4 sub-abas: Visão geral, Clientes, Pendências, Ações e papéis D-12). | Substituir `obterResumoVisaoGeralDemo` / `CLIENTES_DETALHE_DEMO` / `PENDENCIAS_DEMO` por `fetch("/api/platform/saas/...", { cache: "no-store" })`. |
| `components/platform/comercial/visao-geral.tsx` | KPIs separados (MRR × Receita recebida × Valores pendentes), saúde da base, conversão e cancelamentos/reativações. | Já recebe `resumo`, `periodo`, `estadoTela` (`pronto`/`carregando`/`vazio`/`erro`) e callbacks. |
| `components/platform/comercial/central-clientes.tsx` | Tabela responsiva (13 colunas desktop + cartões mobile), busca, filtros, ordenação e paginação server-ready. | Já recebe `RespostaPaginada<ClienteComercialResumo>` e `FiltroClientesPlataforma`. |
| `components/platform/comercial/detalhe-cliente.tsx` | Workspace do cliente com 8 abas (Resumo, Organização e lojas, Usuários, Assinatura, Cobranças, Histórico comercial, Notificações, Auditoria). | Já recebe `DetalheClienteComercial` e dispara abertura de modais de ação. |
| `components/platform/comercial/acoes-administrativas-dialog.tsx` | Modais dos 11 fluxos com motivo obrigatório (≥ 10 caracteres), confirmação explícita e indicação de auditoria. | No SAAS-004B, habilitar botão após validação, enviar `expectedVersion` (CAS), tratar `409 CONFLITO_VERSAO` e exibir resultado real da API. |
| `components/platform/comercial/central-pendencias.tsx` | Fila priorizada das 8 categorias de pendência (sem tokens, segredos, payloads brutos ou cartão). | Já recebe `PendenciaComercial[]` e callbacks para abrir cliente/ação. |
| `components/platform/comercial/badges-status.tsx` | Badges semânticos compatíveis com Claro, Midnight e Black Edition. | Reutilizar diretamente. |

---

## 2. Contratos de dados necessários

Todos os contratos estão tipados em `components/platform/comercial/contratos.ts`:

- **Visão Geral:** `ResumoVisaoGeralComercial`
- **Lista de Clientes:** `RespostaPaginada<ClienteComercialResumo>` + `FiltroClientesPlataforma`
- **Detalhe do Cliente:** `DetalheClienteComercial` (sub-blocos: `cliente`, `documentoMascarado`, `usoAgregado`, `lojas`, `usuarios`, `assinatura`, `cobrancas`, `historico`, `notificacoes`, `auditoria`)
- **Pendências:** `PendenciaComercial[]`
- **Papel da sessão (novo no 004B):** `PapelPlataformaProposto` (`PLATFORM_ADMIN` | `PLATFORM_SUPORTE`) resolvido exclusivamente no servidor.

**Proibições de serialização em TODAS as respostas `/api/platform/saas/*`:**
- Nunca retornar `AdminUser.password` (`senhaHash`), `tokenHash`, tokens de verificação/reset, `ASAAS_API_KEY`, `ASAAS_WEBHOOK_TOKEN`, payloads brutos de webhook (`resumo` sanitizado apenas) ou quaisquer dados de cartão.
- Nunca ler itens de venda do lojista no detalhe: `usoAgregado` usa exclusivamente `COUNT(*)` agregado por `storeId` e `MAX(createdAt)` / último login.

---

## 3. Endpoints propostos em `/api/platform/saas/*` (NÃO implementados no 004A)

Todos exigem `requirePlatformAction` (ou equivalente estrito de plataforma com validação do papel D-12 no servidor), `runtime = "nodejs"`, `dynamic = "force-dynamic"` e cabeçalho `Cache-Control: no-store, private`. Lojista recebe **403**.

| Método | Endpoint proposto | Finalidade | Papel D-12 proposto | Auditoria (`PlatformAuditLog`) |
|---|---|---|---|---|
| `GET` | `/api/platform/saas/resumo?periodo=7d\|30d\|90d\|mes_atual` | Retorna `ResumoVisaoGeralComercial` | `ADMIN`, `SUPORTE` | Não (leitura) |
| `GET` | `/api/platform/saas/clientes` | Lista paginada `RespostaPaginada<ClienteComercialResumo>` | `ADMIN`, `SUPORTE` | Não (leitura) |
| `GET` | `/api/platform/saas/clientes/:organizationId` | Retorna `DetalheClienteComercial` (404 se inexistente) | `ADMIN`, `SUPORTE` | Opcional / consulta sensível |
| `GET` | `/api/platform/saas/pendencias?categoria=...` | Retorna fila priorizada `PendenciaComercial[]` | `ADMIN`, `SUPORTE` | Não (leitura) |
| `POST` | `/api/platform/saas/clientes` | Criar cliente manualmente (reusa `provisionClient` comercial) | `ADMIN` | **Sim** (`cliente.criar_manual`) |
| `POST` | `/api/platform/saas/pilotos/vincular` | Vincular loja piloto (`organizationId NULL`) a nova `Organization` + `Subscription` | `ADMIN` | **Sim** (`piloto.vincular`) |
| `POST` | `/api/platform/saas/clientes/:organizationId/estender-teste` | Estender `trialEndsAt` (via `estenderTeste` em `assinatura-admin.ts`) | `ADMIN`, `SUPORTE` (≤ 7d) | **Sim** (`teste.estender`) |
| `POST` | `/api/platform/saas/clientes/:organizationId/cortesia` | Conceder cortesia (via `concederCortesia` em `assinatura-admin.ts`) | `ADMIN` | **Sim** (`cortesia.conceder`) |
| `POST` | `/api/platform/saas/clientes/:organizationId/cortesia/revogar` | Revogar cortesia (via `revogarCortesia` em `assinatura-admin.ts`) | `ADMIN` | **Sim** (`cortesia.revogar`) |
| `PATCH` | `/api/platform/saas/clientes/:organizationId/preco` | Alterar `precoContratadoCentavos` com CAS (faturas passadas inalteradas) | `ADMIN` | **Sim** (`assinatura.alterar_preco`) |
| `POST` | `/api/platform/saas/clientes/:organizationId/desconto` | Conceder desconto comercial auditado | `ADMIN` | **Sim** (`assinatura.conceder_desconto`) |
| `POST` | `/api/platform/saas/clientes/:organizationId/suspender` | Suspender (`limitado` \| `bloqueado`, via `suspenderAssinatura`) | `ADMIN` | **Sim** (`assinatura.suspender`) |
| `POST` | `/api/platform/saas/clientes/:organizationId/reativar` | Reativar (via `reativarAssinatura`, recalcula sem teste novo) | `ADMIN` | **Sim** (`assinatura.reativar`) |
| `POST` | `/api/platform/saas/clientes/:organizationId/notificacoes/reenviar` | Reenfileirar notificação na `NotificationOutbox` com nova `dedupeKey` | `ADMIN`, `SUPORTE` | **Sim** (`notificacao.reenviar`) |
| `POST` | `/api/platform/saas/clientes/:organizationId/conciliar` | Disparar `conciliarOrganizacao` (reconsulta idempotente no provedor) | `ADMIN`, `SUPORTE` | **Sim** (`cobranca.conciliar_manual`) |

> **Inventário de escritas (SAAS-002):** toda nova rota `POST`/`PATCH` em `app/api/platform/saas/*` precisará ser classificada em `lib/saas/inventario-escritas.ts` (`plataforma | requireModuleApi` ou gate equivalente de plataforma) para manter `lib/saas/inventario-escritas.test.ts` verde.

---

## 4. Campos, filtros, ordenação e paginação (`GET /api/platform/saas/clientes`)

Query parameters esperados no servidor:

- `busca`: string (opcional, trim, max 100 chars) — busca case-insensitive em `Organization.nome`, `AdminUser.name`, `AdminUser.email`, telefone/WhatsApp ou `protocolo`/`organizationId`.
- `situacao`: `todas | trialing | trial_expired | pending_payment | active | past_due | canceled | suspended`.
- `alertaConciliacao`: `todos | nenhum | resultado_desconhecido | divergencia_conciliacao` (derivado de `billing_operations.status IN ('desconhecida', 'revisao')` ou `billing_charges.status = 'divergente'` ou `billing_events.status = 'revisao'`).
- `ordenarPor`: `vencimento | cadastradoEm | valorContratadoCentavos | ultimaAtividadeEm | empresa` (allowlist estrita — nunca interpolar SQL!).
- `direcao`: `asc | desc`.
- `pagina`: inteiro ≥ 1 (default `1`).
- `tamanhoPagina`: inteiro entre `1` e `50` (default `10`).

---

## 5. Fórmulas e fontes canônicas dos KPIs (`GET /api/platform/saas/resumo`)

Regra inviolável: **nunca somar teste gratuito como receita**, **nunca misturar receita recebida, MRR contratado e valores pendentes**, e **nunca inventar métrica sem fonte no banco**.

| Indicador | Fonte SQL / Prisma | Regra exata |
|---|---|---|
| `totalOrganizacoes` | `organizations` | `COUNT(*)` |
| `novosCadastrosPeriodo` | `organizations` | `COUNT(*) WHERE createdAt >= inicioPeriodo` |
| `testesAtivos` | `subscriptions` | `COUNT(*) WHERE status = 'trialing' AND trialEndsAt > now()` |
| `testesProximosVencimento48h` | `subscriptions` | `COUNT(*) WHERE status = 'trialing' AND trialEndsAt > now() AND trialEndsAt <= now() + interval '48 hours'` |
| `testesVencidos` | `subscriptions` | `COUNT(*) WHERE status = 'trial_expired' OR (status = 'trialing' AND trialEndsAt <= now() AND (graceEndsAt IS NULL OR graceEndsAt <= trialEndsAt))` |
| `assinaturasAtivas` | `subscriptions` | `COUNT(*) WHERE status = 'active' AND (graceEndsAt IS NULL OR graceEndsAt > now())` |
| `pagamentosPendentes` | `subscriptions` | `COUNT(*) WHERE status = 'pending_payment'` |
| `inadimplentes` | `subscriptions` | `COUNT(*) WHERE status = 'past_due' OR (status = 'active' AND graceEndsAt IS NOT NULL AND graceEndsAt <= now())` |
| `assinaturasCanceladas` | `subscriptions` | `COUNT(*) WHERE status = 'canceled'` |
| `assinaturasSuspensas` | `subscriptions` | `COUNT(*) WHERE status = 'suspended'` |
| `mrrContratadoCentavos` | `subscriptions` | `COALESCE(SUM(precoContratadoCentavos), 0) WHERE status = 'active'` (somente `active`; teste grátis = 0; validar com consulta SQL de conferência em role RO) |
| `receitaRecebidaPeriodoCentavos` | `billing_charges` | `COALESCE(SUM(valorCentavos), 0) WHERE status = 'paga' AND pagoEm >= inicioPeriodo AND ambiente = ambienteAtual` (exclui estornadas/contestadas/divergentes) |
| `valoresPendentesCentavos` | `billing_charges` | `COALESCE(SUM(valorCentavos), 0) WHERE status IN ('pendente', 'vencida') AND ambiente = ambienteAtual` |
| `taxaConversaoPct` | `subscriptions` + `subscription_history` | `coorteConvertidosAtivos / coorteTestesEncerrados * 100` (retornar `null` se denominador = 0) |
| `cancelamentosPeriodo` | `subscription_history` | `COUNT(*) WHERE para = 'canceled' AND de <> 'canceled' AND createdAt >= inicioPeriodo` |
| `reativacoesPeriodo` | `subscription_history` | `COUNT(*) WHERE de IN ('canceled', 'suspended') AND para = 'active' AND createdAt >= inicioPeriodo` |

---

## 6. Matriz de permissões proposta (D-12 — pendente aprovação humana)

- **`PLATFORM_ADMIN`:** acesso total às consultas e a todas as 11 ações administrativas.
- **`PLATFORM_SUPORTE`:** acesso às consultas (`resumo`, `clientes`, `detalhe`, `pendencias`), `reenviar_comunicacao`, `consultar_cobranca` e `estender_teste` limitado a **até 7 dias por chamada**, respeitando o teto total de **30 dias** desde `trialStartedAt` (D-05).
- **Enforcement obrigatório no backend:** a UI no SAAS-004A apenas reflete visualmente a proposta; toda decisão de permissão e teto de dias deve ser validada no servidor em `/api/platform/saas/*` usando a sessão autenticada (nunca cabeçalho ou parâmetro enviado pelo cliente).

---

## 7. Ações que exigem auditoria (`PlatformAuditLog`)

Todas as 11 ações de escrita (tabela da §3) exigem:
1. `motivo` obrigatório (string trimada, `>= 10` e `<= 500` caracteres).
2. Registro atômico na mesma transação em `PlatformAuditLog` (via `registrarAuditoriaPlataforma` em `lib/saas/platform-audit.ts`) contendo: `acao`, `adminUserId`, `organizationId`, `motivo`, snapshot `antes` e `depois` (sem segredos).
3. Quando alterar `Subscription`, gravar também `SubscriptionHistory` com incremento de `version` (CAS).

---

## 8. Estados de erro e concorrência

| Situação | HTTP | Código sugerido | Comportamento esperado na UI |
|---|---|---|---|
| Usuário não autenticado | `401` | `NAO_AUTENTICADO` | Redirect para `/login` |
| Lojista ou papel D-12 insuficiente | `403` | `SEM_PERMISSAO_PLATAFORMA` | Mensagem explícita sem vazar existência do recurso |
| Organização inexistente | `404` | `ORGANIZACAO_NAO_ENCONTRADA` | Estado vazio/erro claro |
| Conflito de versão CAS (`Subscription.version`) | `409` | `CONFLITO_VERSAO` | Informar que a assinatura mudou em paralelo e oferecer recarregar detalhe |
| Violação de regra de domínio (ex.: `SUSPENSA`, `TESTE_JA_CONTRATADO`, `TETO_TESTE_EXCEDIDO`) | `409` / `422` | Código do domínio | Exibir mensagem legível devolvida pelo servidor |
| Motivo ausente/curto ou payload inválido | `400` / `422` | `PEDIDO_INVALIDO` | Destacar campo no modal |
| Falha de banco / provedor indisponível | `503` | `SERVICO_INDISPONIVEL` | Estado de erro com botão "Tentar novamente" (nunca inventar valores) |

---

## 9. Dependências de assinatura e cobrança (SAAS-001A / 001B / 002 / 003)

- **Não criar segunda autoridade de assinatura:** todo cálculo de modo efetivo (`pleno` | `limitado` | `bloqueado`) e `limitedSince` deve chamar exclusivamente `resolverEntitlement` (`lib/saas/entitlement.ts`) com `now()` do banco.
- **Lojas legadas (`Store.organizationId = NULL`):** permanecem fora da listagem comercial até serem vinculadas explicitamente via ação `vincular_piloto` (uma loja por vez, com autorização).
- **Separação financeira (SAAS-003):** as ações do painel comercial operam apenas sobre tabelas da plataforma (`organizations`, `subscriptions`, `subscription_history`, `billing_charges`, `billing_events`, `billing_operations`, `notification_outbox`, `platform_audit_logs`) — nunca escrevem em `vendas`, `sessoes_caixa`, `contas_receber_titulos` ou `movimentacoes_financeiras`.

---

## 10. Integração direta com serviços existentes

| Caso de uso no SAAS-004B | Serviço existente a reutilizar (NÃO duplicar) |
|---|---|
| Suspender / reativar / conceder cortesia / revogar cortesia / estender teste | `lib/saas/assinatura-admin.ts` (`suspenderAssinatura`, `reativarAssinatura`, `concederCortesia`, `revogarCortesia`, `estenderTeste`) |
| Resolver entitlement e modo efetivo | `lib/saas/entitlement.ts` (`resolverEntitlement`) |
| Reconsultar cobrança / conciliar organização | `lib/saas/billing/conciliacao.ts` (`conciliarOrganizacao`) + `lib/saas/billing/servidor.ts` (`obterCobranca`) |
| Reenviar comunicação via outbox | `lib/saas/outbox.ts` (`enfileirarNotificacao`) |
| Provisionar cliente manual comercial | `lib/auth/provision-client.ts` (reaproveitar `provisionarOrganizacao` / modalidade comercial de `POST /api/platform/provision`) |
| Gravar auditoria da plataforma | `lib/saas/platform-audit.ts` (`registrarAuditoriaPlataforma`) |
| Conferência de isolamento de sessão | `lib/auth/access-policy.ts` (`isPlatformSession`) e `requireModuleApi(req, "platform")` |

---

## 11. Proteção contra cache de informações comerciais pelo PWA

Conferido em `next.config.mjs` (linhas 34–59):
- A **Regra 1 (`NetworkOnly`)** do Service Worker (`withPWA` / Workbox) é estritamente allowlist-only: qualquer `GET` mesma-origem fora de `/_next/static/*`, `/icons/*`, `/gestao-lojas/*` e manifestos — o que **já inclui todas as rotas `/api/platform/saas/*` e `/dashboard/plataforma`** — é tratada como `NetworkOnly` e nunca armazenada em cache pelo SW.
- `cacheOnFrontEndNav: false`, `cacheStartUrl: false`, `dynamicStartUrl: false` e `extendDefaultRuntimeCaching: false` já estão ativos.
- **Requisito adicional obrigatório para o SAAS-004B:** toda rota `/api/platform/saas/*` deve responder explicitamente com:
  - `Cache-Control: no-store, no-cache, must-revalidate, private`
  - `Pragma: no-cache`
  - `Vary: Cookie`
  - e os `fetch` no frontend devem continuar passando `{ cache: "no-store" }`.
- Incluir teste de verificação de cabeçalho `Cache-Control: no-store` na suíte do SAAS-004B.
