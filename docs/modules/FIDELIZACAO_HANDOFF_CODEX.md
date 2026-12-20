# HANDOFF → Codex · Omni Loyalty (Fidelização) · C6 → C8 → C9 telas → E2E

> Formato: `docs/governance/WORKFLOW_MULTI_IA.md`. Escritor único por arquivo. Commit antes de passar a vez.
> Especificação: [FIDELIZACAO.md](FIDELIZACAO.md) · Decisão do resgate: [ADR-0027](../decisions/ADR-0027-loyalty-resgate-desconto-tipado.md).

## Contexto

O Clube de fidelização (cashback em lotes, pontos, níveis, campanhas, benefícios por nível) foi
desenhado e aprovado no HUMAN GATE 1. O Claude Code entregou o **C0** (contratos, motor puro, fixtures,
flag fail-closed), o **C1** (schema e migration aditiva), o **C2** (serviços de carteira, ledger,
níveis, regras e campanhas) e a parte isolada do **C3** (fila de acúmulo e reconciliação), com
suítes em PostgreSQL real. O Codex constrói as **telas** sobre os contratos.

## Estado atual

- Branch publicada: `origin/claude/omni-loyalty-c0-contracts` (PR #456, **rascunho, sem merge**), a
  partir de `origin/main` 2f15e48. Base mínima para o C6: commit `aa2e402` (C3). Use sempre o HEAD
  remoto da branch; o SHA exato de cada entrega está no relatório do GOAL e na PR.
- Contratos: `lib/loyalty/contracts/index.ts` (**único import permitido** nas telas).
- Fixtures: `lib/loyalty/fixtures/demo.ts` (`origin: "DEMO"`).
- Dados: **ainda não há rota de API** (`app/api/loyalty/**` é do Claude Code, depois do C4). Os serviços
  de `lib/loyalty/server/**` existem, mas são **só servidor** e **não** são importados por telas.
  Use as fixtures atrás de uma função de leitura sua (ex.: `loadHubDashboard()`), para trocar pela
  API sem mexer nas telas.
- Rota `/dashboard/fidelizacao` **não existe ainda** e fica fechada por `canAccessPage` (só autoridade
  de plataforma). O atalho de menu só aparece com `NEXT_PUBLIC_LOYALTY_HUB_NAV=1`.
- Programa: nenhuma loja tem Clube; nada em produção; migration aplicada só em banco descartável.

## Comando para iniciar o C6 (autocontido)

Na raiz do repositório `omni-gestao`:

```bash
git fetch origin
git worktree add .worktrees/omni-loyalty-c6-hub -b codex/omni-loyalty-c6-hub origin/claude/omni-loyalty-c0-contracts
cd .worktrees/omni-loyalty-c6-hub
npm ci
node node_modules/vitest/vitest.mjs run lib/loyalty/engine lib/loyalty/server/accrual-snapshot.test.ts   # motor e snapshot verdes
```

Prompt para o Codex: *"Leia `docs/modules/FIDELIZACAO_HANDOFF_CODEX.md` e `docs/modules/FIDELIZACAO.md`.
Execute o C6 (HUB 6 áreas + Configurações Essencial/Completo) na branch `codex/omni-loyalty-c6-hub`,
só nos arquivos da seção 'Arquivos críticos (Codex escreve)', com dados das fixtures e faixa 'Dados de
demonstração'. Não altere `lib/loyalty/**`, schema, migrations, auth ou core do PDV. Feche com o
critério de pronto do C6 e commits por caminho explícito."*

## Próxima ação (ordem)

1. **C6 — HUB e Configurações** (pode começar já):
   - HUB, 6 áreas: Visão geral · Membros e CRM (+ perfil) · Campanhas, cupons e indicações ·
     Relatórios · Auditoria e integrações · Estados (vazio, carregando, erro, sem permissão, desligado).
   - Configurações em **Essencial** e **Completo**: Regras (matriz por categoria × nível, níveis,
     pontos, limites) · Bônus, produtos, orçamento, identidade, **Benefícios do nível** · Simulação,
     versões e publicação.
   - **Simulador**: chama `computeQuote` direto (motor puro, roda no cliente) com regras do rascunho.
   - Diff do rascunho: `rulesDiff(vigente, rascunho)` → selo "ALTERADO" na célula.
2. **C8 — painel da OS** (recepção/Nova OS e entrega/Pós-venda) com `OsLoyaltyPanelDTO`. A fila e a
   deduplicação da OS (C3) existem no servidor; o dado real chega com a rota (após o C4). Até lá, fixture.
3. **C9 — telas do portal** (Início Variante B, extrato, indicações, preferências, página pública e
   ativação presencial, cadastro por QR). A **autenticação** do portal é do Claude Code (arquivos separados).
4. **E2E** das telas quando houver rota de API (`app/api/loyalty/**`, após o C4).

## Referência de design (aprovada)

- Canvas: https://claude.ai/artifact/3QBJTH7XHqtMFQGp1RoFzv (privado; versão 24). Cópia recuperável:
  `C:\Users\rafae\OmniArchive\omni-loyalty\goal-003-design-canvas-v24\` (com `MANIFEST.sha256`).
- **Aprovados:** PDV **Variante A** (`PdvClube`), Portal **Variante B** (`PortalInicioB`), HUB 6 áreas,
  Configurações Essencial/Completo. **Não usar:** `PdvClubeB`, `PortalInicio` (Variante A).

| Página | Artboard | Dono da implementação |
|---|---|---|
| HUB | `Main`, `HubMembros`, `HubCampanhas`, `HubRelatorios`, `HubAuditoria`, `HubEstados`, `Sidebar` | **Codex** (Sidebar: Claude Code, já feito) |
| Configurações | `ConfigRegras`, `ConfigBeneficios`, `ConfigVersoes` | **Codex** |
| PDV | `PdvClube` (A), `PdvRecibo` | Claude Code (C7, core protegido) |
| OS | `OsPainel` | **Codex** (C8) |
| Portal | `PortalInicioB`, `PortalTelas`, `PortalAcesso`, `Cadastro` | **Codex** telas · Claude Code auth |
| Sistema | `Inventario` (componentes, tokens, interação) | referência |

## Arquivos críticos (Codex escreve)

- `app/dashboard/fidelizacao/**`
- `components/fidelizacao/**`
- `app/(public)/clube/**` — **somente telas**; rotas de sessão/ativação são do Claude Code
- painel da OS: novo componente em `components/fidelizacao/os/**` + o ponto de montagem combinado com o
  Claude Code (não editar a OS diretamente sem combinar)
- `e2e/fidelizacao/**`

## Arquivos do Claude Code (dono único)

| Caminho | Conteúdo |
|---|---|
| `lib/loyalty/contracts/**`, `engine/**`, `fixtures/**`, `flags.ts` | contratos compartilhados, motor, fixtures (C0) |
| `lib/loyalty/server/**` | serviços de persistência, fila e reconciliação (C2/C3) |
| `prisma/schema.prisma` (bloco Loyalty), `prisma/migrations/20261214090000_omni_loyalty_foundation/**` | C1 |
| `scripts/loyalty/**`, `test/loyalty/**`, grupo `loyalty_pg_ci` em `scripts/ci/run-root-pg-suites.mjs` | preparo e suítes PG |
| `app/api/loyalty/**`, auth do portal, PDV (C4/C7) | ainda não existem |

## Não tocar

- `lib/loyalty/**` (contratos, motor, flags, fixtures, servidor) — precisa de campo novo? Peça; o Claude
  Code altera. Contrato compartilhado só muda com combinação entre as duas pistas.
- `prisma/schema.prisma`, `prisma/migrations/**`, `test/loyalty/**`, `scripts/loyalty/**`.
- `lib/auth/**`, `proxy.ts`, `auth*.ts` — a regra de acesso da rota é passo próprio com autorização.
- Core do PDV, `lib/ops-upsert-venda.ts`, `app/api/ops/venda-persist/**`, caixa, Financeiro, vale-troca.
- `app/globals.css` e temas globais (a lacuna do `.midnight` tem autorização própria).
- `lib/store-business-capabilities.ts` (recurso do Clube foi adiado de propósito).

## Regras de implementação

- Tokens semânticos apenas (`bg-card`, `text-muted-foreground`, `border-border`, `text-primary`…). Sem cor fixa.
- Séries de gráfico **por papel**: emitido = `var(--chart-1)`, usado = `var(--purple)`; declare os
  aliases `--loyalty-series-emitido` / `--loyalty-series-usado` no escopo do HUB. Sempre com valores
  escritos e "Ver tabela" (no Midnight o `--chart-1` tem contraste 2,41:1 — lacuna conhecida).
- Saldo por vencimento: uma cor só (`--chart-1` 100/60/30%), rótulos diretos, 2 px entre segmentos.
- `min-w-0` em todo item flex/grid; o AppShell é o único dono da rolagem (sem `h-screen`/`overflow-auto` no HUB).
- Alvos ≥ 24 px: checkbox nativo do canvas vira `Checkbox` do shadcn com a linha inteira clicável;
  links de texto viram botões `h-8`.
- Toda tela com fixture mostra faixa "Dados de demonstração" quando `origin === "DEMO"`.
  **Nunca** gravar fixture, nunca exibir fixture como dado real.
- Formatação: `formatBRL` / `formatDateBR` do contrato (ou o formatador do design system). Não recalcular regra na UI.
- Erros: mostre `LOYALTY_ERROR_MESSAGES_PT[code]`; identifique com `isLoyaltyError` (por `code`).
- Permissões de UI: `loyaltyPermissionsFrom(perms)` só esconde botões; a API sempre revalida.
- Benefícios do nível: `perksForTier(rules, tier, "PORTAL" | "OS" | "PDV", usos)` e `nextTierPerkTeaser`.
- Sem WhatsApp automático: mensagens prontas são só texto para o atendente copiar.

## Dados de teste

| Fixture | Uso |
|---|---|
| `DEMO_HUB_DASHBOARD` | Visão geral (KPIs, mensal emitido×usado, saldo por vencimento, níveis) |
| `DEMO_MEMBERS` | Lista de membros (Marina Bronze, Carlos Gold VIP) |
| `DEMO_NON_MEMBER` | João, cliente sem Clube (estado de convite) |
| `DEMO_VERSIONS`, `DEMO_RULES_V3`, `DEMO_RULES_V4_DRAFT` | Versões, rascunho e diff (cabos Gold 6% → 7%) |
| `demoCarlosQuoteInput()` | Simulador: máx R$ 24,97 · caixa R$ 129,70 · previsto R$ 8,15 |
| `DEMO_CARLOS_LOTS`, `DEMO_MARINA_LOTS` | Lotes, vencimentos, pendente |
| `PILOT_DEFAULT_RULES` | Padrões do piloto (ponto de partida de configuração) |

## Critério de pronto (C6)

- [ ] 6 áreas do HUB e 3 telas de Configurações iguais aos artboards aprovados, em claro, Midnight e Black Edition.
- [ ] 1280 e 1024 px sem estouro horizontal; estados vazio/carregando/erro/sem permissão/desligado.
- [ ] Simulador chama `computeQuote` e reproduz os números da fixture do Carlos.
- [ ] Rascunho mostra "ALTERADO" a partir de `rulesDiff`; erros de `parseLoyaltyRules` destacam o campo.
- [ ] Faixa "Dados de demonstração" visível em toda tela alimentada por fixture.
- [ ] Nenhum arquivo da lista "Não tocar" alterado; `npm run typecheck`, `npm run lint` e testes verdes.
- [ ] Commit isolado por área, com caminhos explícitos (nunca `git add .`).
