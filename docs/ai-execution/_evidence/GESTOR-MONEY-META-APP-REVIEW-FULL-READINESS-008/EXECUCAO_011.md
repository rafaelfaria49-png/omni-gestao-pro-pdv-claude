# GESTOR-MONEY-META-BROWSER-FINALIZATION-011

Continuação do GOAL 010 (PR #433, commit 3f09fa7: 8 ✓ / 0 ✗ / 1 skip, sem conflitos, draft).
Data: 2026-12-06. Custo adicional autorizado: **R$ 0,00**. Esta fase foi **somente leitura**: nenhum token
gerado, nenhum recurso criado, nenhum merge, nenhuma escrita na Meta, Vercel, Neon ou Cloudflare. 0730, 8812,
Marketplace QA, banco produtivo e webhooks não foram tocados.

Fontes: Vercel CLI/API (GET), GitHub API (GET), Browser pane autenticado (Neon Console, Cloudflare Dashboard,
Meta for Developers — só leitura; a lista de destinatários foi aberta e fechada sem selecionar nada) e páginas
públicas dos fornecedores.

## 1. Fase 1 — projeto Vercel legado `omni-gestao`

### Identificação (inequívoca)

| Campo | `omni-gestao` (legado) | `omni-gestao-pro` (Production — preservado) |
| --- | --- | --- |
| ID | `prj_IbJi32rh4TsQwWFYYVVjs133fw3H` | `prj_wjkHKw2jFQfY8regMYtkYXwgavuz` |
| Criado | 08/05/2026 | 12/04/2026 |
| Git | mesmo repo `omni-gestao-pro-pdv-claude`, branch de produção `main` | idem |
| Região | `iad1` | `gru1` |
| Domínio de produção | `omni-gestao-pi.vercel.app` (sem domínio próprio) | `omni-gestao-pro.vercel.app` |
| Produção em ar | deployment `dpl_H9sR…P1hUM`, **15/10/2026**, commit `e9eb984` (congelada) | `c84849a` (06/12) |
| Builds | Ignored Build Step `exit 0` em produção ⇒ produção **pulada** (10 CANCELED desde 27/11); **preview de toda branch** (89 READY desde 27/11) | normal |

**Correção do GOAL 010:** o legado não "constrói só produção" — é o inverso (só previews), e a produção dele
(15/10) responde **200 sem login** em `omni-gestao-pi.vercel.app`. `EXECUCAO_010.md` §5 foi corrigido.

### Dependências externas (todas verificadas)

| Verificação | Resultado |
| --- | --- |
| Deploy hooks | 0 |
| Cron jobs | 0 definições |
| Integrações do time (Marketplace Vercel) | 0 |
| Webhooks do time | 0 |
| Log/trace drains | 0 |
| Stores (Blob/KV/Postgres) ligados ao projeto | 0 (o único store do time é do `gymflow`) |
| Domínio próprio | 0 (só `*.vercel.app`) |
| Web Analytics / Speed Insights | desligados |
| Bypass de proteção | 0 |
| Required checks no GitHub | `main` **sem** branch protection e sem rulesets — o status `Vercel – omni-gestao` não é obrigatório |
| Referência no código | só `lib/db/datasource-policy.mjs` (lista o ID como projeto de produção para bloquear datasource local) |

### Tráfego operacional

| Período | Function Invocations | Fluid Active CPU | Custo de uso total |
| --- | --- | --- | --- |
| nov/2026 | **US$ 0,0000** | US$ 0,0001 | US$ 12,52 (Build CPU 11,53) |
| 1–6/dez/2026 | **US$ 0,0000** | US$ 0,0000 | US$ 2,78 (Build CPU 2,13) |

Conclusão: nenhum tráfego operacional; em especial, **nenhum webhook da Meta chega lá** (chegaria como
invocação de função). O painel da Meta não exibiu a URL de callback nesta leitura (a tela de configuração não
renderizou o campo); a prova é o consumo zero. Observação: esta auditoria fez 3 GETs de teste em
`omni-gestao-pi.vercel.app` em 06/12 (sem efeito colateral; `GET /api/whatsapp/webhook` sem parâmetros só
devolve uma dica).

### Desconexão reversível do Git (preparada, **não executada**)

1. Vercel › `omni-gestao` (conferir o ID `prj_IbJi…fw3H` na URL de Settings) › **Settings › Git › Disconnect**.
2. Não excluir projeto, deployments, variáveis nem domínio.
3. Efeito: fim dos builds de preview (~US$ 11,5/mês). A produção congelada de 15/10 **continua no ar** como está.
4. Conferência: o próximo push em qualquer branch não cria deployment no `omni-gestao`; os checks da PR passam
   de 8 para **7** (some o status `Vercel – omni-gestao`) — esperado; `omni-gestao-pro` inalterado.
5. Reversão: Settings › Git › *Connect Git Repository* → mesmo repositório, branch de produção `main`.

**Achado de segurança (fora do escopo, só registro):** a produção congelada do legado é pública e roda com
segredos antigos (`WHATSAPP_ACCESS_TOKEN`, `STRIPE_SECRET_KEY`, `OPENAI_API_KEY`, `DATABASE_URL`…). Desconectar
o Git não muda isso. Recomendação para um GOAL próprio, com autorização: após 30 dias sem uso, remover o
projeto (e o ID de `datasource-policy.mjs`), depois de confirmar se esses segredos já foram rotacionados.

## 2. Fase 2 — Neon e Cloudflare

| Item | Evidência | Conclusão |
| --- | --- | --- |
| Org Neon Free | Console › seletor de organizações: **já existe** a org **"Omni Gestão QA" (Free)**, 9 projetos, 0,35 GB de 20 GB, 0 CU-h em dez. Org principal: Launch (US$ 3,03 até 06/12) | Demo cabe na org Free **sem criar organização**; um projeto novo lá é R$ 0,00 (Free: 100 projetos, 100 CU-h/projeto, 1 GB/projeto, sem cartão — neon.com/pricing, 01/12/2026). Nenhum projeto dela é do Marketplace QA |
| Mínimo do Launch | neon.com/pricing: planos pagos *pay-as-you-go* sem mínimo mensal | Plano B (projeto na org Launch) = centavos |
| DPA Neon | neon.com/dpa = *Product Specific Schedule (Neon)* entre **Databricks, Inc.** e o cliente, aceito pelo uso; sujeito ao Databricks MCSA, cuja §1.1.4.1 incorpora o DPA **por referência**. A Databricks oferece assinatura eletrônica opcional de um DPA. Console Neon (Settings) não mostra registro de DPA. SCC/LGPD: não mencionados nas páginas lidas | **Incorporado por referência** ao contrato aceito pelo uso; **sem comprovação de DPA assinado**. Não declarar "assinado" |
| DPA Cloudflare | Self-Serve Subscription Agreement (atualizado 12/09/2025) §6.1: o DPA "é incorporado por referência"; DPA v6.4 (03/04/2026), Cloudflare, Inc., SCCs UE/UK/Suíça e DPF | **Incorporado por referência**; sem assinatura separada. Aplicação expressa a dados UE/UK/CCPA; LGPD não citada |

Efeito nos textos: nenhum. A política diz "cláusulas contratuais com cada fornecedor" (art. 33, redação neutra)
— compatível com "incorporado por referência". O formulário da Meta não pede DPA assinado.

## 3. Fase 3 — Meta (H1/H2)

| Item | Situação lida | Pendência |
| --- | --- | --- |
| App | OmniGestao Pro `1474396773642791`, modo Ativo, Publicado, empresa RafaCell Assistec (`844282315437370`), 0 ações necessárias | — |
| Rascunho App Review | "Não enviado"; solicitações: **`whatsapp_business_messaging`, `whatsapp_business_management`, `public_profile`** | ✅ `business_management` e `email` **já removidos** — não repetir |
| Tratamento de dados | 4 operadores já cadastrados (confirmado pelo orquestrador) | ✅ não repetir |
| Configurações básicas | Privacidade = `/privacy` ✅; **Termos = `/privacy`** ❌; **Exclusão de dados = vazio** ❌; e-mail `rafacellassistec49@gmail.com` | Trocar após o merge (passo 3 do plano) |
| WABA de teste | `2424357994736049`; Test Number **+1 555 646 3865**, `phone_number_id` **1058404930697254** | — |
| Destinatários do Test Number | **1 cadastrado: +55 14 99856 8812** (a linha comercial "8812") | **Decisão:** usar outro celular como destinatário do vídeo (recomendado) ou autorizar o 8812 só como destinatário de teste (receber mensagem não altera a WABA 2212 nem o número) |
| Token | nenhum gerado nesta fase | H4 no passo 5 |

Requisitos restantes para os vídeos: (1) token de System User só da WABA de teste; (2) destinatário escolhido;
(3) ambiente (demo hospedada ou local); (4) modelo `os_pronta_demo` criado durante o vídeo B.

## 4. Fase 4 — plano reordenado

| # | Etapa | Quem executa | Autorização necessária | Custo |
| --- | --- | --- | --- | --- |
| 1 | Desconectar o Git do `omni-gestao` (§1) | Codex/Claude no navegador | **A1** | economia ~US$ 11,5/mês |
| 2 | Aprovar os textos legais e a PR #433 (`TEXTOS_LEGAIS_PARA_APROVACAO.md`; DPAs resolvidos em §2) | Founder | **A2** (D1+D2+D3 do GOAL 010) | 0 |
| 3 | Merge da #433 → validar `/privacy`, `/terms`, `/data-deletion` (200 sem login, PT/EN) → trocar Termos e Exclusão em Configurações básicas | Codex/Claude | **A3** (merge + 2 campos da Meta) | 0 |
| 4 | Demo isolada: projeto Neon na org Free "Omni Gestão QA" (sa-east-1) + projeto Vercel `omni-gestao-meta-review` sem Git, deploy prebuilt (`DEMO_ENVIRONMENT.md` §2/§9) | Codex/Claude | **A4** (custo ≈ US$ 0,01–0,10/mês na Vercel, coberto pela etapa 1) | ≈ centavos, líquido negativo |
| 5 | System User "meta-review-demo" só na WABA 2424…, token gravado direto como `WHATSAPP_ACCESS_TOKEN_META_REVIEW` (Sensitive); destinatário do Test Number | Codex + **Founder** (código no celular, se for número novo) | **A5** + escolha do destinatário | 0 |
| 6 | Teste real: mensagem do celular → resposta pelo HUB da demo → chegada; preparar gravação A e B | Founder grava; Codex conduz a tela | — (coberto por A4/A5) | 0 |
| 7 | Completar o rascunho: descrições §4, Facebook Login = Sim, instruções do analista §7 com credenciais, vídeos | Codex | **A6** | 0 |
| 8 | Revisão final e **Enviar** | **Founder** | decisão exclusiva | 0 |

## 5. Autorizações pendentes (mensagem única ao Founder)

Responder com os códigos aprovados (ex.: "A1 A2 A3 A4 A5-outro A6"):

- **A1** — Desconectar o Git do projeto legado `omni-gestao` (reversível; não exclui nada).
- **A2** — Aprovo os textos de Privacidade, Termos e Exclusão como estão (PT+EN), com revisão jurídica dispensada por ora.
- **A3** — Autorizo o merge da PR #433 e a troca dos campos Termos/Exclusão no painel da Meta.
- **A4** — Autorizo criar a demo: projeto Neon na org Free e projeto Vercel sem Git (≈ US$ 0,01–0,10/mês).
- **A5** — Autorizo criar o System User e o token só da WABA de teste, e cadastrar como destinatário:
  **A5-outro** (outro celular — informar o número) ou **A5-8812** (usar o 8812 já cadastrado, só para receber).
- **A6** — Autorizo completar o rascunho do App Review (sem enviar).
