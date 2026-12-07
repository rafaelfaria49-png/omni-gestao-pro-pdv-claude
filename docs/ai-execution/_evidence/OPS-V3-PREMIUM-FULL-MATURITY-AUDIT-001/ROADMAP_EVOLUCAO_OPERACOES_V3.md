# ROADMAP EXECUTÁVEL DE EVOLUÇÃO — OPERAÇÕES V3 PREMIUM

- **GOAL:** `OPS-V3-PREMIUM-FULL-MATURITY-AUDIT-001`
- **Base:** `origin/main` @ `c84849a9eed0e47ebcca0ca550db0579866ff4e5`
- **Estratégia:** Evolução incremental segura sobre o backend real de `lib/operacoes-v3/*` (sem reescrita do zero, preservando contratos, idempotência financeira e isolamento multi-loja).
- **Regra anti-conflito (`docs/governance/WORKFLOW_MULTI_IA.md §4`):** Nenhuma fase permite que **Antigravity** e **Claude Code** editem os mesmos arquivos simultaneamente. Cada fase declara explicitamente o dono por diretório/arquivo.

---

## Divisão Canônica de Escopo entre Agentes

| Agente | Escopo Autorizado | Arquivos / Diretórios | Restrições |
|---|---|---|---|
| **Claude Code (Opus/Sonnet)** | Correções P0/P1 de backend, segurança RBAC, transações Prisma/PgBouncer, contratos de Server Actions, projeção/paginação de queries, storage R2, Event Bus → WhatsApp, sync `GarantiaOrdemServico`, `DashboardClientLayout` / `AppOpsProviders` | `lib/operacoes-v3/**`, `lib/operacoes/**`, `app/actions/ordens.ts`, `lib/auth/enterprise-permissions.ts` *(com autorização humana)*, `components/dashboard/DashboardClientLayout.tsx`, `components/dashboard/app-ops-providers.tsx` | Não fazer redesign visual de telas; testar toda mudança transacional com Vitest/PG |
| **Antigravity (Design + Frontend UI/UX)** | Design system unificado Light/Dark, limpeza de duplicidades visuais, remoção de `os-derive.ts`/órfãos, responsividade `1366×768`/`1280×720`/mobile, Workspace em abas, Kanban/Lista/Dashboard/Modais acessíveis, skeletons, microcopy e documentos de impressão | `components/operacoes-v3/**` *(pages, components, hooks UI, print, css, data)* | Não alterar contratos backend em `lib/operacoes-v3/*-actions.ts`, `lib/operacoes/**`, `prisma/schema.prisma` nem `auth*` |

---

## FASE A — Correções Críticas de Segurança, Integridade e Crashes (Bloqueador de Produção)

**Objetivo:** Zerar 100% dos P0 e bugs P1 de crash/perda de dados/invisibilidade.

| Item | Achados | Escopo | Responsável | Critério de Pronto (DoD) |
|---|---|---|---|---|
| **A1. Saga e status do Atendimento Rápido** | F01, F03 | Mover `requireEnterpriseWith(criarOs && gerarCobranca)` para antes de `resolverClienteOperacoesV3`; concluir via `registrarEntregaV3` (atualizando coluna `ordem_servico.status = "Entregue"`); se falha ocorrer após `receberOSV3`, estornar pagamento ou rodar em transação segura | **Claude Code** (`lib/operacoes-v3/atendimento-rapido-actions.ts`) | Teste PG provando: falha pós-recebimento nunca deixa dinheiro sem estorno; OS rápida grava `status="Entregue"` e `entregaV3` |
| **A2. Endurecimento RBAC Financeiro + Lock de Payload** | F02, F04 | Exigir `operacoes.gerarCobranca` (e permissão de estorno/supervisor) em `receberOSV3`, `estornarRecebimentoOSV3`, `lancarOSAPrazoV3` e `semCobranca` em `entrega-actions.ts`; liberar `PdvServicoV3` p/ perfil `caixa` *(requer autorização humana em `enterprise-permissions.ts`)*; completar `CAMPOS_FINANCEIROS_SERVIDOR_V3` em `os-payload-lock.ts` | **Claude Code** (`pdv-servico-actions.ts`, `entrega-actions.ts`, `os-payload-lock.ts`, `enterprise-permissions.ts`) | Testes unitários: `tecnico` bloqueado em receber/estornar/a-prazo; `caixa` autorizado no PDV Serviço; stripping cobre 100% dos campos server-owned |
| **A3. Hardening PgBouncer, SVG XSS, Zod e Erros em Produção** | F11, F12, F13, F18 | Passar `tx` para `buildEstoqueMovimentosFromOS`; tirar `verificarPeriodoFechado` da tx em `lancarOSAPrazoV3`; respeitar `baixaEstoqueV3`; bloquear `data:image/svg+xml` em `prova-entrada-model.ts`; adicionar limites/Zod nas actions; migrar erros de negócio para retorno `{ ok, error }` | **Claude Code** (`os-estoque.ts`, `pdv-servico-actions.ts`, `prova-entrada-model.ts`, `*-actions.ts`) | Zero chamada ao `prisma` global dentro de `$transaction`; SVG rejeitado; mensagens de erro legíveis em build de produção |
| **A4. Hotfix de Crashes, Botão `Imprimir` Invisível, Flash de Zeros e Bug UTC-3** | F05, F08, F14, F15, F16 | Corrigir `PrintPreviewV3`/`ReciboPreviewV3` CSS token leak; corrigir crash `STEPS[7].id` (`NovaOSEnterpriseModalV3`) e `.find(...)!` (`EdicaoCompletaOSDialog`); corrigir `use-ordens-v3.ts:38` (`primeiraCarga`) e `use-ordem-v3.ts` (limpar `ordem` na troca); corrigir bug UTC-3 em vencimento, wipe `atualizadoEm` e cópia jurídica da OS impressa | **Antigravity** (`components/operacoes-v3/**`) | `Imprimir` visível em light e dark; alternar `Nova OS → Orçamento` sem crash; zero flash de zeros; data UTC-3 exata |

