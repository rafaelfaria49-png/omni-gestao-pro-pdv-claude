# OMNI-SAAS-004A — Painel Administrativo Comercial (UI Premium + Contratos) · Evidências

- **Branch:** `feat/omni-saas-004a-platform-commercial-hub-ui`
- **Base:** PR #460 (`feat/omni-saas-003-billing-subscriptions-asaas` @ `43a792cfc17ba123a03293e2f72e9c73af6952b9`)
- **Handoff para SAAS-004B:** [`docs/comercial/SAAS_004B_HANDOFF_INTEGRACAO.md`](../../../comercial/SAAS_004B_HANDOFF_INTEGRACAO.md)

## Validações executadas

| Verificação | Resultado | Evidência |
|---|---|---|
| TypeScript integral (`npm run typecheck`, Node v22.23.2) | `TYPECHECK_INTEGRAL_OK` · **6763/6763 arquivos**, 0 diagnósticos | `typecheck-integral.txt` |
| ESLint nos 12 arquivos alterados/criados do SAAS-004A | Limpo (`EXIT=0`) | — |
| Vitest (`comercial-hub.test.ts` + `inventario-escritas.test.ts`) | **27/27 passaram** (`13/13` + `14/14`) | — |
| Build (`VERCEL=1`, heap 3584 MB, Node v22.23.2) | `Compiled successfully in 90s` · 111/111 páginas · `PROXY_PRISMA_ARTIFACT_VERIFIED` | — |
| Playwright E2E visual autenticado (PG 17 descartável + NextAuth real, zero bypass) | **4/4 passaram** (22.5s): gate `isPlatformSession`, preservação Solicitações & Pilotos, 3 temas (Claro, Midnight, Black Edition) com contraste WCAG AA, 5 viewports (`390`, `768`, `1024`, `1280`, `1366` px) com zero overflow horizontal, teclado, estados `loading`/`vazio`/`erro`, 8 abas do detalhe e modal desabilitado com D-12 | `screenshots/*.png` |

## Evidências visuais (`screenshots/`)

- `01-visao-geral-claro-1366.png` — Visão Geral · Tema Claro (1366px)
- `02-visao-geral-midnight-1366.png` — Visão Geral · Tema Midnight (1366px)
- `03-visao-geral-black-edition-1366.png` — Visão Geral · Tema Black Edition (1366px)
- `04-detalhe-cliente-midnight-1366.png` — Detalhe do Cliente (8 abas + alerta de divergência)
- `05-modal-acao-d12-1366.png` — Modal de Ação Administrativa (botão desabilitado SAAS-004A + restrição D-12 `PLATFORM_SUPORTE`)
- `06-central-pendencias-1366.png` — Central de Pendências Operacionais (8 categorias, priorizada)
- `07-clientes-mobile-390.png` — Central de Clientes Mobile (390px, sem overflow horizontal)
- `08-clientes-desktop-1280.png` — Central de Clientes Desktop (1280px, tabela completa)

## Garantias de segurança e isolamento

- `AUTH_BYPASS=NO` · `isPlatformSession` preservado em `app/dashboard/plataforma/page.tsx`; lojista comum redirecionado para `/dashboard?access=denied`.
- `DEMO_DATA_ISOLATION=PASS` · `resolverDemoPlataformaPermitido` retorna `false` incondicionalmente em `VERCEL_ENV=production`.
- `PRODUCTION_MUTATIONS=0` · `COMMERCIAL_ACTIVATION=OFF` · nenhuma mutação real ou alteração em `lib/`, Prisma, auth ou motores existentes.
