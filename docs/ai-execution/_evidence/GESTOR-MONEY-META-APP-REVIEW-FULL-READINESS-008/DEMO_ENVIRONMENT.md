# Ambiente exclusivo para o App Review (GOAL 008 · revisado no GOAL 009)

Status: **preparado e validado localmente**; hospedagem **não provisionada** (exige autorização: criar
banco, variáveis e domínio fora da produção comercial). Diretriz do Founder: **custo adicional autorizado
= R$ 0,00** — nenhum plano, servidor, domínio ou serviço novo.

## 0. Custo incremental (auditoria somente leitura, 2026-12-06)

| Fonte | O que foi lido | Resultado |
| --- | --- | --- |
| `vercel teams ls` / `vercel project ls` | conta | 1 time (`rafaelfaria49-4373s-projects`), plano **Pro**, 9 projetos |
| `vercel usage` nov/2026 | consumo do mês | uso US$ 61,28, faturado **US$ 39,86** (o crédito mensal do Pro já foi consumido; o excedente é cobrado) |
| `vercel usage` 1–6/dez | consumo parcial | US$ 15,27 faturado; maior item: **Build CPU Minutes** |
| `vercel usage --group-by project` nov | custo de um projeto parado | `omni-gestao-rafacell-qa-007` (mesmo app, sem builds): **US$ 0,0038/mês**; `omni-gestao-pessoas-001b-qa`: US$ 0,0057/mês |
| Neon (consulta `READ ONLY` no banco de produção) | tamanho/versão | `omnigestao_prod` 50 MB, PostgreSQL 17.12, `aws-sa-east-1`. **Plano e consumo da conta não são legíveis por SQL**; a chave de API não foi lida (acesso negado nesta sessão) — conferir no Console › Billing |

Conclusão: como o crédito do Pro já é consumido todo mês, **qualquer recurso novo na Vercel é cobrado**.
O desenho abaixo minimiza isso para **centavos de dólar por mês** — não é possível garantir R$ 0,00
literal na Vercel:

- **Sem build na Vercel:** `vercel build` local + `vercel deploy --prebuilt` (Build CPU = 0) e projeto
  **sem Git conectado** (push não dispara build). Estimativa pelo projeto QA parado: ≈ US$ 0,01/mês
  (armazenamento) + frações de centavo por sessão do revisor.
- **Banco:** Neon com *scale to zero*; ~20 MB de dados sintéticos. Se a conta Neon for paga por uso, custa
  centavos por mês; se o Founder tiver (ou criar) uma organização no plano **Free** do Neon, custo R$ 0,00
  (Free: escala a zero, limite folgado para a demo — confirmar no Console).
- **Alternativa R$ 0,00 garantido, não recomendada:** conta Vercel Hobby separada — os termos do Hobby
  proíbem uso comercial, e a demo é de um produto comercial. Túnel a partir do computador do Founder também
  é R$ 0,00, mas não fica no ar 12 meses.
- **Decisão do Founder:** aceitar ≈ US$ 0,01–0,10/mês na Vercel atual, ou não hospedar a demo e gravar os
  vídeos no ambiente local (o analista então só assiste aos vídeos e não acessa o sistema).

## 1. Desenho

| Item | Escolha | Por quê |
| --- | --- | --- |
| Runtime | Projeto Vercel **separado** (ex.: `omni-gestao-meta-review`), mesmo código da `main`, **sem Git**, deploy `--prebuilt` | Não toca o projeto `omni-gestao-pro` (Production) nem o ambiente QA do Marketplace; variáveis próprias; sem Build CPU. |
| Banco | **Projeto Neon novo** (não um database dentro do projeto de produção), database `omnigestao_meta_review_demo`, papel próprio | Compute, papéis e credenciais separados da produção; o script recusa banco com nome `prod` e qualquer loja fora do prefixo `meta-review-`. |
| Domínio | `https://<projeto>.vercel.app` público, **sem** Vercel Authentication | O analista da Meta precisa abrir sem SSO; acesso internacional sem bloqueio geográfico. |
| Credenciais | Usuário revisor gerado pelo script; senha só no arquivo fora do repositório | Nunca em commit/PR/log; entregue pelo campo de instruções do App Review. |
| WhatsApp | **WABA de teste** `2424357994736049` / "Test Number" (Cloud API, CONNECTED), **só envio** | Não usa 8812 nem 0730; envio real pela API oficial; **sem webhook na demo** (ver §7). |
| Gestor Money / IA | Desligados no ambiente demo (`GESTOR_MONEY_*` e `OPENAI_API_KEY` ausentes) | As duas permissões pedidas não dependem deles; evita IA, custos e envio de dados à OpenAI. |

Variáveis do projeto demo (somente estas): `DATABASE_URL`/`DIRECT_URL` (banco demo), `AUTH_SECRET`
(novo), `NEXTAUTH_URL`, `NEXT_PUBLIC_APP_URL`,
`WHATSAPP_ACCESS_TOKEN_META_REVIEW` (token de System User com acesso **só** à WABA de teste).
**Sem `WHATSAPP_APP_SECRET` e sem `WHATSAPP_VERIFY_TOKEN`**: o webhook da demo fica fechado (sem o
segredo, `lib/whatsapp/webhook-hmac-policy.ts` responde 503 em produção e não processa nada) — ver §7.
Nenhuma variável de R2, OpenAI, Stripe, `GESTOR_MONEY_*` ou `GASTOS_*`.

