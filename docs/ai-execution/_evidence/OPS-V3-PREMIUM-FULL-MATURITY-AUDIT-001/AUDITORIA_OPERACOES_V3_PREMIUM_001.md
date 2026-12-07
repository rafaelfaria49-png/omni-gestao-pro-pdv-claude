# AUDITORIA PROFUNDA DE MATURIDADE — OPERAÇÕES V3 (OMNIGESTÃO PRO)

- **GOAL:** `OPS-V3-PREMIUM-FULL-MATURITY-AUDIT-001`
- **Data da auditoria:** 2026-12-07
- **Modo de execução:** `READ_ONLY` (zero alterações em código da aplicação, banco de produção, schema, migrations ou flags)
- **Branch da worktree raiz:** `codex/db-migration-reconciliation-001` (`HEAD = 5ae661d730af827006fd10c389ddbdd4f18edc51` — 941 commits atrás de `origin/main`, não alterada)
- **Base auditada (worktree isolada read-only):** `origin/main` @ `c84849a9eed0e47ebcca0ca550db0579866ff4e5` (2026-12-06 07:53:45 -0300)
- **Rota oficial auditada:** `/dashboard/operacoes-v3` (com redirect em `/dashboard/operacoes`). Não confundida com `/dashboard/operacoes-v4-preview` (Beta) nem `/dashboard/operacoes-v2` (Legado).
- **Inspeção real da UI:** SIM — Chromium/Playwright real contra servidor local isolado (`http://127.0.0.1:3019`) + PostgreSQL 17 efêmero local (`127.0.0.1:55439/ops_v3_audit_qa`) com massa fictícia representativa (10 OS em todos os estados, 6 clientes, 5 peças em estoque, caixa aberto). **19/19 telas + Picker + 6 modais + 5 viewports (`1920×1080`, `1366×768`, `1280×720`, `768×1024`, `390×844`) + Dark Mode** inspecionados com **36 screenshots** em `./screenshots/`.

---

## 1. Sumário Executivo da Auditoria

A **Operações V3** possui uma **espinha dorsal de domínio surpreendentemente forte** em áreas críticas de negócio — em especial o motor de recebimento misto/a prazo (`lib/operacoes-v3/pdv-servico-actions.ts`, `recebimento-misto-service.ts`), a máquina de retornos (`retorno-actions.ts`), a proteção financeira na entrega (`delivery-financial-guard.ts`), o adapter de estoque (`lib/operacoes/adapters/os-estoque.ts`) e a disciplina de não fabricar métricas falsas.

**Contudo, no estado atual (`origin/main @ c84849a`), a Operações V3 NÃO atinge padrão SaaS comercial premium nem está pronta para escala multi-empresa.** Os impedimentos dividem-se em 4 frentes comprovadas em código e na interface real:

1. **Bloqueios críticos de integridade e segurança (3 P0 + 1 P0/P1 de integridade):**
   - **P0-01:** `finalizarAtendimentoRapidoV3` (`lib/operacoes-v3/atendimento-rapido-actions.ts:115-163, 181-260`) executa uma saga não-atômica em 5 transações que pode marcar a OS como `cancelada` em JSONB **sem estornar Caixa/Financeiro** após recebimento já confirmado, além de nunca atualizar a coluna Prisma `ordem_servico.status` nem passar por `registrarEntregaV3`.
   - **P0-02:** Escalação de privilégio RBAC em `pdv-servico-actions.ts:474, 756, 940` — o perfil `tecnico` (sem permissão em PDV, Financeiro ou `gerarCobranca`) consegue **receber pagamentos, estornar recebimentos de Caixa/CR e autorizar crédito a prazo** porque as actions validam apenas `p.operacoes.editarOs`. Inversamente, o perfil `caixa` não consegue acessar `PdvServicoV3`.
   - **P0-03:** `finalizarAtendimentoRapidoV3` (`atendimento-rapido-actions.ts:66, 97-107`) cria registros de `Cliente` no banco **antes** de verificar `operacoes.criarOs`.
   - **P0-04:** `os-payload-lock.ts:47` protege `pagamentoV3`/`aPrazoV3`/`recebimentoMistoRecusasV3` contra sobrescrita via patch genérico, mas **omite** `recebimentoImediatoRecusasV3`, `confirmacaoRecebimentoPendenteV3`, `entregaSemCobrancaV3` e `edicoesCompletasV3`.

2. **Quebra severa de interface e responsividade no computador real de balcão (`1366×768` e `1280×720`):**
   - Comprovado visualmente (`screenshots/26-workspace-os-1366x768.png` e `28-workspace-os-1280x720.png`): o cockpit abre simultaneamente AppShell Sidebar (`228px`) + V3 MiniRail (`62px`) + `OSClienteColV3` (`272px`) + `OSContextRailV3` (`288px`) + padding do AppShell (`DashboardClientLayout.tsx:28-44` esqueceu `/dashboard/operacoes-v3` fora de `isFixedScreen`). Em `1366×768`, o Workspace central é esmagado para **`450px` (32,9% da tela)**; em `1280×720`, para **`364px`** (mais estreito que um iPhone!), com **colisão literal de textos (`EQUIPAMENTOMARCA`)**, valores truncados para `"App..."`, `"354..."`, `"João..."`, botão `+ Nova OS` cortado na borda direita e `671px` de chrome vertical sobre `720px` de tela.
   - Em `02-fila-kanban-1920.png` (até em Full HD 1920×1080!), o número da OS nos cards do Kanban desaparece ou é esmagado para **uma única letra (`"O..."`)** devido à competição com badges redundantes na mesma linha.

3. **Inconsistência visual e de dados visível ao operador:**
   - **Choque visual severo de tema:** O tema padrão do OmniGestão Pro é Dark Obsidian + Verde Esmeralda; a V3 força uma caixa branca hardcoded com acento Índigo (`#4f46e5`) via `!important` em `operacoes-v3-skin.module.css:1-198`, enquanto componentes shadcn/globais dentro da própria V3 (`NovaOSEnterpriseModalV3`, `AtendimentoRapidoV3`, `GarantiaEditorV3`, `EdicaoCompletaOSDialog`) herdam o tema escuro/verde — produzindo botões primários **verdes e roxos lado a lado** e modal **preto** abrindo sobre fundo **branco** (`19-modal-nova-os-wizard-1920.png`, `23-modal-edicao-completa-1920.png`).
   - **Botão primário `Imprimir` invisível fora do `.skin`:** Comprovado via `getComputedStyle` (`21-modal-print-preview-os-1920.png`): `PrintPreviewV3` e `ReciboPreviewV3` usam Portal no `document.body`, onde `--ops-v3-primary` não existe (`bg: rgba(0,0,0,0)`, `color: rgb(255,255,255)`). Em tema claro, o botão principal de imprimir fica **branco sobre branco**.
   - **Números contraditórios na mesma tela (`01-dashboard-1920.png` vs `06-bancada-1920.png` vs `07-sla-atrasos-1920.png`):** No mesmo Dashboard, `ATRASADAS` exibe `0` no topo e `2` em Produção; `GARANTIAS ATIVAS` exibe `0` no topo; a aba `SLA` exibe `0 atrasadas / Tudo dentro do prazo` enquanto `Bancada` exibe `2 atrasadas` e `3 em risco`; e **todos os cards de OS** (`OSCardV3`) exibem `"Pagamento a conectar"` mesmo para OS quitadas, devido ao legado `os-derive.ts:92-98`.

4. **Duplicação massiva, sobrecarga cognitiva e gargalos de performance comprovados:**
   - O Workspace empilha **18 blocos verticais** num scroll único de **`6.403px` a `7.369px`**, repetindo o nome do equipamento **5 vezes simultâneas** na mesma viewport (`09-workspace-os-1920.png`), cliente **4 vezes**, IMEI **3 vezes**, e duplicando seções inteiras de Entrega, Garantia, Serviços e Timeline.
   - Abertura da V3 dispara **9+ requests legados desnecessários** via `AppOpsProviders` (incluindo 3× fetch de OS e 4× `/api/user/credits`); cada salvamento no Workspace dispara até **4 Server Actions redundantes** (2× `getOrdem` + 2× `listOrdens(take: 500)` com fotos base64 e senhas em texto plano!).

**Veredito arquitetural:** **SIM — vale refinar a Operações V3 incrementalmente.** Não há impedimento arquitetural que justifique jogar fora o backend de `lib/operacoes-v3/*`. O problema central não é a fundação transacional — é a camada de casca/layout/design system, a dívida legada (`os-derive.ts`, `AppOpsProviders`), os 3 P0 pontuais de backend e a exposição prematura de 6 telas placeholder na navegação primária.

---

## 2. Governança, Contexto Git e Mapa Arquitetural

### 2.1 Estado do Repositório Verificado
- **Worktree principal (`C:\Projetos\omni-gestao`):** branch `codex/db-migration-reconciliation-001`, `HEAD = 5ae661d7`, working tree com 2 modificações pré-existentes (`docs/roadmaps/ROADMAP_FINANCEIRO.md`, `next-env.d.ts`), `.aep-active = False` (AEP opt-in não ativo). **Intocada.**
- **Referência canônica auditada (`origin/main`):** `c84849a9eed0e47ebcca0ca550db0579866ff4e5` (confirmado via `git ls-remote origin refs/heads/main`).
- **Isolamento:** worktree efêmera detached em `.worktrees/ops-v3-premium-audit-001` + banco local descartável `127.0.0.1:55439/ops_v3_audit_qa` (100% aderente a `lib/db/datasource-policy.mjs`, zero contato com Neon/Production).

