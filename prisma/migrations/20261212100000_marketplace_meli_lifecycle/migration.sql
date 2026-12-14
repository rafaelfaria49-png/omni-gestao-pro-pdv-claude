BEGIN;
SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "meli_lifecycle_jobs" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "identity" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "replays" INTEGER NOT NULL DEFAULT 0,
    "readyAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseId" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "diagnostic" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meli_lifecycle_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meli_lifecycle_orders" (
    "storeId" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "externalDate" TIMESTAMP(3) NOT NULL,
    "orderVersion" TIMESTAMP(3) NOT NULL,
    "packVersion" TIMESTAMP(3),
    "shipmentVersion" TIMESTAMP(3),
    "digest" TEXT NOT NULL,
    "summary" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meli_lifecycle_orders_pkey" PRIMARY KEY ("storeId","sellerId","appId","source","externalId")
);

-- CreateTable
CREATE TABLE "meli_lifecycle_order_items" (
    "storeId" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "lineKey" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "variationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(16,4) NOT NULL,
    "productId" TEXT,
    "variantId" TEXT,
    "bindingId" TEXT,
    "condition" TEXT NOT NULL,

    CONSTRAINT "meli_lifecycle_order_items_pkey" PRIMARY KEY ("storeId","sellerId","appId","source","externalId","lineKey")
);

-- CreateTable
CREATE TABLE "meli_lifecycle_order_history" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "detail" JSONB NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "meli_lifecycle_order_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meli_lifecycle_allocations" (
    "storeId" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "lineKey" TEXT NOT NULL,
    "depositoId" TEXT NOT NULL,
    "reserved" INTEGER NOT NULL DEFAULT 0,
    "shipped" INTEGER NOT NULL DEFAULT 0,
    "restored" INTEGER NOT NULL DEFAULT 0,
    "dispatchLedgerId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meli_lifecycle_allocations_pkey" PRIMARY KEY ("storeId","sellerId","appId","source","externalId","lineKey","depositoId")
);

-- CreateTable
CREATE TABLE "meli_lifecycle_receipts" (
    "storeId" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "lineKey" TEXT NOT NULL,
    "depositoId" TEXT NOT NULL,
    "evidenceId" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "received" INTEGER NOT NULL,
    "condition" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "ledgerId" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "meli_lifecycle_receipts_pkey" PRIMARY KEY ("storeId","sellerId","appId","source","externalId","evidenceId")
);

-- CreateTable
CREATE TABLE "meli_lifecycle_after_sale" (
    "storeId" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "versionAt" TIMESTAMP(3) NOT NULL,
    "summary" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meli_lifecycle_after_sale_pkey" PRIMARY KEY ("storeId","sellerId","appId","source","kind","externalId")
);

-- CreateTable
CREATE TABLE "meli_lifecycle_policies" (
    "storeId" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "depositoIds" TEXT[],
    "safetyMargin" INTEGER NOT NULL DEFAULT 0,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meli_lifecycle_policies_pkey" PRIMARY KEY ("storeId","sellerId","appId","source")
);

-- CreateTable
CREATE TABLE "meli_lifecycle_proposals" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "targetKey" TEXT NOT NULL,
    "inputDigest" TEXT NOT NULL,
    "quantity" INTEGER,
    "externalQty" INTEGER,
    "state" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "meli_lifecycle_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "meli_lifecycle_jobs_storeId_sellerId_appId_source_status_re_idx" ON "meli_lifecycle_jobs"("storeId", "sellerId", "appId", "source", "status", "readyAt");

