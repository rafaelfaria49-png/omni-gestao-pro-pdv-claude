# INVENTÁRIO COMPLETO DE TELAS, MODAIS, DOCUMENTOS E ARTEFATOS — OPERAÇÕES V3

- **Base auditada:** `origin/main` @ `c84849a9eed0e47ebcca0ca550db0579866ff4e5`
- **Rota oficial:** `/dashboard/operacoes-v3` (redirect em `/dashboard/operacoes`)
- **Total inspecionado visualmente no navegador:** **19/19 telas + Workspace Picker + 6 modais + 4 documentos de impressão** (36 screenshots em `./screenshots/`)

---

## 1. Inventário das 19 Telas da Operações V3 (`components/operacoes-v3/pages/`)

| # | ScreenId | Nome na UI (TopTab) | Arquivo (Linhas) | `navigation.ts` `dataLevel` | Estado Real | Inspecionada na UI? | Evidência Visual | Principais Observações |
|---:|---|---|---|---:|---|:---:|---|---|
| 1 | `dashboard` | Dashboard (`Visão geral`) | `pages/DashboardV3.tsx` (283L) | `real` | **PARCIAL** | SIM | `01-dashboard-1920.png`, `24-dashboard-1366x768.png`, `29-dashboard-tablet-768.png`, `31-dashboard-mobile-390.png` | 28 métricas com duplicação interna e contradição (`ATRASADAS: 0` vs `2`, `GARANTIAS: 0`), 2 KPIs `a-conectar`, links sem pré-filtro |
| 2 | `fila` | Fila de OS (`Fila`) | `pages/FilaOSV3.tsx` (312L) | `real` | **PARCIAL** | SIM | `02-fila-kanban-1920.png`, `03-fila-lista-1920.png`, `04-fila-calendario-1920.png`, `25-fila-kanban-1366x768.png`, `32-fila-mobile-390.png` | Kanban trunca OS para `"O..."` e quebra em 2–3 linhas; Calendário placeholder; `OSCardV3` diz "Pagamento a conectar"; Lista mostra OS cancelada "Em aberto"; `<tr>` sem teclado |
| 3 | `atendimento` | Atendimento rápido (`Check-in`) | `pages/AtendimentoRapidoV3.tsx` (563L) | `placeholder` *(ERRADO!)* | **IMPLEMENTADO, NÃO HOMOLOGADO** | SIM | `05-atendimento-rapido-1920.png` | Write real (OS+Caixa), porém **P0-01** (saga não-atômica + status Prisma desync), **P0-03** (cria Cliente antes de RBAC), catálogo celular hardcoded, sem guarda `!storeId` |
| 4 | `bancada` | Bancada por técnico (`Bancada`) | `pages/BancadaV3.tsx` (195L) | `real` | **IMPLEMENTADO, NÃO HOMOLOGADO** | SIM | `06-bancada-1920.png` | Melhor layout da V3 (cards limpos com CTA de próxima etapa); porém "Fila de produção" navega sem filtrar e não permite reatribuir técnico inline |
| 5 | `sla` | SLA & atrasos (`SLA`) | `pages/SlaAtrasosV3.tsx` (91L) | `real` | **PARCIAL** | SIM | `07-sla-atrasos-1920.png` | **Quebrado por drift**: usa `os-derive.isAtrasada` e exibe `0 atrasadas / Tudo dentro do prazo` quando `Bancada` tem `2 atrasadas + 3 em risco`; 3 empty states empilhados |
| 6 | `workspace` | OS Workspace (`OS`) | `pages/OSWorkspaceV3.tsx` (490L) | `real` | **PARCIAL** | SIM | `08-workspace-picker-1920.png`, `09/09b/09c-workspace-os-1920.png`, `26-workspace-os-1366x768.png`, `28-workspace-os-1280x720.png`, `30-workspace-os-tablet-768.png`, `33-workspace-os-mobile-390.png` | Coração operacional funcional, mas `6.403px` de scroll, 18 blocos empilhados, 5× equipamento, colisão `EQUIPAMENTOMARCA` em 1366/1280px, botão `Anexos` morto, QC read-only, `window.prompt` |
| 7 | `pdv-servico` | PDV de serviço (`Receber`) | `pages/PdvServicoV3.tsx` (856L) | `placeholder` *(ERRADO!)* | **PARCIAL** | SIM | `10-pdv-servico-1920.png` | Motor financeiro mais maduro do módulo (split, a prazo, estorno, idempotência); **P0-02** RBAC `tecnico`, `<select>` nativo sem busca, 2 formas `a conectar`, estorno sem confirmação |
| 8 | `orcamentos` | Orçamentos (`Orçam.`) | `pages/OrcamentosV3.tsx` (107L) | `real` | **PARCIAL** | SIM | `11-orcamentos-1920.png` | 5ª coluna (`Expirados`) cortada até em 1920px; usa `agruparPorOrcamento` obsoleto (drift vs Dashboard); somente leitura sem ações comerciais |
| 9 | `garantias` | Garantias (`Garantia`) | `pages/GarantiasV3.tsx` (116L) | `real` | **IMPLEMENTADO, NÃO HOMOLOGADO** | SIM | `12-garantias-1920.png` | Leitura real dos 4 segmentos via `pos-venda-model`; definição de `"Ativas"` diverge do Dashboard (exclui vencendo); sem filtros nem ações |
| 10 | `retornos` | Retornos & retrabalho (`Retornos`) | `pages/RetornosV3.tsx` (103L) | `placeholder` *(ERRADO!)* | **IMPLEMENTADO, NÃO HOMOLOGADO** | SIM | `13-retornos-1920.png` | Leitura real de retornos e taxa; falta botão `Abrir retorno` direto na tela, falta código da OS filha e faltam filtros |
| 11 | `portal` | Portal do cliente (`Portal`) | `pages/PortalClienteV3.tsx` (16L) | `placeholder` | **AUSENTE** | SIM | Inspecionada na navegação | 100% `PlaceholderScreenV3` — ocupa espaço na barra principal sem utilidade |
| 12 | `notificacoes` | Notificações (`Avisos`) | `pages/NotificacoesV3.tsx` (16L) | `placeholder` | **AUSENTE** | SIM | Inspecionada na navegação | 100% `PlaceholderScreenV3` — 0 assinantes no Event Bus |
| 13 | `servicos` | Serviços (`Serviços`) | `pages/ServicosV3.tsx` (104L) | `parcial` | **PARCIAL** | SIM | `14-servicos-1920.png` | Tabela read-only agregada das OS existentes; botão `"Novo serviço"` é placeholder; desconectada de `SERVICOS_RAPIDOS_V3`; sem versão mobile |
| 14 | `pecas` | Peças & pedidos (`Peças`) | `pages/PecasPedidosV3.tsx` (16L) | `placeholder` | **AUSENTE** | SIM | Inspecionada na navegação | 100% `PlaceholderScreenV3` — sem reserva nem pedido de peças |
| 15 | `rastreio` | Rastreio físico (`Rastreio`) | `pages/RastreioFisicoV3.tsx` (16L) | `placeholder` | **AUSENTE** | SIM | Inspecionada na navegação | 100% `PlaceholderScreenV3` — nem lê o `localFisico` já gravado na OS |
| 16 | `tecnicos` | Técnicos (`Técnicos`) | `pages/TecnicosV3.tsx` (89L) | `parcial` | **PARCIAL** | SIM | `15-tecnicos-1920.png` | Contagens reais por técnico, mas repete `"Tempo médio: a conectar"` em todos os cards e `"Ver bancada"` não filtra pelo técnico |
| 17 | `historico` | Histórico de clientes (`Clientes`) | `pages/HistoricoClientesV3.tsx` (115L) | `real` | **IMPLEMENTADO, NÃO HOMOLOGADO** | SIM | `16-historico-clientes-1920.png` | Busca e agrupamento reais, mas **trunca em 5 OS sem botão "Ver todas"**, soma OS canceladas no total e input sem `aria-label` |
| 18 | `relatorios` | Relatórios (`BI`) | `pages/RelatoriosV3.tsx` (16L) | `placeholder` | **AUSENTE** | SIM | Inspecionada na navegação | 100% `PlaceholderScreenV3` |
| 19 | `configuracoes` | Configurações (`Config`) | `pages/ConfiguracoesV3.tsx` (65L) | `placeholder` | **AUSENTE** | SIM | `17-configuracoes-placeholder-1920.png` | 7 cards estáticos com 8 badges `"Em construção"`; nada salva; fixada indevidamente no MiniRail |

