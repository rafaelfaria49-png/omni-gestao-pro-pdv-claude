# Login de banco da loja sem poder de dono (`omni_loja_app`)

Estado: **preparado; nada foi aplicado em produção**. Cada passo marcado com 🔒 precisa de autorização específica do dono do projeto.

## Por que trocar

O sistema da loja na AWS entra no banco como `neondb_owner`: dono das tabelas e com `BYPASSRLS`. Para esse login as regras de
linha do PostgreSQL (RLS) não valem, então o financeiro **Pessoal** do Gestor Money é protegido só pelo código
(`lib/gastos/access.ts`). Não há vazamento conhecido: falta a segunda barreira. E, se o sistema for invadido, esse login
apaga tabelas inteiras.

O login novo não é dono, não ignora RLS, não altera estrutura e não apaga o histórico do Clube nem do estoque.

## O que muda

| Peça | O que é |
|---|---|
| `omni_loja_app` | login novo, só da loja na AWS. A senha do `omni_runtime_v2` **não muda** (há conexões ativas nele, provavelmente a Vercel/loja-2) |
| `scripts/selfhost/loja-login-banco.mjs` | roda na estação: confere o banco (só leitura) e cria o login |
| `scripts/selfhost/loja-login-servidor.mjs` → `/usr/local/sbin/omni-loja-login` | roda no servidor: `guardar`, `conferir`, `trocar`, `voltar` |
| `scripts/selfhost/deploy-release.sh` → `/usr/local/sbin/omni-deploy` | uma linha nova, para a trava de schema ler o histórico com o login restrito |

Nenhuma migration, tabela, política ou linha de dado muda. O código do sistema também não: nenhuma tela dependia de ignorar RLS.

**O login "entra" no papel, não só herda.** 32 tabelas (Clube, posição de estoque e tabela de telas) só liberam quem é
`current_user = omni_runtime_v2`. Um login que apenas herda veria essas telas **vazias, sem erro**. Por isso o login tem
`ALTER ROLE … SET role` (funciona a partir do PostgreSQL 17.2; produção é 17.12) e herança desligada: se um dia o papel
não for assumido, aparece erro em vez de tela vazia. O serviço do WhatsApp (`omni_gestor_app`) só herda e não usa essas tabelas;
se passar a usar, precisa do mesmo ajuste.

## Aplicar

`SRV="ssh -i ~/.ssh/omni_production_ed25519 ubuntu@<servidor>"`. Fora do horário de venda. Não rodar junto com uma publicação.

1. **Conferir o banco (só leitura).** Da estação, na `main`. A conexão do dono (painel do Neon) é colada no `read`, que não mostra nem guarda no histórico:
   ```bash
   read -rs OMNI_OWNER_DATABASE_URL; export OMNI_OWNER_DATABASE_URL
   node scripts/selfhost/loja-login-banco.mjs --conferir
   ```
   Só seguir com `"pendencias": []`. `SEM_LEITURA`/`SEM_PERMISSAO` = tabela sem GRANT ao `omni_runtime_v2`;
   `POLITICA_ESCONDE` = tabela que ficaria vazia. Resolver no banco antes; nunca afrouxar a conferência.
   (Em 26/12/2026 foram lidos leitura, inclusão e alteração. O direito de apagar ainda não foi conferido em produção: é aqui.)
2. 🔒 **Instalar as ferramentas no servidor.** Não mexe no que está no ar.
   ```bash
   git show origin/main:scripts/selfhost/deploy-release.sh | $SRV 'sudo install -m 0755 -o root -g root /dev/stdin /usr/local/sbin/omni-deploy'
   git show origin/main:scripts/selfhost/loja-login-servidor.mjs | $SRV 'sudo install -m 0755 -o root -g root /dev/stdin /usr/local/sbin/omni-loja-login'
   $SRV 'sudo omni-deploy applied | wc -l'    # mesmo número de antes
   ```
   Com o `omni-deploy` antigo a loja funcionaria, mas toda publicação seria recusada. O passo 4 reprova se ele não estiver atualizado.