### 2.2 Fronteira Real da Operações V3
- **Rotas:** `app/dashboard/operacoes-v3/page.tsx` (ativa) · `app/dashboard/operacoes/page.tsx` (redirect → `/dashboard/operacoes-v3`) · Sidebar (`lib/navigation/dashboard-nav-items.ts:65-71`).
- **Frontend (`components/operacoes-v3/`):** 77 arquivos (~9.400 linhas) — Shell (`OperacoesV3Shell.tsx`), Nav (`OperacoesV3Nav.tsx`), CSS Skin (`operacoes-v3-skin.module.css`), 19 páginas (`pages/*.tsx`), 40 componentes (`components/*.tsx`, sendo 2 órfãos/mortos), 6 documentos de impressão (`components/print/*.tsx`), 10 hooks (`hooks/*.ts`), 4 arquivos de dados (`data/*.ts`), 2 utilitários (`lib/*.ts`).
- **Backend (`lib/operacoes-v3/` + `app/actions/ordens.ts` + `lib/operacoes/`):** 44 módulos de domínio/actions (sem contar testes), integrados a `lib/operacoes/adapters/os-estoque.ts`, `lib/financeiro/services/*`, `lib/cadastros/client-write-service.ts`, `app/actions/operacoes.ts` e `app/actions/cadastros.ts`.
- **Acoplamento indevido detectado:**
  1. `components/operacoes-v3/components/print/PrintPreviewV3.tsx:17-19,29,37` importa diretamente de `@/lib/operacoes-v4/*` e `@/components/operacoes-v4-preview/parts/OrcamentoClienteDocV4`.
  2. `components/dashboard/DashboardClientLayout.tsx:28-44,63` exclui `/dashboard/operacoes-v3` de `isFixedScreen` e o envolve em `AppOpsProviders` (que monta providers legados V2).

---

## 3. Auditoria Visual Premium (Inspeção Real + Código)

### 3.1 Identidade Visual, Cores e Temas
- **Falta de coesão de marca (Crítico):** Em `operacoes-v3-skin.module.css:1-56`, a V3 força uma paleta clara fixa (`#ffffff`, `#f5f6f8`, `#11131a`, primária `#4f46e5` Índigo) e sobrescreve classes semânticas Tailwind (`.bg-card`, `.bg-background`, `.text-foreground`, `.bg-muted`, `.border-border`, `.text-primary`) com `!important` (`:58-198`). Viola diretamente `GOVERNANCA.md §3` (*"Tokens semânticos somente no front. Sem cor hardcoded"*).
- **Conflito Dark/Light e Verde/Índigo:** Como o shell global do OmniGestão usa Dark Obsidian + Verde Esmeralda, a V3 parece um iframe de outro produto colado dentro do ERP (`01-dashboard-1920.png`, `05-atendimento-rapido-1920.png`, `34-dark-mode-clash-1920.png`). Pior: componentes que usam `bg-primary` sem passar pelo override (`AtendimentoRapidoV3` botão `"Cliente balcão"`, `NovaOSEnterpriseModalV3` passo ativo `"1 Cliente"`, `GarantiaEditorV3` botão `"Salvar garantia"`) aparecem **verdes** ao lado de botões **índigo** na mesma tela (`05`, `09c`, `19`). E `EdicaoCompletaOSDialog` (Radix portal) abre **totalmente preto** sobre a tela branca (`23-modal-edicao-completa-1920.png`).
- **Botão primário invisível em portais (`21-modal-print-preview-os-1920.png`):** `PrintPreviewV3`, `ReciboPreviewV3` e `ProductPickerV3` montam fora de `.skin` (`document.body`). Medição real em Chromium: `bg = rgba(0, 0, 0, 0)`, `color = rgb(255, 255, 255)`, `--ops-v3-primary = ""`.

### 3.2 Tipografia, Contraste e Acabamento
- **Contraste reprovado WCAG AA:**
  - `--ops-v3-subtle: #9aa0ab` sobre `#ffffff` = **2.60:1** (mínimo AA: 4.5:1) — usado em rótulos de campos (`OSHeaderV3`, `OSClienteColV3`, `OSWorkspaceV3`), placeholder de busca e itens inativos do MiniRail.
  - `--ops-v3-faint: #c2c6cd` sobre `#ffffff` = **1.68:1** — usado em `"pendente"` no `OSTimelineV3.tsx:48`.
- **Dois vocabulários de card na mesma página:** `OSSectionV3` usa `rounded-[10px]`, bolinha `8px`, `13px font-bold`, colapsável; os demais blocos (`ProvaEntradaV3`, `ProducaoTecnicoV3`, `ChecklistEntradaV3`, `DiagnosticoTecnicoV3`, `OrcamentoPanelV3`, `ServicosExecutadosV3`, `OSHistoricoV3`) usam `rounded-xl`, quadrado `28px bg-primary/10`, `14px font-semibold`, fixos abertos.
- **Amadorismo em interações pontuais:**
  - `window.prompt()` e `window.alert()` nativos do navegador para cancelar OS (`OSCommandBarV3.tsx:64,68`).
  - `OS OS-2026-0002` com prefixo dobrado (`OSClienteColV3.tsx:83`).
  - 8 badges laranja `"Em construção"` na tela `Configurações` (`17-configuracoes-placeholder-1920.png`) e 3 empty states empilhados na tela `SLA` (`07-sla-atrasos-1920.png`).
  - Impressão física da etiqueta com texto `"impressão térmica em fase futura"` dentro do `#og-print-root` (`EtiquetaTecnicaV3.tsx:30`), e termo de entrada dizendo `"Declaro que recebi o equipamento"` (`OSPrintDocumentV3.tsx:333`, visível em `21-modal-print-preview-os-1920.png`).
  - Cabeçalho da OS impressa exibe `(00) 00000-0000 · contato@minhaempresa.com.br` mesmo com telefone real cadastrado em `Store.phone` (`21-modal-print-preview-os-1920.png`).

### 3.3 Cabeçalhos, Barras de Ferramentas e Navegação
- **Chrome quádruplo:** AppShell Header (`56px`) + V3 Top Bar (`40px`) + V3 Top Tabs (`44px`) + AppShell Sidebar (`228px`) + V3 MiniRail (`62px`).
- **Controles duplicados no topo:** 2 barras de busca com `<kbd>⌘K</kbd>` empilhadas (a da V3 não tem listener; `Ctrl+K` abre a do AppShell!), 2 botões `+ Novo` / `+ Nova OS` empilhados no canto superior direito, e um 3º `+ Nova OS` dentro de Dashboard/Fila/Picker.
- **19 abas horizontais sem agrupamento e com corte silencioso:** `NAV_GROUPS` (`navigation.ts:28-34`) foi definido mas **nunca renderizado**. A barra horizontal tem `scrollWidth = 1856px` com scrollbar oculta: corta `230px` até em `1920px`, `784px` em `1366px`, `870px` em `1280px`, `1138px` em `768px` e `1492px` em `390px`.

---

## 4. Auditoria de Produtividade e Fluidez Operacional (Ponta a Ponta)

Simulação fundamentada do ciclo real de uma assistência técnica (balcão → bancada → caixa → entrega → retorno), medindo cliques mínimos, trocas de tela, modais e atritos comprovados no código:

| Etapa Operacional | Fluxo Atual na V3 | Cliques / Modais / Trocas | Fluxo Ideal Premium | Redução Estimada (Fundamentada) |
|---|---|---:|---|---|
| **1. Recepção e abertura de OS** | Top bar `Nova OS` → Modal 1 `NovoAtendimentoSeletorV3` → `Nova OS` → Modal 2 `NovaOSEnterpriseModalV3` (8 passos; passo 8 cortado na UI) → `Criar OS` | **11–18 cliques · 2 modais** (6 mín. pulando passos) | Split-button `Nova OS` (1 clique direto; dropdown p/ Orçamento/Retorno) + formulário único progressivo (Essencial em 1 tela + Avançado expansível) | **−45% a −60% cliques** (5–7 cliques, 1 modal) |
| **2. Prova de entrada + Checklist** | Workspace → rolar 4 blocos → `ProvaEntradaV3` (**4 botões Salvar separados**: identificação, prova, assinatura, acessórios) + `ChecklistEntradaV3` (**5º botão Salvar**). Salvar 1 bloco dispara `atualizadoEm` e **apaga rascunhos não salvos** dos outros! | **15–25 cliques · 5 saves** | Aba/Drawer **Recepção & Checklist** unificada com autosave ou 1 botão único `Salvar entrada` sem reset destrutivo | **−50% cliques** e **−100% perda de rascunho** |
| **3. Diagnóstico e atribuição técnica** | Rolar até `ProducaoTecnicoV3` → digitar técnico + `Atribuir` + prioridade → rolar até `DiagnosticoTecnicoV3` → 4 campos → `Salvar` | **6–9 cliques · 2 saves** | Atribuição rápida de técnico/prioridade direto no cabeçalho compacto (1 clique) + aba **Bancada/Diagnóstico** | **−40% cliques** (3–5 cliques) |
| **4. Orçamento + Peças + Aprovação** | `Gerar orçamento` → `+ Serviço` → `Catálogo` (Modal `ProductPickerV3`) → `Salvar` (obrigatório antes de enviar) → `Enviar` (não envia WhatsApp!) → copiar fora → `Aprovar` | **10–14 cliques · 1 modal · saída do sistema** | Orçamento sempre pronto (sem passo "Gerar"), `Salvar e Enviar via WhatsApp` em 1 clique + PDF `orcamento_cliente` acessível na V3 | **−35% a −45% cliques** (6–8 cliques, sem sair do sistema) |
| **5. Execução e Controle de Qualidade** | `Iniciar execução` (duplicado em 3 lugares) → **`Execução` (`checklistTecnico`) é somente leitura na V3 (bloqueado!)** → `Marcar pronta` | **2–3 cliques (QC impossível na UI)** | Conectar `salvarChecklistTecnicoV3` (backend já existe!) na aba **Execução & QC** com toggle instantâneo + permitir volta para `aguardando_peca` | **Desbloqueia QC real** + elimina travamento linear |
| **6. Recebimento (PDV de Serviço)** | Rolar até `Financeiro` → `Entregar e receber` → troca tela p/ `PdvServicoV3` → escolher forma → `Quitar OS` → `Imprimir comprovante` → voltar p/ `OS` (perde posição!) | **7–10 cliques · 2 trocas de tela · 1 modal** | Drawer/Modal contextual `Receber pagamento` dentro do próprio Workspace (mantendo `PdvServicoV3` para caixa central) + busca autocomplete de OS | **−40% cliques · 0 trocas de tela** |
| **7. Entrega e Garantia** | Voltar ao Workspace → rolar 6.000px até `GarantiaOSV3` + `PosVendaV3` → preencher recebedor + assinar → `Registrar entrega` → imprimir termo. (Risco: clicar `Marcar entregue` na barra superior pula o termo!) | **10–14 cliques · 2 modais** | Fluxo guiado único `Concluir Entrega` (modal/stepper: conferência financeira → garantia → assinatura → entrega + impressão) bloqueando atalho incompleto | **−45% cliques** e **−100% entregas sem assinatura** |
| **8. Correção de dado simples** | `Editar OS` → `EdicaoCompletaOSDialog` → editar → motivo ≥10 chars → `Revisar` → `SupervisorGateDialog` → PIN → `Confirmar` | **6+ cliques · 2 modais + PIN** | Diferenciar correção cadastral simples (pré-entrega, auditada sem PIN) de alteração financeira/pós-entrega (com PIN) | **−50% atrito** em correções de rotina |
| **9. Retorno / Garantia** | Caminho A: `Nova OS` → Seletor → `Retorno` → buscar → abrir (6 cliques, 2 modais, seguro) vs Caminho B: fundo do Workspace `PosVendaV3` (2 cliques, sem idempotência e aparece até em OS não entregue!) | **2 ou 6 cliques (divergente)** | Unificar num único modal seguro `RetornoOrigemV3Modal` pré-preenchido quando aberto de dentro de uma OS entregue | **1 fluxo único seguro** (3 cliques) |