---

## 2. Inventário de Modais, Overlays e Previews (7 componentes)

| # | Componente | Arquivo (Linhas) | Onde Monta | Montado quando fechado? | Evidência Visual | Defeitos Relevantes |
|---:|---|---|---|:---:|---|---|
| 1 | `NovoAtendimentoSeletorV3` | `components/NovoAtendimentoSeletorV3.tsx` (157L) | `OperacoesV3Shell.tsx:387` | Wrapper fino | `18-modal-seletor-novo-atendimento-1920.png` | Intercepta todo clique em `Nova OS` (1 clique extra obrigatório); não inclui `Atendimento rápido` |
| 2 | `NovaOSEnterpriseModalV3` | `components/NovaOSEnterpriseModalV3.tsx` (1247L) | `OperacoesV3Shell.tsx:389` | **SIM (27 states ativos!)** | `19-modal-nova-os-wizard-1920.png`, `27-modal-nova-os-1366x768.png` | **Crash TypeError** `STEPS[7].id` ao alternar `os → orcamento`; bug UTC-3 em vencimento; passo 8 cortado; verde+roxo juntos; sem focus trap |
| 3 | `RetornoOrigemV3Modal` | `components/RetornoOrigemV3Modal.tsx` (366L) | `OperacoesV3Shell.tsx:397` | Wrapper fino | `20-modal-retorno-origem-1920.png` | Sem Tab focus trap; fluxo diverge do input inline em `PosVendaV3` |
| 4 | `EdicaoCompletaOSDialog` | `components/EdicaoCompletaOSDialog.tsx` (123L) | `OSWorkspaceV3.tsx:230` | Não (condicional) | `23-modal-edicao-completa-1920.png` | Abre **preto** (tema escuro global) sobre fundo branco V3; crash `.find(...)!` em `"nao_definida"`; exige PIN até para typo simples |
| 5 | `CorrigirDatasModalV3` | `components/CorrigirDatasV3.tsx` (481L) | `OSWorkspaceV3.tsx:441` | Wrapper fino | `22-modal-corrigir-datas-1920.png` | Sem focus trap; backdrop sem `tabIndex={-1}` |
| 6 | `ProductPickerV3` | `components/ProductPickerV3.tsx` (145L) | `NovaOSEnterpriseModalV3:1186`, `OrcamentoPanelV3:515` | **SIM (portaled)** | Inspecionado em código | **Duplo fetch** `listProdutos(1000)` ao abrir; sem `role="dialog"`; permite escolher item com `estoque <= 0`; tokens `.skin` quebrados no portal |
| 7 | `PrintPreviewV3` / `ReciboPreviewV3` | `components/print/PrintPreviewV3.tsx` (165L) · `ReciboPreviewV3.tsx` (185L) | `OSWorkspaceV3:434`, `PdvServicoV3:835` | **SIM (computa versões fechado)** | `21-modal-print-preview-os-1920.png` | **Botão primário `Imprimir` invisível** (`bg: rgba(0,0,0,0)`, `color: #fff`); `OSWorkspaceV3` não passa `whatsapp`; `ReciboPreviewV3` sem header de loja e sem `role="dialog"` |