3. 🔒 **Criar o login no Neon.** Escreve no banco: um papel e permissões. A senha vai de um programa para o outro, sem tela e sem arquivo local.
   ```bash
   node scripts/selfhost/loja-login-banco.mjs --confirmar=CRIAR_LOGIN_DA_LOJA | $SRV sudo omni-loja-login guardar
   ```
   → `LOGIN_OK` e `GUARDADO: nada mudou no ar`. Se a conexão cair no meio, repetir com `--trocar-senha` (só enquanto a loja não usa o login).
4. **Conferir sem trocar (só leitura):** `$SRV sudo omni-loja-login conferir`. Entra com o login novo pelo mesmo caminho da loja (pooler)
   e compara, tabela por tabela com RLS, o que ele e o dono enxergam → `CONFERIDO: pronto para trocar`.
   Se aparecer `AVISO: ainda levam a senha do dono: …`, procurar cada nome no código e, se o sistema não usa, tirar do `runtime.env` antes do passo 5.
5. 🔒 **Trocar:** `$SRV sudo omni-loja-login trocar`. Confere de novo, troca usuário e senha em `DATABASE_URL` e `DIRECT_URL`
   (servidor, banco e parâmetros ficam iguais), reinicia (~5 s) e espera a loja responder. Se não subir, **volta sozinho**.
6. **Provar na loja.** O teste automático de saúde não consulta o banco, então abrir as telas é obrigatório:
   uma venda e o fechamento do caixa; uma O.S.; Cadastros › Preços de telas; Clube no cadastro de um cliente que já participa;
   Financeiro; Gestor Money na Empresa **e** no Pessoal do dono. Depois:
   ```bash
   $SRV 'sudo journalctl -u omni-gestao --since "30 min ago" | grep -c "permission denied\|row-level security"'   # esperado: 0
   $SRV 'sudo omni-deploy applied | wc -l'                                                                       # mesmo número do passo 2
   ```
   Repetir a primeira linha no fim do dia e no dia seguinte.

## Voltar

`$SRV sudo omni-loja-login voltar` (~5 s, sem perda de dado). Repõe só as duas linhas, então funciona também depois de uma publicação nova.
Voltar o `runtime.env` inteiro de um backup **não** serve: traria um `OMNI_GIT_COMMIT_SHA` antigo e a loja não subiria.

Usar se aparecer `permission denied`, tela vazia que não deveria, ou qualquer erro novo sem explicação. O login criado pode ficar parado;
para bloqueá-lo de vez: `ALTER ROLE omni_loja_app NOLOGIN` (🔒).

## Depois de uma semana sem voltar

- 🔒 Apagar `/etc/omni-gestao/loja-login.anterior`: é a última cópia da conexão do dono no servidor (0600, só root). A partir daí,
  voltar exige pegar a conexão no painel do Neon.
- Trocar a senha do `neondb_owner` é outra decisão: levantar antes quem mais a usa.

## O que passa a valer depois da troca

- **Tabela nova precisa de GRANT na própria migration** (`GRANT … TO omni_runtime_v2`) e, se tiver RLS, de política que o inclua. Hoje o login dono
  esconde esse esquecimento; depois da troca, a tela quebra. O grupo `loja` do CI reprova antes.
- **P03 (identificadores e etiquetas), pendente de propósito:** a migration não traz GRANT, e o gatilho dela em `estoque_produtos` grava em
  tabela nova. Aplicada sozinha depois da troca, **todo cadastro, venda e ajuste de estoque falha**. Aplicar junto `scripts/ci/loja-runtime/p03-grants.sql`.
- **Migrations e backup** continuam com a conexão do dono, da estação, como em `MIGRATIONS.md`. O servidor deixa de ter essa conexão.
- **`transfer-runtime-env.sh --apply`** traz a `DATABASE_URL` do arquivo enviado. Se for usado, rodar `omni-loja-login trocar` em seguida.
- **Senha nova do login:** `--confirmar=CRIAR_LOGIN_DA_LOJA --trocar-senha` + `guardar` + `trocar`, em seguida: entre o primeiro e o último a loja fica sem banco.

## O que esta barreira não faz

- Não separa uma loja da outra: as políticas aceitam qualquer linha com loja preenchida. Isso continua no código (`storeId`).
- Tabelas pessoais **sem** RLS continuam protegidas só pelo código: `gm_assist_*` (menos `gm_assist_web_conversas`), `gm_dispositivo*`,
  `gm_capturas_notificacao` e `logs_auditoria`.