## 2. Provisionamento reproduzível

```powershell
$env:META_REVIEW_DEMO_DATABASE_URL = "<url do banco demo>"     # nunca a de produção
$env:META_REVIEW_DEMO_CONFIRM_DB   = "omnigestao_meta_review_demo"
$env:META_REVIEW_REVIEWER_EMAIL    = "<e-mail do revisor>"
$env:META_REVIEW_CREDENTIALS_OUT   = "C:\ProgramData\OmniGestao\meta-review-credenciais.env"   # fora do repo
$env:META_REVIEW_TEST_PHONE_NUMBER_ID = "<id do Test Number>"
$env:META_REVIEW_TEST_WABA_ID         = "2424357994736049"
$env:META_REVIEW_TEST_TOKEN_ENV_KEY   = "WHATSAPP_ACCESS_TOKEN_META_REVIEW"
$env:META_REVIEW_TEST_RECIPIENT_DIGITS = "<celular do Founder, só dígitos com DDI>"   # destinatário de teste na Meta
# ⚠️ Migrations SÓ no banco demo. Nunca rodar com o .env do repositório carregado (ele aponta para
# outro banco); migrate em qualquer banco de produção exige autorização do Founder.
$env:DATABASE_URL = $env:META_REVIEW_DEMO_DATABASE_URL
$env:DIRECT_URL   = $env:META_REVIEW_DEMO_DATABASE_URL     # use a URL direta (sem pooler) do banco demo
# Conferência obrigatória antes do migrate — precisa imprimir exatamente o nome confirmado:
# (prisma db execute NÃO imprime o resultado de SELECT — use psql)
$db = (& psql $env:DIRECT_URL -tAc "select current_database()").Trim()
if ($db -ne $env:META_REVIEW_DEMO_CONFIRM_DB) { throw "Banco errado: '$db' - abortado antes do migrate" }
npx prisma migrate deploy
npx tsx scripts/meta-review/provision-demo-tenant.ts
npx tsx scripts/meta-review/provision-demo-tenant.ts --verify
```

Depois de gerado, restrinja o arquivo de credenciais (no Windows o `mode 0o600` não vale):
`icacls "C:\ProgramData\OmniGestao\meta-review-credenciais.env" /inheritance:r /grant:r "$env:USERNAME:(R,W)"`.

O que cria (idempotente): loja `meta-review-demo-loja` "Aurora Assistência Técnica (Demonstração)",
módulos `home, service, catalog, stock, reports, whatsapp, finance`; revisor `GERENTE`, escopo `STORE`,
uma única loja; 4 clientes, 4 produtos, 3 OS, perfil financeiro Empresa, carteira, 2 contas a pagar e
2 a receber — todos fictícios (telefones `+55 11 90000-01xx`). Mapeia o número de teste para a loja demo
apontando para o **nome** da variável do token (o token nunca vai ao banco).

## 3. Validação local (2026-12-06, PostgreSQL 17 descartável, migrations reais `DRIFT_ZERO`)

| Caso | Resultado |
| --- | --- |
| Provisionamento + `--verify` | `ok:true`: 1 loja, 1 usuário, GERENTE/STORE, só a loja demo, 4/4/3/2/2 registros |
| Reexecução sem senha | idempotente, senha mantida (`senhaTrocada:false`) |
| `CONFIRM_DB` diferente | recusado (2) |
| Database com "prod" no nome | recusado (2) |
| Loja alheia no banco (`loja-1`) | recusado (2) |
| Arquivo de credencial dentro do repositório | recusado (2), nada gravado |
| Número de teste com o token comercial (`WHATSAPP_ACCESS_TOKEN`) | recusado (2) |
| Login real do revisor no app (Next dev contra o banco demo, sem nenhuma env real) | entra; vê "Aurora Assistência Técnica (Demonstração)" e só os HUBs liberados |
| `/dashboard/plataforma`, `/dashboard/landing-preview`, `/dashboard/configuracoes` | redirecionados (negado) |
| `/dashboard/gestor-money/whatsapp-coexistencia` | 404 para o revisor |
| `/gestor-money` | `access=denied` (flags do Gestor Money ausentes no demo) |
| HUB WhatsApp | abre com a loja demo, inbox vazia |
| Destinatário de teste (GOAL 009): dígitos inválidos / sem número de teste | recusado (2) / recusado (2) |
| Destinatário de teste válido, 2 execuções | idempotente: 1 contato + 1 conversa **sem mensagens**; `--verify` `ok:true` |
| Conversa do destinatário no HUB (login real do revisor) | aparece na Caixa de Entrada, abre com "Nenhuma mensagem nesta conversa" e o campo de envio ativo; a análise de IA dispara ao abrir, sem chave da OpenAI na demo (nada sai) |