### Atalhos de Teclado e Perda de Contexto
- **Zero atalhos funcionais na V3:** `⌘K` exibido no header é falso (`ctrlKOpenedV3Search: false`). Não existem atalhos para Nova OS (`N`), trocar aba, focar busca (`/`), salvar (`Ctrl+S`) ou avançar etapa.
- **Perda de contexto em 5 navegações:** `DashboardV3` ("Precisa de atenção" → Fila sem filtro), `BancadaV3` ("Fila de produção" → Fila sem filtro), `TecnicosV3` ("Ver bancada" → Bancada sem filtro de técnico), `OSContextRailV3` ("Histórico do cliente" → Histórico sem filtro do cliente), e `OperacoesV3Shell.tsx:318` (`key={activeScreen-selectedOsId}` destrói filtros da Fila e rascunhos ao trocar de aba).
- **Máquina de status rígida demais (`status-machine.ts:88-99`):** Fluxo estritamente linear para frente — impossível mover `em_execucao → aguardando_peca`, `pronta → em_execucao`, ou registrar `"Devolvida sem reparo"` sem cancelar a OS.

---

## 5. Auditoria do Workspace Operacional (`OSWorkspaceV3`)

O Workspace atual tenta ser "tudo em uma tela" empilhando **18 blocos verticais (`6.403px` em 1920px · `6.911px` em 1366px · `7.369px` em 1280px)** entre duas colunas laterais fixas (`272px` + `288px`) que ficam **vazias em branco por ~5.700px** quando o operador rola (`09b`, `09c`).

### Principais Problemas Comprovados
1. **Cabeçalho sticky obeso e quebrado:** `OSHeaderV3` tem `203px` em 1920px, `317px` em 1366px e **`387px` em 1280px**, com `Equipamento` e `Marca / modelo` idênticos lado a lado, `Total da OS` repetido ao lado do badge de pagamento, botão morto `Anexos` (`anexosDomTargetExists: false`) e 6 colunas colidindo (`EQUIPAMENTOMARCA`).
2. **CommandBar sticky posicionada errada:** `OSCommandBarV3.tsx:82` declara `sticky bottom-0`, mas está na **3ª posição do topo do DOM** (`OSWorkspaceV3.tsx:231`), saindo pela borda superior ao rolar e nunca grudando no rodapé.
3. **Coluna esquerda (`OSClienteColV3`) 100% redundante e dessincronizada:** Repete tudo que já está no Header e em `Identificação / Atendimento`, e ainda lê da lista `ordens[]` em cache em vez do `ordem` fresco do `useOrdemV3`.
4. **Coluna direita (`OSContextRailV3`) subaproveitada e duplicada:** Duplica a timeline já exibida em `OSHistoricoV3`, exibe `Comunicação (Em construção)`, lê `os.anexos` legado (sempre 0 mesmo quando há fotos em `ProvaEntradaV3`!), exibe `Observações` somente leitura (sem botão de adicionar, apesar de `adicionarObservacaoInternaV3` existir no backend!) e tem link sem filtro para `Histórico do cliente`.
5. **Divulgação progressiva ausente:** Na recepção, o operador vê blocos vazios de Execução, Entrega, Garantia e Pós-venda (incluindo o form de `"Abrir Retorno"` numa OS ainda em Diagnóstico!).

> **Distribuição ideal proposta** (detalhada em `PROPOSTA_VISUAL_OPERACOES_V3_PREMIUM.md`): Cabeçalho compacto de 2 linhas (`≤84px`), barra contextual de abas operacionais (`Resumo & Entrada` · `Diagnóstico & Orçamento` · `Execução & QC` · `Financeiro & Entrega` · `Histórico & Docs`), painel lateral direito único e colapsável (somente em `≥1440px`, com resumo do Cliente/Aparelho + Próxima Ação + Notas rápidas + Timeline), e barra de ação fixa real no rodapé. **Reduz o scroll de `6.403px` para `~950px` por aba sem remover nenhuma funcionalidade.**

---

## 6. Responsividade e Acessibilidade (Medições Reais em 5 Viewports)

| Viewport | `docScrollWidth` | Largura útil `<main>` (Workspace) | Largura útil `<main>` (Dashboard/Fila) | TopTabs ocultas (`hiddenTabsPx`) | Altura Sticky/Chrome no Workspace | Problemas Comprovados nas Capturas |
|---|---:|---:|---:|---:|---:|---|
| **1920 × 1080** | 1920 (sem overflow-x) | `1004px` (52,3%) | `1564px` | `230px` (`Clientes`/`BI`/`Config` cortadas) | `163px` topo + `203px` Header + `129px` Bar = `495px` | 5× equipamento na mesma tela (`09`); Kanban trunca código OS p/ 1 letra (`02`); Orçamentos corta 5ª col (`11`); `Imprimir` sem fundo (`21`) |
| **1366 × 768** *(balcão principal)* | 1366 (sem overflow-x) | **`450px` (32,9%!)** | `1010px` | **`784px` (8 abas ocultas!)** | `156px` + `317px` + `129px` = **`602px` de `768px`!** | **CRÍTICO (`26`):** `EQUIPAMENTOMARCA` colidem; campos viram `App...`/`354...`; `Nova OS` modal corta passo 8 (`27`); apenas `166px` livres abaixo da barra de ações |
| **1280 × 720** *(notebook HD)* | 1280 (sem overflow-x) | **`364px` (28,4%!)** | `924px` | **`870px` (9+ abas ocultas!)** | `155px` + `387px` + `129px` = **`671px` de `720px`!** | **INOPERÁVEL (`28`):** `+ Nova OS` cortado na borda direita do header; centro mais estreito que celular; `49px` úteis visíveis acima da dobra |
| **768 × 1024** *(tablet)* | 768 (sem overflow-x) | `718px` | `718px` | `1138px` | `161px` + `291px` + `129px` = `581px` | Laterais somem (bom), mas `OSModeToggleV3` + `Modo foco` continuam no topo sem função; 14+ abas ocultas sem indicador |
| **390 × 844** *(mobile)* | 390 (sem overflow-x) | `356px` | `356px` | `1492px` | `158px` + `440px+` Header | Busca encolhe p/ `"I.."` (`33`); 4 botões de modo/foco inúteis ocupam metade do header; `ServicosV3` tabela força scroll horizontal; hover-only delete de foto inoperável em touch |

### Principais Achados de Acessibilidade
- **Contraste:** `--ops-v3-subtle` (`2.60:1`) e `--ops-v3-faint` (`1.68:1`) reprovam WCAG AA.
- **Teclado:** `<tr onClick>` em `FilaOSV3.tsx:281` inacessível por Tab/Enter; Kanban drag-and-drop sem alternativa por teclado; 5 de 6 modais sem focus trap (`NovaOSEnterpriseModalV3`, `ProductPickerV3`, `ReciboPreviewV3`, `RetornoOrigemV3Modal`, `CorrigirDatasV3`); botões backdrop sem `tabIndex={-1}`.
- **Semântica/ARIA:** `ProductPickerV3` e `ReciboPreviewV3` sem `role="dialog"` / `aria-modal`; `AtendimentoRapidoV3` e `HistoricoClientesV3` inputs sem `aria-label`; pills de forma/prioridade/checklist sem `aria-pressed`; `<label>` aninhado inválido em `NovaOSEnterpriseModalV3.tsx:883-888`; erro de PDV sem `role="alert"`.

---

## 7. Performance e Arquitetura Frontend (Comprovado vs Hipóteses)

