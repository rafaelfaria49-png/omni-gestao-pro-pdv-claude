# OMNI-COMMERCIAL-GESTOR-MONEY-RELEASE-READINESS-001 — Relatório Consolidado e Plano de Publicação

Data: 2026-12-01  
Worktree isolada: `C:\Projetos\omni-gestao\.worktrees\gm-commercial-release-001`  
Branch integrada local: `codex/omni-commercial-gestor-money-release-readiness-001`  
Base `origin/main`: `ec0fa1d`  
**Production alterada:** `NO` (nenhum merge na `main`, nenhuma migration hospedada aplicada, nenhuma flag/credencial produtiva alterada, nenhuma operação financeira real executada).

---

## 1. Reconciliação Integrada das Cinco PRs

| PR | Branch | HEAD confirmado | Ancestral na candidata integrada | Observação |
| --- | --- | --- | --- | --- |
| `#405` | `codex/gestor-money-main-reconciliation-001` | `ebb5f95` | Sim | Contida na `#420` (`a6a4cb9`) |
| `#417` | `claude/gestor-money-conversational-engine-001` | `a92758e` | Sim (`66bd752`) | Motor conversacional + multimodal + WhatsApp G007–G010 |
| `#418` | `feat/gestor-money-ui-real-integration-001` | `5b9efe1` | Sim (`c97576c`) | Divergia da `#417` (24 à frente, 3 atrás, base `e9f67e9`); commits equivalentes (`97d510a≈36e1208`, `15a2517≈0588d0b`, `1ac284d≈a92758e`) verificados sem duplicação |
| `#419` | `work/commercial-enterprise-evolution-001` | `50930bb` | Sim | Contida na `#420` (`a6a4cb9`) |
| `#420` | `work/commercial-enterprise-gestor-money-002` | `a6a4cb9` | Sim | Contém `#405` + `#419` + vínculo comercial ↔ Gestor Money |
| Hardening pré-release | `codex/omni-commercial-gestor-money-release-readiness-001` | `31f0722` | `HEAD` | Correções cirúrgicas P0/P1/P2 da revisão independente multiagente |

- Único conflito textual da reconciliação (`c97576c`, `lib/gestor-money-assistente/motor.ts:725`) resolvido preservando simultaneamente `t.deps.exigirTokenConfirmacao` (`#418`) e `principalCand.vinculoDisponivel === false` (`#417`).
- Nenhuma funcionalidade nova iniciada (VC-10, G011 e G012 fora de escopo).

---

## 2. Revisão Independente Multiagente e Correções Aplicadas (`31f0722`)

Duas frentes independentes de revisão auditaram `c97576c` com foco nas interações entre as 5 PRs:
1. **Frente A (`#405 × #417 × #418`)**: motor conversacional, multimodal, auth, isolamento `PESSOAL` vs `EMPRESA`, flags default-OFF, PWA/SW, RLS web.
2. **Frente B (`#419 × #420 × #405 × main`)**: ponte Comercial × Gestor Money, compatibilidade legada, multiloja sob ativação piloto, locks/concorrência e migrations.

### Achados P0 / P1 / P2 encontrados, corrigidos e revalidados

