# Gestor Money — readiness da WABA financeira e canal só Empresa (006)

GOAL `GESTOR-MONEY-FINANCIAL-WABA-READINESS-006` · base `origin/main` `4e71a27` (#428 mergeada) · 2026-12-05.

Nada foi ligado: nenhum POST/DELETE na Meta, nenhum token gerado ou revogado, nenhuma variável de produção, nenhuma migration, 0730 não conectado, 8812 e webhook comercial intocados.

## 1. WABA financeira — validação somente leitura (Graph v25.0)

Credencial: a mesma de diagnóstico já usada no GOAL 004 (System User **Employee**, app `1474396773642791` "OmniGestao Pro", `SYSTEM_USER`, sem expiração). Só GET; token nunca impresso; números redigidos.

| Item | Resultado |
| --- | --- |
| Acesso à WABA `3321365464739666` | **OK** — nome "RafaCell Assistência Técnica" (antes: 100/33). |
| Atribuição | `assigned_users`: Employee = `VIEW_TEMPLATES` (só visualização de modelos); outro usuário humano com `MANAGE`. |
| Propriedade | `owner_business_info` = `844282315437370` "RafaCell Assistec"; `ownership_type=SELF`; `on_behalf_of_business_info` = mesma empresa, `APPROVED`. A empresa aparece como dona de 3 WABAs: `2212214769353398` (comercial, 8812), `3321365464739666` (financeira) e `2424357994736049` (teste). Nenhuma WABA de cliente. |
| Status | `status=ACTIVE`, `account_review_status=APPROVED`, `business_verification_status=verified`. |
| Fuso | `timezone_id=25` (definido; o Founder configurou America/Sao_Paulo). **Sem** erro 141007, ao contrário da WABA comercial (`timezone_id=0`). |
| Números | `phone_numbers = []`. Coerente com o WhatsApp Manager (Founder). Ressalva: com só `VIEW_TEMPLATES` o vazio do Graph não é prova isolada — a confirmação vem do Manager. |
| Apps inscritos | `subscribed_apps = []`. |
| Webhooks / overrides | Nenhum app inscrito → nenhum override na WABA. Sem número → nenhum override de número. Callback do app inalterado (comercial). |
| Modelos | só `hello_world` (`APPROVED`, padrão da Meta). |
| Pagamento | `health_status.can_send_message=BLOCKED` pela **141006 (forma de pagamento)**. Business e app `AVAILABLE`. `primary_funding_id` e `extendedcredits` exigem app de BSP / permissão que não temos (erro 10) — a forma de pagamento só pode ser conferida no WhatsApp Manager. |
| Permissões efetivas do token | `business_management`, `whatsapp_business_management`, `whatsapp_business_messaging` (granted); `granular_scopes` sem lista de alvos. |
| 8812 (só leitura, sem mudança) | WABA `2212214769353398`: `subscribed_apps=[]`, `timezone_id=0`, BLOCKED 141006+141007 — igual ao GOAL 004. |

### Permissão adicional necessária (não ampliada)

| Passo | Precisa | Hoje |
| --- | --- | --- |
| Validação pré-onboarding (esta) | ler WABA, números, apps, saúde | **suficiente** |
| `meta-check` depois do onboarding (ler o 0730: `is_on_biz_app`, `platform_type`) | Contas do WhatsApp › **Números de telefone: visualizar** | falta |
| `meta-subscribe-override` (POST `subscribed_apps` com `override_callback_uri`) | **Controle total** da conta do WhatsApp (tarefa `MANAGE`) | falta |
| Worker enviando respostas (`ENVIO_REAL`) | **Mensagens** (tarefa `MESSAGING`) ou controle total | falta |

Atribuir só no passo 6 do runbook, com o token operacional novo (`WHATSAPP_CANAL_TOKEN_FOUNDER_SHARED`).

## 2. Canal WhatsApp só Empresa (implementado nesta PR)

- `lib/gestor-money-assistente/whatsapp/gateway.ts`: `PERFIS_CANAL_WHATSAPP = ["EMPRESA"]` (congelado). A porta `autorizacaoVinculo` (origem `BINDING_G007`, server-side):
  - `listarPerfis` filtra fora o PESSOAL → não há seleção do Pessoal;
  - `contexto` recusa `ref.tipo` fora da lista **antes** de chamar a autorização G001 → sem consulta e sem lançamento;
  - recusa também um contexto resolvido como PESSOAL a partir de uma ref forjada.
- Web e Mobile usam `autorizacaoSessaoWeb` (origem `SESSAO_WEB`) e `listarPerfisDoUsuario`, **não alterados**.
- Multi-tenant: a verificação G001 por principal, o `userId` do vínculo e o filtro de loja com módulo `finance` continuam valendo.
- Rascunhos antigos que apontem para o Pessoal falham no `contexto` (nada é gravado).
- `DependenciasGateway.somenteTestePerfisWhatsApp`: usado só pelas suítes PG legadas do motor/G004 (que exercitam o Pessoal); nenhuma env liga, o worker não define.

Testes: `lib/gestor-money-assistente/whatsapp/perfis-canal.test.ts` (10, sem banco: positivo Empresa view/edit, negativos Pessoal listar/view/edit, ref forjada, outro usuário, loja sem acesso, origem web; Pessoal preservado na porta Web) e o caso PG `padrão de produção: canal WhatsApp só EMPRESA…` em `test/gastos/assistente-whatsapp.postgres.test.ts` (grupo `g007` da CI).

## 3. Readiness do Coexistence (#428 já na main)

| Item | Estado |
| --- | --- |
| Embedded Signup v5 | código na main (`evento-signup.ts`, `onboarding.ts`, página SUPER_ADMIN); desligado. |
| App ID / Config ID | `1474396773642791` (confirmado pelo `debug_token`) / `1323305813272939` (não verificável por Graph sem token de app; conferir no painel). |
| App Review | **não verificável** daqui: o painel exige login Meta e ler permissões do app exige token de app (não gerado). Founder confere em App Dashboard › Análise do app. |
| Tech Provider | **não concluído como BSP**: campos restritos respondem "requires that the Business that owns this App is a Business Solution Provider". Não bloqueia ativos do próprio portfólio em tese; validar no 1º onboarding. |
| Vercel (Production, só nomes) | Nenhuma `GESTOR_MONEY_COEX_*` nem `GESTOR_MONEY_WHATSAPP_*`. Faltam na janela: `GESTOR_MONEY_COEX_SIGNUP`, `GESTOR_MONEY_COEX_APP_ID`, `GESTOR_MONEY_COEX_CONFIG_ID`, `GESTOR_MONEY_WHATSAPP_APP_SECRET`, `GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN`. |
| Webhook financeiro exclusivo | `/api/gestor-money/whatsapp/webhook` (404 sem flags). Override só via `meta-subscribe-override` na WABA `3321365464739666`. |
| Worker Windows | scripts prontos (`workers/gastos/windows/*.ps1`); tarefa `OmniGestao-GestorMoney-Worker` **não instalada**; `%ProgramData%\OmniGestao` inexistente. |
| Node 24 | `package.json` exige `24.x`; esta máquina tem **Node 26.12.1** e o Node 24 portátil anterior não existe mais. Instalar Node 24 LTS antes do worker. |
| Credenciais operacionais | Token de System User com a WABA financeira (`WHATSAPP_CANAL_TOKEN_FOUNDER_SHARED`), verify token financeiro, `GASTOS_OPERATOR_DATABASE_URL` para `register-channel`/`activate-channel`. |
| Ativação e rollback | `RUNBOOK_COEXISTENCE.md` §5–§6 (inalterado); itens 5 e 6 do checklist atualizados. |

## 4. Ações do Founder (ordem)

1. Revisar e autorizar o merge desta PR (só restringe o canal; nada liga).
2. WhatsApp Manager › WABA `3321365464739666`: adicionar **forma de pagamento** (141006).
3. App Dashboard: confirmar estado do App Review (`whatsapp_business_management`, `whatsapp_business_messaging`) e do Tech Provider; confirmar Config ID `1323305813272939` como Embedded Signup v5 com Coexistence.
4. Provisionar a máquina do worker: Node 24 LTS, `Instalar-TarefaWorkerGestorMoney.ps1 -WhatIf`.
5. Na janela de ativação (runbook §5, passos 3–10): variáveis Vercel, onboarding do 0730 **escolhendo a WABA `3321365464739666`**, ampliar as tarefas do Employee (§1) e gerar o token operacional.
