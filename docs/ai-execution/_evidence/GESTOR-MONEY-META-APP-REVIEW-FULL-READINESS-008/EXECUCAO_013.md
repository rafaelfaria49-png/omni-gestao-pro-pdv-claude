# EXECUÇÃO 013 — App Review para o Coexistence (demo LOCAL, AWS como produção)

Data: 2026-12-20. Motivo: o Embedded Signup do 8812 falhou com **#3441107** ("o app desse parceiro ainda
não foi configurado para conectar números do app WhatsApp Business"). Segundo a documentação oficial
(Embedded Signup › Errors), a correção é **acesso avançado** a `whatsapp_business_management` e
`whatsapp_business_messaging` via App Review. Também valem os pré-requisitos do onboarding de usuários do
app Business: ser Tech Provider (etapa 1 aprovada; App Review é a etapa 2), webhook aceitando os campos
`history`, `smb_app_state_sync`, `smb_message_echoes` e `account_update` (feito na COEXISTENCE-002) e
Embedded Signup v5 (Coexistence ligado por padrão, config 1511143930943846).
Nenhuma lista de liberação manual existe: **sem o App Review aprovado o Coexistence não abre**.

## 1. O que foi feito

| Item | Resultado |
| --- | --- |
| PR #433 reconciliada com `main` (39cc3cf) | merge limpo; branch `claude/meta-app-review-013` |
| `/privacy` | AWS São Paulo como hospedagem principal; Vercel como hospedagem alternativa; parágrafo de coexistência (contatos + histórico de até 6 meses + cópias das mensagens do celular); vigência 20/12/2026 |
| `lib/legal/entidade.ts` | site = `https://app.omnigestaopro.tech` |
| Rotas públicas | `/privacy`, `/terms`, `/data-deletion` (rotas exatas; subcaminhos continuam exigindo login — teste) |
| Banco demo isolado | PostgreSQL 17 próprio em `C:\ProgramData\OmniGestao\meta-review-demo-pg`, porta **55491**, banco `omnigestao_meta_review_demo` (schema atual via `db push`; o histórico de migrations não monta do zero) |
| Tenant fictício | `provision-demo-tenant.ts` + `--verify` = `ok:true` (1 loja, revisor GERENTE só nela, 4 clientes, 4 produtos, 3 OS, 1 número WhatsApp = **Test Number** +1 555-646-3865 / WABA de teste 2424…; `tokenComercialEmUso:false`) |
| Credenciais do revisor | `C:\ProgramData\OmniGestao\meta-review-credenciais.env`, ACL só do usuário Windows |
| Servidor local | `C:\ProgramData\OmniGestao\meta-review-dev.mjs` (ambiente mínimo; token do número de teste lido do `.env.local` só em memória) — `http://localhost:3013` |
| Validação | login do revisor 302→/dashboard (GERENTE); `/api/whatsapp/conversations` 200; rota admin do Coexistence 403 para o revisor; envio pela Cloud API aceito pela Meta (wamid) |
| Respostas do formulário | §4 inclui o uso de coexistência (`smb_app_data`, webhooks de histórico/eco); §7 reescrito para demo sem host público |

## 2. Como subir a demo para gravar (depois de reiniciar o PC)

```powershell
& "C:\Program Files\PostgreSQL\17\bin\pg_ctl.exe" -D C:\ProgramData\OmniGestao\meta-review-demo-pg -o "-p 55491 -c listen_addresses=127.0.0.1" -l C:\ProgramData\OmniGestao\meta-review-demo-pg\server.log start
node C:\ProgramData\OmniGestao\meta-review-dev.mjs C:\Projetos\omni-gestao\.worktrees\meta-app-review-013
```
Abrir `http://localhost:3013/login` numa janela anônima, zoom 100%.

## 3. Roteiro de gravação (Founder grava — Win+Alt+R)

Vídeo A — `whatsapp_business_messaging` (60–90 s), legendas em inglês (ver VIDEO_SCRIPTS):
1. Login como revisor (e-mail e senha do arquivo de credenciais; a senha aparece mascarada).
2. WhatsApp HUB › Caixa de Entrada.
3. No **celular do 8812**: enviar ao número de teste **+1 555-646-3865** "Olá, minha ordem de serviço está pronta?" (abre a janela de 24 h).
4. Abrir a conversa "Destinatário de teste (demonstração)", digitar "Olá! Sua OS-DEMO-0001 está pronta para retirada." e enviar.
5. Mostrar a mensagem no HUB e chegando no celular.

Vídeo B — `whatsapp_business_management` (45–75 s): WhatsApp Manager › conta **Test WhatsApp Business
Account** › Criar modelo › Utilidade › `os_pronta_demo` › Português (BR) › corpo
"Olá {{1}}, sua ordem de serviço {{2}} está pronta para retirada." (exemplos "Ana", "OS-DEMO-0001") ›
Enviar. Opcional no fim: mostrar `app.omnigestaopro.tech/dashboard/whatsapp/conectar` (tela de conexão
por Embedded Signup) **sem** clicar em Conectar.

Arquivos: `A-whatsapp_business_messaging.mp4`, `B-whatsapp_business_management.mp4`. Nada de dado real,
token ou senha visível.

## 4. Painel da Meta (app 1474396773642791)

- Configurações › Básico: URL da Política de Privacidade = `https://app.omnigestaopro.tech/privacy`;
  Termos = `https://app.omnigestaopro.tech/terms`; Exclusão de dados = `https://app.omnigestaopro.tech/data-deletion`
  (só depois de as páginas estarem publicadas na AWS).
- App Review › rascunho: só `whatsapp_business_messaging`, `whatsapp_business_management` (+ `public_profile`
  padrão); descrições do FINAL_ANSWERS §4; tratamento de dados com AWS + Vercel + Neon/Databricks + Cloudflare + OpenAI;
  instruções §7; vídeos A/B; atestados; **envio = Founder**.

## 5. Pendências

- Aceite legal do Founder (TEXTOS_LEGAIS_PARA_APROVACAO + deltas desta execução).
- Publicação das páginas na AWS: pacote self-host gerado **desta branch** (`gh workflow run selfhost-linux-release.yml --ref claude/meta-app-review-013 -f deploy_env=production`) — sem merge na `main`, logo **sem deploy na Vercel**; o merge fica para depois.
- Popup da Meta aberto no Browser pane bloqueou a navegação (painel não auditado nesta rodada).