- `financeiro_perfil_membros_eventos` só mostra linhas com loja; o histórico de membros de um perfil Pessoal não apareceria. Hoje nenhuma tela o lê.
- A Vercel (loja-2) não é tocada.

## Como foi provado

PostgreSQL 17 descartável, migrations reais e o alcance que o `omni_runtime_v2` tinha em produção em 26/12/2026.

- **No CI, sempre:** grupo `loja` de `scripts/ci/run-gestor-money-pg-suites.mjs`, 121 testes entrando com `omni_loja_app`: identidade, alcance de cada
  tabela × uso no código, RLS, e as suítes de comercial (vendas, O.S., custos, aparelhos) e de trocas.
- **Uma vez, na estação (28/12/2026):** as suítes PostgreSQL do repositório rodaram duas vezes no mesmo banco, com o dono e com o login novo: O.S. V3/V4, caixa,
  PIN do supervisor, aparelhos, documentos, comercial, trocas, Clube e posição de estoque. Nenhum fluxo do sistema falhou só com o login novo. As diferenças foram todas do teste:
  8 medem espera por `pg_stat_activity`, que o papel não enxerga (passam com essa leitura liberada); 4 esperam a mensagem do gatilho de registro imutável, mas agora a
  permissão recusa antes; as outras alteram a estrutura do banco dentro do próprio teste (aparelhos 1, Clube 1, estoque 3 e as suítes inteiras de enum da O.S., título legado e telas).
- **Não provado:** o Neon real, o pooler dele e as telas no navegador. É o que os passos 1, 4 e 6 conferem.

## Matriz de permissões

O login alcança 100% do que o código usa. O sistema web cita 203 tabelas; `node scripts/ci/loja-runtime/mapa-tabelas.mjs` lista por tabela.

| Alcance do login | Tabelas |
|---|---|
| Lê, inclui, altera e apaga | todas as que não estão abaixo |
| Lê, inclui e altera | `loyalty_lots`, `loyalty_members`, `gm_capturas_notificacao`, `gm_dispositivo_pareamentos`, `gm_dispositivos` |
| Só lê e inclui (histórico, de propósito) | `loyalty_audit_logs`, `loyalty_consents`, `loyalty_ledger_entries`, `loyalty_tier_history`, `stock_physical_ledger_lines`, `stock_position_observations`, `gm_dispositivo_eventos` |
| Só lê, e vem vazia | `gastos_origens_canal` (o PostgreSQL exige a leitura por causa de uma política do serviço do WhatsApp; o sistema web não usa) |
| Nada | `whatsapp_canais`, `whatsapp_gestao_inbox`, `gastos_jobs` (o webhook do Gestor Money entra com outro login, `omni_gastos_ingress`); `gastos_job_eventos`, `gastos_worker_pulsos` (só o serviço); `_prisma_migrations` (só a trava do `omni-deploy`, fora do papel) |
| P03, quando existir | `identificador_chaves` tudo; `identificadores_produto`, `etiqueta_tentativas` lê, inclui e altera; `etiqueta_lotes`, `identificacao_solicitacoes` lê e inclui |

O que cada módulo faz, lido do código (`mapa-tabelas.mjs --matriz`, 28/12/2026). "Só inclui" = nunca altera.

