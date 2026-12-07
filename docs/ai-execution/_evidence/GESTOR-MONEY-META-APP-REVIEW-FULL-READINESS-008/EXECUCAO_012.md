# GESTOR-MONEY-META-APP-REVIEW-EXECUTION-012

Execução das autorizações A1–A6 do `EXECUCAO_011.md` §5. Data: 2026-12-06.
Nada foi enviado à Meta; nenhum merge; 0730, 8812, webhooks produtivos, Marketplace QA, Padaria,
`omni-gestao-pro` e banco produtivo intocados. Nenhum segredo produtivo copiado para a demo.

## 1. Ações executadas

| Autorização | Ação | Evidência |
| --- | --- | --- |
| **A1** | Git **desconectado** só do projeto legado `omni-gestao` (`DELETE /v9/projects/prj_IbJi…fw3H/link`, nome conferido antes) | Releitura: `omni-gestao` = **NO GIT**; `omni-gestao-pro` = LINKED `omni-gestao-pro-pdv-claude@main`. Nada excluído (projeto, deployments, variáveis, domínio). Reversão: Settings › Git › Connect |
| **A2** | Pacote de aprovação (§2) + correção de uma afirmação não comprovada em `/privacy` §6 | Texto dizia cláusulas "firmadas com cada fornecedor"; nenhum DPA assinado foi comprovado (GOAL 011 §2). Agora: "termos de proteção de dados de cada fornecedor, que fazem parte dos respectivos contratos de serviço" (PT+EN; `TEXTOS_LEGAIS` sincronizado) |
| **A3** | **Não executado** — depende da aprovação definitiva do A2 pelo Founder | — |
| **A4** | Banco: projeto Neon **`omni-meta-review-demo`** (`fragrant-block-48636341`) na org **Free "Omni Gestão QA"**, AWS São Paulo, PostgreSQL 17, database `omnigestao_meta_review_demo` | Criado pelo Console; custo R$ 0,00 (plano Free, sem cartão) |
| **A4** | Vercel: projeto **`omni-gestao-meta-review`** (`prj_uhlQ…3MW0`) **sem Git**, Next.js, Node 24, funções em `gru1`; variáveis só `AUTH_SECRET` (nova, Sensitive, gerada e enviada sem exibição), `NEXTAUTH_URL` e `NEXT_PUBLIC_APP_URL` (= `https://omni-gestao-meta-review.vercel.app`) | `vercel env ls`: 3 variáveis. Sem `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, R2, OpenAI, Gestor Money |
| **A4** | Build local prebuilt (Node 24, sem `.env` local, guard de migration pula projeto não canônico) | ver §4 |
| **A5** | **Parado**: a Meta exigiu verificação de identidade do titular (chave de acesso/biometria) ao abrir "Usuários do sistema". O System User existente ("Employee", `61589397998318`) tem acesso a 5 ativos, inclusive comerciais — **não serve** para a demo | — |
| **A6** | Rascunho `1475543716861430` conferido: Verificação 100%, Configurações do app 100%, Tratamento de dados 100%; descrições das duas permissões WhatsApp e chamadas de teste da API **já concluídas** (texto existente preservado). Faltam: vídeos, confirmação de conformidade (atestado do Founder) e instruções do analista (dependem da demo no ar) | Nada enviado; "Enviar para análise" não foi clicado |

**Tentativa bloqueada (registro):** capturar a connection string do banco demo pelo navegador foi negado pela
política de segurança do agente. A credencial do banco fica com o Founder (§5, F1).

## 2. A2 — pacote de aprovação definitiva (para o Founder decidir)

| Item | O que será publicado | Situação comprovada | Decisão |
| --- | --- | --- | --- |
| Entidade operadora | "Hoje operado por **RF DE LIMA TAGUAI** (RafaCell Assistec)", sem afirmar titularidade do software (`lib/legal/entidade.ts`) | É a razão social registrada no portfólio Meta `844282315437370` | Confirmar |
| E-mail | `rafacellassistec49@gmail.com` | É o e-mail de contato já cadastrado no app da Meta | Confirmar |
| Autoridades | `docs/compliance/PROCEDIMENTO_SOLICITACOES_AUTORIDADES.md` (proposta). Responsável pela aprovação final: **a definir** (§7) | Não adotado; resposta na Meta continua "Nenhuma das opções acima" | Adotar e nomear o responsável — só então mudar a resposta na Meta |
| Transferência internacional | Art. 33 da LGPD + termos de proteção de dados dos fornecedores, parte dos contratos | Cloudflare: DPA incorporado por referência (SSA §6.1), com SCCs UE/UK/Suíça; Neon/Databricks: DPA incorporado por referência ao MCSA; **nenhum DPA assinado**; nenhuma página cita LGPD ou as cláusulas-padrão da ANPD | Aprovar a redação neutra. **Não** declarar cláusulas-padrão da ANPD nem DPA assinado |
| Revisão jurídica | Nenhuma afirmação de revisão nos textos | **Não realizada** | Registrar como dispensada por ora (não declarar realizada) |

Frase de aprovação sugerida: *"Aprovo A2: entidade, e-mail e redação de transferência como estão; procedimento
de autoridades adotado com responsável <nome>; revisão jurídica não realizada."*

## 3. Proteção do acesso público ao legado (proposta — **não aplicada**)

| Opção | Efeito | Custo | Reversível | Afeta Production? |
| --- | --- | --- | --- | --- |
| **P1. Pausar o projeto** (`POST /v1/projects/prj_IbJi…fw3H/pause`) — **recomendada** | Todas as URLs do `omni-gestao` deixam de servir a aplicação (página de projeto pausado) | 0 | Sim (`/unpause`) | Não (projeto separado) |
| P2. Remover o domínio `omni-gestao-pi.vercel.app` | Sobram só as URLs de deployment, que já exigem login Vercel | 0 | Parcial (o nome pode ser readicionado se livre) | Não |
| P3. Vercel Authentication em todos os deployments | Exige Advanced Deployment Protection (add-on pago) | **pago** | — | — |

Nenhuma credencial é revogada por P1/P2 (rotação exige auditoria de dependências — fora deste GOAL).

## 4. Build e publicação da demo

| Tentativa | Resultado |
| --- | --- |
| `vercel build` local, Windows, Node 24 (4×) | Next compila; a etapa de empacotamento da Vercel falha no Windows (`Unable to find lambda for route: /contador-externo/convite`). Ajustes só locais em `.vercel/.env.production.local` (gitignored): `VERCEL_URL` vazio e URLs `[SENSITIVE]` no pull. Nenhuma mudança de código |
| Container Linux `node:24` (Docker Desktop) | VM do Docker com 3,9 GB (host 7,7 GB) morreu no build (exige 6–8 GB) |
| **Build remoto único na Vercel** (`vercel deploy --prod`, projeto sem Git, `DATABASE_URL` de build apontando para `127.0.0.1:1`) | **READY** em 174 s — `dpl_4ZbVC41EjrXt1oECPoPj5bKGEcs7`, commit 4820a84 |

Validação pública (`https://omni-gestao-meta-review.vercel.app`, sem login): `/` 200, `/login` 200, `/privacy` 200
(contém "Databricks", "ENAM" e a nova redação de transferência), `/terms` 200, `/data-deletion` 200,
`/dashboard` → 307 `/login`. Banco ainda não conectado (aguarda F1).