-- CreateIndex
CREATE INDEX "meli_lifecycle_jobs_storeId_sellerId_appId_source_createdAt_idx" ON "meli_lifecycle_jobs"("storeId", "sellerId", "appId", "source", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "meli_lifecycle_jobs_storeId_sellerId_appId_source_kind_iden_key" ON "meli_lifecycle_jobs"("storeId", "sellerId", "appId", "source", "kind", "identity");

-- CreateIndex
CREATE INDEX "meli_lifecycle_orders_storeId_sellerId_appId_source_externa_idx" ON "meli_lifecycle_orders"("storeId", "sellerId", "appId", "source", "externalDate", "externalId");

-- CreateIndex
CREATE INDEX "meli_lifecycle_order_items_storeId_productId_variantId_idx" ON "meli_lifecycle_order_items"("storeId", "productId", "variantId");

-- CreateIndex
CREATE INDEX "meli_lifecycle_order_history_storeId_sellerId_appId_source__idx" ON "meli_lifecycle_order_history"("storeId", "sellerId", "appId", "source", "externalId", "recordedAt");

-- CreateIndex
CREATE INDEX "meli_lifecycle_allocations_storeId_depositoId_idx" ON "meli_lifecycle_allocations"("storeId", "depositoId");

-- CreateIndex
CREATE INDEX "meli_lifecycle_receipts_storeId_sellerId_appId_source_exter_idx" ON "meli_lifecycle_receipts"("storeId", "sellerId", "appId", "source", "externalId", "returnId");

-- CreateIndex
CREATE INDEX "meli_lifecycle_after_sale_storeId_sellerId_appId_source_upd_idx" ON "meli_lifecycle_after_sale"("storeId", "sellerId", "appId", "source", "updatedAt");

-- CreateIndex
CREATE INDEX "meli_lifecycle_proposals_storeId_sellerId_appId_source_targ_idx" ON "meli_lifecycle_proposals"("storeId", "sellerId", "appId", "source", "targetKey", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "meli_lifecycle_proposals_storeId_sellerId_appId_source_targ_key" ON "meli_lifecycle_proposals"("storeId", "sellerId", "appId", "source", "targetKey", "inputDigest");

-- CreateIndex
CREATE UNIQUE INDEX "depositos_id_storeId_key" ON "depositos"("id", "storeId");

-- AddForeignKey
ALTER TABLE "meli_lifecycle_jobs" ADD CONSTRAINT "meli_lifecycle_jobs_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meli_lifecycle_orders" ADD CONSTRAINT "meli_lifecycle_orders_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meli_lifecycle_order_items" ADD CONSTRAINT "meli_lifecycle_order_items_storeId_sellerId_appId_source_e_fkey" FOREIGN KEY ("storeId", "sellerId", "appId", "source", "externalId") REFERENCES "meli_lifecycle_orders"("storeId", "sellerId", "appId", "source", "externalId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meli_lifecycle_order_items" ADD CONSTRAINT "meli_lifecycle_order_items_productId_storeId_fkey" FOREIGN KEY ("productId", "storeId") REFERENCES "estoque_produtos"("id", "storeId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "meli_lifecycle_order_items" ADD CONSTRAINT "meli_lifecycle_order_items_variantId_storeId_productId_fkey" FOREIGN KEY ("variantId", "storeId", "productId") REFERENCES "vestuario_variantes"("id", "storeId", "produtoId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "meli_lifecycle_order_history" ADD CONSTRAINT "meli_lifecycle_order_history_storeId_sellerId_appId_source_fkey" FOREIGN KEY ("storeId", "sellerId", "appId", "source", "externalId") REFERENCES "meli_lifecycle_orders"("storeId", "sellerId", "appId", "source", "externalId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meli_lifecycle_allocations" ADD CONSTRAINT "meli_lifecycle_allocations_storeId_sellerId_appId_source_e_fkey" FOREIGN KEY ("storeId", "sellerId", "appId", "source", "externalId", "lineKey") REFERENCES "meli_lifecycle_order_items"("storeId", "sellerId", "appId", "source", "externalId", "lineKey") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meli_lifecycle_allocations" ADD CONSTRAINT "meli_lifecycle_allocations_depositoId_storeId_fkey" FOREIGN KEY ("depositoId", "storeId") REFERENCES "depositos"("id", "storeId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "meli_lifecycle_receipts" ADD CONSTRAINT "meli_lifecycle_receipts_storeId_sellerId_appId_source_exte_fkey" FOREIGN KEY ("storeId", "sellerId", "appId", "source", "externalId", "lineKey", "depositoId") REFERENCES "meli_lifecycle_allocations"("storeId", "sellerId", "appId", "source", "externalId", "lineKey", "depositoId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meli_lifecycle_after_sale" ADD CONSTRAINT "meli_lifecycle_after_sale_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meli_lifecycle_policies" ADD CONSTRAINT "meli_lifecycle_policies_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meli_lifecycle_proposals" ADD CONSTRAINT "meli_lifecycle_proposals_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "meli_lifecycle_jobs"
  ADD CONSTRAINT meli_job_source_ck CHECK (source IN ('synthetic','official')),
  ADD CONSTRAINT meli_job_kind_ck CHECK (kind IN ('notification','search','order','after_sale','shadow')),
  ADD CONSTRAINT meli_job_lease_ck CHECK (
    (status = 'leased' AND "leaseId" IS NOT NULL AND "leaseUntil" IS NOT NULL)
    OR (status IN ('queued','done','dead') AND "leaseId" IS NULL AND "leaseUntil" IS NULL)
  ),
  ADD CONSTRAINT meli_job_attempts_ck CHECK (attempts BETWEEN 0 AND 6 AND replays BETWEEN 0 AND 2);

ALTER TABLE "meli_lifecycle_orders"
  ADD CONSTRAINT meli_order_source_ck CHECK (source IN ('synthetic','official'));

ALTER TABLE "meli_lifecycle_order_items"
  ADD CONSTRAINT meli_order_quantity_ck CHECK (quantity >= 0 AND "unitPrice" >= 0),
  ADD CONSTRAINT meli_order_binding_ck CHECK (
    ("productId" IS NULL) = ("bindingId" IS NULL) AND ("variantId" IS NULL OR "productId" IS NOT NULL)
  );

ALTER TABLE "meli_lifecycle_allocations"
  ADD CONSTRAINT meli_allocation_source_ck CHECK (source = 'synthetic'),
  ADD CONSTRAINT meli_allocation_quantities_ck CHECK (
    reserved >= 0 AND shipped >= 0 AND restored BETWEEN 0 AND shipped AND
    (shipped = 0 OR reserved = 0) AND (shipped = 0) = ("dispatchLedgerId" IS NULL)
  );

ALTER TABLE "meli_lifecycle_receipts"
  ADD CONSTRAINT meli_receipt_quantities_ck CHECK (
    received > 0 AND condition IN ('resellable','damaged','ineligible') AND
    (condition = 'resellable') = ("ledgerId" IS NOT NULL)
  );

ALTER TABLE "meli_lifecycle_after_sale"
  ADD CONSTRAINT meli_case_kind_ck CHECK (kind IN ('claim','return') AND source IN ('synthetic','official'));

ALTER TABLE "meli_lifecycle_policies"
  ADD CONSTRAINT meli_policy_margin_ck CHECK ("safetyMargin" >= 0 AND source IN ('synthetic','official'));

ALTER TABLE "meli_lifecycle_proposals"
  ADD CONSTRAINT meli_proposal_quantity_ck CHECK (
    quantity >= 0 AND "externalQty" >= 0 AND source IN ('synthetic','official')
  );
COMMIT;
