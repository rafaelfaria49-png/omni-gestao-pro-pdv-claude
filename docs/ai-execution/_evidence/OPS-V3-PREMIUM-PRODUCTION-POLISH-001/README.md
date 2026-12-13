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

Correção inicial (seletor sempre contém o valor atual; troca coerente de modelo/termo; rascunho
antigo normalizado; termo idêntico ao modelo não conta como edição manual) — **mantida**. A
interpretação "cadastro com 0 dias ⇒ Sem garantia" foi **reprovada** pelo Founder e substituída pela
regra canônica da seção 1A.

## 1A. Regra canônica da garantia (FINAL-CLOSURE) — cliente **e** servidor

Fonte única: `lib/operacoes-v3/garantia-padrao-model.ts` (pura), usada pela Nova OS V3, pela Nova OS
V4 (`garantiaLinhaServicoV4`) e pelo servidor (`prepararGarantiasAberturaV3`, que classifica pelo
**nome do cadastro** — o cliente usa o mesmo snapshot `garantiaCatalogoNome/Dias`).

| Situação | Como é tratada |
|---|---|
| **Garantia legal** | Serviço classificado: reparo durável (tela, bateria, conector, câmera, alto-falante, microfone, placa) **90 dias**; não durável (software, atualização/configuração) **30 dias**. |
| **Legal + contratual adicional** | Prazo do cadastro acima do legal é preservado (ex.: bateria 180 ⇒ "Legal 90 dias + contratual 90 dias"). |
| **Garantia não configurada** | Cadastro com 0 dias (ou abaixo do legal) **não é renúncia**: aplica o prazo legal + aviso "Garantia não configurada no cadastro…". |
| **Sem classificação confiável** | `nao_definida` — "Garantia a definir": 0 dias, **nenhuma cobertura presumida**, aviso, abertura **não bloqueada**; o operador escolhe o modelo. Termo impresso: "Garantia a definir" (texto operacional, não cláusula). |
| **Ainda sem reparo executado** | A garantia geral da OS nasce "A definir pelos serviços" e não é gravada como `garantiaPrevista`; as coberturas nascem dos serviços aprovados. |

Reduções abaixo do legal (inclusive "Sem garantia" para serviço classificado) e divergência do
padrão do cadastro exigem **motivo + permissão `operacoes.garantia`** e são auditadas
(`garantiasAuditoriaV3`) — guarda do servidor inalterada. Resolver "a definir" com modelo publicado
no prazo do modelo é livre.

Leitura de dados antigos (sem alteração de dados): o antigo padrão silencioso
`{ modelo: "sem_garantia", prazo 0, sem termo }` passa a ser lido como "não definida" (antes:
"Sem cobertura"). "Sem garantia" escolhido explicitamente (com termo) continua "Sem cobertura".
**Nenhum serviço cadastrado nem OS histórica foi alterado; sem backfill.**

Pendências jurídicas documentadas (não alteradas): os modelos publicados de 0 dias
("Serviço sem garantia": transferência de dados, recuperação de conta, instalação de app, limpeza
técnica, oxidação) continuam selecionáveis, com motivo+permissão quando reduzem um serviço
classificado; os 19 termos propostos seguem **inativos**; nenhum texto contratual novo.

Achado pré-existente (não corrigido, fora do escopo): o classificador por palavra-chave associa
"traseira" a câmera ("Troca de tampa traseira" ⇒ modelo câmera). O piso de 90 dias está correto
para reparo durável; o texto do modelo não.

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
Ver tabela final em **## 11** (FINAL-CLOSURE). A tabela da 1ª entrega (spec 6/6, 255/255 PG V3)
foi superada.

Mesma spec rodada no `main` 70f2f11 (worktree temporária, já removida) — **falha** em P1 (mini-rail
presente), P2 (sem a concordância), P3/P4 (stepper `rgb(235, 20, 20)`), P5 (seletor por serviço
exibe "tela" para `padrao_90`). Captura `before/nova-os-garantia-classic-1366x768.png` reproduz o
sintoma do Founder: "Troca de Tela" com **0 dias e termo vazio**.

