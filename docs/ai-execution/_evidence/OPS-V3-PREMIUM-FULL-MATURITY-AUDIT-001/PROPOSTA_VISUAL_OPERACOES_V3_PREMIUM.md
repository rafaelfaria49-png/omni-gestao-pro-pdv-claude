# PROPOSTA VISUAL PREMIUM — OPERAÇÕES V3 (DOCUMENTAL · READ-ONLY)

- **GOAL:** `OPS-V3-PREMIUM-FULL-MATURITY-AUDIT-001`
- **Princípio de Design:** **SaaS Operacional Enterprise (Linear / Stripe / Shopify Admin-grade)** — zero efeitos decorativos gratuitos, zero animações excessivas, zero dados fictícios para preencher cards, **100% de preservação das funcionalidades reais**.
- **Objetivo operacional:** Tornar a Operações V3 confortável para jornadas de 8 horas/dia em monitores `1366×768` e `1920×1080`, coerente com Light e Dark Mode do OmniGestão Pro, sem duplicidades e com divulgação progressiva.

---

## 1. Fundação Visual: Unificação do Design System (Light + Dark Nativo)

| Dimensão | Interface Atual | Problema Identificado | Proposta Visual |
|---|---|---|---|
| **Tema e Tokens** | `operacoes-v3-skin.module.css` força `#ffffff` + Índigo `#4f46e5` com `!important` sobre Tailwind semântico | Choque severo com tema Dark Obsidian + Verde do OmniGestão (`01`, `34`); botões verdes + roxos juntos (`05`, `19`); modal preto sobre tela branca (`23`); botão `Imprimir` invisível em portais (`21`) | **Eliminar `.skin` hardcoded e `!important`.** Adotar tokens semânticos nativos do OmniGestão (`bg-background`, `bg-card`, `bg-muted`, `border-border`, `text-foreground`, `text-muted-foreground`, `bg-primary`). Criar camada fina de superfície apenas se necessário via CSS variables herdadas em `:root` e `.dark`, garantindo portais (`Dialog.Portal`, `createPortal`) 100% consistentes |
| **Contraste WCAG AA** | `--ops-v3-subtle: #9aa0ab` (2.60:1) e `--ops-v3-faint: #c2c6cd` (1.68:1) | Rótulos apagados, cansaço visual em balcão sob luz fluorescente | Subir contraste mínimo para **≥ 4.6:1** (`#525866` em light / `#9ca3af` em dark para rótulos secundários; `#6b7280` para texto auxiliar) |
| **Tipografia & Densidade** | Mistura `10px`, `10.5px`, `11px`, `11.5px`, `12.5px`, `13px`, `14px`, `16px`, `18px` e 2 estilos de card | Ruído visual e sensação de telas feitas em épocas diferentes | Escala enxuta de 4 níveis (`11px` overline uppercase · `13px` corpo/tabela · `14px` título de seção · `20px` KPI/título página), `tabular-nums` em todos os códigos/valores/datas e **1 único padrão de card** (`rounded-xl border border-border bg-card`) |
| **Semântica de Cor** | Verde para ativo em alguns componentes, Índigo em outros, Laranja para "Em construção" | Conflito de atenção | **1 única cor primária** (do tema ativo da loja) para o CTA principal; **semânticas reservadas**: Verde = quitado/pronto/ok · Âmbar = atenção/aguardando · Vermelho = atraso SLA/destrutivo/erro · Neutro = demais estados |

- **Benefício:** Elimina o aspecto de "sistema colado dentro de outro sistema", resolve o botão `Imprimir` invisível e garante leitura confortável em 8h/dia.
- **Impacto funcional:** Nenhum contrato backend alterado.
- **Risco:** Baixo · **Complexidade:** Média · **Prioridade:** **P1 / Fase C**.

---

## 2. Proposta 1 — Shell e Navegação (De 3 Camadas / 19 Abas → 1 Barra Limpa de 7 Itens)

### Interface Atual vs Problema
- AppShell Header (`56px`) + V3 TopBar (`40px`, com logo repetido e `⌘K` falso) + V3 TopTabs (`44px`, 19 abas cortando `230px–1492px` e exibindo 6 telas vazias!) + AppShell Sidebar (`228px`) + V3 MiniRail (`62px`).
- `/dashboard/operacoes-v3` fora de `isFixedScreen` (`DashboardClientLayout.tsx:28-44`) desperdiça padding lateral e quebra scroll interno.

