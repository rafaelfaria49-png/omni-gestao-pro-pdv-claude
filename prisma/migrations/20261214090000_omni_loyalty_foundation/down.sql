-- Reversão de 20261214090000_omni_loyalty_foundation (OMNI LOYALTY · C1).
-- Apaga TODAS as tabelas do Clube (saldos, lotes, ledger, campanhas). Rodar só em banco sem dados do
-- Clube ou com exportação aprovada. Não toca nenhuma tabela pré-existente.
-- Depois de rodar: DELETE FROM "_prisma_migrations" WHERE migration_name = '20261214090000_omni_loyalty_foundation';

BEGIN;
SET LOCAL lock_timeout = '500ms';
DROP TABLE IF EXISTS "loyalty_reconciliation_runs";
DROP TABLE IF EXISTS "loyalty_alerts";
DROP TABLE IF EXISTS "loyalty_audit_logs";
DROP TABLE IF EXISTS "loyalty_events";
DROP TABLE IF EXISTS "loyalty_accrual_requests";
DROP TABLE IF EXISTS "loyalty_portal_sessions";
DROP TABLE IF EXISTS "loyalty_portal_codes";
DROP TABLE IF EXISTS "loyalty_referrals";
DROP TABLE IF EXISTS "loyalty_benefit_uses";
DROP TABLE IF EXISTS "loyalty_campaigns";
DROP TABLE IF EXISTS "loyalty_tier_history";
DROP TABLE IF EXISTS "loyalty_ledger_entries";
DROP TABLE IF EXISTS "loyalty_lots";
DROP TABLE IF EXISTS "loyalty_consents";
DROP TABLE IF EXISTS "loyalty_members";
DROP TABLE IF EXISTS "loyalty_rules_versions";
DROP TABLE IF EXISTS "loyalty_programs";
DROP FUNCTION IF EXISTS "loyalty_same_scope_guard"();
DROP FUNCTION IF EXISTS "loyalty_member_store_guard"();
DROP FUNCTION IF EXISTS "loyalty_member_guard"();
DROP FUNCTION IF EXISTS "loyalty_lot_guard"();
DROP FUNCTION IF EXISTS "loyalty_rules_version_guard"();
DROP FUNCTION IF EXISTS "loyalty_append_only"();
COMMIT;