| Sev. | Achado | Correção aplicada em `31f0722` | Status |
| --- | --- | --- | --- |
| **P0** | Ativação global `GESTOR_MONEY_ENABLED=true` sem escopo de loja fazia writers operacionais (`dadosFinanceirosEmpresa`) em outras lojas (`loja-2`, padaria, vestuário) auto-criarem `FinanceiroPerfil` sem `PerfilMembro`, bloqueando leituras (`403`) e `PATCH /api/financeiro/pagar` nas lojas não piloto. | Adicionado `gestorMoneyAtivoParaLoja(storeId, env)` em `lib/gastos/ativacao.ts` com allowlist opcional `GESTOR_MONEY_PILOT_STORE_IDS` (ex.: `loja-1`), aplicado em `financeiro-scope.ts`, `read-scope.ts`, `access.ts`, `auth-boundary.ts`, `lib/comercial/{api-gate,custos/gestor-money-origem}`, `app/api/financeiro/**`, `lib/financeiro/services/**` e `app/actions/omni-agent*.ts`. Com `GESTOR_MONEY_PILOT_STORE_IDS` ausente, mantém 100% do comportamento anterior. | **CORRIGIDO E REVALIDADO** |
| **P1-1** | `GET /api/comercial/pagamentos-existentes` não aplicava `apiGuardLeituraFinanceira` (`PerfilMembro`), `sales.retroactive`, `leituraEmpresaWhere` nem `respostaFinanceiraPrivada`. | Endurecidos `app/api/comercial/pagamentos-existentes/route.ts` e `lib/comercial/venda/pagamentos-existentes.ts` com `apiGuardLeituraFinanceira`, gate `sales.retroactive`, `leituraEmpresaWhere` e `respostaFinanceiraPrivada`. | **CORRIGIDO E REVALIDADO** |
| **P1-2** | `POST /api/gestor-money/assistente/multimodal` fazia parse de `req.formData()` sem limite de bytes em streaming antes de `exigirGestorMoneyHabilitado()` e `requireEnterpriseSession()`. | Adicionados `exigirGestorMoneyHabilitado()`, `requireEnterpriseSession()` e `limitarCorpoMultipart` (streaming cap `MAX_BYTES + 64 KiB`, `413`) no topo do handler. | **CORRIGIDO E REVALIDADO** |
| **P2-1** | Rotas de escrita `/api/gestor-money/{documentos,operacoes,movimentacoes,contas,categorias,cartoes}` e `/api/gestor-money/whatsapp/webhook` faziam parse/leitura de body antes da flag (`404`). | `exigirGestorMoneyHabilitado()` no topo de cada handler de escrita (`documentos` também checa sessão antes de `req.json()`) e `canalGestaoLigado()` + limite `META_WEBHOOK_MAX_BODY_BYTES` em `whatsapp/webhook/route.ts`. | **CORRIGIDO E REVALIDADO** |
| **P2-2** | As 3 últimas migrations não aplicadas (`20261129100000`, `20261129120000`, `20261130120000`) omitiam `SET LOCAL lock_timeout = '500ms'` ao criar FKs em tabelas quentes, e `20261129100000` omitia `REVOKE ALL ... FROM PUBLIC` e `NOT public.gm_papel_g006()`/`nullif(...)` na policy RLS. | Envolvidas em `BEGIN; SET LOCAL lock_timeout = '500ms'; ... COMMIT;`, e `20261129100000` endurecida com `REVOKE ALL ON public."gm_assist_web_conversas" FROM PUBLIC`, `NOT public.gm_papel_g006()` e `nullif(current_setting(..., true), '')`. Reensaiadas com `DRIFT_ZERO` e `NOBYPASSRLS`. | **CORRIGIDO E REVALIDADO** |
| **P2-3** | `conferirEvidenciaTx` (`lib/comercial/custos/regularizacao-custo.ts`) omitia `travarTituloContaPagar`, `leituraEmpresaWhere`, `tituloEncerrado` (`ativo === false`) e `valorLiquidoTitulo`. | Atualizado para travar a linha com `travarTituloContaPagar`, filtrar por `leituraEmpresaWhere`, recusar `tituloEncerrado(t)` e calcular saldo por `valorLiquidoTitulo(t)`. | **CORRIGIDO E REVALIDADO** |
| **P2-4** | Em conversa web de perfil único (`restringirAoPerfil`), transferência citando `"minha conta pessoal"` sem token `empresa|loja|pj|cnpj` não acionava `transferencia_entre_dominios_nao_suportada`. | Guarda em `lib/gestor-money-assistente/motor.ts:269` ampliada para `(t.deps.exigirTokenConfirmacao && /\b(pessoal|particular)\b/i.test(norm.texto))`. | **CORRIGIDO E REVALIDADO** |
| **P2-5** | Rotas web multimodais (`conversa` e `multimodal`) não aplicavam o limite horário por usuário (`LIMITES_MIDIA.MAX_MIDIAS_POR_HORA_USUARIO = 30/h`) já existente no gateway WhatsApp. | Criado `lib/gestor-money-assistente/web/limite-midia.ts` reusando `gm_assist_eventos` (`MIDIA_PROCESSADA`), conectado a `conversa/route.ts` e `multimodal/route.ts` (`429`). | **CORRIGIDO E REVALIDADO** |