---

## 3. Inventário de Documentos de Impressão (`components/operacoes-v3/components/print/`)

| Documento | Arquivo (Linhas) | Status | Defeitos Identificados |
|---|---:|---|---|
| **OS Cliente & Via Interna** | `OSPrintDocumentV3.tsx` (351L) | Parcial | Texto de entrega (`"Declaro que recebi..."`) na via de **entrada** (`:333`); cabeçalho imprime `(00) 00000-0000 · contato@minhaempresa.com.br`; imprime `IMEI/Série` + `Serial` e `Acessórios` 2×; peça cai em `"Peça"` genérico |
| **Termo de Garantia** | `TermoGarantiaDocV3.tsx` (114L) | Implementado | Hardcode `border-amber-500`; textos jurídicos fixos para celular |
| **Termo de Entrega** | `TermoEntregaDocV3.tsx` (101L) | Implementado | Imprime `IMEI / Série` e `Serial` duplicados (`:58-59`) |
| **Etiqueta Técnica** | `EtiquetaTecnicaV3.tsx` (33L) | Parcial | Imprime `"impressão térmica em fase futura"` dentro do `#og-print-root` (`:30`) |
| **Recibo de Pagamento** | `ReciboPreviewV3.tsx` (185L) | Parcial | Sem cabeçalho/CNPJ/nome da empresa; botão `Imprimir` perde estilo fora de `.skin` |
| **Orçamento Cliente** | Importado de `components/operacoes-v4-preview/parts/OrcamentoClienteDocV4.tsx` | Acoplado à V4 | Não exposto no rodapé do `OSWorkspaceV3` (existe no `PrintPreviewV3` apenas para a V4) |

