-- Gestor Money · uma operação financeira confirma no máximo uma captura de notificação.
-- Aditiva: índice único em coluna nula (NULLs não colidem). Tabela da 20261221100000, sem uso em produção.
CREATE UNIQUE INDEX "gm_capturas_notificacao_operacaoRef_key" ON "gm_capturas_notificacao"("operacaoRef");
