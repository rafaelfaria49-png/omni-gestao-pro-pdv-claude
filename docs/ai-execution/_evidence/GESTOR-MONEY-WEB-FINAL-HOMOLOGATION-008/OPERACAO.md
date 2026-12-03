# Operação do Gestor Money na RafaCell

## R2 privado

A [PR #426](https://github.com/rafaelfaria49-png/omni-gestao-pro-pdv-claude/pull/426) registrou a prova de privacidade, escopo e transporte com credenciais do ambiente produtivo. O deploy `3e45d60` está `READY`, com `MIGRATION_SKIPPED` e o armazenamento Gestor Money desligado. A troca preventiva é do token de auditoria Cloudflare. Preserve o bucket, as chaves S3 e as variáveis compartilhadas com o Contador HUB.

1. No Cloudflare, crie um API Token com `Account → Workers R2 Storage → Read`, limitado à conta do bucket existente. Registre o nome, o identificador e a validade do token anterior para a revogação. [Permissões de API](https://developers.cloudflare.com/fundamentals/api/reference/permissions/) · [Tokens da conta](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/).
2. No projeto Vercel `omni-gestao-pro`, substitua `CLOUDFLARE_R2_AUDIT_API_TOKEN` diretamente no painel, como **Sensitive** e com alvo **Production**. Mantenha a flag de armazenamento do Gestor Money ausente ou desligada. Guarde apenas os metadados da alteração. Evite copiar o token para terminal, chat, arquivo local ou log.
3. Reutilize a sonda da PR #426 em build isolado de alvo Production, sem promoção para domínios. Deixe o Vercel injetar os valores Sensitive. Defina `GESTOR_MONEY_STORAGE_G003_ENABLED=true` somente no processo da sonda e execute `npx tsx scripts/verify-gestor-money-ai-storage.ts --r2-roundtrip`, sem `--ai-check`. O probe cria e remove apenas o próprio objeto sintético, sem acessar o banco.
4. Exija evidência do inventário de buckets e do escopo dos tokens. Confirme `r2.dev` desligado, zero domínios públicos, acesso anônimo negado, criação exclusiva, bloqueio de sobrescrita, integridade SHA-256, TTL assinado de até 60 s, `private, no-store` e limpeza. Se o inventário por jurisdição for inconclusivo, exija a prova autoritativa da política e de correspondência do bucket e da credencial S3, conforme a PR #426.
5. Com o novo token validado, revogue o anterior no Cloudflare e confirme o estado pelo painel. Reaproveite a sonda em modo somente leitura, sem `--r2-roundtrip`, para confirmar que o novo segue operante. Registre horários e o resultado sem valores de credenciais. Mantenha a flag desligada se qualquer gate falhar.
6. Após o gate, ative `GESTOR_MONEY_STORAGE_G003_ENABLED=true` em Production e prepare o redeploy do commit aprovado sem promover. Confirme `READY`, `MIGRATION_SKIPPED`, o alvo de runtime NOBYPASSRLS, a privacidade do bucket e os probes de saúde. Promova o deployment validado. Em sessão autenticada da RafaCell, valide upload de um comprovante legítimo autorizado de até 3 MiB e download com integridade. Confirme que a aplicação exige sessão e recusa acesso a partir do outro perfil, sem criar lançamento fictício. Mantenha documento e URL assinada fora dos logs.
7. Em caso de falha, desligue a flag e redeploye o commit aprovado, preservando o token novo. Se precisar de rollback imediato, use um deployment validado em que o armazenamento já estava desligado. Revise as rotas de comprovantes e a saúde do Contador HUB antes de encerrar.

## WhatsApp compartilhado e worker Windows

Use o [piloto Founder da PR #425](../GESTOR-MONEY-WHATSAPP-SHARED-PILOT-006/PILOTO_FOUNDER.md) e os scripts existentes da PR #424. Acompanhe a elegibilidade separadamente da web. Enquanto a Meta estiver pendente, mantenha todas as flags de WhatsApp desligadas, o canal financeiro inativo e o Business App 0730 no Galaxy A16.

| Local | Variáveis e finalidade |
| --- | --- |
| Aplicação | `GESTOR_MONEY_ENABLED=true` e `GESTOR_MONEY_PILOT_STORE_IDS` com a RafaCell existente. Para uma ativação futura autorizada, `GESTOR_MONEY_WHATSAPP_GESTAO=ligado` e `GESTOR_MONEY_WHATSAPP_ENVIO_REAL=habilitado` são gates distintos. |
| Tupla Founder no app e worker | `GESTOR_MONEY_WHATSAPP_PILOTO_FOUNDER=ligado`, `GESTOR_MONEY_WHATSAPP_PILOTO_PRIVACIDADE=founder-app-exclusivo-v1`, `GESTOR_MONEY_WHATSAPP_PILOTO_USER_ID`, `GESTOR_MONEY_WHATSAPP_PILOTO_REMETENTE` e `GESTOR_MONEY_WHATSAPP_PILOTO_DESTINO`. Inclua `GESTOR_MONEY_WHATSAPP_PILOTO_PHONE_ID`, `GESTOR_MONEY_WHATSAPP_PILOTO_WABA_ID` e `GESTOR_MONEY_WHATSAPP_PILOTO_APP_ID` somente após conferência no ambiente alvo. |
| Callback financeiro | `GESTOR_MONEY_WHATSAPP_APP_SECRET`, `GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN`, `GESTOR_MONEY_WHATSAPP_NUMERO_EXIBICAO` e `GESTOR_MONEY_INGRESS_DATABASE_URL` com papel `omni_gastos_ingress`. Preserve o webhook do atendimento comercial. |
| Worker | `GASTOS_WORKER_DATABASE_URL` com `omni_gastos_worker`, `GASTOS_WORKER_ASSISTENTE=ligado` e `GASTOS_WORKER_APP_DATABASE_URL` com o runtime autorizado NOBYPASSRLS, sem propriedade de tabelas e no mesmo banco. `WHATSAPP_CANAL_TOKEN_FOUNDER_SHARED` é provisionado no worker para o futuro transporte Meta. Use `GASTOS_WORKER_ENV=teste` e `GASTOS_WORKER_MODE=SIMULADO` em loopback para exercitar o assistente. O modo `OFICIAL` requer homologação ou produção e os gates de envio. Alvos remotos exigem TLS e `GASTOS_WORKER_APPROVED_DATABASE`. Produção exige também `GASTOS_WORKER_PROD_CONFIRMED=true` após autorização. |
| Operador | `GASTOS_OPERATOR_DATABASE_URL` com `omni_gastos_operator`, reservado aos comandos operacionais. `register-channel` cria o registro GESTAO inativo com `--cred-ref=WHATSAPP_CANAL_TOKEN_FOUNDER_SHARED`. `activate-channel` e `deactivate-channel` exigem ID e versão corrente. `reconcile` exige evidência verificada. |

Use o equipamento Windows já disponível com Node 24 e as dependências do lockfile. Injete credenciais pelo gerenciador do ambiente no processo filho. Para medir saúde, rode o comando a partir do checkout aprovado. O relatório exige pulso ativo nos últimos 60 s.

```powershell
node --conditions=react-server --import ./workers/gastos/react-server-preload.mjs --import tsx workers/gastos/index.ts --health
```

Para validar sem Meta, use a configuração SIMULADO de teste e substitua `--health` por `--once` para um ciclo. Remova o argumento para a execução contínua. Comece com `GASTOS_WORKER_CONCURRENCY=1` e as janelas padrão de polling, lease, timeout e shutdown. Pare com Ctrl+C e aguarde o encerramento. Preserve leases e registros pendentes quando houver interrupção. Acompanhe pulso, fila pendente, itens estacionados, reprocessamentos, consumo de banco, mídia e franquia do provedor. Use só códigos e métricas agregadas nos logs. Reconcilie envios incertos com evidência antes de retentar.

Antes da futura ativação, confirme no WhatsApp Manager o 0730 elegível a Coexistence, WABA exclusiva do destino e só o app financeiro inscrito, IDs reais, outro remetente já controlado pelo Founder e a autorização G007. Revise dispositivos vinculados, notificações, backups e espelhamento do histórico. Confirme franquia e custo do transporte e da IA. Exija autorização específica para qualquer cadastro, alteração do callback ou primeiro envio real. Se mudar a topologia ou o acesso ao número, suspenda o piloto e reavalie a privacidade.

Em rollback autorizado, desligue os gates de ingresso e envio do Gestor Money, revogue o vínculo do Founder, pare o worker e use `deactivate-channel --canal-id=… --versao=…` no papel de operador. Preserve o 0730 no aplicativo, o atendimento comercial e o Gestor Money na web.
