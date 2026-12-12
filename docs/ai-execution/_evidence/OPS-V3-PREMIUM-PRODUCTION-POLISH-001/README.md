# OPS-V3-PREMIUM-PRODUCTION-POLISH-001 — polimento pós-publicação da Operações V3 Premium

- **Base:** `origin/main` `70f2f11` (Premium publicada, PR #448).
- **Referência visual aprovada:** protótipo Antigravity **005** (definitivo, 09/12) —
  `.worktrees/ops-v3-founder-homologation-005/design/operacoes-v3-b2-prototype/` (somente leitura;
  `styles/tokens.css`, `styles/app.css`, `index.html`) + `HANDOFF_DEFINITIVO_C1_C5_005.md`.
  Protótipos 001–004 não foram usados como referência.
- **Sem escrita em produção, sem migration, sem flag alterada, sem schema.**

## 1. Garantia da Nova OS — causa raiz (bug prioritário)

Sintoma (app Windows): modelo "Troca de Tela" aparecia selecionado com **0 dias e termo vazio**;
ao mexer no seletor, o mesmo modelo passava a 90 dias com termo.

Causa raiz (duas falhas do mesmo tipo + uma de restauração):

1. **Seletor geral controlado sem a opção do valor atual.** O rascunho nasce com
   `garantia = { modelo: "sem_garantia", prazoDias: 0 }` (`novaOSDraftVazioV3`), mas o `<select>`
   listava só `GARANTIA_TEMPLATES_V3` (sem `sem_garantia`). Um `<select>` controlado cujo `value`
   não tem `<option>` **exibe a primeira opção** ("Troca de Tela") enquanto o estado continua
   `sem_garantia/0/""`. Só um `onChange` (selecionar outro e voltar) preenchia 90 dias + termo.
   Não é carregamento assíncrono nem efeito: é estado ≠ exibição desde a inicialização.
2. **Modelo por serviço `padrao_90` inexistente no catálogo.** Serviço sem palavra-chave
   (manual ou do catálogo) recebia `garantiaModeloId: "padrao_90"`; o seletor por serviço exibia
   a 1ª opção do catálogo e o servidor (`validarPrazoGarantiaServicoV3`) **recusava a criação da OS**
   ("Modelo de garantia desconhecido"). Serviço do catálogo com 0 dias também divergia do padrão do
   servidor (exigindo motivo/permissão indevidamente).
3. **Restauração de rascunho** marcava qualquer termo não vazio como "editado manualmente"; após
   restaurar, trocar de modelo mudava o prazo mas mantinha o termo do modelo anterior.

Correção (fonte única `lib/operacoes-v3/garantia-padrao-model.ts`):
- `opcoesGarantiaGeralV3` — o seletor sempre contém o valor atual (`Sem garantia` explícito; modelo
  legado fora do catálogo aparece com seu rótulo). Nenhum modelo novo é exposto.
- `escolherGarantiaGeralV3` — troca coerente (prazo/rótulo do modelo; termo do modelo salvo edição
  manual; `sem_garantia` ⇒ 0 dias e termo vazio).
- `padraoGarantiaServicoV3` — mesmo padrão de `prepararGarantiasAberturaV3` (servidor):
  catálogo 0 dias ⇒ `sem_garantia`; senão modelo sugerido ou `personalizado`; prazo do catálogo.
- `normalizarGarantiaItemServicoV3` — rascunhos antigos com `padrao_90` são normalizados ao restaurar.
- `termoGarantiaEditadoManualV3` — termo idêntico ao texto do modelo não conta como edição manual.
- Gate jurídico preservado: **os 19 termos pendentes não foram ativados; nenhum texto novo.**

## 2. Navegação duplicada
`OperacoesV3MiniRail` removido (componente e uso) — sem coluna/espaço reservado. Navegação única =
barra horizontal superior (7 destinos), aba ativa no padrão 005 (texto ink + sublinhado de marca).
Largura útil do conteúdo: `max-w-[1080px]` → `max-w-[1580px]` (`.page-content` do protótipo).
Sidebar global intocada.

## 3. Dashboard
"Precisa de atenção" compacto (linhas menores, 2 colunas a partir de `sm`), ao lado dos indicadores
operacionais e financeiros (grade `1.18fr / 1fr` do protótipo em `xl`). Concordância numérica
("1 OS parada sem responsável", "2 OS paradas…", "1 orçamento parado"). Itens zerados ficam neutros
(cor semântica só quando há o que tratar). Contagens reais, sem dado demonstrativo.

## 4. Paleta / consistência visual
Tokens `--ops-v3-*` alinhados ao 005: ação primária **Obsidian Ink**, acento/foco/seleção
**Precision Cobalt** (antes índigo — o "roxo"), vermelho de marca só na aba ativa, semânticas só
para estados. A primária sólida do tema global (vermelho) não vaza mais para a V3
(`bg-primary`/`border-primary`/`text-primary-foreground` mapeados no skin) — era a origem do
stepper vermelho da Nova OS. Stepper: atual = rebaixado + borda ink; concluída = sucesso; pendente
= neutra. Tema escuro: a V3 forçava superfícies claras em qualquer tema; agora segue os temas escuros
do sistema (`black-edition` padrão, `midnight`, `quantum-violet`, `coffee-gold`, `ruby-black`) com os
valores escuros do 005. Tema global não alterado. Documentos impressos continuam papel branco/preto.

## 5. Nova OS — recepção e conclusão
- "Data de entrada do aparelho" com asterisco duplicado → um só (o campo já adiciona `*`).
- "Recebido por": mostra o usuário autenticado como padrão; em branco, o servidor já grava o
  operador autenticado (`nova-os-actions`), preservando autoria. Contrato inalterado.
- Pendências ("Faltam: …") visíveis em qualquer largura (antes só ≥ lg); "Criar OS" pendente com
  opacidade 0,56 (`.btn-primary-pending`).

## 6. Fluxos não alterados (regressão)
Cliente, catálogo de aparelhos, brindes/estoque, pagamento na abertura (4 fluxos), caixa, PIN,
Edição completa: **sem mudança de código**; cobertos pelas suítes PG e unitárias abaixo.

Rodapé no celular: "Cancelar" oculto < `sm` (X do cabeçalho e Esc já fecham) — antes os botões
estouravam a largura em 375 px.

## 7. Validação (PG local descartável 127.0.0.1:55467; zero escrita em produção)
| Gate | Resultado |
|---|---|
| `npm run typecheck` | EXIT 0 |
| ESLint (`components/operacoes-v3` + arquivos novos) | EXIT 0 |
| Vitest Operações V3 (unit) | 61 arquivos · 970 passed · 15 skipped (inclui `garantia-padrao-model.test.ts`) |
| Suítes PG V3 (banco limpo por suíte) | A1 17 · A2 19 · A3 2 · AR 9 · Caixa 37 · Enum 6 · Estoque 4 · Garantia 2 · REST 3 · C6 42 · Misto 111 · Workspace 3 = **255/255** |
| `npm run build` | EXIT 0 (`MIGRATION_SKIPPED`) |
| Playwright app real (`next start` + NextAuth + PG descartável) | `ops-v3-production-polish-001` **6/6** · release R1–R3 (caixa/recebimento/Central OFF) **3/3** · recebimento misto **1/1** |

Mesma spec rodada no `main` 70f2f11 (worktree temporária, já removida) — **falha** em P1 (mini-rail
presente), P2 (sem a concordância), P3/P4 (stepper `rgb(235, 20, 20)`), P5 (seletor por serviço
exibe "tela" para `padrao_90`). Captura `before/nova-os-garantia-classic-1366x768.png` reproduz o
sintoma do Founder: "Troca de Tela" com **0 dias e termo vazio**.

Specs E2E dependem de seed limpo (R2 fecha caixas e cria OS): rodar cada spec em passada própria.

## 8. Evidência visual
`screenshots/before/` (main) e `screenshots/after/` (esta branch): dashboard, Nova OS etapa 1 e
etapa 5 em 1920×1080, 1536×864, 1366×768, 1280×720, tablet 768×1024 (dashboard) e celular 375×812,
temas claro (`classic`) e escuro (`black`, padrão do sistema).

## 9. Revisão independente (agente separado, diff 70f2f11..HEAD)
- `useSession` no modal lançaria fora de `<SessionProvider>` em testes de componente →
  **corrigido**: o rótulo do operador vem do contexto da V3 (`operadorAtual`, Shell já usa a sessão).
- Rascunho antigo com serviço do catálogo em `padrao_90` normalizava sem os dias do catálogo →
  **corrigido**: reaproveita os dias salvos (> 0, que eram os do catálogo) + teste.
- Mudança de comportamento a confirmar com o Founder: serviço do catálogo com `warrantyDays = 0`
  (padrão do cadastro) entra na OS como **Sem garantia / 0 dias** — é o padrão que o servidor já
  calculava (antes o cliente mostrava 90 dias e a abertura era recusada/exigia motivo).
  Lojas que não preencheram a garantia em Cadastros › Serviços precisam preenchê-la.
- Nit pré-existente: diálogos Radix fora do `.skin` (Edição completa, Central de Correção,
  Editor de garantia) ainda usam a primária global.
- Suítes `.tsx` (`test/ops-datas-retroativas-001`, `test/ops-v3-nova-os-seletor-003`) falham
  **igualmente no main 70f2f11** neste ambiente local (`localStorage.clear` indefinido; resolução
  ESM `next/server` no next-auth) — pré-existente, não relacionado.

## 10. Fora do escopo / pendências documentadas
- Termos jurídicos pendentes (19): não ativados — dependem de aprovação jurídica.
- Fluxos de cliente, catálogo, brindes/estoque, pagamento na abertura, PIN e Edição completa:
  homologados por regressão (sem alteração de código).
- Validação no app Windows (Electron) depende de publicação; o app usa a mesma UI web.
