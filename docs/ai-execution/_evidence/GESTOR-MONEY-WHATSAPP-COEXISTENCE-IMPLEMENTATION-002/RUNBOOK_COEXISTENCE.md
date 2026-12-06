# Gestor Money — Coexistence do número financeiro (0730)

GOAL `GESTOR-MONEY-WHATSAPP-COEXISTENCE-IMPLEMENTATION-002` · base `origin/main` `ea8c1cc` (#427) · 2026-12-03.

Esta entrega prepara o código para conectar o 0730 em Coexistence. **Nada foi ligado**: nenhuma variável de produção, nenhum webhook, nenhuma inscrição Meta, nenhuma mensagem, nenhuma migration. As flags novas nascem desligadas.

## 1. Estado verificado antes da implementação

| Item | Evidência (somente leitura) |
| --- | --- |
| Produção | `GET /api/version` → `ea8c1ccd723c` (build 2026-12-03 09:37 UTC). `GET /api/gestor-money/status` → `READY`. |
| R2 privado | `vercel env ls production` (apenas nomes): `GESTOR_MONEY_STORAGE_G003_ENABLED` criada/alterada há ~9 h, `CLOUDFLARE_R2_AUDIT_API_TOKEN` há ~1 dia, `GESTOR_MONEY_AUDIO_STT_HOMOLOGADO`, `GESTOR_MONEY_IMAGEM_OCR_HOMOLOGADO` e `OPENAI_API_KEY` há ~2 dias. Coerente com a homologação produtiva relatada pelo Founder (token novo, revogação do anterior, upload/download autenticados, SHA-256, isolamento Empresa × Pessoal, anônimo negado). O relatório 008 (que dizia "armazenamento desligado") está superado. Nada foi rotacionado, desligado ou recriado. |
| WhatsApp em produção | Nenhuma variável `GESTOR_MONEY_WHATSAPP_*` em Production. Canal financeiro inexistente/desligado. |

### Topologia Meta (Graph, leitura com a credencial local de diagnóstico)

| Item | Resultado |
| --- | --- |
| App da credencial | `1474396773642791` — **"OmniGestao Pro"**, token `SYSTEM_USER` sem expiração. |
| Callback do app | `https://omni-gestao-pro.vercel.app/api/webhooks/whatsapp` (o **comercial**), campos `messages`, `account_update`, `calls`, templates, `security`, etc. |
| WABA visível | `2424357994736049` ("Test WhatsApp Business Account"), número `+1 555-646-3865` (`1058404930697254`, CLOUD_API, `is_on_biz_app=false`). Inscritos: `1474396773642791` e `2202427980234937` (app 1P de eventos da Meta). |
| Número 8812 | Na leitura inicial (03/12) **não visível**. Comprovado em 04/12 após o Founder atribuir a WABA comercial ao System User — ver §1.1. |

### 1.1 Topologia do 8812 comprovada (TOPOLOGY-004-RECHECK, 2026-12-04, somente GET)

Credencial: mesma do diagnóstico (System User "Employee", app `1474396773642791`). O Founder atribuiu a WABA `2212214769353398` com acesso parcial (números de telefone, só visualização). Nenhum token gerado, nenhum POST/DELETE.

| Item | Resultado |
| --- | --- |
| Business (dono) | **`844282315437370`** — "RafaCell Assistec" (15 dígitos). O ID `8442823154373708` citado antes estava com um dígito a mais (Graph: 100/33). |
| WABA comercial | `2212214769353398` — "Rafa3l Faria lima", `ownership_type=SELF`, revisão `APPROVED`, empresa `verified`, **um único número** (o 8812), nenhum modelo de mensagem. |
| Número 8812 | `1310649018794810` — `status=CONNECTED`, **`platform_type=ON_PREMISE`**, **`is_on_biz_app=true`**, sem `last_onboarded_time`, `code_verification_status=NOT_VERIFIED`, nome de exibição não aprovado, `account_mode=LIVE`. |
| `subscribed_apps` da WABA comercial | **`[]`** — nenhum app inscrito. |
| Override | Nenhum. `webhook_configuration` do número só tem `application` (callback do app); sem chave de WABA ou de número. |
| Saúde | WABA `can_send_message=BLOCKED`: 141006 (forma de pagamento) e 141007 (fuso horário não definido, `timezone_id=0`). Número `LIMITED` (nome pendente). |
| "Offline" no WhatsApp Manager | Explicado: o 8812 está no app WhatsApp Business, **nunca foi registrado na Cloud API** (ON_PREMISE, sem onboarding) e nenhum app está inscrito. O callback comercial hoje **não recebe** eventos do 8812. |
| WABA RafaCell AT `3321365464739666` | Segue inacessível (100/33): não atribuída. Candidata ao financeiro **não verificada**. |

Conclusões: (a) o 8812 está sozinho numa WABA própria, sem app nem override → isolamento topológico comprovado; (b) o 8812 **não está integrado** à Cloud API, então nenhum fluxo comercial em produção depende dele hoje; (c) pagamento e fuso da WABA comercial **não foram alterados** (fora do escopo).

Conclusão: **o app do Embedded Signup de Coexistence (1474396773642791) é o MESMO app do callback comercial.** Sem cuidado, os eventos do 0730 cairiam no webhook comercial (que descarta número não mapeado, mas o conteúdo financeiro trafegaria por ali).

## 2. Isolamento escolhido: override por WABA + ponte só para `account_update`

Contrato Meta (`/docs/whatsapp/embedded-signup/webhooks/override`):

- **Respeitam override**: `messages`, `smb_message_echoes`, `smb_app_state_sync`, `history`, `calls`, `account_settings_update`, entre outros.
- **Sempre vão ao callback do app** (sem override): `account_update`, `account_review_update`, `account_alerts`, `message_template_*`, `template_category_update`.
- Precedência: número > WABA > app.

Decisão:

1. O 0730 fica numa **WABA exclusiva** (validado no onboarding: exatamente 1 número, nenhum número protegido 8812, nada do cadastro comercial).
2. A inscrição do app nessa WABA é feita **num único request com `override_callback_uri`** apontando para `/api/gestor-money/whatsapp/webhook` (comando `meta-subscribe-override`). Conteúdo financeiro nunca passa pelo callback comercial. O callback do app e o 8812 não são tocados.
3. `account_update` continua chegando ao callback comercial. Uma **ponte mínima** (`coexistencia/ponte-comercial.ts`) audita o evento e, se for desconexão de uma WABA financeira, grava o marcador. Ela nunca lança e não altera nada do fluxo comercial (teste de regressão com lote misto).

App separado seria o isolamento mais forte, mas exigiria nova configuração de Embedded Signup, novo App Review e novo Tech Provider. Com o override por WABA, o mesmo app atende os dois papéis sem compartilhar callback de conteúdo. Reavaliação feita em 04/12 (§1.1): a WABA do 8812 não tem app inscrito nem override, então a decisão se mantém. **Cuidado de ordem para o futuro**: quando o 8812 for registrado na Cloud API, a WABA `2212214769353398` deve ser inscrita **sem** override (eventos vão ao callback comercial do app); só a WABA do 0730 usa o override financeiro. Nunca o contrário.

## 3. O que foi implementado

| Peça | Arquivo | Comportamento |
| --- | --- | --- |
| Evento v5 | `lib/gestor-money-assistente/whatsapp/coexistencia/evento-signup.ts` | Só aceita origem `https://www.facebook.com` / `https://web.facebook.com`. `CONCLUIDO` exige `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING`, `is_on_biz_app=true` e **exatamente um** `messaging_account_ids`. `FINISH` (fora do app), `CANCEL`, `ERROR` e lixo têm desfecho fechado. |
| Sessão | `coexistencia/sessao.ts` | Estado HMAC (chave derivada de `AUTH_SECRET`), 15 min, ligado ao `adminUserId`. |
| Onboarding | `coexistencia/onboarding.ts` | Uso único (nonce e code registrados por hash antes de falar com a Meta; contagem ≠ 1 → `REPLAY`). Troca do code **no backend** → `debug_token` (app, `is_valid`, escopos `whatsapp_business_management` + `whatsapp_business_messaging`, **alvos granulares contendo a WABA**) → WABA com 1 número → número com `is_on_biz_app=true`, `platform_type=CLOUD_API`, igual ao destino (produção fixa `+5514998610730`) e sem sufixo 8812 → sem conflito em `whatsapp_phone_numbers` → leitura de apps inscritos. **Token descartado**: nunca devolvido, logado ou persistido. Sem `/register`, sem `smb_app_data`, sem POST. |
| Página | `app/dashboard/gestor-money/whatsapp-coexistencia/page.tsx` + `components/gestor-money/coexistencia/CoexistenciaSignupPanel.tsx` | 404 sem flag ou para quem não é `SUPER_ADMIN` com autoridade de plataforma. SDK Meta carregado só no clique. |
| Actions | `app/actions/gestor-money-coexistencia.ts` | Revalidam sessão e papel; erros como resultado; mensagens sem detalhe técnico sensível. |
| Desconexão | `coexistencia/desconexao.ts` | `PARTNER_REMOVED` / `ACCOUNT_OFFBOARDED` → marcador durável no inbox G006 (papel `omni_gastos_ingress`, wamid técnico estável → idempotente) ligado a `canalId + canalVersao`. `ACCOUNT_RECONNECTED` só audita. |
| Bloqueio | `webhook.ts`, `gateway.ts`, `respostas.ts`, `transporte.ts` | Canal marcado: ingresso ignora mensagens; staging pendente vai à DLQ (`CANAL_ALTERADO`) sem motor/IA/mídia; respostas pendentes falham com `CANAL_DESCONECTADO`; resultado G006 falha `CONFIG` antes de qualquer byte. Dados financeiros intocados. |
| Campos | `webhook.ts` | Allowlist: só `field === "messages"` gera conteúdo; `history`, `smb_message_echoes`, `smb_app_state_sync` e demais são contados e ignorados. |
| Operação | `scripts/gestor-money-whatsapp-ops.ts` | `meta-check` (leitura, imprime só os 4 finais do número), `meta-subscribe-override` (simula sem `--confirmar=INSCREVER_OVERRIDE_FINANCEIRO`; recusa número ≠ 0730, 8812, WABA compartilhada, outro app inscrito, número fora do app, callback fora de `https://omni-gestao-pro.vercel.app/api/gestor-money/whatsapp/webhook`; exige read-back do override após o POST), `disconnections` (papel worker, sem PII). |
| Worker | `workers/gastos/instancia-unica.ts`, `workers/gastos/windows/*.ps1` | Trava de instância única (`GASTOS_WORKER_LOCK_FILE`, código de saída 3; trava anterior ao último boot é órfã, contra PID reaproveitado), supervisor com backoff 5 s → 5 min, logs diários com retenção de 14 dias, recusa `PATH`/`NODE_OPTIONS` no arquivo de ambiente, Tarefa Agendada (início do Windows + logon, S4U, `IgnoreNew`, reinício 999×), `Parar-WorkerGestorMoney.ps1` (tarefa + árvore do node, conferindo o nome do processo). |

Por que marcador e não `UPDATE whatsapp_canais`: o runtime web (`omni_runtime_v2`) não tem privilégio nas tabelas G006, e ingresso/worker só leem `whatsapp_canais`. Dar `UPDATE` a esses papéis ampliaria o raio de um webhook comprometido. O marcador usa a escrita que o ingresso já tem (inbox) e o bloqueio é aplicado em todos os pontos de saída. **Reativar exige o operador** (`deactivate-channel` e `activate-channel` sobem a versão).

## 4. Variáveis (todas desligadas por padrão; nada alterado em produção)

| Variável | Onde | Valor para o piloto |
| --- | --- | --- |
| `GESTOR_MONEY_COEX_SIGNUP` | Vercel | `ligado` somente na janela do onboarding; remover depois |
| `GESTOR_MONEY_COEX_APP_ID` / `GESTOR_MONEY_COEX_CONFIG_ID` | Vercel | `1474396773642791` / `1323305813272939` |
| `GESTOR_MONEY_WHATSAPP_APP_SECRET` | Vercel | App Secret do app 1474… (o mesmo que valida o HMAC; Sensitive) |
| `GESTOR_MONEY_COEX_GRAPH_VERSION` | opcional | padrão `v25.0` |
| `GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN` | Vercel + operador | segredo próprio do callback financeiro (≥ 16 caracteres) |
| `WHATSAPP_CANAL_TOKEN_FOUNDER_SHARED` | worker e operador | token de System User do portfólio do Founder com a WABA do 0730 atribuída |
| `GASTOS_WORKER_LOCK_FILE` | worker | definido pelo supervisor (`%ProgramData%\OmniGestao\gestor-money-worker.lock`) |

**Credencial**: o token do Embedded Signup serve só para provar, no backend, que o administrador concedeu a WABA ao app. A credencial operacional continua sendo a referência de env do G006 (System User), sem segredo no banco. A rotação é feita no Business Manager: gerar o novo token, trocar a env do worker, reiniciar a tarefa e revogar o anterior. Para o SaaS futuro (tokens por cliente), será preciso um cofre cifrado (KMS) — fora do escopo do piloto.

## 5. Sequência de ativação (exige autorização do Founder em cada passo)

1. Merge desta PR e deploy normal (flags ausentes → nenhuma mudança de comportamento).
2. Topologia do 8812 **comprovada** (§1.1). Antes do onboarding, repetir `meta-check` só leitura e confirmar que a WABA escolhida para o 0730 **não** é `2212214769353398` (o onboarding recusaria de todo modo: WABA não exclusiva e sufixo 8812).
3. Vercel: `GESTOR_MONEY_COEX_*` + segredos; redeploy. Abrir `/dashboard/gestor-money/whatsapp-coexistencia` como SUPER_ADMIN.
4. Na Meta: escolher/criar uma **WABA exclusiva**, **não** compartilhar histórico, confirmar no A16.
5. A página mostra Phone Number ID, WABA e apps inscritos. Desligar `GESTOR_MONEY_COEX_SIGNUP`.
6. Business Manager: atribuir a WABA ao System User e gerar o token → `WHATSAPP_CANAL_TOKEN_FOUNDER_SHARED` (worker/operador).
7. Operador: `meta-check`, depois `meta-subscribe-override` **sem** `--confirmar` (simulação), depois com `--confirmar` (único passo que escreve na Meta). Conferir `meta-check` → `overrideCallback` financeiro.
8. Operador: `register-channel` (inativo) → `activate-channel`. Variáveis do piloto Founder (runbook 006) nos dois ambientes.
9. Worker: `Instalar-TarefaWorkerGestorMoney.ps1 -WhatIf`, depois sem `-WhatIf`; `--health`; primeiro ciclo com `GASTOS_WORKER_MODE=OFICIAL` só após autorização.
10. Homologação: mensagem de um terceiro (ignorada), eco digitado no A16 (ignorado), `/gestor vincular`, texto, áudio, foto e PDF fictícios, `/gestor sim`, replay idempotente, 8812 intacto.

## 6. Desconexão e rollback

- **Pelo celular**: WhatsApp Business App → Configurações → Conta → Plataforma comercial → Desconectar. A Meta envia `account_update`/`PARTNER_REMOVED` ao callback do app → ponte → marcador → canal bloqueado. Conferir com `disconnections` e concluir com `deactivate-channel`.
- **Pelo ERP**: desligar `GESTOR_MONEY_WHATSAPP_GESTAO`/`ENVIO_REAL`, revogar o vínculo do Founder, `Parar-WorkerGestorMoney.ps1` (para a tarefa **e** o node; só `Stop-ScheduledTask` pode deixar o node vivo) e `deactivate-channel`. Para cortar o tráfego Meta do 0730, `DELETE /<WABA>/subscribed_apps` (passo manual). **Não** use `POST` sem corpo: ele reinscreve sem override e manda o tráfego do 0730 ao callback comercial.
- `account_update` no callback comercial é tratado **antes** do 200. Se o marcador não puder ser gravado (ingresso indisponível), a rota responde 500 e a Meta reentrega. Mensagens comerciais do mesmo lote são idempotentes por wamid.
- O 8812 não é afetado: está em outra WABA (`2212214769353398`, sem app inscrito) e o callback do app não muda. Nenhum rollback do 0730 faz POST/DELETE na WABA comercial.
- O 0730 continua no app do A16. A Meta não documenta explicitamente o estado do app após desconectar; validar na homologação.

## 7. Bloqueadores e ações do Founder

| Tipo | Item |
| --- | --- |
| Externo | App Review (acesso avançado) pendente; Tech Provider em andamento. Para ativos do próprio portfólio, a documentação lida não afirma que o acesso padrão basta — validar no primeiro onboarding. |
| Resolvido | Topologia do 8812 comprovada em 04/12 (§1.1). |
| Externo | WABA do Gestor Money: confirmar se será a `3321365464739666` (hoje inacessível; atribuir ao System User com visualização) ou uma WABA nova exclusiva criada no Embedded Signup. |
| Externo | Token de System User com a WABA do 0730; `GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN`; máquina Windows para o worker. |
| Política | Revisada em 04/12 (§9): o Gestor Money não se enquadra como "AI Provider"; risco residual é a decisão "a critério da Meta". Não bloqueia o merge desligado. |
| Tarifa | Revisada em 04/12 (§9): mensagens de serviço cobradas desde 01/10/2026 (1.000 grátis por número por mês); a cobrança de "AI Provider" no Brasil (categoria `AI_BOT` / `general_purpose_ai`) não deve se aplicar. Conferir a categoria cobrada na primeira semana. |

## 8. Experiência real do usuário (A16 + segundo número)

- O Founder conversa a partir do **segundo WhatsApp** (remetente autorizado) com o **0730**. Comandos começam com `/gestor` ou respondem a uma mensagem da sessão de 30 min; gravação só após `/gestor sim`.
- No A16, o Founder **vê toda a conversa espelhada** (mensagens do remetente e respostas do bot). Mensagens que o próprio A16 envia chegam como `smb_message_echoes` e são ignoradas.
- Clientes que escrevem ao 0730 seguem atendidos no app; o webhook financeiro ignora remetentes não autorizados (nenhuma resposta automática).
- Limitações do Coexistence: aparelhos companheiros são desvinculados no onboarding (até 4 religáveis, exceto WhatsApp para Windows e WearOS); listas de transmissão ficam somente leitura; mensagens temporárias, visualização única e localização ao vivo ficam desligadas no 1:1; ligações e catálogo não passam pela Cloud API; vazão fixa de 20 mensagens por segundo; o número deve ter atividade no app (inatividade de ~14 dias desconecta).

## 9. Política Meta e tarifas (revisão 2026-12-04, GOAL FINAL-READINESS-005)

Fontes lidas em 04/12: *Meta Terms for WhatsApp Business Platform* (a URL `whatsapp.com/legal/business-solution-terms` redireciona para `facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform`; versão pt-BR com "Última atualização: 23 de setembro de 2026") e a página de desenvolvedor *Pricing → AI Providers* (atualizada em 15/10/2026).

| Ponto | O que a fonte diz | Leitura para o Gestor Money |
| --- | --- | --- |
| §4.7 "Provedores de IA" | Fornecedores e desenvolvedores de IA/ML (LLMs, IA generativa, assistentes de propósito geral) são proibidos de usar a plataforma quando essas tecnologias são a funcionalidade **principal** ("e não incidental ou acessória"), a critério exclusivo da Meta. | A funcionalidade principal é registrar e consultar movimentações financeiras do próprio ERP. A interpretação do texto é **determinística** (`interpretacao.ts`: nenhum modelo generativo decide valor, conta ou perfil). IA só aparece como acessório: transcrição de áudio (G009) e leitura de comprovante (G010), ambas atrás de flags de homologação. Não é assistente de propósito geral: comandos fora do domínio são recusados. → **Não é AI Provider.** |
| Exceção por país | A proibição não se aplica nos países listados na página de tarifas de AI Providers. O Brasil (+55) está listado desde **11/03/2026**, com cobrança. | Mesmo no pior caso (Meta classificar como AI Provider), o uso com remetente +55 continua **permitido** no Brasil, porém tarifado. |
| Condição de dados | Quem usa um AI Provider não pode deixar dados da plataforma treinarem modelos (exceto ajuste fino exclusivo do próprio negócio). | O fluxo não treina modelos. Áudio e imagem vão à API da OpenAI (que, por padrão, não usa dados de API para treino) apenas para extração. Manter assim. |
| Tarifa geral | Desde 01/10/2026 mensagens de serviço são cobradas por mensagem para todas as empresas; 1.000 grátis por número por mês; só dentro da janela de 24 h. | Volume do piloto (Founder) fica dentro da franquia. |
| Tarifa AI Provider | Categoria `AI_BOT` (analytics) / `general_purpose_ai` (webhook), cobrada no Brasil desde 11/03/2026 sobre mensagens de serviço; sem franquia. Valor está na planilha da Meta (CSV/PDF de 15/10/2026), **não lida**; blogs citam valores divergentes. | Não deve se aplicar. **Verificação obrigatória na 1ª semana**: se surgir categoria `AI_BOT`/`general_purpose_ai` na WABA do 0730, pausar o canal e reavaliar. |

### 9.1 Perfis Empresa e Pessoal

- **Empresa** (`tipo=EMPRESA`, loja com módulo `finance`): uso B2B claro — a empresa registra despesas e consulta o próprio financeiro pelo WhatsApp da empresa. Enquadramento: **conforme**.
- **Pessoal** (`tipo=PESSOAL`, dono = o próprio usuário): continua sendo um serviço de gestão financeira do produto (não conversa aberta). Não há regra da Meta contra finanças pessoais; as verticais proibidas (empréstimo P2P, cobrança de dívidas etc.) não se aplicam. Risco maior apenas de **percepção** como "assistente pessoal" na decisão discricionária da Meta. Enquadramento: **conforme, com risco residual baixo**.

### 9.2 Restringir o canal WhatsApp ao perfil Empresa

Viável sem afetar Web/Mobile: o WhatsApp usa sua própria porta de autorização (`autorizacaoVinculo` em `whatsapp/gateway.ts`, origem `BINDING_G007`), separada da porta web (`autorizacaoSessaoWeb`, origem `SESSAO_WEB`). Filtrar `tipo === "EMPRESA"` em `listarPerfis` e recusar `PESSOAL` em `contexto` **só ali** mudaria apenas o canal; a lista compartilhada `listarPerfisDoUsuario` e as telas web/mobile ficariam intactas. **Implementado** no GOAL `GESTOR-MONEY-FINANCIAL-WABA-READINESS-006` (decisão do Founder: canal só Empresa) — ver `../GESTOR-MONEY-FINANCIAL-WABA-READINESS-006/README.md`.

## 10. Checklist final de ativação (atualizado 2026-12-04)

| # | Item | Estado |
| --- | --- | --- |
| 1 | PR #428 reconciliada com `origin/main` (Estação de Caixa #407 preservada), CI verde no HEAD | ver corpo da PR |
| 2 | Merge com todas as flags ausentes | aguarda Founder |
| 3 | Topologia do 8812 comprovada e isolada (§1.1) | **feito** |
| 4 | Business ID correto registrado: `844282315437370` | **feito** |
| 5 | WABA do 0730 definida (3321365464739666 atribuída ao System User ou WABA nova exclusiva) | **feito** — `3321365464739666` atribuída (só visualização de modelos), vazia; ver READINESS-006 |
| 6 | Decisão: canal WhatsApp só Empresa ou Empresa + Pessoal (§9.2) | **decidido: só Empresa** — implementado em READINESS-006 |
| 7 | App Review / Tech Provider suficiente para o Embedded Signup no portfólio próprio | pendente — validar no 1º onboarding |
| 8 | Segredos: `GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN`, `GESTOR_MONEY_WHATSAPP_APP_SECRET`, token do System User com a WABA do 0730 | pendente — Founder |
| 9 | Máquina Windows do worker + Tarefa Agendada (`-WhatIf` antes) | pendente |
| 10 | Sequência §5 passos 3–10, cada um com autorização | pendente |
| 11 | 1ª semana: conferir categoria tarifada (sem `AI_BOT`) e WABA comercial intocada (`subscribed_apps=[]` até decisão própria do 8812) | pendente |
| — | Fora deste escopo (não alterado): pagamento e fuso da WABA comercial; registro do 8812 na Cloud API | decisão separada |