---

## FASE B — Limpeza Visual, Consolidação de Duplicidades e Fonte Única de Métricas

**Objetivo:** Acabar com números contraditórios, 6 abas vazias e navegação tripla. *(Somente Antigravity após A4.)*

| Item | Achados | Escopo | Responsável | Critério de Pronto (DoD) |
|---|---|---|---|---|
| **B1. Aposentar `os-derive.ts` legado e unificar métricas** | F07, F09, D14, D25 | Migrar `OSCardV3`, `DashboardV3`, `SlaAtrasosV3`, `OrcamentosV3`, `GarantiasV3` e `HistoricoClientesV3` para `lerPagamentoV3`, `lerSlaV3`, `statusV3FromOS`, `contarOrcamentosPorStatusV3`, `classificarGarantiasV3`. Corrigir OS cancelada "Em aberto" na Lista e desconto em `ServicosExecutadosV3` | **Antigravity** | `ATRASADAS`, `PRONTAS`, `GARANTIAS` e `PAGAMENTO` 100% idênticos em todas as telas; zero `"Pagamento a conectar"` em cards |
| **B2. Enxugar Navegação & Ocultar 6 Placeholders** | F21, F22, F23, D03–D05, D26 | Atualizar `navigation.ts`/`screen-copy.ts` (`atendimento`, `pdv-servico`, `retornos` → `real`); ocultar 6 telas placeholder + aba `Calendário` atrás de feature flag; remover `OperacoesV3MiniRail`, logo/brand duplicado e botão `Nova OS` repetido; unificar `SLA` como filtro da Fila e `Técnicos` dentro de `Bancada` | **Antigravity** | 1 barra limpa com 6–7 itens reais; 0 abas cortadas em `1366×768`; 0 selos `"Em construção"` na navegação primária |
| **B3. Remoção de Código Morto e Consolidação do Dashboard** | F36, F37, F40, D14, D23, D24 | Remover `AnexosV3.tsx`, `SenhaAcessoriosV3.tsx`, botão morto `#anexos`, helper `acao()` morto e `STATUS_FLOW` morto; redesenhar Dashboard para 4–6 KPIs executivos + lista "Precisa de atenção" filtrando itens zerados | **Antigravity** | Zero código morto; Dashboard cabe acima da dobra em `1366×768` sem repetições |

---

## FASE C — Refinamento Premium da Interface e Redesign do Workspace

**Objetivo:** Alcançar acabamento visual SaaS enterprise, coesão Light/Dark e usabilidade perfeita em `1366×768`.

