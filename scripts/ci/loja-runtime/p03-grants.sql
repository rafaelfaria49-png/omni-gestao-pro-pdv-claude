-- Permissões que precisam ir JUNTO quando a migration 20261116090000_identificadores_etiquetas_p03 for aplicada num banco em
-- que o sistema entra pelo papel restrito. Ela não traz GRANT, e o gatilho dela em `estoque_produtos` e `vestuario_variantes`
-- grava em `identificador_chaves` como o próprio sistema: sem isto, TODO cadastro, venda ou ajuste de estoque falha.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE identificador_chaves TO omni_runtime_v2;
GRANT SELECT, INSERT, UPDATE ON TABLE identificadores_produto, etiqueta_tentativas TO omni_runtime_v2;
GRANT SELECT, INSERT ON TABLE etiqueta_lotes, identificacao_solicitacoes TO omni_runtime_v2;