Observacionais (P3, não bloqueantes): `app/dashboard/gestor-money/page.tsx` retorna shell 200 ("Gestor Money desativado", sem dados/mutações) quando OFF; `executarRevisaoExplicitaG004` sem guarda de payload `null` (`503` vs `422`); `POST /api/comercial/produtos/[id]/custo-estoque` usa gate `commercial.refurbishment` em vez de `commercial.implantationMode`.

---

## 3. Validação Conjunta Executada (Integrada)

### Pré-hardening (`c97576c`, evidências preservadas em `test-results/`)
- **Playwright Comercial (`comercial-e2e.log`)**: **37/37** (`desktop-light`, `desktop-dark`, `mobile-light`, `mobile-dark`) — cadastro rápido, aquisição/preparação, vendas retroativas A/B/C/D, brindes/garantias, usado como pagamento, devolução/troca IMEI, custos/margem OS, relatórios, recursos multissegmento default-OFF.
- **Playwright Gestor Money (`gestor-playwright.log`)**: **10/10** (`desktop` e `mobile`, temas claro e escuro) — chat integrado, confirmação/correção, áudio/comprovante, central de movimentações, separação obrigações × caixa, troca de perfil.
- **Vitest PG G004 sob `NOBYPASSRLS` (`commercial-release-readiness-g004/summary.json`)**: **6 arquivos / 63/63 testes** (`operacoes`, `operacoes-http`, `rollback-g004`, `comercial-vinculo-g004`, `concorrencia-g004`, `cartoes`), `DRIFT_ZERO`.
- **Vitest PG Gestor Money (`gestor-vitest-pg.log`)**: **21 arquivos / 365/365 testes**.
- **Root PG Suites (`root-pg.log`)**: **18 suítes com `BLOQUEIO_EXPLICITO_PG`, `SUITES_PG_OK`** (OPS V4 41+18+13+77, Aparelhos 52, Comercial 78, Legacy Upgrade 5, Pre-migration 7, PDV Trocas 32, Gastos Legado 8).
- **Vitest Regressão (`vitest-regressao.log`)**: **53 arquivos / 676/676 testes**.
- **ESLint global (`eslint.log`)**: **0 erros** (66 warnings pré-existentes fora do escopo).

### Pós-hardening (`31f0722` — revalidação completa das áreas alteradas)
- **Vitest unitário (Gestor Money + Assistente + Comercial + novos testes P0/P1/P2)**: **25 arquivos / 367/367 testes PASS**.
- **TypeScript (`npm run typecheck`, heap 6144 MB)**: **`TYPECHECK_EXIT=0`** (0 erros).
- **ESLint nos 38 arquivos modificados/novos**: **`ESLINT_EXIT=0`** (0 erros, 0 warnings).
- **Ensaio de Upgrade de Migrations em PostgreSQL 17 (`rehearse.cjs`)**: **`REHEARSE_EXIT=0`**, `baselineCount=31`, `releasedCount=42`, `fullCount=43`, `checksumMismatches=0`, `legacyPreserved=true`, `normalizedLocalSchemaDrift=DRIFT_ZERO`, `releaseCatalog={rls_tables:27, policies:38, user_triggers:72}`, `realDataRead=0`, `productionWrites=0`.
- **Suítes PG17 Comercial (`cadastro-rapido`, `comercial`, `negociacao`, `os-aquisicao`, `os-custos`)**: **5 arquivos / 78/78 testes PASS**, `DRIFT_ZERO`.
- **Suítes PG17 Gestor Money sob papel `NOSUPERUSER NOBYPASSRLS` + Legado (`conversa-web`, `real-integration`, `venda-titulo-legado`)**: **3 arquivos / 17/17 testes PASS**, `DRIFT_ZERO`.
- **Build integrado de produção (`npm run build`)**: **`BUILD_EXIT=0`**, `✓ Compiled successfully`, `MIGRATION_SKIPPED`, `PROXY_PRISMA_ARTIFACT_VERIFIED`.