### 7.1 Problemas COMPROVADOS (Evidência Direta em Logs, Telemetria e Código)
1. **Tempestade de 9+ requests legados V2 ao abrir `/dashboard/operacoes-v3`** (`DashboardClientLayout.tsx:63` → `AppOpsProviders`): comprovado nos logs do servidor (`task-161.log:55-80, 175-192`) — dispara `GET /api/ops/inventory` (2×), `GET /api/ops/ordens` (2×, além de `listOrdens`), `GET /api/ops/caixa/sessoes`, `POST /api/ops/sync-ledger`, `GET /api/ops/vendas-list`, `GET /api/ops/credito-cliente` e `GET /api/user/credits` (4×).
2. **Remontagem destrutiva da árvore ao resolver `storeId`** (`app-ops-providers.tsx:16`): `<OperationsProvider key={opsStorageKey}>` desmonta e remonta todo o `OperacoesV3Shell` após `/api/stores`, perdendo cliques iniciais.
3. **Bug de flash de zeros na carga inicial (`use-ordens-v3.ts:34-38`):** Quando `storeId` inicia `null`, `setPrimeiraCarga(false)` roda imediatamente; quando `storeId` resolve, `primeiraCarga && loading` é `false` — todas as 19 telas exibem `0` / estado vazio durante todo o tempo de resposta de `listOrdens` (comprovado em `01-dashboard-1920.png` inicial).
4. **Tempestade de 4× Server Actions por salvamento no Workspace** (`OSWorkspaceV3.tsx:141-147` + `ChecklistEntradaV3:67`, `DiagnosticoTecnicoV3:58`, `GarantiaOSV3:18`): `useWorkspaceV3` chama `onSuccess() → refresh()` e o componente filho chama `onChanged() → refresh()` novamente → **2× `getOrdem` + 2× `listOrdens(take: 500)`** a cada clique de salvar, descartando o `OrdemServico` atualizado que a própria Server Action já retornou!
5. **5 Server Actions ao abrir 1 OS** (comprovado na telemetria: `serverActionsToOpenOS: 5`), além de `getOrdem` executar escrita DB (`expirarGarantiasVencidas`, `app/actions/ordens.ts:151`) em toda abertura.
6. **Duplo fetch idêntico ao abrir `ProductPickerV3`** (`ProductPickerV3.tsx:42-55`): chama `listProdutos(take: 1000)` no mount do `open=true` e novamente 300ms depois pelo debounce de `q`.
7. **Modais pesados sempre montados:** `NovaOSEnterpriseModalV3` (1.247 linhas, 27 `useState`, 4 `useEffect`) permanece montado com `open=false` em `OperacoesV3Shell.tsx:389` (inclusive causando **crash TypeError** em `STEPS[7].id` ao trocar modo `os → orcamento`!). `PrintPreviewV3` recalcula versões de garantia/documento em todo render do Workspace mesmo fechado (`PrintPreviewV3.tsx:73-76`).
8. **Renders O(N) em eventos quentes:** `FilaOSV3.tsx:184` executa 9× `ordens.filter(...)` sem `useMemo` a cada evento `onDragOver` (dezenas de vezes/segundo); `PosVendaV3.tsx:96` varre todas as OS da loja a cada tecla digitada nos inputs; `OSWorkspaceV3` troca de OS com `ordem` stale da OS anterior visível durante o fetch (`use-ordem-v3.ts:39-42`).
9. **Ausência total de skeletons** em 19/19 telas e **ausência total de tratamento visual de `error`** (`ErrorBlockV3` morto).

### 7.2 Hipóteses que Exigem Medição em Carga Real (Benchmarks Recomendados)
- **Explosão de payload em `listOrdens(take: 500)` com fotos base64:** `prova-entrada-actions.ts` e `entrega-actions.ts` gravam até `8 + 8` fotos de até `400 KB` + 2 assinaturas (`200 KB`) em base64 inline no `ordem_servico.payload` JSONB. Em uma loja com 200+ OS contendo 4 fotos cada, a projeção é de **>150–300 MB por resposta** de `listOrdens`, potencialmente estourando o limite de payload da Vercel/Next.js Server Actions (`4.5 MB` serverless / `1 MB` default). *Precisa medição real com massa de 200+ OS com fotos em staging.*
- **Contenção de pool PgBouncer (`connection_limit=1`):** As chamadas ao cliente `prisma` global dentro de `$transaction` em `os-estoque.ts:201` e `pdv-servico-actions.ts:975` são risco comprovado em código, mas a frequência real de deadlock depende da concorrência e configuração do pooler em produção.
- **Tempo de re-hidratação e tamanho do bundle JS da V3:** `OperacoesV3Shell.tsx:23-41` importa estaticamente todas as 19 telas + modais + print docs de uma só vez (sem `next/dynamic` / `React.lazy`). *Medir tamanho exato do chunk em `npm run build`.*

---

## 8. Avaliação como Produto SaaS Comercial

| Pergunta | Resposta Direta e Fundamentada |
|---|---|
| **O usuário entende o módulo rapidamente?** | **Não.** 19 abas horizontais (6 vazias), 3 menus simultâneos e 28 métricas no Dashboard causam sobrecarga imediata no primeiro acesso. |
| **O sistema transmite confiança?** | **Parcialmente.** Os fluxos financeiros (PDV Serviço, recibo, split, idempotência) transmitem rigor, mas ver `ATRASADAS: 0` e `ATRASADAS: 2` na mesma tela, `"Pagamento a conectar"` em OS quitada, botão `Imprimir` sem fundo e 8 selos `"Em construção"` destrói a confiança percebida. |
| **É visualmente profissional?** | **Ainda não.** O choque branco/índigo dentro de um ERP escuro/verde, colisões de texto em 1366×768 e botões verdes + roxos misturados denunciam construção por camadas sem design system unificado. |
| **É fácil aprender a utilizar?** | **Difícil para iniciantes.** Excesso de abas, 2 caminhos divergentes para entrega/retorno, 5 botões Salvar separados na entrada e termos internos ("máquina única da V3", "a conectar") expostos ao usuário final. |
| **Existe excesso de informações?** | **Sim, severo.** Dashboard (28 indicadores com duplicações) e Workspace (6.403px, 18 blocos, equipamento repetido 5×). |
| **As ações mais importantes estão em destaque?** | **Competem entre si.** Três botões `Nova OS`, três botões `Iniciar serviço`, quatro caminhos para entrega e duas barras `⌘K`. |
| **O fluxo acompanha a rotina real da assistência?** | **Em grande parte sim (recepção → orçamento → execução → caixa → entrega → garantia → retorno)**, mas falha em 4 pontos reais do dia a dia: falta QC editável, falta recuo de status (`em_execucao → aguardando_peca`), falta WhatsApp automático ao cliente e falta "devolvida sem reparo". |
| **O operador consegue trabalhar rapidamente?** | **No balcão 1366×768, não.** Layout esmagado, 11–18 cliques na abertura, 5 saves na entrada e 2 trocas de tela para receber. |
| **O gestor consegue acompanhar a operação?** | **Parcialmente.** Falta BI/Relatórios real, faltam filtros avançados na Fila, faltam métricas confiáveis (drift entre telas) e falta visão real de Recebido Hoje / Saldo em Aberto no Dashboard. |
| **O técnico possui informações suficientes?** | **Quase tudo está lá**, mas enterrado em 6.400px de scroll, sem filtro de bancada por técnico, sem poder preencher o checklist técnico pós-reparo e sem poder voltar OS para `aguardando_peca`. |
| **Existem funcionalidades importantes ausentes?** | **Sim:** Notificações WhatsApp reais, Portal público do cliente, Peças & Pedidos (reserva/compra), Controle de Qualidade editável, Catálogo persistente de serviços/preços, Configurações persistidas do módulo, Relatórios operacionais e NFS-e. |
| **Preparado para diferentes empresas?** | **Não.** Embora não haja string `"RafaCell"` hardcoded na V3 (excelente!), há forte acoplamento a loja de celulares (catálogo de serviços/preços fixos em BRL, checklist Face ID/Touch, componentes físicos de smartphone, operadoras Vivo/Claro/TIM/Oi, textos jurídicos de garantia fixos e fuso `America/Sao_Paulo` fixo). |
| **Dependências específicas da RafaCell que devem ser configuráveis?** | Nenhuma menção literal à marca RafaCell na V3 (apenas fallback de `seed-admin.ts` fora da V3), mas **todas as premissas de operação de celular** (tabela de serviços rápidos, checklists, tipos de equipamento, prazos/termos de garantia, SLA padrão de 2 dias, validade de 7 dias, fuso horário) precisam virar configuração por loja em `StoreSettings`/Configurações V3. |
| **Está preparado para comercialização?** | **NÃO no corte atual.** Exige encerrar Fases A, B, C e itens-chave de D/E do Roadmap (especialmente 3 P0s, remoção/ocultação das 6 abas vazias, correção 1366×768, unificação visual/tema, correção de drift de métricas e WhatsApp real). |

### Oportunidades de Diferenciação SaaS (Alto Valor, Baixa Complexidade Extra)
1. **Cockpit de 1 tela com Divulgação Progressiva por Etapa:** Mostrar automaticamente em foco o bloco da etapa atual (Recepção → Diagnóstico/Orçamento → Execução/QC → Pagamento/Entrega) mantendo os demais a 1 clique em abas.
2. **Prova de Entrada Blindada com Storage Real + Link Público de Aprovação (WhatsApp):** Enviar link de orçamento/acompanhamento 1-clique onde o cliente aprova e vê fotos de entrada — reduz retrabalho jurídico e ligações no balcão em assistências reais.
3. **Recebimento + Entrega + Garantia num único Fluxo de Fechamento de Balcão:** Zero erro de entregar sem receber ou sem assinar garantia.
4. **Perfis de Segmento Pré-configurados na Criação da Loja:** Templates (Assistência Celular, Informática/Notebook, Eletrônica/Games, Oficina Geral) que populam checklists, termos de garantia e serviços rápidos editáveis por tenant.

---

## 9. Matriz de Maturidade (17 Dimensões — 0 a 10)

