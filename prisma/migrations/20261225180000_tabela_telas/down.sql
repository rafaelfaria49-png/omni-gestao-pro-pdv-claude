-- Reversão de 20261225180000_tabela_telas: apaga só as duas tabelas criadas por ela (e os preços nelas).
BEGIN;
DROP TABLE IF EXISTS "telas_precos_modelos";
DROP TABLE IF EXISTS "telas_config_loja";
COMMIT;
