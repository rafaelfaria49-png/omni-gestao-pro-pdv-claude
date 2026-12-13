BEGIN;
-- CreateTable
CREATE TABLE "meli_commercial_entries" (
    "storeId" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meli_commercial_entries_pkey" PRIMARY KEY ("storeId","sellerId","appId","id","revision")
);

-- CreateTable
CREATE TABLE "meli_commercial_events" (
    "storeId" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "mutationId" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "diagnostic" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "meli_commercial_events_pkey" PRIMARY KEY ("storeId","sellerId","appId","mutationId")
);

-- CreateIndex
CREATE INDEX "meli_commercial_queue_idx" ON "meli_commercial_entries"("storeId", "sellerId", "appId", "state", "updatedAt");

-- CreateIndex
CREATE INDEX "meli_commercial_audit_idx" ON "meli_commercial_events"("storeId", "sellerId", "appId", "entryId", "createdAt");

-- AddForeignKey
ALTER TABLE "meli_commercial_entries" ADD CONSTRAINT "meli_commercial_entries_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meli_commercial_events" ADD CONSTRAINT "meli_commercial_events_storeId_sellerId_appId_entryId_revi_fkey" FOREIGN KEY ("storeId", "sellerId", "appId", "entryId", "revision") REFERENCES "meli_commercial_entries"("storeId", "sellerId", "appId", "id", "revision") ON DELETE CASCADE ON UPDATE RESTRICT;

ALTER TABLE "meli_commercial_entries"
  ADD CONSTRAINT "meli_commercial_synthetic_app_ck" CHECK ("appId" = '99990001'),
  ADD CONSTRAINT "meli_commercial_revision_ck" CHECK ("revision" > 0 AND "id" ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT "meli_commercial_kind_ck" CHECK ("kind" IN ('price', 'publication', 'edition')),
  ADD CONSTRAINT "meli_commercial_state_ck" CHECK ("state" IN ('draft', 'queued', 'checkpoint', 'simulated', 'needs_review', 'rejected')),
  ADD CONSTRAINT "meli_commercial_payload_ck" CHECK (jsonb_typeof("payload") = 'object');

ALTER TABLE "meli_commercial_events"
  ADD CONSTRAINT "meli_commercial_event_action_ck" CHECK ("action" IN ('propose_price', 'save_listing', 'approve', 'reject', 'reconcile')),
  ADD CONSTRAINT "meli_commercial_event_state_ck" CHECK ("state" IN ('draft', 'queued', 'checkpoint', 'simulated', 'needs_review', 'rejected'));
COMMIT;