| # | Dimensão | Nota | Evidências e Problemas Encontrados | Condições Necessárias para Nota 10 |
|---|---|---:|---|---|
| 1 | **Design visual** | **4.8** | Choque light/índigo vs dark/verde global (`operacoes-v3-skin.module.css`); botões verdes e roxos juntos (`05`, `09c`, `19`); modal preto sobre tela branca (`23`); botão `Imprimir` invisível (`21`); dois estilos de card no Workspace. | Tokens 100% semânticos alinhados aos temas Light/Dark do OmniGestão; 1 biblioteca de componentes; contraste AA/AAA; portais com tema herdado. |
| 2 | **Hierarquia visual** | **4.5** | Dashboard com 28 métricas repetidas (`01`); Workspace de 6.403px (`09`); sticky header 203–387px; 5× equipamento na mesma viewport; 8 selos "Em construção" em Configurações (`17`). | Dashboard com 4–6 KPIs executivos + fila priorizada real; Workspace em abas com header ≤84px; 1 fonte visual por dado. |
| 3 | **Consistência** | **4.2** | `ATRASADAS` 0 vs 2 no mesmo Dashboard (`01`); `SLA` 0 vs `Bancada` 2 (`06` vs `07`); `OSCardV3` "Pagamento a conectar" vs `Lista` "Quitado" (`02` vs `03`); `ServicosExecutadosV3` ignora desconto; `navigation.ts` marca 3 telas reais como `placeholder`. | Deletar `os-derive.ts` legado e unificar 100% sobre `lib/operacoes-v3/*`; alinhar `navigation.ts`/`screen-copy.ts`; padronizar todos os cards/modais/botões. |
| 4 | **Organização** | **5.0** | `lib/operacoes-v3/` bem estruturado, `BancadaV3` e `PdvServicoV3` claros; mas 19 abas planas misturando 6 placeholders vazios com operação diária e 18 blocos empilhados no Workspace. | Reduzir navegação principal a 6–7 áreas reais agrupadas; ocultar placeholders atrás de feature flag; agrupar Workspace em 5 abas lógicas. |
| 5 | **Limpeza visual** | **4.0** | Tripla duplicação de cliente/aparelho, dupla Entrega/Garantia/Timeline, 5.700px de sidebars em branco ao rolar (`09b`, `09c`), 3 empty states juntos no SLA (`07`), 2 componentes mortos (`AnexosV3`, `SenhaAcessoriosV3`). | Zero duplicidade prejudicial; zero abas/cards vazios em produção; remoção de código morto e de copy interna ("máquina única da V3", "a conectar"). |
| 6 | **Usabilidade** | **5.2** | Fluxo básico operável; mas `window.prompt`/`window.alert` no cancelamento, botão `Anexos` morto, `⌘K` hijacked, 5 links sem filtro, `<select>` nativo no PDV, truncamento em 5 OS no Histórico de Clientes, e 2 caminhos divergentes de retorno/entrega. | Modais próprios acessíveis, busca/autocomplete de OS, `⌘K` operacional na V3, links com pré-filtro, histórico expansível e fluxos únicos sem ambiguidade. |
| 7 | **Produtividade operacional** | **5.4** | Ações rápidas reais na Bancada e PDV Serviço sólido; mas 11–18 cliques na abertura, 5 saves separados na entrada com perda de dados entre seções, máquina linear sem recuo e QC bloqueado. | Abertura expressa (≤5 cliques), 1 save/autosave na entrada, atalhos de teclado reais, transições flexíveis (`em_execucao ↔ aguardando_peca`), QC editável e recebimento em drawer. |
| 8 | **Fluidez** | **4.8** | Flash de zeros na carga (`use-ordens-v3.ts:38`), remount destrutivo (`app-ops-providers.tsx:16`), perda de filtros ao trocar aba (`OperacoesV3Shell.tsx:318`), reset de rascunho por `atualizadoEm` e 4× refetch por save. | Preservar estado/filtros + URL sync, optimistic/in-place state update usando retorno da action, skeletons fluidos e zero flash de zeros. |
| 9 | **Navegação** | **4.3** | 3 camadas simultâneas (Sidebar + 19 TopTabs + MiniRail), corte de 230–1492px sem indicador, `NAV_GROUPS` morto, zero URL sync (`?tab=&os=`), links sem contexto. | Eliminar MiniRail redundante e TopBar duplicada; navegação limpa de 1 nível (6–7 itens); deep-link em URL com histórico do navegador (`Back`/`Forward`). |
| 10 | **Responsividade** | **3.8** | **Falha crítica em `1366×768` (`450px` úteis) e `1280×720` (`364px` úteis, colisão `EQUIPAMENTOMARCA`, `+ Nova OS` cortado)**; 5ª col de Orçamentos cortada em 1920px; 4 botões inúteis no header mobile (`33`). | Incluir `/dashboard/operacoes-v3` em `isFixedScreen`; container queries (`@container`); colapsar side rail abaixo de `1440px`; Kanban scroll horizontal real; mobile 100% adaptado. |
| 11 | **Acessibilidade** | **4.0** | Contraste 2.60:1 / 1.68:1; `<tr onClick>` sem teclado; Kanban drag-only; 5 modais sem focus trap; ARIA ausente em dialogs/inputs/toggles; delete de foto hover-only; `Imprimir` invisível. | WCAG 2.1 AA completo (contraste ≥4.5:1), 100% operável por teclado (inclusive Kanban e tabela), Radix Dialog em todos os modais com focus trap e ARIA completo. |
| 12 | **Performance** | **4.4** | 9+ requests legados V2 via `AppOpsProviders`, 4× Server Actions por save, `listOrdens(take:500)` com fotos base64 + senhas, `getOrdem` fazendo write, 9× filter/dragOver, modais sempre montados. | Desacoplar de `AppOpsProviders`, DTO leve paginado na listagem, storage externo (R2/S3) para fotos/assinaturas, 0 refetch redundante, lazy loading de telas/modais. |
| 13 | **Completude funcional** | **6.3** | Núcleo de OS, Orçamento, PDV Serviço, Caixa, CR, Estoque (entrega/cancelamento), Garantia e Retorno são reais; faltam 6 telas placeholder, WhatsApp automático, QC editável, catálogo persistente e `GarantiaOrdemServico` sync. | Conectar QC, WhatsApp event subscribers, reserva/pedidos de peças, catálogo persistente de serviços, configurações por loja, portal do cliente e relatórios reais. |
| 14 | **Confiabilidade** | **5.8** | Excelente engenharia transacional em PDV/Retorno/Entrega; comprometida por 3 P0s (Atendimento Rápido saga/status, RBAC `tecnico`, Cliente antes de RBAC), PgBouncer deadlock hazard, crash `STEPS[7]`, crash `nao_definida`, e `throw new Error` em produção. | Corrigir 100% dos P0/P1, retornar resultados tipados `{ ok, error }` em todas as Server Actions, Zod em 100% dos inputs e testes E2E contínuos na V3. |
| 15 | **Integrações** | **6.0** | Integrações reais com Financeiro/CR, Caixa, Estoque e Cadastros; mas 0 assinantes no Event Bus (WhatsApp morto), 0 object storage, 0 NFS-e, tabela `GarantiaOrdemServico` ignorada e acoplamento a `operacoes-v4-preview`. | Event Bus ligado ao WhatsApp HUB, R2 para mídia, sync com `GarantiaOrdemServico`, emissão NFS-e integrada e remoção de imports cruzados da V4. |
| 16 | **Manutenibilidade** | **5.5** | `lib/operacoes-v3/` limpo e testado; prejudicado por monolitos (`NovaOSEnterpriseModalV3` 1247L, `PdvServicoV3` 856L), `!important` CSS hacks, `os-derive.ts` duplicado e arquivos órfãos. | Quebrar monolitos em subcomponentes coesos, remover `os-derive.ts`/órfãos/CSS `!important`, padronizar hooks com guarda de geração e eliminar acoplamento V4. |
| 17 | **Prontidão comercial** | **4.9** | Zero hardcode literal de `RafaCell` na V3; mas 3 P0s, quebra em `1366×768`, 6 abas vazias, choque de tema, zero WhatsApp automático e regras fixas de loja de celular impedem venda SaaS imediata. | Fases A→F concluídas + onboarding multi-segmento configurável + homologação E2E em 1366×768/1920×1080/mobile com zero placeholders expostos. |

- **Média Geral de Maturidade (`OVERALL_MATURITY_SCORE`):** **`4.9 / 10`** *(Visual: 4.5 · UX: 4.3 · Fluidez Operacional: 5.1 · Completude Funcional: 6.3 · Performance: 4.4 · Prontidão Comercial: 4.9)*

---

## 10. Catálogo Completo de Achados Classificados (P0 · P1 · P2 · P3)

> Critério oficial (`docs/governance/AUDIT_PROTOCOL.md §10`): P0 = risco crítico de segurança, dinheiro, dados, fiscal ou isolamento (P1 financeiro/multi-loja sobe para P0); P1 = falha funcional relevante ou bloqueio operacional; P2 = UX, organização, produtividade ou performance; P3 = refinamento visual e acabamento.

### Achados P0 — Críticos (4 findings)

#### F01 · [P0] · Saga não-atômica em `finalizarAtendimentoRapidoV3` pode cancelar OS paga sem estornar Caixa/Financeiro + dessincroniza coluna `status`
- **Evidência:** `lib/operacoes-v3/atendimento-rapido-actions.ts:115-163, 181-260`
- **Tela / Fluxo:** `AtendimentoRapidoV3` → `Finalizar serviço`
- **Impacto:** Se `receberOSV3` (linha 131) commitar e `concluirAtendimentoRapidoV3` (linha 139) falhar, o `catch` (linhas 156-163) cancela a OS em JSONB **sem estornar `CaixaOperacao`, `MovimentacaoFinanceira` nem `ContaReceberTitulo`** — gerando dinheiro "fantasma" no caixa para OS cancelada. Além disso, `mutarAtendimentoRapidoV3` nunca grava `colunas: { status: "Entregue" }` e pula `registrarEntregaV3` (sem `entregaV3`, sem termo de garantia, sem evento `os_entregue`).
- **Recomendação:** Unificar conclusão via `registrarEntregaV3` (ou transação atômica com compensação financeira real via `estornarRecebimentoOSV3`) e sempre atualizar `ordem_servico.status`.
- **Complexidade:** Média · **Dependências:** `entrega-actions.ts`, `pdv-servico-actions.ts` · **Risco:** Alto (envolve caixa/financeiro — Claude Code).

#### F02 · [P0] · Escalação de privilégio RBAC: perfil `tecnico` pode receber dinheiro, estornar Caixa/CR e autorizar venda a prazo; perfil `caixa` é bloqueado
- **Evidência:** `lib/operacoes-v3/pdv-servico-actions.ts:474, 756, 940`; `lib/operacoes-v3/entrega-actions.ts:142, 221-229`; `lib/auth/enterprise-permissions.ts:140-201`
- **Tela / Fluxo:** `PdvServicoV3` (Receber, Estornar, Lançar a Prazo) e `PosVendaV3` (Entrega sem cobrança)
- **Impacto:** `tecnico` tem `pdv: false`, `financeiro: false`, `operacoes.gerarCobranca: false`, mas consegue movimentar dinheiro real, **estornar recebimentos já baixados** e liberar crédito a prazo porque as actions checam apenas `p.operacoes.editarOs`. Inversamente, o operador de `caixa` não consegue cobrar OS.
- **Recomendação:** Exigir `p.operacoes.gerarCobranca` (e permissão explícita de estorno/supervisor para `estornarRecebimentoOSV3` e cortesia/sem-cobrança) em todas as actions financeiras da V3; revisar matriz para perfil `caixa` poder operar `PdvServicoV3`.
- **Complexidade:** Baixa/Média · **Dependências:** `lib/auth/enterprise-permissions.ts` (área protegida — requer autorização humana) · **Risco:** Alto (dinheiro + permissões — Claude Code).

