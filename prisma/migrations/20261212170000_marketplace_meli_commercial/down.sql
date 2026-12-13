BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE "meli_commercial_events", "meli_commercial_entries" IN ACCESS EXCLUSIVE MODE;

DO $rollback$
BEGIN
  IF EXISTS (SELECT FROM "meli_commercial_entries") OR EXISTS (SELECT FROM "meli_commercial_events") THEN
    RAISE EXCEPTION 'meli_commercial_rollback_requires_archive';
  END IF;
END
$rollback$;

DROP TABLE "meli_commercial_events", "meli_commercial_entries";
COMMIT;
