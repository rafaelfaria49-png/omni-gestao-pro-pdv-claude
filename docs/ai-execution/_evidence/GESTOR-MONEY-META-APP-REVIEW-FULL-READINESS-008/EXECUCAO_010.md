# GESTOR-MONEY-META-APP-REVIEW-EXECUTION-010

Continuação do GOAL 009 (PR #433, HEAD a4eaa4d, CI 8 ✓ / 0 ✗ / 1 skip, 2ª revisão APPROVE).
Data: 2026-12-06. Custo adicional autorizado: **R$ 0,00**.

Nada foi escrito na Meta, nada criado/alterado na Vercel, Neon ou Cloudflare, nenhum merge, 0730 não
conectado, 8812 intocado. Leituras feitas nesta tarefa: Vercel CLI/API (somente GET, nomes de variáveis
sem valores) e o repositório.

## 1. Evidências incorporadas (vindas dos painéis autenticados, via orquestrador/Codex)

| Evidência | Onde foi incorporada |
| --- | --- |
| R2 `omni-contador-documentos-prod`: ENAM (leste da América do Norte, EUA), privado; Cloudflare, Inc. | `/privacy` (tabela de operadores PT+EN), `TEXTOS_LEGAIS_PARA_APROVACAO.md`, `DATA_PROCESSORS.md`, `META_APP_REVIEW_FINAL_ANSWERS.md` §6 |
| Neon: plano Launch, 3 projetos em São Paulo; entidade contratante Databricks, Inc. | idem (operador passa a "Neon (Databricks, Inc.)") |
| Embedded Signup Config ID `1323305813272939` solicita as duas permissões do WhatsApp | `META_APP_REVIEW_FINAL_ANSWERS.md` §2 (deixa de ser "conferir") |
| DPA de Neon e Cloudflare | **continua pendente** — só confirmação de aceitação; não altera texto publicado nem respostas do formulário (handoff H1) |

Com isso **países = Brasil + Estados Unidos, confirmado** — nenhum "a confirmar" restou nas páginas legais.

## 2. Decisões do Founder (consolidadas — responder só com o número e "sim/não")

| # | Decisão | Recomendação | Efeito se "sim" |
| --- | --- | --- | --- |
| D1 | Aprovar os três textos (`TEXTOS_LEGAIS_PARA_APROVACAO.md`, texto integral PT+EN = exatamente o que será publicado), com o e-mail `rafacellassistec49@gmail.com` e "hoje operado por RF DE LIMA TAGUAI" | **Sim** | Libera o merge da #433 (publica `/privacy`, `/terms`, `/data-deletion`) |
| D2 | Revisão jurídica de §1 (papéis), §6 (art. 33) e §8 (direitos) | Dispensar agora, revisar antes de ter clientes pagantes fora da RafaCell | Nenhum bloqueio ao envio |
| D3 | Manter a análise de IA automática do HUB declarada como está (alternativa: tornar sob demanda em outro GOAL) | **Manter** (texto já é fiel ao código) | Nada a mudar |
| D4 | Desconectar o Git do projeto Vercel **`omni-gestao`** (cópia sombra da `main`, §5) | **Sim** | Economia ≈ US$ 12/mês de uso; zero risco à Production |
| D5 | Hospedar a demo para o analista (§3, opção 1) ou só vídeos (opção 2) | **Opção 1**, depois de D4 | Analista consegue entrar; custo líquido negativo |
| D6 | Autorizar o Codex a fazer as escritas listadas em §6 (H3–H6), na ordem, com GO por fase | Sim, por fase | Founder não repete configurações manuais |

## 3. Demo com custo adicional zero

Recursos existentes avaliados (sem comprometer Production nem Marketplace QA):

| Recurso existente | Usar para a demo? | Motivo |
| --- | --- | --- |
| `omni-gestao-pro` (Production) — Preview deployments | **Não** | Preview herda `WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `DATABASE_URL` de preview (lido: nomes presentes em `preview`) |
| `omni-gestao` (sombra) | **Não reaproveitar** | Guarda segredos legados em Production (`WHATSAPP_ACCESS_TOKEN`, `STRIPE_SECRET_KEY`, `OPENAI_API_KEY`, `DATABASE_URL`…); limpar tudo para reutilizar é mais arriscado que um projeto novo vazio |
| `omni-gestao-rafacell-qa-007`, `omni-gestao-pessoas-001b-qa`, `omni-ops-edicao-v3-v4-qa` | Não | Pertencem a outras frentes de QA |
| Projeto Neon do Marketplace QA / produção | Não | Separação exigida pelo GOAL e pelo script (recusa `prod`) |

**Conclusão:** na Vercel, R$ 0,00 **marginal literal não existe** (o crédito do Pro é todo consumido; qualquer
uso novo é faturado). O custo **líquido** fica negativo combinando:

1. **D4** — desconectar o Git do `omni-gestao` remove ~US$ 11,53/mês de Build CPU (nov/2026).
2. **Demo prebuilt sem Git** (`DEMO_ENVIRONMENT.md` §9): ≈ US$ 0,01–0,10/mês (referência: projeto QA parado = US$ 0,004/mês).
3. **Banco demo:** preferir uma organização **Free** do Neon (R$ 0,00; a disponibilidade é conferida pelo Codex
   sem criar — H1). Sem Free disponível: projeto novo na org Launch com *scale to zero* e ~20 MB ⇒ centavos/mês.

Saldo estimado: **−US$ 11/mês** frente a hoje. Opção 2 (sem demo hospedada; vídeos gravados no ambiente local
já validado no GOAL 009 §3 de `DEMO_ENVIRONMENT.md`) é R$ 0,00 literal, mas o analista não consegue entrar —
risco maior de pedido de complemento pela Meta.

## 4. Segurança da demo e viabilidade dos vídeos

**DEMO_SECURITY:** projeto e banco próprios; variáveis só as de `DEMO_ENVIRONMENT.md` §1; **sem
`WHATSAPP_APP_SECRET` e sem `WHATSAPP_VERIFY_TOKEN`** (webhook fechado em 503); token de System User com
acesso **só** à WABA de teste `2424357994736049`; script recusa banco `prod`, loja alheia e o token comercial;
revisor GERENTE/STORE de uma loja fictícia. Nenhum segredo de produção é copiado.

**Vídeo A (`whatsapp_business_messaging`) — viável só com a WABA de teste.** Caminho real: celular cadastrado
como destinatário → mensagem ao Test Number (abre a janela de 24 h) → resposta em texto livre pelo HUB → chegada
no celular. Respostas na janela não dependem de forma de pagamento (141006 afeta só conversas iniciadas pela
empresa). O GOAL 009 validou a parte do app (conversa vazia criada pelo script, campo de envio ativo, login
real do revisor). Pode ser gravado na demo hospedada **ou** no ambiente local (opção 2), com o token da WABA
de teste num arquivo fora do repositório. Pré-requisitos pendentes: H4 (token) e H5 (destinatário — o código
de verificação chega no celular do Founder). **Pronto para gravar: ainda não.**

**Vídeo B (`whatsapp_business_management`) — viável só com a WABA de teste.** Criação do modelo
`os_pronta_demo` (Utilidade, pt_BR) no WhatsApp Manager da conta de teste; criar modelo não depende de forma de
pagamento. Única escrita na Meta do roteiro (H6). **Pronto para gravar: sim, assim que D6 autorizar H6** — não
depende da demo.

## 5. Auditoria Vercel (somente leitura)

| | `omni-gestao-pro` | `omni-gestao` |
| --- | --- | --- |
| ID | `prj_wjkH…avuz` | `prj_IbJi…fw3H` |
| Criado | 12/04/2026 | 08/05/2026 |
| Git | `rafaelfaria49-png/omni-gestao-pro-pdv-claude`, branch `main` | **o mesmo repositório e branch** |
| Último deploy de produção | 06/12 10:53 UTC, `c84849a` | **Corrigido no GOAL 011:** produção congelada em 15/10/2026 (`e9eb984`); os deploys de produção posteriores ficam CANCELED |
| Região das funções | `gru1` | `iad1` |
| Domínio | `omni-gestao-pro.vercel.app` (Production real) | **Corrigido no GOAL 011:** `omni-gestao-pi.vercel.app` responde **200 sem login**; só as URLs de deployment ficam atrás da Vercel Authentication |
| Ignored Build Step | — | **Corrigido no GOAL 011:** exit 0 em produção = **pula** produção; constrói **preview de toda branch** (89 previews desde 27/11) |
| Variáveis | 165 (Production real) | 15, legadas: `DATABASE_URL`, `WHATSAPP_ACCESS_TOKEN`, `STRIPE_SECRET_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`… (valores não lidos) |
| Uso nov/2026 | US$ 25,31 (faturado 9,96) | **US$ 12,52 (faturado 6,55)**: Build CPU 11,53; Function Invocations **0**; Fluid CPU US$ 0,0001 |

> Correções e evidências completas em `EXECUCAO_011.md` §1.

Conclusão: `omni-gestao` é um **projeto legado duplicado** — recompila um preview a cada push em `iad1`, não
recebe tráfego (0 invocações em novembro e dezembro), não tem domínio próprio e guarda cópias de segredos antigos. Referência no
código: só `lib/db/datasource-policy.mjs` o lista como projeto de produção (para bloquear datasource local) —
desconectar o Git não exige mudar código.

**Recomendação (D4, nada feito):** Settings › Git › *Disconnect* no `omni-gestao` (reversível: reconectar).
Etapa posterior, só depois de 30 dias sem uso e com nova autorização: remover as variáveis legadas e excluir o
projeto (aí retirar o ID de `datasource-policy.mjs`). Economia: Build CPU ≈ US$ 11,5/mês de uso; como o crédito
do Pro é compartilhado, o faturado cai na mesma proporção. Benefício extra: menos uma cópia de token WhatsApp e
chave Stripe.

## 6. Handoff para o Codex (navegador autenticado)

Regras para toda a sequência: um GO do Founder por fase; nunca copiar token/senha para chat, log, commit ou PR;
parar e reportar em qualquer erro de pagamento (`131042`/141006) ou tela que peça cartão; não tocar 8812, 0730,
WABA 3321, `omni-gestao-pro` nem Marketplace QA.

| ID | Tipo | Painel | Passos | Pronto quando |
| --- | --- | --- | --- | --- |
| H1 | **Leitura** | Neon Console; Cloudflare Dashboard | Neon: Organization › Billing/Legal — DPA aceito? existe opção de org **Free** (abrir o diálogo de criar organização e **cancelar**)? Cloudflare: Manage Account › Configurations/Legal — DPA aceito/incorporado aos termos? | Três respostas registradas em `DATA_PROCESSORS.md` |
| H2 | **Leitura** | developers.facebook.com › app 1474… › WhatsApp › API Setup | Anotar `phone_number_id` do Test Number (WABA 2424…) e a lista de destinatários; App Review › rascunho 1475543716861430 — estado atual | IDs anotados (sem token) |
| H3 | Escrita Meta (após merge da #433 e D1) | App Review / Configurações básicas | Remover `business_management` e `email`; Facebook Login = Sim (texto §3 de FINAL_ANSWERS); Termos = `/terms`; Exclusão = `/data-deletion`; Tratamento de dados = §6 de FINAL_ANSWERS; descrições §4 | Rascunho salvo, **não enviado** |
| H4 | Escrita Meta (D6) | Business Settings › System Users | System User dedicado "meta-review-demo" com ativo **só** WABA 2424…, permissões `whatsapp_business_messaging` + `whatsapp_business_management`; gerar token sem expiração e gravá-lo **direto** como `WHATSAPP_ACCESS_TOKEN_META_REVIEW` (Sensitive) no projeto demo, ou no arquivo local fora do repo se D5 = opção 2 | `vercel env ls` mostra o nome; token nunca exibido |
| H5 | Escrita Meta (D6) + **Founder 1 min** | WhatsApp › API Setup › "To" | Adicionar o celular do Founder como destinatário; o Founder lê o código SMS/WhatsApp e informa | Número aparece na lista |
| H6 | Escrita Meta (D6), durante a gravação do vídeo B | WhatsApp Manager › conta de teste › Modelos | Roteiro B1–B4 de `VIDEO_SCRIPTS.md` | Modelo em análise/ativo |
| H7 | Criação de recurso (D4 feito + D5 opção 1) | Vercel + Neon | Projeto `omni-gestao-meta-review` **sem Git**; banco demo (Free se H1 confirmar); `DEMO_ENVIRONMENT.md` §2 e §9 (migrate só com conferência de `current_database()`); `--verify` | `/login` abre; `ok:true` |
| H8 | Escrita Vercel (D4) | Vercel › `omni-gestao` › Settings › Git | *Disconnect*; não excluir, não mexer em variáveis | Próximo merge da `main` não gera build no `omni-gestao` |

Envio do App Review: **sempre** do Founder, depois de anexar os vídeos (não delegável).

## 7. Ações que continuam sendo do Founder (mínimo inevitável)

1. Responder D1–D6 (um "sim/não" por item).
2. Autorizar o merge da #433 (depende de D1).
3. Ler o código de verificação no celular (H5).
4. Gravar os vídeos (A precisa do celular físico enviando e recebendo; B pode ser feito com o Codex conduzindo a tela).
5. Clicar em **Enviar** no App Review.