#### F03 · [P0] · `finalizarAtendimentoRapidoV3` persiste `Cliente` no banco antes de validar permissão `operacoes.criarOs`
- **Evidência:** `lib/operacoes-v3/atendimento-rapido-actions.ts:66, 97-107, 115`
- **Tela / Fluxo:** `AtendimentoRapidoV3` → criação rápida de cliente + serviço
- **Impacto:** Usuário autenticado com acesso de leitura ao módulo `service` mas sem `operacoes.criarOs` consegue gravar novos clientes no Prisma antes de ser bloqueado em `criarOSEnterpriseV3`.
- **Recomendação:** Chamar `requireEnterpriseWith(sid, (p) => p.operacoes.criarOs && p.operacoes.gerarCobranca)` na primeira linha de `finalizarAtendimentoRapidoV3`, antes de `resolverClienteOperacoesV3`.
- **Complexidade:** Baixa · **Dependências:** Nenhuma · **Risco:** Baixo (Claude Code).

#### F04 · [P0] · Campos server-owned de proteção financeira/auditoria ausentes na lista de stripping `CAMPOS_FINANCEIROS_SERVIDOR_V3`
- **Evidência:** `lib/operacoes-v3/os-payload-lock.ts:47`
- **Tela / Fluxo:** Qualquer patch genérico via V2 `updateOSPayload` / `mutarPayloadOSV3`
- **Impacto:** `recebimentoImediatoRecusasV3`, `confirmacaoRecebimentoPendenteV3`, `entregaSemCobrancaV3` e `edicoesCompletasV3` não são removidos de patches externos, abrindo brecha para corrupção/bypass de travas financeiras por escritores legados ou payload manipulado.
- **Recomendação:** Incluir todos os campos server-owned financeiros/de entrega/de auditoria na allow/deny list de `os-payload-lock.ts`.
- **Complexidade:** Baixa · **Dependências:** Nenhuma · **Risco:** Baixo (Claude Code).

---

### Achados P1 — Falhas Funcionais Relevantes e Bloqueios Operacionais (14 findings)

#### F05 · [P1] · Botão primário `Imprimir` invisível/sem estilo em portais (`PrintPreviewV3`, `ReciboPreviewV3`, `ProductPickerV3`) por vazamento de escopo CSS `.skin`
- **Evidência:** `components/operacoes-v3/operacoes-v3-skin.module.css:1-56`; `PrintPreviewV3.tsx:120,152`; `ReciboPreviewV3.tsx:56,66`; telemetria live `printButtonComputedStyle: { bg: "rgba(0,0,0,0)", color: "rgb(255,255,255)", cssVarPrimary: "" }`; `screenshots/21-modal-print-preview-os-1920.png`.
- **Impacto:** Em tema claro, o CTA principal `"Imprimir"` fica branco sobre fundo branco (invisível); em tema escuro, perde totalmente preenchimento e borda.
- **Recomendação:** Migrar botões V3 para tokens globais semânticos (ou aplicar escopo de tema nos wrappers portados).
- **Complexidade:** Baixa · **Risco:** Baixo (Antigravity).

#### F06 · [P1] · Quebra crítica de layout e colisão de texto no Workspace em `1366×768` e `1280×720` (balcão real)
- **Evidência:** `components/dashboard/DashboardClientLayout.tsx:28-44` (`/dashboard/operacoes-v3` ausente de `isFixedScreen`); `OperacoesV3Shell.tsx:309-370`; `OSHeaderV3.tsx:57` (`xl:grid-cols-6`); `screenshots/26-workspace-os-1366x768.png` (`w=450px`, colisão `EQUIPAMENTOMARCA`) e `28-workspace-os-1280x720.png` (`w=364px`, `+ Nova OS` cortado, `671px` de chrome sobre `720px`).
- **Impacto:** Torna o Workspace quase inoperável nos notebooks mais comuns de assistência técnica.
- **Recomendação:** Adicionar `/dashboard/operacoes-v3` em `isFixedScreen`, colapsar rails automaticamente `< 1440px`, substituir `xl:grid-cols-6` por container query/layout compacto de 2 linhas.
- **Complexidade:** Média · **Risco:** Baixo (Antigravity).

#### F07 · [P1] · Contradição real de indicadores na mesma tela e entre abas (`os-derive.ts` legado vs `lib/operacoes-v3/*`)
- **Evidência:** `components/operacoes-v3/lib/os-derive.ts:33-98,157-177`; `DashboardV3.tsx:123-136,208-243`; `OSCardV3.tsx:28,63`; `SlaAtrasosV3.tsx:20`; `OrcamentosV3.tsx:30`; `GarantiasV3.tsx:103`; `screenshots/01-dashboard-1920.png` (`ATRASADAS: 0` vs `2`, `GARANTIAS ATIVAS: 0`), `02-fila-kanban-1920.png` (`Pagamento a conectar` em OS quitadas), `06` vs `07` (`2 atrasadas` vs `Tudo dentro do prazo`).
- **Impacto:** Operador e gestor veem números falsos/contraditórios; OS atrasadas por `previsaoEntrega` somem da tela `SLA & atrasos`; OS quitadas aparecem como `"Pagamento a conectar"` em todo o Kanban e Dashboard.
- **Recomendação:** Aposentar funções duplicadas de `os-derive.ts` e fazer Dashboard, OSCardV3, SLA, Orçamentos e Garantias consumirem exclusivamente `lerPagamentoV3`, `lerSlaV3`, `statusV3FromOS`, `contarOrcamentosPorStatusV3` e `classificarGarantiasV3`.
- **Complexidade:** Média · **Risco:** Baixo (Antigravity + validação Claude Code).

#### F08 · [P1] · Crash em runtime (`TypeError`) no modal `NovaOSEnterpriseModalV3` ao alternar de `Nova OS` (passo 8) para `Orçamento` (7 passos) + crash em `EdicaoCompletaOSDialog`
- **Evidência:** `components/operacoes-v3/components/NovaOSEnterpriseModalV3.tsx:542-544` (`STEPS[7].id` undefined antes do `useEffect` resetar `step`); `EdicaoCompletaOSDialog.tsx:113` (`.find(...)!` crash ao selecionar `"nao_definida"`).
- **Impacto:** Tela branca / crash não tratado durante abertura de orçamento ou edição de garantia.
- **Recomendação:** Desmontar conteúdo do modal quando `open=false` (ou clampar `Math.min(step, STEPS.length - 1)`); remover non-null assertion `!` em `EdicaoCompletaOSDialog`.
- **Complexidade:** Baixa · **Risco:** Baixo (Antigravity).

#### F09 · [P1] · Valor divergente no Workspace em OS com desconto (`ServicosExecutadosV3` ignora `orc.desconto`) + OS cancelada exibida como `"Em aberto"` na Lista
- **Evidência:** `components/operacoes-v3/components/ServicosExecutadosV3.tsx:60-61,97-100`; `screenshots/03-fila-lista-1920.png` (`OS-2026-0010` Cancelada mostrando `Em aberto · R$ 250,00`).
- **Impacto:** Confusão comercial no balcão (dois totais diferentes na mesma OS) e falsa cobrança em OS cancelada na listagem.
- **Recomendação:** Consolidar `ServicosExecutadosV3` dentro de `OrcamentoPanelV3` (ou usar `totais.total` com desconto); em `lerPagamentoV3`/`ListaView`, exibir `"Cancelada"`/`"Sem cobrança"` quando `status === "cancelada"`.
- **Complexidade:** Baixa · **Risco:** Baixo (Antigravity / Claude Code).

#### F10 · [P1] · Controle de Qualidade (`checklistTecnico`) sem editor na UI + Botão `"Anexos"` morto + Zero assinantes de WhatsApp no Event Bus
- **Evidência:** `OSWorkspaceV3.tsx:202,341-358,400` (`anexosDomTargetExists: false`; `salvarChecklistTecnicoV3` existe em `producao-actions.ts:241` sem chamada na V3); `lib/operacoes-v3/event-publisher.ts:42-159` (`subscribeOperacaoEventoV3` tem **0 assinantes** fora de testes unitários); `PrintPreviewV3.tsx:82-84` sem prop `whatsapp` em `OSWorkspaceV3.tsx:434-440`.
- **Impacto:** Técnico não consegue preencher checklist de qualidade; botão no topo da OS não faz nada; cliente nunca recebe aviso automático de orçamento pronto/aparelho pronto.
- **Recomendação:** Ligar `salvarChecklistTecnicoV3` na UI; apontar/remover âncora `#anexos`; passar `whatsapp` ao `PrintPreviewV3` no curto prazo e implementar assinante real do Event Bus → WhatsApp HUB na Fase E.
- **Complexidade:** Baixa (UI) / Alta (WhatsApp worker) · **Risco:** Médio (Antigravity + Claude Code).

#### F11 · [P1] · Risco de deadlock em PgBouncer (`prisma` global dentro de `$transaction`) e baixa de estoque best-effort sem retry na UI + flag `baixaEstoque` ignorada
- **Evidência:** `lib/operacoes/adapters/os-estoque.ts:75,83,92,201`; `lib/operacoes-v3/pdv-servico-actions.ts:975`; `lib/operacoes-v3/entrega-actions.ts:382-387`; `lib/operacoes-v3/estoque-actions.ts:35` (sem UI na V3); `nova-os-actions.ts:215` (`baixaEstoqueV3` ignorada em `os-estoque.ts`).
- **Impacto:** Em pooler `connection_limit=1`, transações podem travar; falhas de estoque na entrega deixam OS entregue sem baixa e sem botão de reprocessamento na V3; peças marcadas sem baixa de estoque são baixadas indevidamente.
- **Recomendação:** Passar `tx` para `buildEstoqueMovimentosFromOS`, mover `verificarPeriodoFechado` para fora da tx em `lancarOSAPrazoV3`, respeitar `baixaEstoqueV3` e expor indicador/botão de reprocessamento de estoque quando houver `estoque_sync_erro`.
- **Complexidade:** Média · **Risco:** Alto (estoque/transação — Claude Code).