### Proposta Visual (Wireframe)
```text
+---------------------------------------------------------------------------------------------------+
| [AppShell Header — ÚNICO]  Início > Operações      [Buscar atividades/OS... ⌘K]   [+ Novo]  [AQ] |
+---------------------------------------------------------------------------------------------------+
| [AppShell  |  Operações                                 [🔍 Buscar OS, cliente, IMEI (/)]  [↻] [+ Nova OS ▾] |
|  Sidebar]  |  ─────────────────────────────────────────────────────────────────────────────────── |
|            |  [Visão geral]  [Fila & Kanban]  [Bancada]  [Orçamentos]  [Receber]  [Pós-venda ▾]  [Clientes] |
|  (colapsável|                                                                      ├─ Garantias   |
|   no hover |                                                                       └─ Retornos    |
|   ou botão)|  (0 abas "Em construção" expostas; MiniRail 62px REMOVIDO; 0 corte em 1366×768!)     |
+------------+--------------------------------------------------------------------------------------+
```
*(Split-button `[+ Nova OS ▾]` abre `Nova OS` em 1 clique direto; a seta `▾` oferece `Atendimento Rápido (Balcão)`, `Novo Orçamento` e `Abrir Retorno / Garantia`.)*

- **Benefício:** Recupera **`+102px` horizontais** (fim do MiniRail 62px + padding AppShell) e **`+40px` verticais**; elimina 100% do corte de abas em `1366×768`; esconde 6 abas placeholder vazias; substitui 2 modais de entrada por 1 clique.
- **Impacto funcional:** Mantém 100% das telas reais acessíveis (inclusive `Serviços` sob `Catálogo` ou `Mais` apenas quando tiver CRUD real).
- **Risco:** Baixo · **Complexidade:** Média · **Prioridade:** **P1 / Fase B**.

---

## 3. Proposta 2 — Dashboard Operacional (De 28 Métricas Duplicadas → Painel Executivo Acionável)

### Interface Atual vs Problema
- `DashboardV3.tsx` exibe 6 barras "Precisa de atenção" + 9 KPIs no topo + 4 Orçamentos + 5 Produção + 4 Pós-venda + 2 listas = **28 indicadores**, com `ATRASADAS` aparecendo 4× (e contraditório: `0` vs `2`!), `PRONTAS` 3×, `GARANTIAS ATIVAS` 2× (contraditório), 2 cards `"a conectar"` e links que perdem o filtro.

### Proposta Visual (Wireframe)
```text
+-----------------------------------------------------------------------------------------+
| Operação da Loja · Hoje                                                                 |
|                                                                                         |
| +-----------------+ +-----------------+ +-----------------+ +-----------------+         |
| | EM ANDAMENTO    | | ATRASADAS (SLA) | | PRONTAS RETIRAR | | SALDO A RECEBER |         |
| | 7 OS            | | 2 OS  ▲ crítico | | 1 OS            | | R$ 3.385,00     |         |
| | 1 aberta · 2 dg | | Ver fila →      | | Ir ao caixa →   | | Pipeline real   |         |
| +-----------------+ +-----------------+ +-----------------+ +-----------------+         |
|                                                                                         |
| PRECISA DE ATENÇÃO AGORA (exibe apenas itens com total > 0; clique já abre pré-filtrado)|
| [!] 2 OS com SLA estourado — tratar primeiro                                   [Ver →]  |
| [!] 2 OS sem técnico atribuído                                             [Atribuir →] |
| [·] 1 orçamento aguardando aprovação do cliente                                [Ver →]  |
| [·] 1 OS bloqueada aguardando peça                                             [Ver →]  |
| [·] 1 retorno em garantia aberto                                               [Ver →]  |
|                                                                                         |
| +-----------------------------------------+ +-----------------------------------------+ |
| | PRIORIDADE · SLA ESTOURADO (2)          | | AGUARDANDO APROVAÇÃO (1)                | |
| | OS-2026-0003 · Ana Paula · S23 Ultra    | | OS-2026-0004 · Carlos · MacBook Air M2  | |
| | Urgente · há 2d · Sem técnico  [Abrir]  | | R$ 1.250,00 · Em aberto        [Abrir]  | |
| +-----------------------------------------+ +-----------------------------------------+ |
+-----------------------------------------------------------------------------------------+
```
*(1 única fonte de verdade: `lerSlaV3`, `lerPagamentoV3`, `statusV3FromOS`, `kpisPosVendaV3` — zero contradição!)*

- **Benefício:** Reduz em **~65%** o ruído visual, elimina contradições de números, transforma cada KPI/linha em atalho pré-filtrado e cabe acima da dobra em `1366×768`.
- **Impacto funcional:** Preserva 100% dos indicadores reais; substitui 2 cards `"a conectar"` por soma real de `lerPagamentoV3(os).saldo` (honestamente rotulado como *"Saldo previsto nas OS"*).
- **Risco:** Baixo · **Complexidade:** Baixa · **Prioridade:** **P1 / Fase B**.