| Módulo | Só lê | Lê e grava | Lê, grava e apaga |
|---|---|---|---|
| **Acesso, lojas e administração** | `clientes_importados`, `estoque_produtos`, `ordens_servico`, `sessoes_caixa`, `solicitacoes_teste_comercial`, `tecnicos` | `admin_users`, `categorias_produto`, `financial_accounts`, `logs_auditoria` (só inclui), `store_settings`, `supervisor_credentials`, `supervisor_store_grants`, `supervisor_store_policies`, `users` | `admin_sessions`, `admin_user_stores`, `stores` |
| **Aparelhos (IMEI)** | `clientes_importados`, `comercial_perfis_unidade`, `contas_receber_titulos`, `fornecedores`, `ordens_servico`, `store_settings`, `stores` | `aparelhos_aquisicoes`, `aparelhos_documentos`, `aparelhos_eventos` (só inclui), `aparelhos_fisicos`, `aparelhos_fotos` (só inclui), `aparelhos_politicas_loja`, `aparelhos_sequencias`, `aparelhos_vendas`, `catalogo_aparelhos_loja_modelos`, `contas_pagar_titulos` (só inclui), `estoque_produtos`, `vendas` | `aparelhos_identificadores`, `catalogo_aparelhos_loja_compat` |
| **Assistentes e IA** | `caixa_operacoes`, `clientes_importados`, `estoque_produtos`, `movimentacoes_financeiras`, `ordens_servico`, `sessoes_caixa`, `stores` | `Usage` (só inclui), `ia_conversations`, `ia_messages`, `logs_auditoria` (só inclui), `marketing_ia_posts` (só inclui), `marketing_media_jobs`, `omni_agent_automation_runs` (só inclui), `omni_agent_commands`, `omni_agent_memories`, `store_settings`, `users` | `marketing_posts`, `omni_agent_automations`, `omni_agent_configs` |
| **Cadastros** | `categorias_produto`, `financial_transactions`, `marketplace_listings`, `marketplace_product_links`, `ordem_servico_item`, `ordens_servico`, `store_settings`, `stores`, `venda_itens`, `vendas` | `categorias_cadastro`, `equipamentos_modelos`, `fornecedores`, `logs_auditoria` (só inclui), `marcas_cadastro`, `servicos`, `tecnicos` | `clientes_importados`, `estoque_produtos`, `product_media` |
| **Clube (fidelidade)** | `admin_user_stores`, `admin_users`, `clientes_importados`, `contas_receber_titulos`, `estoque_produtos`, `ordens_servico`, `stores`, `users` | `loyalty_accrual_requests`, `loyalty_alerts`, `loyalty_audit_logs` (só inclui), `loyalty_benefit_uses`, `loyalty_campaigns`, `loyalty_consents` (só inclui), `loyalty_events` (só inclui), `loyalty_ledger_entries` (só inclui), `loyalty_lots`, `loyalty_members`, `loyalty_pending_offers`, `loyalty_portal_challenges`, `loyalty_portal_codes`, `loyalty_portal_credentials`, `loyalty_portal_passkeys`, `loyalty_portal_rate_limits`, `loyalty_portal_sessions`, `loyalty_programs`, `loyalty_reconciliation_runs`, `loyalty_referrals`, `loyalty_rules_versions`, `loyalty_tier_history` (só inclui) | — |
| **Comercial** | `aparelhos_identificadores`, `carteiras_financeiras`, `clientes_importados`, `contas_receber_titulos`, `fornecedores`, `gastos`, `movimentacoes_estoque`, `sessoes_caixa`, `store_settings`, `stores` | `aparelhos_aquisicoes` (só inclui), `aparelhos_eventos` (só inclui), `aparelhos_fisicos`, `aparelhos_vendas` (só inclui), `caixa_regularizacoes` (só inclui), `clientes_creditos` (só inclui), `comercial_custos_lancamentos`, `comercial_custos_origens` (só inclui), `comercial_perfis_unidade`, `comercial_vendas_custos` (só inclui), `contas_pagar_titulos` (só inclui), `estoque_produtos`, `logs_auditoria` (só inclui), `movimentacoes_financeiras`, `ordens_servico`, `vendas` | — |
| **Contador** | `alocacoes_pagamento`, `caixa_operacoes`, `contas_pagar_titulos`, `contas_receber_titulos`, `devolucoes_venda`, `estoque_produtos`, `movimentacoes_financeiras`, `notas_fiscais`, `pagamentos_financeiros`, `sessoes_caixa`, `stores`, `venda_itens`, `vendas` | `contador_acessos`, `contador_comentarios` (só inclui), `contador_competencias`, `contador_convites`, `contador_documentos`, `contador_eventos` (só inclui), `contador_guias`, `contador_obrigacoes`, `contador_pacote_itens` (só inclui), `contador_pacotes` (só inclui), `contador_sessoes_externas`, `contador_usuarios` | `contador_obrigacao_templates` |
| **Estoque e inventário** | `aparelhos_fisicos`, `aparelhos_identificadores`, `devolucoes_venda`, `vestuario_cores`, `vestuario_grade_tamanhos`, `vestuario_grades`, `vestuario_produtos_grade` | `depositos`, `estoque_produtos`, `inventario_contagens`, `inventario_sessoes`, `movimentacoes_estoque` (só inclui), `produto_depositos`, `stock_atomic_balances`, `stock_atomic_cohorts` (só inclui), `stock_atomic_commands`, `stock_physical_ledger_lines` (só inclui), `stock_position_holds`, `stock_position_observations` (só inclui), `stock_position_products` (só inclui), `stock_positions`, `vestuario_variantes` | — |
| **Financeiro** | `clientes_creditos`, `clientes_importados`, `devolucoes_venda`, `estoque_produtos`, `financeiro_perfis`, `fornecedores`, `movimentacoes_estoque`, `ordens_servico`, `usos_credito_cliente`, `vendas` | `auditorias_financeiras` (só inclui), `caixa_operacoes` (só inclui), `carteiras_financeiras`, `conciliacoes_financeiras`, `contas_pagar_titulos`, `contas_receber_titulos`, `fechamentos_financeiros`, `logs_auditoria` (só inclui), `sessoes_caixa` | `movimentacoes_financeiras` |
| **Fiscal** | `clientes_importados`, `estoque_produtos`, `stores`, `venda_itens` | `certificados_digitais`, `configuracoes_fiscais_loja`, `eventos_fiscais`, `fiscal_emissao_jobs`, `fiscal_logs` (só inclui), `notas_fiscais`, `notas_fiscais_itens` (só inclui), `series_fiscais`, `vendas` | — |
| **Gestor Money** | `caixa_operacoes`, `clientes_importados`, `devolucoes_venda`, `fechamentos_financeiros`, `fornecedores`, `gm_assist_respostas`, `ordens_servico`, `stores`, `venda_itens`, `vendas`, `whatsapp_phone_numbers` | `admin_user_stores`, `admin_users`, `alocacoes_pagamento`, `carteiras_financeiras`, `cartoes_ciclos`, `cartoes_instrumentos`, `cartoes_limites_eventos` (só inclui), `categorias_gastos`, `contas_pagar_titulos`, `contas_receber_titulos`, `documentos_gastos`, `documentos_vinculos` (só inclui), `financeiro_operacao_eventos` (só inclui), `financeiro_operacoes`, `financeiro_perfil_membros`, `financeiro_perfis`, `gastos`, `gastos_jobs` (só inclui), `gastos_outbox` (só inclui), `gastos_revisoes`, `gm_assist_desafios`, `gm_assist_eventos` (só inclui), `gm_assist_vinculos`, `gm_assist_web_conversas`, `gm_capturas_notificacao`, `gm_dispositivo_eventos` (só inclui), `gm_dispositivo_pareamentos`, `gm_dispositivos`, `logs_auditoria` (só inclui), `movimentacoes_financeiras`, `pagamentos_financeiros`, `store_settings`, `whatsapp_canais`, `whatsapp_gestao_inbox` (só inclui) | — |
| **Marketplace** | `estoque_produtos` | `logs_auditoria` (só inclui), `marketplace_connections`, `marketplace_product_links`, `marketplace_sync_logs` (só inclui), `stores` | — |
| **Operações (OS)** | `estoque_produtos`, `fechamentos_financeiros`, `movimentacoes_financeiras`, `servicos`, `store_settings`, `stores` | `auditorias_financeiras` (só inclui), `caixa_operacoes` (só inclui), `clientes_creditos` (só inclui), `clientes_importados`, `contas_receber_titulos`, `garantia_ordem_servico`, `logs_auditoria` (só inclui), `ordens_servico`, `sessoes_caixa`, `venda_itens` (só inclui), `vendas` (só inclui) | `ordem_servico_item` |
| **Outros** | `admin_users`, `categorias_cadastro`, `clientes_importados`, `contas_receber_titulos`, `devolucoes_venda`, `estoque_produtos`, `financial_attachments`, `garantia_ordem_servico`, `itens_devolucao_venda`, `ordem_servico_item`, `stores`, `venda_itens`, `whatsapp_automations` | `CreditPurchase` (só inclui), `Usage` (só inclui), `financial_accounts`, `financial_transactions`, `fornecedores`, `ledger_snapshots`, `logs_auditoria` (só inclui), `ordens_servico` (só inclui), `pdv_terminais`, `users`, `vendas`, `whatsapp_automation_logs` (só inclui) | `financial_categories` |
| **PDV, vendas e caixa** | `aparelhos_fisicos`, `aparelhos_vendas`, `carteiras_financeiras`, `clientes_importados`, `contas_pagar_titulos`, `movimentacoes_estoque`, `pdv_terminais`, `stock_atomic_cohorts`, `store_settings`, `vestuario_produtos_grade` | `auditorias_financeiras` (só inclui), `caixa_operacoes` (só inclui), `clientes_creditos`, `contas_receber_titulos`, `devolucoes_venda`, `estoque_produtos`, `itens_devolucao_venda` (só inclui), `logs_auditoria` (só inclui), `series_venda`, `sessoes_caixa`, `stock_atomic_commands`, `stores`, `usos_credito_cliente` (só inclui), `vendas`, `whatsapp_contacts` (só inclui), `whatsapp_conversations`, `whatsapp_messages` (só inclui) | `movimentacoes_financeiras`, `venda_itens` |
| **Pessoas** | `admin_user_stores`, `admin_users`, `stores`, `tecnicos` | `dp_acessos`, `dp_auditorias` (só inclui), `dp_contrato_versoes`, `dp_documentos` (só inclui), `dp_empregador_versoes`, `dp_empregadores`, `dp_estabelecimento_versoes`, `dp_estabelecimentos`, `dp_pessoa_tecnicos` (só inclui), `dp_pessoa_usuarios` (só inclui), `dp_pessoa_versoes` (só inclui), `dp_pessoas`, `dp_unidades_vinculo` (só inclui), `dp_vinculos` | — |
| **Relatórios e painel** | `aparelhos_fisicos`, `aparelhos_vendas`, `caixa_operacoes`, `carteiras_financeiras`, `categorias_produto`, `clientes_importados`, `conciliacoes_financeiras`, `contas_pagar_titulos`, `contas_receber_titulos`, `devolucoes_venda`, `estoque_produtos`, `garantia_ordem_servico`, `itens_devolucao_venda`, `movimentacoes_financeiras`, `ordem_servico_item`, `ordens_servico`, `sessoes_caixa`, `stores`, `tecnicos`, `venda_itens`, `vendas`, `whatsapp_conversations`, `whatsapp_messages` | — | — |
| **Tabela de telas e Compat** | `catalogo_aparelhos_loja_modelos`, `devolucoes_venda`, `estoque_produtos`, `itens_devolucao_venda`, `movimentacoes_estoque`, `vendas` | `compat_cores_loja`, `compat_preferencias_loja`, `logs_auditoria` (só inclui), `telas_config_loja` | `compat_fileiras`, `compat_localizacoes`, `compat_paineis`, `telas_precos_modelos` |
| **Vestuário e etiquetas** | `identificador_chaves` | `estoque_produtos`, `etiqueta_lotes` (só inclui), `etiqueta_tentativas`, `identificacao_solicitacoes` (só inclui), `identificadores_produto`, `logs_auditoria` (só inclui), `vestuario_cores`, `vestuario_grade_tamanhos`, `vestuario_grades`, `vestuario_produtos_grade`, `vestuario_variantes` | — |
| **WhatsApp** | `admin_user_stores`, `clientes_importados`, `estoque_produtos`, `garantia_ordem_servico`, `ledger_snapshots`, `ordens_servico`, `product_media`, `stores`, `vendas` | `admin_users`, `logs_auditoria` (só inclui), `whatsapp_ai_settings`, `whatsapp_automation_logs` (só inclui), `whatsapp_automations`, `whatsapp_contacts`, `whatsapp_conversations`, `whatsapp_messages`, `whatsapp_phone_numbers` | `whatsapp_conversa_etiquetas`, `whatsapp_etiquetas`, `whatsapp_pending_actions`, `whatsapp_quick_replies` |