#### F12 · [P1] · Vazamento de senhas/PINs de aparelhos em texto plano via `listOrdens(take: 500)` + vetor XSS `data:image/svg+xml` em fotos/assinaturas
- **Evidência:** `app/actions/ordens.ts:115-120` (retorna `payload` completo de 500 OS ao cliente); `lib/operacoes-v3/prova-entrada-model.ts:130,207` (aceita qualquer `data:image/`, inclusive `svg+xml`); `nova-os-actions.ts:346`.
- **Impacto:** Exposição desnecessária de senhas de desbloqueio de centenas de clientes na memória JS ao abrir o Dashboard; risco de stored XSS via SVG em uploads.
- **Recomendação:** Criar projeção/DTO de listagem sem `payload` bruto/credenciais/fotos base64; restringir data URLs estritamente a `data:image/(jpeg|png|webp);base64,`; migrar mídia para Cloudflare R2/S3.
- **Complexidade:** Média/Alta · **Risco:** Médio (Claude Code).

#### F13 · [P1] · Erros de negócio nas Server Actions usam `throw new Error(...)` (Next.js oculta mensagens em produção) + falhas silenciosas no front
- **Evidência:** Maioria de `lib/operacoes-v3/*-actions.ts` lança `new Error(...)`; `ChecklistEntradaV3.tsx:64-69` e `DiagnosticoTecnicoV3.tsx:55-60` não exibem `error`; `ProvaEntradaV3`, `OrcamentoPanelV3` e `PosVendaV3` leem closure stale de `error`; `ErrorBlockV3` nunca usado em 19/19 telas.
- **Impacto:** Em produção, mensagens críticas de validação viram erro genérico de digest Next.js; falhas de salvamento ficam silenciosas; falha de `listOrdens` aparece como "0 OS".
- **Recomendação:** Padronizar retorno discriminado `{ ok: true, data } | { ok: false, error }` nas Server Actions e renderizar `ErrorBlockV3` + toasts de erro reais.
- **Complexidade:** Média · **Risco:** Baixo (Claude Code + Antigravity).

#### F14 · [P1] · Bug `use-ordens-v3.ts:38` faz todas as 19 telas piscarem zeros/vazio + `use-ordem-v3.ts:39-42` mantém OS anterior interativa ao trocar de OS
- **Evidência:** `components/operacoes-v3/hooks/use-ordens-v3.ts:34-38` (`setPrimeiraCarga(false)` quando `!sid`); `use-ordem-v3.ts:39-42` (não limpa `ordem` ao mudar `osId`); `screenshots/01-dashboard-1920.png` (captura pré-carga).
- **Impacto:** Operador vê "0 OS" por segundos em toda carga e pode clicar em ações da OS A achando que já está na OS B.
- **Recomendação:** Manter `primeiraCarga` verdadeiro até a primeira carga bem-sucedida de um `storeId` válido; limpar `ordem` (ou exibir estado de transição travado) quando `osId` mudar.
- **Complexidade:** Baixa · **Risco:** Baixo (Antigravity).

#### F15 · [P1] · Perda silenciosa de dados digitados no Workspace (`os.atualizadoEm` reset trap) + deslocamento de −1 dia em `Vencimento previsto` (UTC-3) + perda de assinatura no resize
- **Evidência:** `ProvaEntradaV3.tsx:120-131`, `ChecklistEntradaV3.tsx:45-50`, `DiagnosticoTecnicoV3.tsx:40-48` (resetam estado local ao mudar `os.atualizadoEm`); `NovaOSEnterpriseModalV3.tsx:997,1240-1247` (bug UTC-3); `SignaturePadV3.tsx:50-55` (resize apaga canvas mantendo `temTraco=true`).
- **Impacto:** Operador perde diagnóstico/checklist preenchido ao salvar outra seção ou subir foto; datas de vencimento gravam 1 dia errado no Brasil; assinatura pode salvar PNG em branco no celular/tablet.
- **Recomendação:** Preservar estado dirty local por bloco (só sincronizar se `!dirty` ou `os.id` mudou); usar helpers civis de `datas-operacionais-model.ts`; preservar bitmap da assinatura no resize.
- **Complexidade:** Média · **Risco:** Baixo (Antigravity).

#### F16 · [P1] · Documentos impressos com defeito jurídico/comercial (termo de entrega na via de entrada, telefone fake `(00) 00000-0000`, peça genérica `"Peça"`, texto placeholder na etiqueta)
- **Evidência:** `OSPrintDocumentV3.tsx:333`; `EtiquetaTecnicaV3.tsx:30`; `ReciboPreviewV3.tsx:73-77` (sem cabeçalho da empresa); `screenshots/21-modal-print-preview-os-1920.png`.
- **Impacto:** Cliente assina declaração de retirada ao deixar o aparelho; documento oficial sai com dados de contato inválidos.
- **Recomendação:** Corrigir copy da via de entrada (recebimento para análise/serviço), mapear `Store.phone`/`StoreSettings`, corrigir fallback `peca.nome || peca.descricao`, remover nota de "fase futura" da etiqueta e adicionar cabeçalho de loja no `ReciboPreviewV3`.
- **Complexidade:** Baixa · **Risco:** Baixo (Antigravity).

#### F17 · [P1] · Desconexão da tabela `GarantiaOrdemServico` + `getOrdem` omitindo `include: { cliente }` + escrita de DB em leitura
- **Evidência:** Zero `garantiaOrdemServico.create` em `lib/operacoes-v3/`; `app/actions/ordens.ts:150-158` (`expirarGarantiasVencidas` roda em toda abertura e omite `cliente: true`).
- **Impacto:** Relatórios/consultas que leem `GarantiaOrdemServico` ficam vazios para OS criadas/entregues na V3; cada clique em OS executa `UPDATE` no banco.
- **Recomendação:** Sincronizar ou formalizar ADR de fonte única de garantia; mover expiração para job agendado ou leitura passiva; incluir `cliente: true` no `getOrdem`.
- **Complexidade:** Média · **Risco:** Médio (Claude Code).

#### F18 · [P1] · Ausência de validação Zod e limites de payload nas Server Actions V3 + `orcamento-rapido-actions.ts` deixa OS órfã para `tecnico`
- **Evidência:** `workspace-actions.ts:88-168`, `orcamento-actions.ts:247-298`, `producao-actions.ts:248-252` (sem limites de tamanho/Zod); `orcamento-rapido-actions.ts:129` (compensação chama `cancelada` que exige `cancelarOs`, negado a `tecnico`).
- **Impacto:** Payloads arbitrários podem inflar JSONB; falhas parciais na criação de orçamento rápido por técnico deixam OS órfãs.
- **Recomendação:** Adicionar schemas Zod com limites claros em todas as actions V3; encapsular criação de orçamento rápido em transação única.
- **Complexidade:** Média · **Risco:** Baixo (Claude Code).

---

### Achados P2 — UX, Organização, Produtividade e Performance (16 findings)

