BEGIN;
SET LOCAL lock_timeout = '5s';
-- AlterTable
ALTER TABLE "meli_lifecycle_allocations" ADD COLUMN     "coreHoldId" TEXT,
ADD COLUMN     "coreLineId" TEXT,
ADD COLUMN     "coreUnitsPerPack" BIGINT;

-- AlterTable
ALTER TABLE "meli_lifecycle_receipts" ADD COLUMN     "physicalLineId" TEXT;

-- CreateTable
CREATE TABLE "meli_stock_position_bindings" (
    "storeId" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "positionId" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "userProductId" TEXT,
    "sku" TEXT,
    "gtin" TEXT,
    "unitsPerPack" BIGINT NOT NULL,
    "evidenceRef" TEXT NOT NULL,

    CONSTRAINT "meli_stock_position_bindings_pkey" PRIMARY KEY ("storeId","sellerId","appId","listingId","positionId")
);

-- CreateTable
CREATE TABLE "stock_availability_events" (
    "storeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "positionId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,

    CONSTRAINT "stock_availability_events_pkey" PRIMARY KEY ("positionId","revision")
);

-- CreateTable
CREATE TABLE "meli_shadow_checkpoints" (
    "storeId" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "targetKey" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "quantity" INTEGER,
    "revisions" JSONB NOT NULL,

    CONSTRAINT "meli_shadow_checkpoints_pkey" PRIMARY KEY ("storeId","sellerId","appId","targetKey")
);

-- CreateIndex
CREATE INDEX "meli_stock_binding_position_idx" ON "meli_stock_position_bindings"("storeId", "positionId");