---

## 4. Componentes Mortos / Órfãos Identificados

| Arquivo | Linhas | Evidência de Desuso | Ação Recomendada |
|---|---:|---|---|
| `components/operacoes-v3/components/AnexosV3.tsx` | 94 | Comentário em `OSWorkspaceV3.tsx:400` confirma remoção (consolidado em `ProvaEntradaV3`), mas arquivo permanece e botão `#anexos` ficou órfão | REMOVER APÓS VALIDAÇÃO |
| `components/operacoes-v3/components/SenhaAcessoriosV3.tsx` | 177 | Comentário em `OSWorkspaceV3.tsx:285` confirma remoção; zero mounts JSX; `useWorkspaceV3.ts:62` ainda exporta handler morto | REMOVER APÓS VALIDAÇÃO |
| `components/operacoes-v3/data/status-flow.ts` (linhas 22–39) | 18 | `STATUS_FLOW` e `statusFlow()` (9 status V2) não são importados em nenhum arquivo | REMOVER APÓS VALIDAÇÃO |
| `components/operacoes-v3/pages/OSWorkspaceV3.tsx` (linhas 187–191) | 5 | Helper local `acao()` declarado e nunca utilizado | REMOVER APÓS VALIDAÇÃO |
| `components/operacoes-v3/data/navigation.ts` (`NAV_GROUPS`, `navItemsByGroup`) | 10 | Exportados e nunca consumidos pela UI (que renderiza 19 abas planas) | REAPROVEITAR na navegação agrupada |

---

## 5. Índice de Evidências Visuais (`./screenshots/` — 36 capturas)

- **Desktop Full HD (`1920×1080`):** `01-dashboard-1920.png`, `02-fila-kanban-1920.png`, `03-fila-lista-1920.png`, `04-fila-calendario-1920.png`, `05-atendimento-rapido-1920.png`, `06-bancada-1920.png`, `07-sla-atrasos-1920.png`, `08-workspace-picker-1920.png`, `09-workspace-os-1920.png`, `09b-workspace-os-middle-1920.png`, `09c-workspace-os-bottom-1920.png`, `10-pdv-servico-1920.png`, `11-orcamentos-1920.png`, `12-garantias-1920.png`, `13-retornos-1920.png`, `14-servicos-1920.png`, `15-tecnicos-1920.png`, `16-historico-clientes-1920.png`, `17-configuracoes-placeholder-1920.png`, `34-dark-mode-clash-1920.png`.
- **Modais e Impressão (`1920×1080`):** `18-modal-seletor-novo-atendimento-1920.png`, `19-modal-nova-os-wizard-1920.png`, `20-modal-retorno-origem-1920.png`, `21-modal-print-preview-os-1920.png`, `22-modal-corrigir-datas-1920.png`, `23-modal-edicao-completa-1920.png`.
- **Notebook Balcão (`1366×768`):** `24-dashboard-1366x768.png`, `25-fila-kanban-1366x768.png`, `26-workspace-os-1366x768.png`, `27-modal-nova-os-1366x768.png`.
- **Notebook HD (`1280×720`):** `28-workspace-os-1280x720.png`.
- **Tablet (`768×1024`):** `29-dashboard-tablet-768.png`, `30-workspace-os-tablet-768.png`.
- **Mobile (`390×844`):** `31-dashboard-mobile-390.png`, `32-fila-mobile-390.png`, `33-workspace-os-mobile-390.png`.