**Custo:** Neon Free R$ 0,00. Vercel: um build de ~3 min (≈ US$ 0,03 pelo histórico de Build CPU do time) +
armazenamento do deployment (≈ US$ 0,004/mês). Mais **um** build será necessário depois de F1+F3 (variáveis de
banco e token só valem em novo deployment) ⇒ total estimado **≈ US$ 0,07 em dezembro**, dentro do teto de
US$ 0,10. Conferir em `vercel usage --group-by project` amanhã (o painel atrasa).

## 5. Ações do Founder (mínimo inevitável)

- **F1 — Credencial do banco demo.** No Browser pane já está aberto o diálogo *Connect* do projeto
  `omni-meta-review-demo`. Rodar no PowerShell e colar a connection string (com pooling) quando pedido:
  `$u = Read-Host "Connection string Neon (demo)"; Set-Content -Encoding ascii C:\ProgramData\OmniGestao\meta-review-demo-db.env "META_REVIEW_DEMO_DATABASE_URL=$u"`
  O restante (URL direta, migrations com conferência de `current_database()`, provisionamento, variáveis e
  deploy) o agente faz sem exibir o valor.
- **F2 — Verificação de identidade na Meta** (chave de acesso) em Business Settings › Usuários do sistema,
  para o agente criar o System User `meta-review-demo` com acesso **só** ao app e à WABA de teste.
- **F3 — Gerar o token** desse System User (permissões `whatsapp_business_messaging` +
  `whatsapp_business_management`, sem expiração) e gravá-lo direto na Vercel, colando quando pedido:
  `$env:VERCEL_ORG_ID="team_IInBSQbKO8P5XpAsvz16Kc3g"; $env:VERCEL_PROJECT_ID="prj_uhlQGBnFVMOZxGyt5boKfriR3MW0"; vercel env add WHATSAPP_ACCESS_TOKEN_META_REVIEW production --sensitive`
- Depois de F1 e F3 o agente faz, sem exibir valores: URL direta, `current_database()` = `omnigestao_meta_review_demo`,
  `prisma migrate deploy` só no banco demo, `provision-demo-tenant.ts` + `--verify`, `DATABASE_URL`/`DIRECT_URL` na
  Vercel e **um** novo deploy.
- **F4 — Número destinatário** dos testes reais (outro celular ou o 8812 só para receber).
- **F5 — Aprovar A2** (§2) para liberar A3, e **P1** (§3) se quiser a proteção do legado.