| ID | Severidade | Título | Localização / Evidência | Impacto | Recomendação | Complexidade |
|---|---|---|---|---|---|---|
| **F19** | P2 | **9+ requests legados V2 via `AppOpsProviders` + remount destrutivo** | `DashboardClientLayout.tsx:63`; `app-ops-providers.tsx:16`; `task-161.log:55-80` | Lentidão severa na carga inicial e perda de cliques iniciais | Criar provider leve (Store + Settings + Permissions) sem `OperationsProvider`/`FinanceiroProvider`/`CaixaProvider` para Operações V3 | Média (Claude Code) |
| **F20** | P2 | **Tempestade de 4× Server Actions por save + `listOrdens(500)` sem paginação** | `OSWorkspaceV3.tsx:141-147`; `ChecklistEntradaV3:67`; `DiagnosticoTecnicoV3:58`; `GarantiaOSV3:18`; `ordens.ts:118` | Latência perceptível e alto tráfego de rede em toda edição | Atualizar estado in-place com retorno da action, remover `onChanged()` duplicado e paginar/projetar `listOrdens` | Média (Antigravity + Claude Code) |
| **F21** | P2 | **6 telas `AUSENTE` (placeholders) expostas nas 19 abas primárias + `Config` no MiniRail** | `navigation.ts:52-64`; `OperacoesV3Nav.tsx:20,45`; `17-configuracoes-placeholder-1920.png` | Percepção de sistema inacabado; corta abas reais até em 1920px (`230px` ocultos) | Ocultar placeholders atrás de flag; manter 6–7 abas reais agrupadas; remover `Config` vazia do MiniRail | Baixa (Antigravity) |
| **F22** | P2 | **3 telas reais marcadas como `placeholder` em `navigation.ts` e `screen-copy.ts`** | `navigation.ts:40,46,51` (`atendimento`, `pdv-servico`, `retornos`); `screen-copy.ts:44-70` | Bolinha cinza enganosa nas abas mais importantes da operação | Atualizar `dataLevel` para `"real"`/`"parcial"` e limpar `PLACEHOLDER_COPY` obsoleto | Baixa (Antigravity) |
| **F23** | P2 | **Navegação tripla (Sidebar + 19 TopTabs + MiniRail) + duplo header + duplo `⌘K`** | `OperacoesV3Shell.tsx:242-307`; `OperacoesV3Nav.tsx:33-116`; `01`, `09` | Poluição visual, perda de espaço útil e `Ctrl+K` hijacked pelo AppShell | Remover MiniRail e TopBar redundantes; integrar busca OS real (`/` ou sub-aba do command palette) | Média (Antigravity) |
| **F24** | P2 | **Duplicação massiva no Workspace (18 blocos, 6.403px, 5× equipamento, 2× Entrega/Garantia/Timeline)** | `OSWorkspaceV3.tsx:229-432`; `OSClienteColV3.tsx`; `OSHeaderV3.tsx:59-60`; `PosVendaV3.tsx`; `09`, `09b`, `09c` | Fadiga operacional em uso de 8h/dia; 5.700px de sidebars em branco | Reestruturar Workspace em 5 abas + 1 rail lateral útil (somente `≥1440px`), eliminando seções duplicadas | Alta (Antigravity) |
| **F25** | P2 | **Cards do Kanban truncam código da OS para 1 letra (`"O..."`) + Kanban quebra em 2–3 fileiras** | `OSCardV3.tsx:42-48`; `FilaOSV3.tsx:181`; `02-fila-kanban-1920.png`; `25-fila-kanban-1366x768.png` | Impossível ler o número da OS no Kanban sem abrir o card; pipeline visual quebrado | Remover `StatusBadgeV3` redundante dentro de colunas do Kanban; usar trilho horizontal (`flex overflow-x-auto`) com colunas `272px` | Baixa (Antigravity) |
| **F26** | P2 | **5ª coluna de `Orçamentos` cortada em 1920px + contador errado na `Fila Lista` + zero filtros combinados** | `OrcamentosV3.tsx:58`; `FilaOSV3.tsx:105,120`; `11-orcamentos-1920.png` | Coluna `Expirados` invisível em Full HD; busca operacional limitada | Adaptar grid fluido em Orçamentos; exibir `listadas.length` na aba Lista; adicionar filtros por técnico/SLA/prioridade/pagamento | Baixa (Antigravity) |
| **F27** | P2 | **Choque visual Light/Índigo vs Dark/Verde + 2 cores primárias na mesma tela** | `operacoes-v3-skin.module.css:1-198`; `05`, `09c`, `19`, `23`, `34` | Aparência fragmentada/não-enterprise; quebra tema escuro do ERP | Substituir `.skin` hardcoded por tokens semânticos nativos Light/Dark compatíveis com `data-studio-theme` | Média (Antigravity) |
| **F28** | P2 | **`window.prompt` / `window.alert` para cancelar OS + zero confirmação em estorno/aprovação/entrega/exclusão** | `OSCommandBarV3.tsx:64,68`; `PdvServicoV3.tsx:824`; `ProvaEntradaV3.tsx:212`; `OrcamentoPanelV3.tsx:195` | UX amadora e alto risco de clique acidental em ações irreversíveis | Criar modal acessível de cancelamento e confirmações para estorno/entrega/aprovação/remoção | Baixa (Antigravity) |
| **F29** | P2 | **Navegação sem pré-filtro em 5 pontos + perda de estado ao trocar aba + zero URL sync** | `DashboardV3.tsx:157-200`; `BancadaV3.tsx:145`; `TecnicosV3.tsx:78`; `OSContextRailV3.tsx:121`; `OperacoesV3Shell.tsx:318` | Cliques levam à tela genérica sem o recorte esperado; F5 fecha a OS aberta | Passar filtros no `navigate(screen, { filter })` e sincronizar `tab`/`osId` na querystring | Média (Antigravity) |
| **F30** | P2 | **`HistoricoClientesV3` trunca em 5 OS sem botão "Ver todas" e soma OS canceladas no total** | `HistoricoClientesV3.tsx:83,106-108`; `os-derive.ts:131-144` | Impossível consultar histórico antigo de cliente recorrente; LTV inflado por canceladas | Adicionar botão expandir/paginação e filtrar `status !== "cancelada"` no total | Baixa (Antigravity) |
| **F31** | P2 | **Acessibilidade crítica: `<tr onClick>` sem teclado, Kanban drag-only, 5 modais sem focus trap, contraste AA falho** | `FilaOSV3.tsx:281`; `NovaOSEnterpriseModalV3.tsx:547`; `ProductPickerV3.tsx:75`; `operacoes-v3-skin.module.css:5-6` | Bloqueia operação por teclado, leitores de tela e dificulta leitura em monitores de balcão | Escurecer `--ops-v3-subtle` (`#64748b`, ≥4.6:1), migrar modais para Radix Dialog, adicionar teclado na tabela/Kanban | Média (Antigravity) |
| **F32** | P2 | **Fluxo linear rígido (`status-machine.ts`) + abertura de OS com 11–18 cliques + `<select>` nativo no PDV** | `status-machine.ts:88-99`; `NovaOSEnterpriseModalV3.tsx` (1247L); `PdvServicoV3.tsx:390` | Bloqueia recuo real de bancada (`em_execucao → aguardando_peca`); lento em lojas com 50+ OS | Permitir transições controladas de recuo + "Sem reparo"; criar modo rápido na Nova OS; trocar `<select>` do PDV por Combobox | Média (Claude Code + Antigravity) |
| **F33** | P2 | **Renders O(N) em `dragOver` no Kanban e keystrokes em `PosVendaV3`/`PdvServicoV3` + 2× fetch no `ProductPickerV3`** | `FilaOSV3.tsx:184`; `PosVendaV3.tsx:96`; `ProductPickerV3.tsx:42-55`; `NovaOSEnterpriseModalV3:352` | Travamentos perceptíveis em listas grandes e buscas repetidas | Memoizar agrupamento Kanban (`useMemo`), memoizar `retornosDoClienteV3`, deduplicar efeito do `ProductPickerV3`, buscar clientes sob demanda | Baixa/Média (Antigravity) |
| **F34** | P2 | **Regras de negócio de loja de celular hardcoded bloqueando SaaS multi-segmento** | `atendimento-rapido-model.ts:35-43`; `garantia-catalogo.ts`; `prova-entrada-model.ts:41-50,192`; `recebimento-misto-model.ts:26` | Empresas de informática/eletrônica/oficina não conseguem configurar serviços, checklists, fuso nem garantias | Tornar catálogo rápido, checklists, termos de garantia, SLA e fuso configuráveis por loja em `ConfiguracoesV3` | Alta (Claude Code + Antigravity) |

---

### Achados P3 — Refinamento Visual e Acabamento (8 findings)

| ID | Severidade | Título | Localização / Evidência | Recomendação |
|---|---|---|---|---|
| **F35** | P3 | **Prefixo dobrado `"OS OS-2026-0002"` na coluna do cliente** | `OSClienteColV3.tsx:83` (`09-workspace-os-1920.png`) | Exibir `{os.codigo}` sem prefixo `"OS "` quando já começar com `OS-` |
| **F36** | P3 | **Grade assimétrica de 9 cards no Dashboard (`xl:grid-cols-5` deixa 1 buraco) + rótulo truncado `AGUARDANDO APROVA...`** | `DashboardV3.tsx:204-214` (`01-dashboard-1920.png`) | Consolidar em 4 ou 6 cards executivos simétricos com rótulos enxutos |
| **F37** | P3 | **3 empty states redundantes simultâneos na tela `SLA & atrasos`** | `SlaAtrasosV3.tsx:58,75,80-86` (`07-sla-atrasos-1920.png`) | Renderizar apenas o empty state consolidado quando ambos os grupos estiverem vazios |
| **F38** | P3 | **Ausência de skeletons de carregamento em todas as 19 telas** | `ScreenStateV3.tsx:6-17` | Criar skeletons específicos para Dashboard, Kanban/Lista e Workspace |
| **F39** | P3 | **4 botões de layout desktop (`Recepção/Bancada/Auditoria/Modo foco`) visíveis e inúteis em tablet/mobile e fora do Workspace** | `OperacoesV3Shell.tsx:268-280` (`33-workspace-os-mobile-390.png`) | Ocultar controles de coluna lateral quando `!showCols` ou viewport `< xl` |
| **F40** | P3 | **2 componentes órfãos/mortos e helpers mortos ainda no repositório** | `AnexosV3.tsx` (94L), `SenhaAcessoriosV3.tsx` (177L), `OSWorkspaceV3.tsx:187-191`, `status-flow.ts:22-39` | Remover após validação final na Fase B |
| **F41** | P3 | **Texto técnico interno exposto na UI ao cliente final ("Transições validadas pela máquina única da V3", "sem baixa de estoque nesta fase")** | `OSCommandBarV3.tsx:120`; `PdvServicoV3.tsx:808`; `FilaOSV3.tsx:176` | Substituir por microcopy operacional limpa voltada ao usuário final |
| **F42** | P3 | **Passo 8 `"Resumo"` cortado na barra de passos do modal `Nova OS` + `AtendimentoRapidoV3` sem guarda `NoStoreBlockV3`** | `NovaOSEnterpriseModalV3.tsx:581`; `AtendimentoRapidoV3.tsx:293`; `19`, `27` | Reduzir de 8 passos para 3–4 passos compactos; adicionar guarda `!storeId` em `AtendimentoRapidoV3` |

---

## 11. Limitações Declaradas desta Auditoria

1. **Zero escrita em Production:** Conforme governança, nenhum teste ou query foi executado contra Neon/Production. Toda inspeção real ocorreu sobre `origin/main` (`c84849a`) em banco local PostgreSQL 17 descartável (`127.0.0.1:55439/ops_v3_audit_qa`) com massa fictícia representativa.
2. **Volume de massa na inspeção visual:** O ambiente QA utilizou 10 OS representativas (cobrindo todos os estados). O comportamento de `listOrdens(take: 500)` com 200+ OS contendo fotos base64 foi diagnosticado no código e registrado como hipótese de escala a ser benchmarkada em staging.
3. **Execução de testes unitários / build completo:** Em respeito estrito ao modo read-only e isolamento de tempo, não rodamos `npm run build` sobre a worktree raiz (a worktree raiz está 941 commits atrás de `origin/main`); toda validação dinâmica ocorreu via servidor Next.js 16 real da `origin/main` + Playwright/Chromium.
4. **Impressão física real (driver térmico/A4):** Inspecionamos o DOM e a visualização de impressão (`PrintPreviewV3`, `OSPrintDocumentV3`, `EtiquetaTecnicaV3`, `ReciboPreviewV3`) no navegador, sem envio a impressora física.