---

## 4. Plano Exato de Migrations (11 Pendentes + G001 já Aplicada)

### Estado do Ledger de Produção (última leitura autorizada em `production-ledger-metadata.json`)
- **31 migrations aplicadas** em `omnigestao_prod`, incluindo **`20261126100000_gastos_perfis_autorizacao` (G001)** aplicada em `2026-11-26T04:04:24.701Z` com SHA-256 `06c13027181632a0b2b236fb801214500f4152491ed169e27989120cba8c9dd6` (idêntico aos bytes LF do Git).
- **ATENÇÃO CRÍTICA:** `20261116090000_identificadores_etiquetas_p03` (Vestuário P03, SHA-256 `b37b37c26aef8aeb6c5cc1e0394c69a3d14310e4c480e74e280b3b17860a9084`) existe em `origin/main` mas **NÃO está aplicada em Production** e está **FORA deste release**. Portanto, é **PROIBIDO** rodar `prisma migrate deploy` diretamente sobre `prisma/migrations/` — deve-se usar **diretório curado** (31 aplicadas com bytes exatos + somente as 11 pendentes abaixo).

### Ordem Exata de Aplicação e Checksums Canônicos (LF / Git `31f0722`)

| # | Migration | Origem | `lock_timeout` | SHA-256 (LF canônico) |
| --- | --- | --- | --- | --- |
| 0 | `20261126100000_gastos_perfis_autorizacao` | `#405` (G001) | Sim | `06c13027181632a0b2b236fb801214500f4152491ed169e27989120cba8c9dd6` (**JÁ APLICADA**) |
| 1 | `20261126110000_gastos_contas_writers` | `#405` (G002) | Sim | `62bf6616f59c792470e469ec07deb517eb89d591a377f80178d0abafaab7197f` |
| 2 | `20261126120000_gastos_readers_documentos` | `#405` (G003) | Sim | `1512b3b4a67f44883a1452a7ebe1875e133d2d2e4bf89eb26b701e2edafb8d31` |
| 3 | `20261126130000_gastos_operacoes_atomicas` | `#405` (G004) | Sim | `0550c18cffe1305dbf00874df20e890decfc4571c122217c01e0e303498475ae` |
| 4 | `20261126140000_gastos_canais_fila_worker` | `#405` (G006) | Sim | `f501997f55aa0d1c08c0ced6ba720c03ffcbb469f1863bc7b8651487610a2e16` |
| 5 | `20261127100000_gastos_transferencia_interna` | `#405` | Sim | `142b735497e707eb7da4400748c9fbbc671779008e61e37765eb1ef87493aeea` |
| 6 | `20261127120000_gastos_cartoes_limites` | `#405` | Sim | `35b0ac081fba01de7c2ca50d48c2940ee26f40494b6894cd7337ce26a8fe2f84` |
| 7 | `20261127140000_gastos_receitas_recebimentos_acessos` | `#405` | Sim | `5f42e637f55cc943028474669bc11778b99757ca903091867ae2b99fc116caa6` |
| 8 | `20261128100000_gestor_money_assistente_vinculo_conversa` | `#417` | Sim | `167c35f12550a47193b6ed3a00ca21c7d671740fca1ef0a9d5b21600d6b3318d` |
| 9 | `20261129100000_gestor_money_conversa_web` | `#418` + `31f0722` | Sim | `8066ac9fee566ede6628ce98797bb2534ce467af48120f6c0bf14883610deccc` |
| 10 | `20261129120000_comercial_custos_preparacao` | `#419` + `31f0722` | Sim | `38af05ffa821efb9a932d88dd3ef4fc2a0a26ce660dbfd7b6edd1e16895f0e84` |
| 11 | `20261130120000_comercial_custos_os` | `#419` + `31f0722` | Sim | `606ba09a3f02a566881c2ec3c1100e5eb0b12a996142c539ed5d9b6e2aa322eb` |

