BEGIN;
SET LOCAL lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "StockPositionKind" AS ENUM ('SIMPLE', 'VARIANT', 'SERIALIZED');

-- CreateEnum
CREATE TYPE "StockQuantityUnit" AS ENUM ('UNIT', 'GRAM');

-- CreateEnum
CREATE TYPE "StockHoldState" AS ENUM ('PROPOSED', 'ACTIVE', 'CONSUMED', 'RELEASED');

-- CreateTable
CREATE TABLE "stock_position_products" (
    "storeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "kind" "StockPositionKind" NOT NULL,
    "unit" "StockQuantityUnit" NOT NULL,

    CONSTRAINT "stock_position_products_pkey" PRIMARY KEY ("productId","storeId")
);

-- CreateTable
CREATE TABLE "stock_positions" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "kind" "StockPositionKind" NOT NULL,
    "unit" "StockQuantityUnit" NOT NULL,
    "stockUnitKey" TEXT NOT NULL,
    "variantId" TEXT,
    "apparatusId" TEXT,
    "warehouseId" TEXT NOT NULL,
    "quantityBase" BIGINT NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "observedAt" TIMESTAMP(3),

    CONSTRAINT "stock_positions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_position_observations" (
    "storeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "positionId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "quantityBase" BIGINT NOT NULL,
    "unit" "StockQuantityUnit" NOT NULL,
    "sourceMeasure" TEXT NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "evidenceRef" TEXT NOT NULL,
    "evidenceDigest" TEXT NOT NULL,
    "observedBy" TEXT NOT NULL,
    "reviewedBy" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "inputDigest" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_position_observations_pkey" PRIMARY KEY ("storeId","idempotencyKey")
);

-- CreateTable
CREATE TABLE "stock_physical_ledger_lines" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "positionId" TEXT NOT NULL,
    "movementId" TEXT NOT NULL,
    "originalId" TEXT,
    "deltaBase" BIGINT NOT NULL,
    "sourceMeasure" TEXT NOT NULL,
    "attributedBy" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "evidenceDigest" TEXT NOT NULL,
    "evidenceRef" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "inputDigest" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_physical_ledger_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_position_holds" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "positionId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "accountRef" TEXT NOT NULL,
    "requestRef" TEXT NOT NULL,
    "lineRef" TEXT NOT NULL,
    "quantityBase" BIGINT NOT NULL,
    "consumedBase" BIGINT NOT NULL DEFAULT 0,
    "releasedBase" BIGINT NOT NULL DEFAULT 0,
    "state" "StockHoldState" NOT NULL DEFAULT 'PROPOSED',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_position_holds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_position_product_profile_key" ON "stock_position_products"("storeId", "productId", "kind", "unit");

