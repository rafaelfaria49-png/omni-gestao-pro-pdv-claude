# Configurações → PDV e impressão · “Estação de caixa” — handoff final (fases 1 e 2)

Branch `claude/configuracoes-pdv-estacao-001` (PR #407). Variante **B** aprovada no Gate 1 (2026-11-26).
Fase 1 = Estação de caixa; Fase 2 = integração ao shell Omni Premium da PR #406 (já na main, `4581e92`).
Revisão independente técnica no SHA `986635b` (2026-12-03): **P0 = 0, P1 = 0, P2 = 0, P3 = 6**, registrada como
comentário na PR (sessão independente, publicada pela mesma conta GitHub do autor — não é aprovação formal).
Evidências locais (não versionadas): `docs/ai-execution/_evidence/OMNI-CONFIGURACOES-PDV-ESTACAO-PHASE1-CLOSEOUT-002/`
e `docs/ai-execution/_evidence/CONFIGURACOES-ESTACAO-CAIXA-INDEPENDENT-REVIEW-FINAL-003/REVIEW.md`.

## 1. Pendências reais de publicação

1. **Autorização explícita do Founder** para os quatro arquivos centrais do PDV alterados pela PR (CLAUDE.md:
   core do PDV só com autorização). Diferença conferida contra a main `ea8c1cc` (24 inserções, 24 remoções):

   | Arquivo | Mudança |
   |---|---|
   | `lib/escpos.ts` (+4 −2) | Linha de endereço do cupom ESC/POS passa por `resolveCupomEndereco` (omite linha só com separadores/`CEP:`) |
   | `lib/pdv-print-runtime.ts` (+3 −1) | Mesma regra no cupom HTML |
   | `app/dashboard/vendas/vendas-page-client.tsx` (+14 −20) | Redirecionamento ao PDV Next e modo inicial passam a vir das configurações da unidade (server-first), com flag + permissão |
   | `components/dashboard/vendas/vendas-pdv.tsx` (+3 −1) | Layout `next` só é usado com `experimentalPdvEnabled` |

2. **Homologação física pendente**: impressão direta pelo spooler do Windows (app desktop) com fila e térmica reais,
   ESC/POS por TCP em 58/80 mm, gaveta, leitor e leitura serial da balança. Simuladores e testes não substituem.
3. PR ainda em rascunho; sair do draft só depois dos itens 1 e 2 (ou da decisão do Founder sobre a ordem).

## 2. O que a Estação entrega

| Arquivo (`components/configuracoes-v3/features/settings/`) | Responsabilidade |
|---|---|
| `sections/PdvSection.tsx` | Monta `<PdvStation key={lojaAtivaId}>`: remonta por unidade, nenhum rascunho atravessa a troca |
| `pdv/PdvStation.tsx` | Composição da tela; publica pendência e salvamento da seção `pdv` no shell da #406; usa a `SettingsDirtyDock` compartilhada |
| `pdv/use-pdv-station.ts` | Estado e salvamentos dos três blocos; travas de carregamento e de unidade; releitura confirmada após cada PUT |
| `pdv/TelaCaixaSection.tsx` | Seleção de layout (Clássico, Assistência, Rápido/Grade, Next) e modo inicial do Clássico |
| `pdv/FlowPreviewDialog.tsx` | “Ver tela”: esquema do layout no tema ativo (sem capturas reais) |
| `pdv/LeitorSection.tsx` | Ação ao bipar código não cadastrado + “Como aparece no caixa” |
| `pdv/BalancaSection.tsx` | Visor de peso (só com permissão de configurações) |
| `pdv/ImpressaoSection.tsx` | Cupom, impressora (rede ESC/POS ou navegador), automação, outros documentos |
| `pdv/DesktopStationRow.tsx` | Impressora **deste computador** (app Windows) — gravada no computador, fora da barra |
| `pdv/StationSummary.tsx` | Resumo “em vigor → novo” (faixa estreita e painel) + prévia do cupom |
| `pdv/ReceiptPreview.tsx` | Prévia 1:1 com a mesma estrutura do HTML real do cupom (teste de paridade) |
| `pdv/pdv-station-model.ts` | Regras de leitura/gravação, `buildStationSpecs`, textos e tipos |
| `pdv/pdv-station-controls.tsx`, `pdv-station-visuals.tsx`, `pdv-station.css` | Controles, esquemas e estilos (`@layer components`, tokens derivados) |

Contratos preservados (os testes e o E2E dependem deles):
- PUT parcial por bloco em `/api/stores/:id/settings`: caixa (`pdvMainLayout`, `v3PdvSectionCard`,
  `v3PdvClassicModoInicial`, `pdvParams.pdvClassicLayout`, `pdvScanUnregisteredAction`), balança
  (`pdvScaleVisorVisible`) e impressão (`impressao.*` só das chaves alteradas, `receiptFooter` só com rodapé não vazio).
  Cada PUT é seguido de `revalidate()` e conferência campo a campo; falha de releitura vira “Confirmar estado salvo”
  sem reenviar o PUT.
- Espelhos locais do layout (`writePdvMainLayout`, `writePdvClassicLayout`, `writeOmnigestaoPdvModoPreferencia`).
- Títulos e rótulos: “Impressão operacional”, “Impressão do cupom”, “Impressora de comprovante (host/IP)”,
  “Rodapé do cupom”, “Exibir logo no cupom”, “Testar impressão”, “Prévia no navegador”, “Salvar alterações”;
  toasts “PDV atualizado”, “Impressão salva”, “Alterações salvas”; `data-testid` `pdv-classic`, `pdv-assistencia`,
  `pdv-supermercado`, `pdv-black-edition`, `pdv-classic-modo-inicial`, `pdv-scan-unregistered-action`, `desktop-print-station`.
- “Impressão direta neste computador” é o nome que a página `/baixar` ensina a procurar.

Segurança dos salvamentos (coberta por teste em `pdv/pdv-station.component.test.ts` e no E2E):
- Edição e gravação só com as configurações **desta** unidade lidas (`loaded`); leitura que falhou não deixa
  editar nem apresenta padrões como “em vigor”; recarga após salvar trava os controles sem trocar a tela pelo esqueleto.
- Antes e depois de gravar, a unidade do provider tem de ser a ativa; senão nada é enviado e a barra explica.
- Dois cliques seguidos gravam cada bloco uma vez. Falha parcial: só o bloco recusado continua pendente.
- Impressora do Windows: salva no computador (bobina sozinha também), sem PUT da unidade e sem a barra.

## 3. Integração com a PR #406 (feita)

| Peça da #406 | Uso na Estação |
|---|---|
| `ConfiguracoesNavContext`: `setSectionDirty`, `setSectionSaving`, `navigateToSection` | `PdvStation` publica pendência (inclui impressora do Windows não salva) e salvamento da seção `pdv`; “Voltar para Configurações” passa pela guarda |
| `beforeunload`, `registerRouteExitGuard`, interceptação de `<a href>` | Do shell da #406; cobre os atalhos da própria Estação |
| `registrarGuardaTrocaLoja` | Do shell da #406; a remontagem por unidade continua como rede de segurança |
| `SettingsDirtyDock` | Barra compartilhada estendida com `summaryContent`, `saveLabel`, `saveDisabled` (opcionais); falha por bloco em `role="alert"` e “As demais alterações já estão em vigor” |
| `revalidate()` / `StoreSettingsReadbackError` | Releitura confirmada após cada PUT de todos os blocos |
| `UnidadeAtivaRequiredBanner` | `clientMode` na visão cliente e `onSelectStore` na plataforma |

## 4. Aceite da Fase 2

- [x] Guardas da #406 ligadas (seção, rota externa, troca de unidade) e testadas com pendência e com salvamento em andamento (E2E autenticado no `986635b`).
- [x] Barra de ações convergida na `SettingsDirtyDock` sem perder falha parcial por bloco.
- [x] Releitura confirmada após cada PUT.
- [ ] Navegação interna + índice de âncoras na aba PDV nas larguras de referência (≥ 1280 px navegação de 232 px; < 1280 px seletor; ≥ 960 px duas colunas; < 600 px alvos de 44 px). O índice com pendência por seção existe; as larguras não foram re-medidas no SHA final.
- [ ] 10 temas + Alta Legibilidade revalidados sobre os tokens `--cfg-*`, contraste e toque re-medidos. Comprovado no SHA final só o contraste do aviso do leitor (E2E, 10 temas com e sem Alta Legibilidade); a revalidação completa da Estação não foi refeita.
- [x] Capturas do “Ver tela” sem dados do ambiente: as capturas foram **removidas** e substituídas por esquemas no tema ativo.
- [x] E2E `e2e/platform-pilot/client-experience.spec.ts` verde em CI (`986635b`).

## 5. Follow-ups (P3 da revisão independente — fora do escopo desta PR)

1. Modo inicial agora é server-first: quem entra por `?modo=rapido` não volta mais em rápido se a unidade estiver
   configurada como `normal`. Comunicar no changelog/aviso ao operador.
2. Lojas com PDV Next: até as configurações carregarem, o heartbeat pode adquirir e logo liberar o terminal
   (requisições extras, sem travamento).
3. Pré-existente: apagar o rodapé do cupom não limpa `receiptFooter`; o rodapé geral antigo volta a ser impresso.
4. Pré-existente: as capturas com e-mail removidas seguem no histórico git e em Production até o merge.
5. Atualizar título/descrição da PR para fases 1 e 2 — feito neste fechamento.
6. Autorização do Founder para os arquivos centrais do PDV — seção 1, item 1.

Achados anteriores ainda abertos:
- `public/images/pdv-classic-thumb.png`, `pdv-supermercado-thumb.png`, `pdv-next-thumb.png` e
  `pdv-assistencia-thumb.png` seguem no repositório sem uso no código; remoção fica para uma limpeza separada.
- `configuracoes-v3/components/ui/dialog.tsx`: o botão de fechar anuncia “Close” em inglês.
- Duas bobinas: a da unidade vale para as vendas em todos os caminhos (inclusive Windows); a do computador só para o
  teste sem venda (“Bobina do teste”). Decidir se a do computador deve existir.
- Rótulo: o menu chama a seção de “PDV” para a plataforma e “PDV e impressão” para o cliente; a Estação usa
  “PDV e impressão” no título para os dois.

## 6. Outras PRs abertas na mesma área

- **#336** (cadeia PADARIA-KG): adiciona “Trocas por peso” ao `PdvSection` antigo (chave `TROCAS_PESO_KEY`). Ao chegar
  na main, vira uma linha da Estação com o mesmo PUT parcial e a mesma confirmação.
- **#327** (marcada “NÃO MERGEAR”): pendura `ImpressaoDiretaAgenteCard` no `PdvSection` antigo. Se for adiante,
  entra como linha de `ImpressaoSection`.
- **#331, #334, #315, #336**: mexem nas listas de `.github/workflows/pdv-scale-visor.yml` e `platform-pilot.yml`;
  conflito de texto provável nas linhas de ESLint — manter `components/configuracoes-v3/features/settings/pdv`.