- **Dependência código × schema**: o código de `#405` seleciona novas colunas em `contas_pagar_titulos`, `contas_receber_titulos`, `carteiras_financeiras` e `movimentacoes_financeiras`. **Ordem obrigatória**: aplicar as 11 migrations ANTES de qualquer merge para `main`.

---

## 5. Backup/PITR, Janela de Release, Recuperação e Rollback

### Backup / PITR (Neon `omnigestao_prod`)
1. Antes de qualquer escrita, executar preflight read-only (`PGOPTIONS="-c default_transaction_read_only=on"`) confirmando `current_database() = 'omnigestao_prod'`, `_prisma_migrations = 31` (0 falhas/rollback), ausência de `comercial_custos_lancamentos` e `gm_assist_web_conversas`.
2. Criar **branch snapshot Neon** (ponto PITR explícito) de `omnigestao_prod` + dump lógico cifrado (schema + dados) fora do repositório com manifesto SHA-256.
3. Escolher **janela de baixo movimento / loja fechada** (sem PDV/OS ativos), pois todas as 11 migrations usam `SET LOCAL lock_timeout = '500ms'` (em contenção, a migration desiste atomicamente sem derrubar o PDV).

### Recuperação em caso de `lock_timeout` / falha parcial durante rollout
- Se uma migration abortar por `lock_timeout`: ela falha de forma **atômica** (nenhum objeto parcial), deixando linha inacabada em `_prisma_migrations` (`P3009`).
- Procedimento ensaiado: conferir `SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations WHERE finished_at IS NULL`, executar `prisma migrate resolve --rolled-back <nome>` usando o diretório curado, confirmar que não há lock ativo e reaplicar.

### Rollback
- **Antes do merge na `main`** (se falhar durante migrations): restaurar o snapshot/branch PITR do Neon (ou reverter apenas `20261130120000`/`20261129120000` via seus `down.sql` somente se zero dados gravados).
- **Após merge na `main` (com flags desligadas)**: reverter o merge na `main` ou promover o deployment anterior na Vercel (`ec0fa1d`). **NUNCA** executar `DROP TABLE` após existir lançamento real.
- **Após ativação piloto na RafaCell**: desativar `GESTOR_MONEY_ENABLED` / `GESTOR_MONEY_PILOT_STORE_IDS` na Vercel e/ou desligar as capacidades comerciais em Configurações da `loja-1`; **nunca** apagar tabelas ou reescrever lançamentos (dados e histórico permanecem preservados e auditáveis).

---

## 6. Infraestrutura, Provedores de IA e Plano de Ativação Piloto (RafaCell · `loja-1`)

