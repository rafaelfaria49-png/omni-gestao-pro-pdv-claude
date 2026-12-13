# Gestor Money — CI, revisão Empresa-only e worker Windows (007)

GOAL `GESTOR-MONEY-WORKER-AND-CI-CLOSURE-007` · continuação do 006 · PR #432 · 2026-12-05.

Nada produtivo foi ligado: worker só em PostgreSQL descartável local + transporte SIMULADO, nenhum envio real, 0730 não conectado, 8812/webhook comercial intocados, nenhuma flag/migration/merge.

## 1. CI e regressão encontrada

O g007 da 1ª CI falhou 41/44: os 3 testes do **entrypoint real do worker** lançavam no Pessoal. O processo real não tem o modo de teste legado, então a recusa era o comportamento correto de produção. Correção: os 3 testes passaram a usar a Loja Centro (E1, "pelo itau na loja centro") e o 1º ganhou um negativo de ponta a ponta — lançamento e consulta no Pessoal pelo processo real → `perfil_indisponivel` duas vezes, saldo Pessoal idêntico.

Réplica local do grupo g007 (PG 17 nativo, porta 55530, PGDATA `…/G007-execution/pgdata`, migrations reais `DRIFT_ZERO`, mesmos papéis/grants da CI, `GM_NODE24` = Node 24.23.0): antes 41/44 (mesmas 3 da CI); depois o entrypoint passou inteiro. Uma 2ª execução no mesmo banco teve 1 colisão de `pedidoId` fixo na fixture multimodal (resíduo da 1ª execução no banco reaproveitado; a CI sobe banco limpo).

## 2. Revisão independente (agente separado, somente leitura) — APPROVE

- Nenhuma entrada produtiva define `somenteTestePerfisWhatsApp`: o único `DependenciasGateway` de produção é o literal `{ app, env, storageDocumentos }` em `worker-assistente.ts`; nada em `app/**`, `scripts/**`, webhook, piloto ou coexistência importa o gateway do motor. Nenhuma env liga o campo.
- Todo acesso do canal a dados passa por `autorizacao.contexto` (rascunho, consulta, execução, reconciliação, arquivamento G010). Fail-closed (lista vazia/undefined/tipo desconhecido). Multi-tenant preservado. Porta Web/Mobile fora do diff.
- Achados P2 e tratamento:

| Achado | Tratamento |
| --- | --- |
| P2-c teste PG passava a constante, não exercitava o fallback com campo ausente | **Corrigido**: o caso PG usa `somenteTestePerfisWhatsApp: undefined`; o entrypoint real cobre produção sem override. |
| Texto de abertura do piloto sugeria "/gestor resumo pessoal do mês" | **Corrigido** para "/gestor resumo do mês da empresa". |
| P2-a rascunho Pessoal `INCERTO` anterior ao deploy: reconciliação re-enfileira aviso a cada ciclo | **Gate de deploy** (consulta abaixo). |
| P2-b rascunho Pessoal `EM_EXECUCAO` já gravado: mensagens contraditórias | **Gate de deploy** (consulta abaixo). |
| P2-d `drenar()` dos fixtures usa o modo legado por padrão | Mantido (refatorar ~60 asserções foge do escopo); produção coberta pelo caso PG dedicado e pelo entrypoint real. Follow-up recomendado. |

Consulta obrigatória (somente leitura) antes do deploy — esperado **0**:

```sql
SELECT count(*) FROM gm_assist_conversas
WHERE estado->'rascunho'->>'estado' IN ('EM_EXECUCAO','INCERTO','AGUARDANDO_CONFIRMACAO')
  AND estado->'rascunho'->'perfil'->>'tipo' = 'PESSOAL';
```

## 3. Node 24 lado a lado