Specs E2E dependem de seed limpo (R2 fecha caixas e cria OS): cada spec roda em passada própria,
com banco sintético recriado.

## 8. Evidência visual
`screenshots/before/` (main) e `screenshots/after/` (esta branch): dashboard, Nova OS etapa 1 e
etapa 5 em 1920×1080, 1536×864, 1366×768, 1280×720, tablet 768×1024 (dashboard) e celular 375×812,
temas claro (`classic`) e escuro (`black`, padrão do sistema).

## 9. Revisão independente (agente separado, diff 70f2f11..HEAD)
- `useSession` no modal lançaria fora de `<SessionProvider>` em testes de componente →
  **corrigido**: o rótulo do operador vem do contexto da V3 (`operadorAtual`, Shell já usa a sessão).
- Rascunho antigo com serviço do catálogo em `padrao_90` normalizava sem os dias do catálogo →
  **corrigido**: reaproveita os dias salvos (> 0, que eram os do catálogo) + teste.
- ~~Cadastro com `warrantyDays = 0` ⇒ Sem garantia~~ — **reprovado e substituído** pela regra 1A.
- Diálogos Radix fora do `.skin` — **resolvido** na seção 12.
- Suítes `.tsx` (`test/ops-datas-retroativas-001`, `test/ops-v3-nova-os-seletor-003`) falham
  **igualmente no main 70f2f11** neste ambiente local (`localStorage.clear` indefinido; resolução
  ESM `next/server` no next-auth) — pré-existente, não relacionado.

## 10. Fora do escopo / pendências documentadas
- Termos jurídicos pendentes (19): não ativados — dependem de aprovação jurídica.
- Fluxos de cliente, catálogo, brindes/estoque, pagamento na abertura, PIN e Edição completa:
  homologados por regressão (sem alteração de código).
- Validação no app Windows (Electron) depende de publicação; o app usa a mesma UI web.

## 11. FINAL-CLOSURE — validação (PG local descartável 127.0.0.1:55467; zero escrita em produção)
| Gate | Resultado |
|---|---|
| `npm run typecheck` | EXIT 0 |
| ESLint (arquivos alterados V3/V4 + spec + testes) | EXIT 0 |
| Vitest unit (`lib/operacoes-v3`, `components/operacoes-v3`, `lib/operacoes-v4`, `components/operacoes-v4-preview`) | 2117+ passed; únicos vermelhos = `entrada-readback.integration` (exige PG; **10/10 no PG**) |
| `garantia-padrao-model.test.ts` (regra canônica: 0 dias, prazo configurado, sem classificação, contratual adicional, item manual, rascunhos antigos, leitura histórica) | 36/36 |
| **Servidor × cadastro real** `test/ops-v3-production-polish-001/garantia-abertura.pg.test.ts` | **7/7** (0 dias ⇒ legal 90/30 sem permissão; 180 preservado; 30 < legal ⇒ 90; sem classificação ⇒ a definir sem bloquear; redução exige motivo → permissão → auditoria; isolamento de loja; cadastro intocado) |
| Suítes PG V3 | A1 17 · A2 19 · A3 2 · AR 9 · Caixa 37 · Enum 6 · Estoque 4 · Garantia 2 · REST 3 · C6 42 · Misto 111 · Workspace 3 |
| Suítes PG V4 | readback 10 · 002 1 · 004 17 · 005 10 · 006 18 · 007 13 · FRG-001 6 · FRG-002 71 |
| `npm run build` | EXIT 0 (`MIGRATION_SKIPPED`) |
| Playwright (`next start` + NextAuth + PG descartável; **uma spec por passada, banco sintético recriado**) | polish **P1–P7 7/7** · release R1–R3 (fecha caixa; passada isolada) **3/3** · recebimento misto **1/1** |