---

## 4. Proposta 3 — Fila de OS / Kanban & Lista (Legibilidade Real em `1366×768` e `1920×1080`)

### Interface Atual vs Problema
- Kanban quebra em 2–3 fileiras verticais (`md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5`); cards esmagam o código da OS para `"O..."` (`02-fila-kanban-1920.png`) por repetir `StatusBadgeV3` dentro da própria coluna de status; todos os cards exibem `"Pagamento a conectar"`; aba `Calendário` vazia; tabela sem acesso por teclado e sem filtros combinados.

### Proposta Visual (Wireframe)
```text
+-----------------------------------------------------------------------------------------+
| Fila de OS                                                      [Kanban | Lista]        |
| [🔍 Buscar OS, cliente, aparelho, IMEI...] [Técnico ▾] [SLA ▾] [Pagamento ▾] [Priorid ▾]|
|                                                                             10 OS       |
|                                                                                         |
| <-- trilho horizontal único (overflow-x-auto) · colunas fixas 272px · altura 100% -->   |
| +----------------------+ +----------------------+ +----------------------+ +----------- |
| | Diagnóstico      [2] | | Aguard. Aprovação[1] | | Em Execução      [1] | | Pronta [1] |
| +----------------------+ +----------------------+ +----------------------+ +----------- |
| | OS-2026-0003 [URG]   | | OS-2026-0004         | | OS-2026-0005 [ALTA]  | | OS-2026-07 |
| | Ana Paula Costa      | | Carlos Eduardo       | | Fernanda Rocha       | | Maria S.   |
| | Galaxy S23 Ultra     | | MacBook Air M2       | | Motorola Edge 40     | | Galaxy A54 |
| | ──────────────────── | | ──────────────────── | | ──────────────────── | | ────────── |
| | Sem cobrança · há 2d | | R$ 1.250 · Em aberto | | R$ 295 · Em aberto   | | R$ 450 ·   |
| | Sem técnico    [···] | | Marcos Silva   [···] | | Lucas Técnico  [···] | | Marcos [···|
| +----------------------+ +----------------------+ +----------------------+ +----------- |
+-----------------------------------------------------------------------------------------+
```
*(Sem `StatusBadgeV3` redundante dentro da coluna; `[···]` oferece menu de transição acessível por teclado e mobile; badge financeiro real via `lerPagamentoV3`; aba `Calendário` oculta até existir.)*

- **Benefício:** Código da OS 100% legível, fluxo horizontal de funil real, fim do `"Pagamento a conectar"` em OS quitadas, operável 100% via teclado/mobile.
- **Impacto funcional:** Preserva drag-and-drop validado pela máquina de status + adiciona acessibilidade e filtros combinados.
- **Risco:** Baixo · **Complexidade:** Baixa/Média · **Prioridade:** **P1 / Fase C**.

---

## 5. Proposta 4 — OS Workspace Premium (De `6.403px` / 18 Blocos / `450px` em 1366px → Cockpit Progressivo em Abas)

### Interface Atual vs Problema
- Em `1366×768` (`26-workspace-os-1366x768.png`): 3 painéis laterais esmagam o centro para `450px`; `OSHeaderV3` tem `317px` de altura e colide `EQUIPAMENTOMARCA`; scroll de `6.911px` com 5.700px de sidebars vazias; 5× equipamento, 4× cliente, 2× Entrega, 2× Garantia, 2× Timeline; botão `Anexos` morto; QC read-only.