-- CreateIndex
CREATE INDEX "stock_availability_pending_idx" ON "stock_availability_events"("storeId", "completedAt", "leaseUntil", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "meli_allocation_hold_key" ON "meli_lifecycle_allocations"("coreHoldId");

-- CreateIndex
CREATE UNIQUE INDEX "meli_allocation_physical_line_key" ON "meli_lifecycle_allocations"("coreLineId");

-- CreateIndex
CREATE UNIQUE INDEX "meli_stock_receipt_physical_key" ON "meli_lifecycle_receipts"("physicalLineId");

-- AddForeignKey
ALTER TABLE "meli_lifecycle_allocations" ADD CONSTRAINT "meli_stock_allocation_hold_fkey" FOREIGN KEY ("coreHoldId") REFERENCES "stock_position_holds"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "meli_lifecycle_allocations" ADD CONSTRAINT "meli_stock_allocation_line_fkey" FOREIGN KEY ("coreLineId") REFERENCES "stock_physical_ledger_lines"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "meli_lifecycle_receipts" ADD CONSTRAINT "meli_stock_receipt_physical_fkey" FOREIGN KEY ("physicalLineId") REFERENCES "stock_physical_ledger_lines"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "meli_stock_position_bindings" ADD CONSTRAINT "meli_stock_binding_listing_fkey" FOREIGN KEY ("listingId", "storeId") REFERENCES "marketplace_external_listings"("id", "storeId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "meli_stock_position_bindings" ADD CONSTRAINT "meli_stock_binding_position_fkey" FOREIGN KEY ("storeId", "productId", "positionId") REFERENCES "stock_atomic_balances"("storeId", "productId", "positionId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_availability_events" ADD CONSTRAINT "stock_availability_event_position_fkey" FOREIGN KEY ("storeId", "productId", "positionId") REFERENCES "stock_atomic_balances"("storeId", "productId", "positionId") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE FUNCTION stock_meli_parity_lab() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT stock_atomic_authorized() AND current_database() ~ '^omni_stock_position_meliparity[a-z0-9]{0,12}$'
$$;

CREATE FUNCTION stock_meli_capture_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF stock_meli_parity_lab() THEN
    INSERT INTO stock_availability_events ("storeId", "productId", "positionId", revision)
    VALUES (NEW."storeId", NEW."productId", NEW."positionId", NEW.revision);
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER stock_meli_capture_revision
  AFTER INSERT OR UPDATE OF revision ON stock_atomic_balances FOR EACH ROW EXECUTE FUNCTION stock_meli_capture_revision();

ALTER TABLE meli_lifecycle_receipts DROP CONSTRAINT IF EXISTS meli_receipt_quantities_ck;
ALTER TABLE meli_lifecycle_receipts ADD CONSTRAINT meli_receipt_quantities_ck CHECK (
  received > 0 AND condition IN ('resellable','damaged','ineligible') AND
  (condition = 'resellable') = ("ledgerId" IS NOT NULL OR "physicalLineId" IS NOT NULL)
);

CREATE FUNCTION meli_stock_reference_fence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."coreHoldId" IS NOT NULL OR OLD.reserved <> 0 OR OLD.shipped <> 0 OR OLD.restored <> 0 THEN
      RAISE check_violation USING MESSAGE = 'meli_stock_reference_retention';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."coreHoldId" IS NULL OR NEW.source <> 'synthetic' OR NEW."appId" <> '99990001' OR NOT stock_meli_parity_lab()
    OR NEW.reserved <> 0 OR NEW.shipped <> 0 OR NEW.restored <> 0 OR NEW."dispatchLedgerId" IS NOT NULL
    OR NEW."coreUnitsPerPack" IS NULL OR NEW."coreUnitsPerPack" < 1
    OR NOT EXISTS (
      SELECT 1 FROM stock_position_holds h
        JOIN stock_positions p ON p.id = h."positionId" AND p."storeId" = h."storeId"
        JOIN meli_lifecycle_order_items l ON l."storeId" = NEW."storeId" AND l."sellerId" = NEW."sellerId"
          AND l."appId" = NEW."appId" AND l.source = NEW.source AND l."externalId" = NEW."externalId" AND l."lineKey" = NEW."lineKey"
      WHERE h.id = NEW."coreHoldId" AND h."storeId" = NEW."storeId" AND p."warehouseId" = NEW."depositoId"
        AND h."productId" = l."productId" AND p."variantId" IS NOT DISTINCT FROM l."variantId"
        AND h.channel = 'mercado_livre' AND h."accountRef"::jsonb = jsonb_build_array(NEW."sellerId", NEW."appId", NEW.source)
        AND h."requestRef" = NEW."externalId" AND h."lineRef" = NEW."lineKey"
        AND (p.unit <> 'UNIT' OR NEW."coreUnitsPerPack" = 1) AND h."quantityBase" % NEW."coreUnitsPerPack" = 0
        AND (NEW."coreLineId" IS NULL OR EXISTS (
          SELECT 1 FROM stock_physical_ledger_lines f JOIN stock_atomic_commands c ON c.id = f."atomicCommandId"
          WHERE f.id = NEW."coreLineId" AND f."storeId" = NEW."storeId" AND f."positionId" = h."positionId"
            AND f."deltaBase" = -h."consumedBase" AND h."consumedBase" > 0 AND c.result->>'holdId' = h.id
        ))
    ) THEN
    RAISE check_violation USING MESSAGE = 'meli_stock_reference_fence';
  END IF;
  IF TG_OP = 'UPDATE' AND (
    OLD."coreHoldId" IS NULL OR OLD."coreLineId" IS NOT NULL OR NEW."coreLineId" IS NULL
    OR (to_jsonb(NEW) - ARRAY['coreLineId','updatedAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['coreLineId','updatedAt'])
  ) THEN
    RAISE check_violation USING MESSAGE = 'meli_stock_reference_immutable';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER meli_stock_reference_fence BEFORE INSERT OR UPDATE OR DELETE ON meli_lifecycle_allocations
  FOR EACH ROW EXECUTE FUNCTION meli_stock_reference_fence();

CREATE FUNCTION meli_stock_binding_fence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' OR NOT stock_meli_parity_lab() OR NEW."appId" <> '99990001'
    OR NEW."unitsPerPack" < 1 OR btrim(NEW."evidenceRef") = ''
    OR NOT EXISTS (
      SELECT 1 FROM marketplace_external_listings e
        JOIN marketplace_listing_links l ON l."externalListingId" = e.id AND l."storeId" = e."storeId"
        JOIN stock_positions p ON p.id = NEW."positionId" AND p."storeId" = NEW."storeId" AND p."productId" = NEW."productId"
      WHERE e.id = NEW."listingId" AND e."storeId" = NEW."storeId" AND e."sellerId" = NEW."sellerId"
        AND e.provider = 'mercado_livre' AND l.id = NEW."linkId" AND l."produtoId" = NEW."productId"
        AND p."variantId" IS NOT DISTINCT FROM l."varianteId" AND (p.unit <> 'UNIT' OR NEW."unitsPerPack" = 1)
        AND e.sku IS NOT DISTINCT FROM NEW.sku AND e.gtin IS NOT DISTINCT FROM NEW.gtin
        AND e."userProductId" IS NOT DISTINCT FROM NEW."userProductId"
    ) THEN
    RAISE check_violation USING MESSAGE = 'meli_stock_binding_fence';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER meli_stock_binding_fence BEFORE INSERT OR UPDATE OR DELETE ON meli_stock_position_bindings
  FOR EACH ROW EXECUTE FUNCTION meli_stock_binding_fence();

CREATE FUNCTION meli_stock_receipt_fence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' OR NOT stock_meli_parity_lab() OR NEW."appId" <> '99990001' OR NEW.source <> 'synthetic'
    OR NOT EXISTS (
      SELECT 1 FROM meli_lifecycle_allocations a JOIN stock_position_holds h ON h.id = a."coreHoldId"
      JOIN stock_physical_ledger_lines original ON original.id = a."coreLineId" AND original."storeId" = a."storeId"
      WHERE a."storeId" = NEW."storeId" AND a."sellerId" = NEW."sellerId" AND a."appId" = NEW."appId"
        AND a.source = NEW.source AND a."externalId" = NEW."externalId" AND a."lineKey" = NEW."lineKey"
        AND a."depositoId" = NEW."depositoId" AND h."consumedBase" >= NEW.received * a."coreUnitsPerPack"
        AND (NEW.condition <> 'resellable' OR EXISTS (
          SELECT 1 FROM stock_physical_ledger_lines f
          WHERE f.id = NEW."physicalLineId" AND f."storeId" = h."storeId" AND f."productId" = h."productId"
            AND f."positionId" = h."positionId" AND f."originalId" = original.id
            AND f."deltaBase" = NEW.received * a."coreUnitsPerPack" AND f."movementId" IS NOT DISTINCT FROM NEW."ledgerId"
        ))
    ) THEN
    RAISE check_violation USING MESSAGE = 'meli_stock_receipt_fence';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER meli_stock_receipt_fence BEFORE INSERT OR UPDATE OR DELETE ON meli_lifecycle_receipts
  FOR EACH ROW EXECUTE FUNCTION meli_stock_receipt_fence();

COMMIT;