| Item | Achados | Escopo | Responsável | Critério de Pronto (DoD) |
|---|---|---|---|---|
| **C1. Layout Fixo no AppShell + Remoção de `.skin` Hardcoded** | F06, F27, F31 | Incluir `/dashboard/operacoes-v3` em `isFixedScreen` (`DashboardClientLayout.tsx` — **Claude Code**); substituir `operacoes-v3-skin.module.css` por tokens semânticos Light/Dark com contraste WCAG AA ≥ 4.6:1 e 1 cor primária unificada (**Antigravity**) | **Claude Code** (1 linha em `DashboardClientLayout`) → **Antigravity** (`components/operacoes-v3/**`) | Dark e Light 100% harmônicos; zero botões verdes+roxos misturados; zero modal preto sobre tela branca; contraste ≥ 4.5:1 |
| **C2. Novo Workspace em 5 Abas + Header Compacto (`≤84px`)** | F06, F24, F35, D01–D13 | Unificar `OSClienteColV3` + `OSHeaderV3` + `Identificação`; substituir 18 blocos empilhados (`6.403px`) por 5 abas (`Resumo & Entrada`, `Diagnóstico & Orçamento`, `Execução & QC`, `Financeiro & Entrega`, `Histórico`); 1 rail direito colapsável apenas em `≥1440px`; rodapé sticky real; eliminar `OS OS-`, 2× Entrega, 2× Garantia e `ServicosExecutadosV3` | **Antigravity** | Em `1366×768`, largura útil `≥ 1.000px`, zero colisão de texto, scroll por aba `≤ 1.200px` |
| **C3. Kanban Horizontal Real + Orçamentos Fluido + Modais Acessíveis** | F25, F26, F28, F31 | Kanban em trilho horizontal (`272px/col`), ocultar `StatusBadgeV3` redundante nos cards do Kanban (código OS 100% legível), menu de transição por teclado; grade fluida em `Orçamentos` sem cortar 5ª coluna; substituir `window.prompt`/`window.alert` por modal Radix Dialog; confirmações de estorno/entrega/aprovação; focus trap + ARIA em todos os modais | **Antigravity** | 0 truncamentos de código OS; 100% operável por teclado; 0 `window.prompt`/`window.alert` |

---

## FASE D — Produtividade e Fluidez Operacional

**Objetivo:** Cortar cliques pela metade e eliminar atritos de rotina de balcão e bancada.

| Item | Achados | Escopo | Responsável | Critério de Pronto (DoD) |
|---|---|---|---|---|
| **D1. Abertura Expressa (Split-Button + 3 Etapas) + Busca Server-Side** | F32, F42, D20 | Split-button `+ Nova OS ▾` (1 clique direto; dropdown p/ Atendimento Rápido / Orçamento / Retorno); quebrar monolito `NovaOSEnterpriseModalV3` (1247L) em 3 passos limpos; busca de cliente debounced (sem `listClientes` total) | **Antigravity** | Abertura de OS em 5–7 cliques; 1 modal; 0 passos cortados em `1366×768` |
| **D2. Fluxo Único de Fechamento (Drawer PDV + Entrega Guiada + Retorno Único)** | D12, D19, F32 | Drawer de recebimento no Workspace + Combobox de busca de OS no `PdvServicoV3`; fluxo guiado único `Concluir Entrega` (financeiro → garantia → assinatura → entrega); unificar Retorno em `RetornoOrigemV3Modal`; botão expandir no `HistoricoClientesV3` | **Antigravity** | 0 trocas de tela para receber; 0 entregas sem assinatura; histórico de clientes sem truncamento |
| **D3. Atalhos de Teclado, Links Pré-filtrados, URL Sync e Flexibilidade de Status** | F29, F32 | URL sync (`?tab=&os=&filter=`); pré-filtro real em todos os links de Dashboard/Bancada/Histórico; atalhos (`/`, `N`, `Esc`, `Ctrl+S`) sem conflitar com `⌘K` do AppShell; **Claude Code**: habilitar transições controladas de recuo (`em_execucao → aguardando_peca`, `pronta → em_execucao`) e `"Devolvida sem reparo"` em `status-machine.ts` | **Claude Code** (`status-machine.ts`) + **Antigravity** (UI/router/filtros) | F5 preserva OS aberta; técnico consegue voltar OS para `aguardando_peca`; filtros combinados funcionando |

---

## FASE E — Completude Funcional e Prontidão SaaS Multi-Tenant

**Objetivo:** Fechar os gaps que bloqueiam comercialização SaaS para diferentes segmentos de assistência.