Observações honestas:
- `workspace-actions.pg` (corrida com duas conexões) falhou 1× quando rodou junto com build+E2E e passou 3/3
  isolada (2×); arquivo fora do diff — intermitência de tempo sob carga, não regressão.
- Suítes jsdom `.tsx` de `test/ops-v4-*` falham por ambiente local (`localStorage.clear` indefinido,
  ESM `next/server`, PG ausente) — mesma assinatura do `main`. A única asserção relacionada à garantia
  nelas (`ops-v4-financeiro-retirada-garantia-003/abertura.test.ts`) codificava a regra reprovada e foi
  atualizada (4/4).
- Testes que dependiam do antigo padrão silencioso (`sem_garantia` sem termo ⇒ "Sem cobertura") foram
  atualizados para a regra nova; nenhum teste desabilitado.

Revisão independente (FINAL-CLOSURE) — achados e tratamento:
1. Cliente classificava pela descrição editável; servidor pelo nome do cadastro ⇒ motivo exigido sem campo
   na tela → **corrigido** (snapshot `garantiaCatalogoNome/Dias` no item; rascunho antigo sem snapshot
   mostra o campo de motivo opcional).
2. Edição completa travava com cobertura "a definir" + termo do cadastro → **corrigido** (+ teste);
   alterar uma cobertura para "a definir" continua bloqueado no servidor.
3. V4 descartava prazo digitado em serviço "a definir" → **corrigido** (vira `personalizado`, + teste).
4. OS histórica de linha única herdava o antigo `sem_garantia` silencioso ⇒ "Sem cobertura" → **corrigido**
   na leitura (sem alterar dados, + teste).
5. Editor de garantia: salvar com "a definir" agora orienta a escolher o modelo; termo geral só editável
   após escolher um modelo (não se perde texto).

Segunda revisão independente (sobre as correções acima): itens 1, 2, 4, 5 e skin **limpos**; mais 2 achados
**corrigidos**: (6) V4 sem "Confirmar" enviava `nao_definida` + dias digitados e o servidor zerava — o
contrato `paraServicosAutorizadosV4` agora envia a mesma garantia que o editor exibe (+ teste);
(7) snapshot do cadastro (`garantiaCatalogoNome/Dias`) não é mais gravado em `payload.itensV3`.

## 12. FINAL-CLOSURE — fidelidade visual dos três modais
- **Edição completa** e **Central de Correção** (portais Radix fora do Shell) recebem o skin da V3
  (`styles.skin` + superfície/tinta/linha da V3) — claro e escuro, sem alterar o tema global.
  O anel de foco dos primitivos shadcn (X do diálogo) passa a usar o acento da V3 via `--ring`
  **escopado ao `.skin`**.
- **Editor de garantias** é inline no workspace (já dentro do skin): ação "Salvar garantia" no padrão V3.
- Central de Correção continua **bloqueada** (aviso "temporariamente indisponíveis", escrita desligada sem
  `OPS_V3_CENTRAL_CORRECAO_ESCRITA`); permissões, PIN e `SupervisorGateDialog` intocados.
- Mini-rail: ausente nas 7 abas (P1) e nas telas da OS/diálogos (P7).
- Capturas: `screenshots/after/edicao-completa-*`, `central-correcao-*`, `editor-garantia-*`
  (classic/black × 1366×768/375×812) e `nova-os-garantia-regra-canonica-classic-1366x768.png`.
  A OS sintética POL-0001 é aberta sem cliente, por isso a Edição completa exibe a guarda pré-existente
  "Identidade persistida da OS divergente" — preservada.

## 13. FINAL-CI-CLOSURE — garantia legal irredutível, natureza do serviço e CI