-- CreateIndex
CREATE INDEX "stock_position_warehouse_idx" ON "stock_positions"("storeId", "warehouseId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_position_identity_key" ON "stock_positions"("storeId", "productId", "stockUnitKey", "warehouseId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_position_scope_key" ON "stock_positions"("storeId", "productId", "id");

CREATE UNIQUE INDEX "stock_position_measure_key" ON "stock_positions"("storeId", "productId", "id", "unit");

-- CreateIndex
CREATE UNIQUE INDEX "stock_position_observation_revision_key" ON "stock_position_observations"("positionId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "stock_position_observation_evidence_key" ON "stock_position_observations"("positionId", "evidenceDigest");

-- CreateIndex
CREATE INDEX "stock_ledger_original_idx" ON "stock_physical_ledger_lines"("storeId", "productId", "positionId", "originalId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_ledger_scope_command_key" ON "stock_physical_ledger_lines"("storeId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "stock_ledger_physical_scope_key" ON "stock_physical_ledger_lines"("storeId", "productId", "positionId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_ledger_movement_position_key" ON "stock_physical_ledger_lines"("storeId", "movementId", "positionId");

-- CreateIndex
CREATE INDEX "stock_hold_position_state_idx" ON "stock_position_holds"("storeId", "productId", "positionId", "state", "expiresAt");

CREATE INDEX "stock_hold_store_expiry_idx" ON "stock_position_holds"("storeId", "state", "expiresAt");

-- CreateIndex
CREATE INDEX "stock_hold_expiry_idx" ON "stock_position_holds"("state", "expiresAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_hold_source_line_position_key" ON "stock_position_holds"("storeId", "channel", "accountRef", "requestRef", "lineRef", "positionId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_ledger_movement_scope_key" ON "movimentacoes_estoque"("id", "storeId", "produtoId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_warehouse_scope_key" ON "depositos"("storeId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_apparatus_product_scope_key" ON "aparelhos_fisicos"("id", "storeId", "produtoId");

-- AddForeignKey
ALTER TABLE "stock_position_products" ADD CONSTRAINT "stock_position_products_productId_storeId_fkey" FOREIGN KEY ("productId", "storeId") REFERENCES "estoque_produtos"("id", "storeId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_positions" ADD CONSTRAINT "stock_positions_storeId_productId_kind_unit_fkey" FOREIGN KEY ("storeId", "productId", "kind", "unit") REFERENCES "stock_position_products"("storeId", "productId", "kind", "unit") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_positions" ADD CONSTRAINT "stock_positions_variantId_storeId_productId_fkey" FOREIGN KEY ("variantId", "storeId", "productId") REFERENCES "vestuario_variantes"("id", "storeId", "produtoId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_positions" ADD CONSTRAINT "stock_positions_apparatusId_storeId_productId_fkey" FOREIGN KEY ("apparatusId", "storeId", "productId") REFERENCES "aparelhos_fisicos"("id", "storeId", "produtoId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_positions" ADD CONSTRAINT "stock_positions_storeId_warehouseId_fkey" FOREIGN KEY ("storeId", "warehouseId") REFERENCES "depositos"("storeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_position_observations" ADD CONSTRAINT "stock_position_observations_storeId_productId_positionId_u_fkey" FOREIGN KEY ("storeId", "productId", "positionId", "unit") REFERENCES "stock_positions"("storeId", "productId", "id", "unit") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_physical_ledger_lines" ADD CONSTRAINT "stock_physical_ledger_lines_storeId_productId_positionId_fkey" FOREIGN KEY ("storeId", "productId", "positionId") REFERENCES "stock_positions"("storeId", "productId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_physical_ledger_lines" ADD CONSTRAINT "stock_physical_ledger_lines_movementId_storeId_productId_fkey" FOREIGN KEY ("movementId", "storeId", "productId") REFERENCES "movimentacoes_estoque"("id", "storeId", "produtoId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_physical_ledger_lines" ADD CONSTRAINT "stock_physical_ledger_lines_storeId_productId_positionId_o_fkey" FOREIGN KEY ("storeId", "productId", "positionId", "originalId") REFERENCES "stock_physical_ledger_lines"("storeId", "productId", "positionId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_position_holds" ADD CONSTRAINT "stock_position_holds_storeId_productId_positionId_fkey" FOREIGN KEY ("storeId", "productId", "positionId") REFERENCES "stock_positions"("storeId", "productId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "stock_position_products"
  ADD CONSTRAINT "stock_serial_product_unit_ck" CHECK ("kind" <> 'SERIALIZED' OR "unit" = 'UNIT');

ALTER TABLE "stock_positions"
  ADD CONSTRAINT "stock_position_identity_ck" CHECK (
    ("kind" = 'SIMPLE' AND "variantId" IS NULL AND "apparatusId" IS NULL AND "stockUnitKey" = 'simple')
    OR ("kind" = 'VARIANT' AND "variantId" IS NOT NULL AND "apparatusId" IS NULL AND "stockUnitKey" = 'variant:' || "variantId")
    OR ("kind" = 'SERIALIZED' AND "apparatusId" IS NOT NULL AND "variantId" IS NULL AND "stockUnitKey" = 'apparatus:' || "apparatusId")
  ),
  ADD CONSTRAINT "stock_position_quantity_ck" CHECK (
    "quantityBase" >= 0 AND ("kind" <> 'SERIALIZED' OR "quantityBase" <= 1)
    AND (("revision" = 0 AND "observedAt" IS NULL AND "quantityBase" = 0) OR ("revision" > 0 AND "observedAt" IS NOT NULL))
  );

CREATE UNIQUE INDEX "stock_serial_single_warehouse_key"
  ON "stock_positions" ("storeId", "apparatusId")
  WHERE "kind" = 'SERIALIZED' AND "quantityBase" > 0;

ALTER TABLE "stock_position_observations"
  ADD CONSTRAINT "stock_observation_proof_ck" CHECK (
    "revision" > 0 AND "quantityBase" >= 0
    AND (("unit" = 'UNIT' AND "sourceMeasure" = 'UN') OR ("unit" = 'GRAM' AND "sourceMeasure" IN ('KG', 'G')))
    AND "evidenceDigest" ~ '^[a-f0-9]{64}$' AND "inputDigest" ~ '^[a-f0-9]{64}$'
    AND length(btrim("evidenceRef")) > 0 AND length(btrim("observedBy")) > 0
    AND length(btrim("reviewedBy")) > 0 AND "observedBy" <> "reviewedBy"
  );

ALTER TABLE "stock_physical_ledger_lines"
  ADD CONSTRAINT "stock_physical_movement_ck" CHECK (
    "deltaBase" <> 0 AND "originalId" IS DISTINCT FROM "id" AND "sourceMeasure" = 'UN'
    AND "evidenceDigest" ~ '^[a-f0-9]{64}$' AND "inputDigest" ~ '^[a-f0-9]{64}$'
    AND length(btrim("origin")) > 0 AND length(btrim("evidenceRef")) > 0
    AND length(btrim("attributedBy")) > 0
    AND ("origin" NOT IN ('cancelamento_pdv', 'devolucao') OR ("originalId" IS NOT NULL AND "deltaBase" > 0))
    AND ("origin" <> 'correcao_pdv' OR "deltaBase" < 0 OR "originalId" IS NOT NULL)
  );

ALTER TABLE "stock_position_holds"
  ADD CONSTRAINT "stock_hold_foundation_disabled_ck" CHECK (
    "quantityBase" > 0 AND "consumedBase" = 0 AND "revision" > 0
    AND (("state" = 'PROPOSED' AND "releasedBase" = 0)
      OR ("state" = 'RELEASED' AND "releasedBase" = "quantityBase"))
  );

CREATE FUNCTION "stock_position_preserve_evidence"() RETURNS trigger LANGUAGE plpgsql AS $evidence$
BEGIN
  RAISE EXCEPTION 'stock_position_evidence_immutable';
END
$evidence$;

CREATE TRIGGER "stock_observations_immutable" BEFORE UPDATE OR DELETE
  ON "stock_position_observations" FOR EACH ROW EXECUTE FUNCTION "stock_position_preserve_evidence"();

CREATE TRIGGER "stock_physical_ledger_immutable" BEFORE UPDATE OR DELETE
  ON "stock_physical_ledger_lines" FOR EACH ROW EXECUTE FUNCTION "stock_position_preserve_evidence"();
COMMIT;
