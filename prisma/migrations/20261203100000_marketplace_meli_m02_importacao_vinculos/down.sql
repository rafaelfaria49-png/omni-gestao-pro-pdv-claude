-- Reversão manual da migration 20261203100000_marketplace_meli_m02_importacao_vinculos.
-- Remove só as três tabelas da M02 (importações, anúncios importados e vínculos); tabelas existentes intactas.
-- Apaga os dados da M02: exportar antes se houver importação real. Auditoria em logs_auditoria permanece.
-- Executar em UMA transação, depois de reverter o app para uma versão sem a M02 (ver manifesto de rollout).
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TABLE IF EXISTS "marketplace_listing_links";
DROP TABLE IF EXISTS "marketplace_external_listings";
DROP TABLE IF EXISTS "marketplace_imports";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261203100000_marketplace_meli_m02_importacao_vinculos';
COMMIT;
