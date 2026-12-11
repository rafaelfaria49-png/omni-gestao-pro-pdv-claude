-- Reversão de 20261208120000_supervisor_pin_individual (SECURITY-004).
-- Apaga as credenciais/vínculos INDIVIDUAIS: rodar só antes do provisionamento ou com o PIN global
-- reativado em todas as lojas (supervisor_store_policies some junto → volta ao contrato anterior).
-- Depois de rodar: `DELETE FROM "_prisma_migrations" WHERE migration_name = '20261208120000_supervisor_pin_individual';`

BEGIN;
SET LOCAL lock_timeout = '500ms';
DROP TABLE IF EXISTS "supervisor_store_grants";
DROP TABLE IF EXISTS "supervisor_store_policies";
DROP TABLE IF EXISTS "supervisor_credentials";
COMMIT;
