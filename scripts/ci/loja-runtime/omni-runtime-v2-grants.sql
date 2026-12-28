-- Só para PostgreSQL descartável: reproduz em `omni_runtime_v2` o alcance que ele tem em produção (leitura de 26/12/2026).
-- Nunca aplicar em banco real. O papel precisa existir ANTES das migrations: as de dezembro/2026 em diante (Clube,
-- posição de estoque, Gestor Money no celular, tabela de telas) dão o próprio GRANT, e é isso que vale em produção.
--
-- LISTA CONGELADA de propósito. Tabela nova NÃO entra aqui: a migration dela dá o GRANT ao `omni_runtime_v2`.
-- Sem isso a tela quebraria na loja, e `test/loja-runtime/papel-restrito.postgres.test.ts` reprova antes.
-- As 5 tabelas da P03 (identificadores e etiquetas) ficam de fora: a migration está pendente em produção e não traz GRANT.
GRANT USAGE ON SCHEMA public TO omni_runtime_v2;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO omni_runtime_v2;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "CreditPurchase", "Usage", admin_sessions, admin_user_stores, admin_users, alocacoes_pagamento, aparelhos_aquisicoes,
  aparelhos_documentos, aparelhos_eventos, aparelhos_fisicos, aparelhos_fotos, aparelhos_identificadores,
  aparelhos_politicas_loja, aparelhos_sequencias, aparelhos_vendas, app_loja_settings, auditorias_financeiras,
  caixa_operacoes, caixa_regularizacoes, carteiras_financeiras, cartoes_ciclos, cartoes_instrumentos,
  cartoes_limites_eventos, catalogo_aparelhos_loja_compat, catalogo_aparelhos_loja_modelos, categorias_cadastro,
  categorias_gastos, categorias_produto, certificados_digitais, clientes_creditos, clientes_importados,
  comercial_custos_lancamentos, comercial_custos_origens, comercial_perfis_unidade, comercial_vendas_custos,
  compat_cores_loja, compat_fileiras, compat_localizacoes, compat_paineis, compat_preferencias_loja,
  conciliacoes_financeiras, configuracoes_fiscais_loja, contador_acessos, contador_comentarios,
  contador_competencias, contador_convites, contador_documentos, contador_eventos, contador_guias,
  contador_obrigacao_templates, contador_obrigacoes, contador_pacote_itens, contador_pacotes,
  contador_sessoes_externas, contador_usuarios, contas_pagar_titulos, contas_receber_titulos, depositos,
  devolucoes_venda, documentos_gastos, documentos_vinculos, dp_acessos, dp_auditorias, dp_contrato_versoes,
  dp_documentos, dp_empregador_versoes, dp_empregadores, dp_estabelecimento_versoes, dp_estabelecimentos,
  dp_pessoa_tecnicos, dp_pessoa_usuarios, dp_pessoa_versoes, dp_pessoas, dp_unidades_vinculo, dp_vinculos,
  equipamentos_modelos, estoque_produtos, eventos_fiscais, fechamentos_financeiros, financeiro_operacao_eventos,
  financeiro_operacoes, financeiro_perfil_membros, financeiro_perfil_membros_eventos, financeiro_perfis,
  financial_accounts, financial_attachments, financial_categories, financial_transactions, fiscal_emissao_jobs,
  fiscal_logs, fornecedores, garantia_ordem_servico, gastos, gastos_outbox, gastos_revisoes, gm_assist_conversas,
  gm_assist_desafios, gm_assist_eventos, gm_assist_mensagens, gm_assist_respostas, gm_assist_vinculos,
  gm_assist_web_conversas, ia_conversations, ia_messages, inventario_contagens, inventario_sessoes,
  itens_devolucao_venda, ledger_snapshots, logs_auditoria, marcas_cadastro, marketing_ia_posts, marketing_media_jobs,
  marketing_posts, marketplace_connections, marketplace_listings, marketplace_product_links, marketplace_sync_logs,
  movimentacoes_estoque, movimentacoes_financeiras, notas_fiscais, notas_fiscais_itens, omni_agent_automation_runs,
  omni_agent_automations, omni_agent_commands, omni_agent_configs, omni_agent_memories, ordem_servico_item,
  ordens_servico, pagamentos_financeiros, pdv_terminais, product_media, produto_depositos, series_fiscais,
  series_venda, servicos, sessoes_caixa, solicitacoes_teste_comercial, store_settings, stores,
  supervisor_credentials, supervisor_store_grants, supervisor_store_policies, tecnicos, users, usos_credito_cliente,
  venda_itens, vendas, vestuario_cores, vestuario_grade_tamanhos, vestuario_grades, vestuario_produtos_grade,
  vestuario_variantes, whatsapp_ai_settings, whatsapp_automation_logs, whatsapp_automations, whatsapp_contacts,
  whatsapp_conversa_etiquetas, whatsapp_conversations, whatsapp_etiquetas, whatsapp_messages,
  whatsapp_pending_actions, whatsapp_phone_numbers, whatsapp_quick_replies
TO omni_runtime_v2;
-- Fila e canal do Gestor Money no WhatsApp: só os logins próprios do serviço. `gastos_origens_canal` é legível (sem linha
-- visível) porque políticas de `financeiro_operacoes` e `gastos_outbox` a citam e o PostgreSQL confere a permissão antes.
GRANT SELECT ON TABLE gastos_origens_canal TO omni_runtime_v2;