## 4. Validade de 12 meses

- O usuário revisor não expira por si (sem campo de validade); manter o projeto demo e o banco ativos até
  **dezembro/2027**. Revisar trimestralmente: login, `--verify`, saúde do Test Number.
- Senha: trocar só com `META_REVIEW_ROTATE_PASSWORD=1` e atualizar as instruções do App Review no mesmo dia.
- Token do número de teste: System User **permanente** dedicado (não o token temporário de 24 h do painel).

## 5. Proteção contra abuso

- Revisor sem papel de plataforma; sem módulos de marketplace, contador, fiscal, IA.
- Banco exclusivo: mesmo com credenciais vazadas não há dado real nem outra loja.
- O Test Number só envia para até 5 destinatários cadastrados na Meta.
- Se o acesso for abusado: desativar o usuário (`active=false`) e rodar `--verify`.

## 6. Autorizações necessárias (Founder)

1. Criar o projeto Vercel demo (sem Git) e o projeto Neon demo — custo estimado na §0.
2. Gerar o token de System User só para a WABA de teste (geração de token = ação do Founder).
3. Cadastrar o celular do Founder como destinatário de teste do Test Number (WhatsApp Manager › API Setup).
4. **Não é mais necessária** a escrita `override_callback_uri` na WABA de teste (a demo não recebe webhook).

## 7. `WHATSAPP_APP_SECRET`: alternativas ao compartilhamento

O segredo é do **app** (1474…): a Meta assina todos os webhooks do app com ele. Mesmo App ID ⇒ mesmo
segredo; não existe segredo por WABA ou por ambiente. Opções avaliadas:

| Opção | Segredo na demo? | Avaliação |
| --- | --- | --- |
| **A. Demo só envia (recomendada)** | Não | O vídeo A da permissão de mensagens precisa mostrar o app **enviando** e a mensagem **chegando** no WhatsApp. O envio usa só o token da WABA de teste. O webhook da demo fica fechado (503). Zero escrita na Meta para roteamento. |
| B. Override do webhook da WABA de teste para a demo + segredo copiado | Sim | Funciona e mostra a mensagem recebida na inbox, mas um vazamento do projeto demo permite forjar webhooks assinados contra a produção. Exige escrita na Meta e duplica um segredo de produção. **Não recomendada.** |
| C. Produção recebe e repassa à demo | Não | Exige mudar código e comportamento da produção. Fora do escopo. |
| D. Outro app Meta só para a demo | Não | Muda App ID; o App Review é do app 1474…. Descartada. |
| E. Rotacionar o segredo após a revisão | — | Mitigação de B, não alternativa; rotação mexe na produção. |

Com a opção A, uma mensagem enviada pelo celular ao número de teste continua indo, como hoje, ao webhook
de produção (o app está inscrito na WABA de teste); a produção **descarta** o payload porque o número
não está mapeado a nenhuma loja e grava só uma linha de auditoria com o id mascarado
(`lib/whatsapp-meta-cloud-webhook.ts:104-118`) — nenhuma mensagem, telefone ou conteúdo é salvo.

## 8. Envio real com o bloqueio 141006

- `141006` = problema de forma de pagamento; bloqueia conversas **iniciadas pela empresa** (modelos).
  Respostas dentro da janela de atendimento de 24 h aberta pelo cliente não dependem de forma de pagamento
  e são gratuitas.
- A documentação da Meta indica que números de teste enviam modelos sem forma de pagamento para até 5
  destinatários cadastrados (não confirmado nesta WABA: o `health_status` dela mostra 141006).
- **Roteiro escolhido (sem contratar nada):** o celular do Founder (destinatário de teste) manda uma
  mensagem real ao número de teste — isso abre a janela de 24 h na Meta — e a demo responde em texto livre
  pela conversa criada pelo script (`META_REVIEW_TEST_RECIPIENT_DIGITS`). Nenhuma mensagem é fabricada no
  banco; a conversa nasce vazia.
- Plano B: no painel do app (WhatsApp › API Setup) enviar o `hello_world` do número de teste ao celular.
  Isso mostra o envio pela Meta, não pelo app, então não substitui o vídeo A.
- Se a janela não abrir (erro `131047`) ou o envio falhar por pagamento (`131042`), parar e reportar —
  **não** cadastrar forma de pagamento sem decisão do Founder (seria custo novo).

## 9. Publicação da demo (quando autorizada) — sem build na Vercel

```powershell
# na worktree da main atualizada, com Node 24; projeto criado SEM Git conectado
vercel link --project omni-gestao-meta-review          # nunca o omni-gestao-pro
vercel env add ...                                     # só as variáveis da §1 (Production do projeto demo)
vercel pull --yes --environment=production
$env:NODE_OPTIONS = "--max-old-space-size=8192"
vercel build --prod
vercel deploy --prebuilt --prod
```

Conferir depois: `/privacy`, `/terms`, `/data-deletion` 200 sem sessão; login do revisor; `--verify` = `ok:true`;
`vercel usage --group-by project` no dia seguinte (esperado: centavos).