**CI PostgreSQL:** a suíte `test/ops-v3-production-polish-001/garantia-abertura.pg.test.ts` foi registrada no
manifesto `scripts/ci/run-root-pg-suites.mjs` (banco `ops_v3_polish_qa_ci`, env
`OPS_V3_POLISH_TEST_DATABASE_URL`). `verificarCobertura()` ⇒ `ausentes: []`, `foraDoManifesto: []`.
Nenhum gate relaxado.

**Garantia legal irredutível** (`erroGarantiaLegalServicoV3`, mesma função no cliente e no servidor):
- abaixo do piso legal (ou modelo sem cobertura) é **recusado antes** de qualquer motivo/permissão — na
  abertura (`prepararGarantiasAberturaV3`), no editor de garantia (`salvarGarantiaOSV3`) e na Edição completa
  (autorizada por PIN de supervisor). Motivo + permissão seguem exigidos só para divergir do cadastro
  **acima** do legal (ex.: estender 90 → 180).
- natureza desconhecida ⇒ piso conservador de 90 dias; reparo com natureza conhecida não pode ficar "a definir".
- edição pós-abertura: aumentar uma condição antiga é permitido; reduzir abaixo do piso, nunca.
- modelos sem cobertura não são mais oferecidos nos seletores de serviço (V3, V4, editor); o valor atual
  de OS antigas continua exibido.

**Natureza do serviço** (`duravel` 90 · `nao_duravel` 30): derivada só de reparo físico (modelo de peça —
tela, bateria, conector, câmera, áudio, microfone, placa — ou descrição física: tampa, vidro, carcaça,
aro, botões, flex, sensor…); **software não é presumido não durável** — fica "a definir" (com o modelo
sugerido) até o operador declarar a natureza. A declaração "não durável" nunca rebaixa um reparo físico.
Gravada na linha (`garantiaNaturezaV3`) e levada à cobertura (`natureza`).

**Classificação:** "traseira" deixou de ser palavra de câmera. Tampa/vidro traseiro e carcaça ⇒ reparo
durável (modelo `personalizado`, 90 dias, sem texto novo); câmera traseira, lente da câmera e
**câmera frontal** (antes caía em tela por "frontal") ⇒ câmera.

**Coerência:** V3 (Nova OS, editor), V4 (linha, contrato, rascunho), servidor, cadastro (só lido),
Edição completa (schema aceita `natureza`), rascunhos antigos (escolha que fere o piso é re-derivada),
pós-venda/impressão (mesmos prazos; rótulo legal/contratual pela natureza). Sem textos jurídicos novos.

Mudança de comportamento: serviços de software (inclusive do cadastro com 30 dias) exigem declarar a
natureza na abertura; Atendimento Rápido sem modelo deriva o padrão canônico (software ⇒ "a definir").

**Revisão independente (FINAL-CI) — 1 bloqueador + 4 importantes, todos corrigidos:**
- *Bloqueador:* "a definir" (0 dias) servia de "condição anterior" e liberava qualquer prazo na edição.
  Agora a exceção de aumento só vale para condição antiga **com cobertura (> 0)** e natureza desconhecida.
- Natureza **durável** já gravada nunca é rebaixada por nova declaração (editor, servidor, Edição completa).
- V4: declarar a natureza mantém os dias contratuais do catálogo (`catalogoGarantia`) — mesmo padrão do
  servidor, sem pedido de motivo inesperado.
- Writers fora do fluxo principal: caller legado (prazo explícito, sem modelo) e **aceite do orçamento**
  (só na transição para aprovado) recusam reparo físico abaixo do piso; natureza desconhecida e
  "a definir" não bloqueiam o aceite.
- Edição completa (UI): sem modelos "sem cobertura" no seletor, campo de natureza, alerta legal por
  cobertura e "Revisar" bloqueado enquanto houver erro — mesma regra do servidor.
- Nota (sem mudança): termos físicos só elevam para durável (efeito conservador); plurais não casam.