### Proposta Visual (Wireframe — 1366×768 e 1920×1080)
```text
+---------------------------------------------------------------------------------------------------+
| ← Fila   OS-2026-0002  [● Diagnóstico]  [ALTA]              Total R$ 1.050,00 · Em aberto         |
|          João Pedro Oliveira · (11) 98234-5678  |  Apple iPhone 14 Pro · IMEI 354987654321099     |
|          Técnico: [Marcos Silva ▾]  ·  Prazo: 08/12 (em 1d)    [Imprimir ▾] [Editar] [⋯ Mais ▾]  |
+---------------------------------------------------------------------------------------------------+
|  (✓ Entrada) ── (● Diagnóstico) ── (○ Orçamento) ── (○ Execução) ── (○ Pronta) ── (○ Entregue)    |
+---------------------------------------------------------------------------------------------------+
|  [Resumo & Entrada]  [Diagnóstico & Orçamento ●]  [Execução & QC]  [Financeiro & Entrega]  [Hist.]|
+-------------------------------------------------------------------+-------------------------------+
|  ÁREA OPERACIONAL DA ABA ATIVA (100% largura em 1366px!           | PAINEL LATERAL ÚNICO (≥1440px |
|  ~950px de altura sem rolagem infinita)                           | colapsável; drawer em 1366px) |
|                                                                   |                               |
|  • Na aba "Resumo & Entrada":                                     |  PRÓXIMA AÇÃO RECOMENDADA     |
|    Dados completos cliente/aparelho + Prova de entrada            |  [→ Enviar p/ Aprovação]      |
|    (fotos, avarias, senha, acessórios, assinatura) +              |  ───────────────────────────  |
|    Checklist de entrada + Histórico do aparelho (IMEI).           |  NOTAS INTERNAS (+ Nova nota) |
|    1 botão único [Salvar entrada] (sem wipe entre blocos!).       |  • Marcos: "Precisa até 17h"  |
|                                                                   |  ───────────────────────────  |
|  • Na aba "Diagnóstico & Orçamento":                              |  TIMELINE RECENTE (últ. 5)    |
|    Diagnóstico técnico (4 campos) + Orçamento unificado           |  • Diagnóstico salvo · há 4m  |
|    (peças/serviços/desconto + toggle "Modo cliente",              |  • Em diagnóstico · há 1d     |
|    eliminando ServicosExecutadosV3!) + [Salvar e Enviar WA].      |  • OS aberta · há 1d          |
|                                                                   |  [Ver histórico completo →]   |
|  • Na aba "Execução & QC":                                        |                               |
|    Checklist técnico EDITÁVEL (`salvarChecklistTecnicoV3`) +      |                               |
|    Peças aplicadas / status de estoque + Localização física.      |                               |
|                                                                   |                               |
|  • Na aba "Financeiro & Entrega":                                 |                               |
|    Resumo de cobrança + [Receber pagamento (Drawer)] +            |                               |
|    Garantia unificada (1 bloco) + Fluxo único [Concluir Entrega]  |                               |
|    + Retornos (exibido apenas após entrega!).                     |                               |
+-------------------------------------------------------------------+-------------------------------+
| [Rodapé sticky REAL · 52px]  Status: Diagnóstico  |  [Voltar etapa]  [→ Enviar para aprovação]    |
+---------------------------------------------------------------------------------------------------+
```

- **Benefício:** Em `1366×768`, largura útil do Workspace salta de **`450px` → `~1.080px` (+140%!!)**; altura de scroll cai de **`6.911px` → `~950px` (−86%)**; elimina todas as 12 duplicidades internas do Workspace; destrava QC editável e notas rápidas já existentes no backend.
- **Impacto funcional:** 100% dos dados e mutações preservados; `Corrigir datas` e `Cancelar OS` (modal próprio, sem `window.prompt`) ficam em `[⋯ Mais ▾]`; `[Imprimir ▾]` concentra os 6 documentos (incluindo `Orçamento cliente`).
- **Risco:** Médio (reorganização de layout em `OSWorkspaceV3` + `OperacoesV3Shell`) · **Complexidade:** Média/Alta · **Prioridade:** **P1 / Fase C**.

---

## 6. Proposta 5 — Abertura de OS Expressa + PDV de Serviço Contextual

| Fluxo | Interface Atual | Problema | Proposta Visual | Benefício |
|---|---|---|---|---|
| **Nova OS (`NovaOSEnterpriseModalV3`)** | Modal monolítico de 1.247L com 8 passos (passo 8 cortado), interceptado antes pelo `NovoAtendimentoSeletorV3` | 11–18 cliques no balcão; crash `STEPS[7]`; bug UTC-3; carrega 100% dos clientes na abertura | **Split-button `+ Nova OS ▾`** + Modal de **3 etapas claras**: `1. Cliente & Aparelho` · `2. Defeito & Recepção` · `3. Itens, Garantia & Confirmar` (com toggle opcional "Preencher orçamento agora"). Busca de cliente debounced server-side. | Reduz abertura no balcão para **5–7 cliques** e acaba com corte de passos em `1366×768` |
| **PDV de Serviço (`PdvServicoV3`)** | Tela dedicada de 856L com `<select>` nativo de OS, resumo repetido 3× e sem confirmação de estorno | Difícil achar OS entre 50+ ordens; exige sair do Workspace para receber; 2 formas `"a conectar"` poluem visual | Manter tela `Receber` para caixa central (trocando `<select>` por **Combobox com busca por nº/cliente/IMEI**, 1 resumo financeiro à direita e modal de confirmação no estorno) + oferecer o **mesmo componente em Drawer** ao clicar `Receber` no Workspace. Ocultar formas `"a conectar"` atrás de tooltip discreto ou flag. | **0 trocas de tela** no fechamento rápido + caixa central escalável |

- **Risco:** Baixo/Médio · **Complexidade:** Média · **Prioridade:** **P2 / Fase D**.