- `node-v24.23.0-win-x64.zip` (LTS "Krypton", 2026-11-30) de `nodejs.org/dist`, SHA-256 conferido com `SHASUMS256.txt`.
- Extraído em `C:\ProgramData\OmniGestao\runtime\node-v24.23.0-win-x64\` — **fora do PATH**. `node` do sistema continua `v26.12.1` (`C:\Program Files\nodejs`). Nenhum outro projeto afetado.

## 4. Worker Windows

Mudanças nos scripts (`workers/gastos/windows/`):

- `Executar-WorkerGestorMoney.ps1 -NodeExe <node.exe>`: usa o Node indicado (antes usava sempre o `node` do PATH = 26) e **recusa qualquer versão ≠ v24** com código 4 e evento `SUPERVISOR_NODE_RECUSADO`. Saídas por código fixo via stderr (antes `Write-Error` + `Stop` transformava 2/4 em 1).
- `Instalar-TarefaWorkerGestorMoney.ps1 -NodeExe <node.exe>`: repassa o caminho à tarefa.

Validação isolada (PowerShell 5.1 real, env em scratchpad, PG local, `GASTOS_WORKER_ENV=teste`, `MODE=SIMULADO`):

| Caso | Resultado |
| --- | --- |
| Node do PATH (26) | recusado, código **4** |
| Arquivo de ambiente ausente | código **2** |
| Node 24, `-Once` | `ASSISTENTE_PRONTO → INICIO → PULSO → PARADA`, código **0** |
| `PATH`/`NODE_OPTIONS` no arquivo de ambiente | ignorados (8 de 10 variáveis carregadas) |
| Logs | JSON diário, sem segredo/telefone |
| Supervisor em loop + 2ª instância manual | 2ª **não sobe node** (log do dia aberto pela 1ª → sai com 1, fail-closed). Na tarefa agendada, `IgnoreNew` impede antes; a trava do node (código 3) é a 2ª barreira. |
| Parada (supervisor encerrado + `Parar-WorkerGestorMoney.ps1`) | node encerrado pela trava (PID conferido como `node`) |
| Recuperação com trava órfã | novo `-Once` sobe normalmente, código 0 |

**Tarefa agendada não registrada** de propósito: o `RepoDir` definitivo (checkout estável da `main`, não worktree) e o arquivo `%ProgramData%\OmniGestao\gestor-money-worker.env` com ACL restrita só existem na janela de ativação. Comando a usar então:

```powershell
.\workers\gastos\windows\Instalar-TarefaWorkerGestorMoney.ps1 -RepoDir <checkout-estavel> -NodeExe "C:\ProgramData\OmniGestao\runtime\node-v24.23.0-win-x64\node.exe" -WhatIf
```

## 5. Checklist definitivo de variáveis e credenciais

Valores nunca em repositório/banco; tokens só como referência de env.

| Variável | Onde | Quem fornece | Quando |
| --- | --- | --- | --- |
| `GESTOR_MONEY_COEX_SIGNUP=ligado` | Vercel | operador | só na janela do onboarding; remover depois |
| `GESTOR_MONEY_COEX_APP_ID=1474396773642791` · `GESTOR_MONEY_COEX_CONFIG_ID=1323305813272939` | Vercel | Founder confirma | onboarding |
| `GESTOR_MONEY_COEX_DESTINO_E164` (opcional; produção fixa o 0730) · `GESTOR_MONEY_COEX_GRAPH_VERSION` (padrão v25.0) | Vercel | — | opcional |
| `GESTOR_MONEY_WHATSAPP_APP_SECRET` (Sensitive) | Vercel | Founder (App Secret do app 1474…) | onboarding |
| `GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN` (≥ 16 caracteres, próprio do callback financeiro) | Vercel + operador | Founder gera | antes do `meta-subscribe-override` |
| `GESTOR_MONEY_INGRESS_DATABASE_URL` (papel `omni_gastos_ingress`) | Vercel | operador | ativação do canal |
| `GESTOR_MONEY_WHATSAPP_GESTAO` · `GESTOR_MONEY_WHATSAPP_ENVIO_REAL` · `GESTOR_MONEY_WHATSAPP_PILOTO_*` · `GESTOR_MONEY_WHATSAPP_TEMPLATE_*` | Vercel + worker | operador (runbook 006 do piloto) | passo 8 do runbook, com autorização |
| `WHATSAPP_CANAL_TOKEN_FOUNDER_SHARED` | worker + operador | Founder (System User com a WABA 3321…: números, controle total, mensagens) | passo 6 |
| `GASTOS_WORKER_DATABASE_URL` (`omni_gastos_worker`) · `GASTOS_WORKER_APP_DATABASE_URL` (runtime não dono) | worker | operador | instalação do worker |
| `GASTOS_WORKER_ENV=producao` · `GASTOS_WORKER_PROD_CONFIRMED` · `GASTOS_WORKER_APPROVED_DATABASE` · `GASTOS_WORKER_MODE=OFICIAL` · `GASTOS_WORKER_ASSISTENTE=ligado` | worker | Founder autoriza | 1º ciclo oficial (passo 9) |
| `GASTOS_WORKER_CONCURRENCY` · `_POLL_MS` · `_LEASE_MS` · `_SEND_TIMEOUT_MS` · `_SHUTDOWN_MS` | worker | opcional | — |
| `GASTOS_WORKER_LOCK_FILE` | supervisor define | — | automático |
| `GESTOR_MONEY_ENABLED`, `GESTOR_MONEY_AUDIO_STT_HOMOLOGADO`, `GESTOR_MONEY_IMAGEM_OCR_HOMOLOGADO`, `OPENAI_API_KEY`, R2 G003 | Vercel (já existem) + worker | já em Production | copiar para o arquivo do worker |
| `GASTOS_OPERATOR_DATABASE_URL` (`omni_gastos_operator`) | só máquina do operador | operador | `register-channel` / `activate-channel` |

## 6. Piloto na própria empresa sem Tech Provider

Documentação Meta lida em 05/12 (página "Onboard WhatsApp Business app users" e visão geral do Embedded Signup):

- **Coexistence exige parceria**: os requisitos listam "You must already be a Solution Partner or Tech Provider", Embedded Signup com session logging e WhatsApp Business app ≥ 2.24.17. Não há caminho documentado de autoatendimento para o **próprio** número da empresa em Coexistence.
- O Embedded Signup Builder só aparece para apps de empresa que **aceitou os termos de Tech Provider**. Em modo de desenvolvimento, as permissões aparecem no fluxo para admins/desenvolvedores/testadores do app; em modo live, só as aprovadas em App Review (acesso avançado).
- Graph (006): campos restritos respondem que a empresa dona do app não é BSP.

Conclusão:

| Cenário | Precisa Tech Provider? |
| --- | --- |
| **0730 em Coexistence** (continua no app WhatsApp Business do A16) — desenho atual | **Sim**: aceitar os termos de Tech Provider no app 1474… (não necessariamente concluir toda a verificação de parceiro). Tentar com o app em modo desenvolvimento e o Founder como admin é a única via sem App Review, mas não remove o requisito de Tech Provider. |
| 0730 **só na Cloud API** (sai do app WhatsApp Business; registro direto pelo WhatsApp Manager/Graph no próprio portfólio) | Não — fluxo de desenvolvedor direto. Muda a experiência (sem app no A16) e o código de onboarding de Coexistence não se aplica. |
| Comercialização SaaS (onboarding de clientes) | **Sim**, Tech Provider + App Review (acesso avançado) + verificação; limite inicial de 10 contas novas por 7 dias. |

## 7. Ações do Founder

1. Autorizar o merge da #432 após CI verde e consulta da §2 = 0.
2. Meta: aceitar os termos de **Tech Provider** no app 1474396773642791 (ou decidir pela via só Cloud API); conferir App Review e o Config ID.
3. WhatsApp Manager: forma de pagamento na WABA 3321365464739666 (141006).
4. Escolher a máquina/checkout estável do worker; criar o arquivo de ambiente com ACL restrita; instalar a tarefa com `-NodeExe` (primeiro `-WhatIf`).
5. Janela de ativação: §5 deste documento + runbook Coexistence §5.