### Inventário de Metadados Vercel (`omni-gestao-pro`, Production = 33 variáveis, 0 valores expostos)
- **Provedores de IA (`OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, etc.)**: **Nenhuma variável declarada em Production.**
  - Gestão financeira manual + **Assistente web textual** funcionam **100% sem provedor externo de IA** (motor determinístico PT-BR no servidor).
  - **Áudio (G009)** e **OCR imagem/PDF (G010)** falham fechado de forma honesta (`503 PROVEDOR_INDISPONIVEL`), sem travar o chat textual e sem contratar serviços.
- **Armazenamento permanente (`G003-STORAGE`)**: variáveis R2 do Contador existem em Production, mas `GESTOR_MONEY_STORAGE_G003_ENABLED` está **ausente** → bloqueio permanente fail-closed preservado até comprovação formal de privacidade (`r2.dev` OFF, 0 domínios públicos, sonda anônima negada, credencial restrita ao bucket).
- **WhatsApp oficial (`GESTOR_MONEY_WHATSAPP_GESTAO`, `GESTOR_MONEY_WHATSAPP_ENVIO_REAL`, `GESTOR_MONEY_INGRESS_DATABASE_URL`)**: todos **ausentes** → permanece desligado. Roles G006 (`omni_gastos_ingress`, `omni_gastos_worker`, `omni_gastos_operator`) só serão necessárias quando o canal WhatsApp/worker for ativado em etapa futura.
- **Flags Gestor Money**: `GESTOR_MONEY_ENABLED` e `GESTOR_MONEY_PILOT_STORE_IDS` **ausentes** → deploy 100% dormente por padrão.

### Roteiro Exato de Publicação e Ativação Piloto RafaCell (somente após autorização humana)
1. **Fase 0 — Promoção do commit de hardening `31f0722`**: incorporar `31f0722` (sem criar PRs desnecessárias — na ponta da integração final antes do merge) e confirmar CI verde.
2. **Fase 1 — Backup & Migrations (Production, flags OFF)**:
   - Preflight read-only + snapshot PITR Neon.
   - Aplicar as **11 migrations pendentes em ordem exata** via diretório curado (`20261126110000` → `20261130120000`), **excluindo `20261116090000_identificadores_etiquetas_p03`**.
   - Conferir `_prisma_migrations = 42`, 0 falhas, 27 tabelas RLS / 38 policies / 72 triggers.
3. **Fase 2 — Merge na `main` (deploy dormente OFF-by-default)**:
   - Integrar na `main` com `MIGRATION_AUTHORITY_ENABLED` mantendo `MIGRATION_SKIPPED` e sem `GESTOR_MONEY_ENABLED`.
   - Conferir deploy Ready na Vercel (`omni-gestao-pro`), `MIGRATION_SKIPPED`, `PROXY_PRISMA_ARTIFACT_VERIFIED`, e smoke read-only de PDV, Caixa, OS, Financeiro, Aparelhos e `/api/gestor-money/status` (`MODULE_DISABLED`).
4. **Fase 3 — Pré-condições de Segurança para Ativação do Gestor Money (RafaCell `loja-1`)**:
   - **Obrigatório para perfil `PESSOAL` real**: provisionar papel de runtime **não-dono (`NOSUPERUSER NOBYPASSRLS`)** com GRANTs explícitos nas tabelas da aplicação (sem isso, o PostgreSQL ignora RLS no banco).
   - Provisionar `FinanceiroPerfil` (`EMPRESA` para `loja-1` + `PESSOAL` do proprietário) e `PerfilMembro` vigente para os usuários autorizados da `loja-1` (com vínculo `admin_user_stores`).
5. **Fase 4 — Ativação Seletiva Piloto na RafaCell (`loja-1`)**:
   - **Vercel Production**: configurar `GESTOR_MONEY_ENABLED=true` **E** `GESTOR_MONEY_PILOT_STORE_IDS=loja-1` (garantindo isolamento total das demais lojas legadas), mantendo `GESTOR_MONEY_STORAGE_G003_ENABLED` e `GESTOR_MONEY_WHATSAPP_GESTAO` **desligados**.
   - **Configurações → Ramo e recursos (apenas `loja-1`)**: ativar `catalog.serializedDevices`, `sales.retroactive`, `commercial.refurbishment`, `commercial.historicalCost`, `commercial.osCosts` (e `commercial.implantationMode` se necessário na carga inicial).
   - Validar em janela assistida na RafaCell: gestão manual, chat web textual, cadastro/venda de aparelhos, vendas retroativas, preparação/custos, custos/margem por OS e vínculo comercial ↔ Gestor Money.