| Item | Achados | Escopo | Responsável | Critério de Pronto (DoD) |
|---|---|---|---|---|
| **E1. Plugue de Funcionalidades Backend já Prontas na V3** | F10, F11 | Ligar `salvarChecklistTecnicoV3` (QC editável), `adicionarObservacaoInternaV3` (notas rápidas), `definirLocalFisicoV3`, `consumirEstoqueOSActionV3` (retry de erro de estoque), `adicionarFotoSaidaV3` e PDF `orcamento_cliente` + link WhatsApp em `PrintPreviewV3` | **Antigravity** (UI) + **Claude Code** (desacoplar `OrcamentoClienteDoc` da pasta `operacoes-v4-preview`) | QC 100% funcional; retry de estoque visível; orçamento imprimível e compartilhável |
| **E2. WhatsApp Automático (Assinante Real do Event Bus)** | F10 | Conectar `subscribeOperacaoEventoV3` a dispatcher assíncrono usando `resolveStoreWhatsAppCredentials` do WhatsApp HUB (templates Meta para orçamento pronto, aprovado, pronto p/ retirada) + opt-out por cliente | **Claude Code** (`lib/operacoes-v3/event-publisher.ts`, `lib/whatsapp/*`) | Envio real homologado em loja-piloto com log auditável |
| **E3. Mídia em Object Storage (R2/S3) + Sync `GarantiaOrdemServico`** | F12, F17 | Migrar novas fotos/assinaturas de base64 no JSONB para Cloudflare R2 (presigned URLs, já presente no projeto via `@aws-sdk/client-s3`) mantendo fallback de leitura para OS antigas; definir ADR + sync de `GarantiaOrdemServico` | **Claude Code** (`prova-entrada-actions.ts`, `entrega-actions.ts`, `garantia-actions.ts`) | Zero novas imagens base64 no JSONB; tamanho de `payload` controlado |
| **E4. Configurações Reais Multi-Tenant + Catálogo de Serviços Persistido** | F34, D21 | Persistir configurações por loja (fuso horário, catálogo de serviços rápidos sobre model `Servico`, templates de checklist/garantia por segmento, SLA padrão, validade de orçamento) e ativar `ConfiguracoesV3` real + `RelatoriosV3` real | **Claude Code** (actions/persistência) + **Antigravity** (UI `ConfiguracoesV3` / `ServicosV3` / `RelatoriosV3`) | Loja de informática ou eletrônica configura seu próprio catálogo/checklists/fuso sem código |
| **E5. Portal Público do Cliente & Peças/Pedidos (Onda 2 Comercial)** | Matriz §1 | Link público somente leitura + aprovação online de orçamento (token assinado por OS) e tela real `PecasPedidosV3` (reserva/solicitação de compra vinculada a OS em `aguardando_peca`) | **Claude Code** + **Antigravity** | Aprovação remota grava auditoria real; peças reservadas visíveis no Estoque |

---

## FASE F — Performance e Responsividade Avançada

**Objetivo:** Operações V3 sub-200ms mesmo em lojas com milhares de OS.

| Item | Achados | Escopo | Responsável | Critério de Pronto (DoD) |
|---|---|---|---|---|
| **F1. Desacoplar Operações V3 de `AppOpsProviders` Legado** | F19 | Criar `OperacoesLightProviders` (apenas `LojaAtiva`, `StoreSettings`, `ConfigEmpresa`, `StoreAppearanceSync`) sem montar `OperationsProvider`/`FinanceiroProvider`/`CaixaProvider` no `/dashboard/operacoes-v3` | **Claude Code** (`DashboardClientLayout.tsx`, `app-ops-providers.tsx`) | Zero chamadas `/api/ops/inventory`, `/api/ops/ordens`, `/api/ops/vendas-list`, `/api/ops/sync-ledger` ao abrir V3; zero remount destrutivo |
| **F2. Projeção Leve + Paginação em `listOrdens` + Fim da Tempestade de 4× Refetch** | F12, F17, F20, F33 | Criar `listOrdensResumoV3` (paginado, sem fotos base64 e **sem senhas/PINs**); remover `expirarGarantiasVencidas` write de `getOrdem` e incluir `cliente: true` (**Claude Code**); atualizar cache local in-place com retorno das mutations, memoizar Kanban/PosVenda, deduplicar `ProductPickerV3`, adicionar `React.lazy` para telas/modais e skeletons (**Antigravity**) | **Claude Code** + **Antigravity** | Carga inicial `< 150 KB` mesmo com 500 OS com fotos; 1 único request por save; 0 senhas em `listOrdens`; 60fps no drag Kanban |

---

## FASE G — Homologação Final e Gate de Comercialização

**Objetivo:** Provar ponta a ponta que a Operações V3 atingiu maturidade ≥ 9.0/10 em todas as dimensões.

1. **Suite E2E Playwright dedicada à V3** em banco local descartável cobrindo: Recepção → Prova de Entrada → Diagnóstico → Orçamento com desconto → Aprovação → Execução & QC → Recebimento misto/a prazo → Entrega com assinatura & baixa de estoque → Garantia → Retorno → Estorno/Cancelamento.
2. **Auditoria de Segurança & RBAC:** Matriz automatizada validando perfis `OPERADOR`, `TECNICO`, `CAIXA`, `GERENTE`, `ADMIN` e isolamento cross-store.
3. **Homologação Visual em 5 Viewports + 2 Temas:** Regressão visual em `1920×1080`, `1366×768`, `1280×720`, `768×1024`, `390×844` (Light e Dark Mode) com verificação WCAG AA e teclado 100%.
4. **Benchmark de Escala:** Teste de carga com 500 OS e 1.000 produtos medindo TTFB, payload KB e FPS de interação.
5. **Re-auditoria Independente (`v02`):** Verificar zeramento de P0/P1 e atualização de `docs/ai/CURRENT_STATUS.md`.
