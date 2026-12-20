# Revisão Independente — OMNI-SAAS-004B

Revisão adversarial independente conduzida em agente read-only dedicado sobre toda a superfície do SAAS-004B (schema, migrations, `auth.ts`, RBAC D-12, 15 rotas `/api/platform/saas/*`, rotas legadas `/api/platform/*` e `/api/admin/users/*`, `consultas.ts`, `acoes.ts`, `assinatura-admin.ts`, `preco-comercial.ts`, `contratacao.ts`, `servidor.ts` e UI integrada).

## Rodada 1 — Achados Identificados (`REQUEST CHANGES`)
- **P0-1 (Crítico):** `PLATFORM_SUPORTE` e operadores revogados herdavam `platformAuthority = true` / `storeAccess = "all"` em `auth.ts`, permitindo escalada via `POST /api/admin/users`.
- **P0-2 (Crítico):** Assinaturas recém-criadas iniciam com `version = 0`, mas `schemaVersaoEsperada` exigia `.min(1)` e o modal testava `!expectedVersion` (`!0 === true`), bloqueando as 7 ações de assinatura em contas novas.
- **P1-1:** `montarPainelAssinatura` (`lib/saas/billing/servidor.ts`) exibia preço de catálogo em vez do preço personalizado/desconto.
- **P1-2:** `DESCONTO_EXCEDE_MINIMO` era código morto porque `calcularPrecoEfetivoAssinatura` fazia clamp silencioso para R$ 1,00; faltava `.max(...)` no schema de desconto.
- **P1-3:** Alteração de preço/desconto era permitida com checkout de cartão aberto (70 min) ou `criar_assinatura` pendente, causando `checkout_divergente`.
- **P1-4:** Desconto com `descontoValidoAte` poderia gerar recorrência permanente no provedor; preço exibido ficava obsoleto após expiração do desconto.
- **P1-5:** Vazamento de ambiente (`laboratorio`/`sandbox`) em contagens e `subscription_history` de `producao`; `assinaturaEmCarencia` omitia `active` em carência; `suspended` fora da coorte; `mes_atual` em UTC em vez de `America/Sao_Paulo` (`03:00Z`).
- **P1-6:** `vincularPilotoComercial` não exigia `atestarBancoLaboratorio(db)` e calculava a prévia de impacto fora da transação (TOCTOU antes de `FOR UPDATE`).
- **P1-7:** Botão `Recarregar versão atual` no modal não atualizava `acaoAberta.detalhe` após `409 CONFLITO_VERSAO`.
- **P2-1 a P2-6:** CSRF nas 3 rotas legadas `/api/platform/*` + endurecimento de origem/esquema/`Referer`/`Content-Type: application/json`; corrida de reenvio (`FOR UPDATE` + cancelamento de outbox pendente + header `Idempotency-Key`); parser pt-BR estrito (`"1.200,00"`) e corte `-03:00`; `atorPapel` real na auditoria + snapshot `antes` completo + `ipHash` + exibição de `revisoes` e auditoria em exceção; busca SQL + unificação de usuários/atividade + validação estrita de `whatsapp`; remoção de alvo implícito `clientesReal.itens[0]` e textos antigos do 004A.

## Rodada 2 — Reavaliação Pós-Corretivos (`REQUEST CHANGES` — 1 regressão P2)
- Todos os **2 P0, 7 P1 e 6 P2** verificados como **CORRIGIDOS**.
- Identificada 1 regressão **P2-R1**: `useEffect` em `acoes-administrativas-dialog.tsx` dependia da referência completa de `detalhe`, limpando o banner de sucesso e a chave de idempotência após `recarregarTudoReal()`.

## Rodada 3 — Reavaliação Final (`APPROVE`)
- **P2-R1** corrigido e verificado (`useEffect` indexado estritamente por `detalheOrgId` em vez do objeto `detalhe`).
- **Veredito final independente:** **`APPROVE`** (**0 P0, 0 P1, 0 P2 restantes**; 2 observações P3 não bloqueantes registradas).
