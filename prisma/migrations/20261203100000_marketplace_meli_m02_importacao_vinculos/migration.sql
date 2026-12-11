-- M02 · aditiva: três tabelas novas. As FKs pegam SHARE ROW EXCLUSIVE em stores, estoque_produtos e
-- vestuario_variantes; o timeout evita enfileirar escritas do PDV atrás de uma transação longa.
-- Se estourar, a migration falha sem efeito: repita em janela de baixo movimento.
SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "marketplace_imports" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "provider" "MarketplaceProvider" NOT NULL,
    "sellerId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "pages" INTEGER NOT NULL DEFAULT 0,
    "itemsSeen" INTEGER NOT NULL DEFAULT 0,
    "rowsCreated" INTEGER NOT NULL DEFAULT 0,
    "rowsUpdated" INTEGER NOT NULL DEFAULT 0,
    "rowsUnseen" INTEGER NOT NULL DEFAULT 0,
    "unavailable" INTEGER NOT NULL DEFAULT 0,
    "expectedTotal" INTEGER,
    "cursor" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "errorCode" TEXT,
    "startedBy" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marketplace_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketplace_external_listings" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "provider" "MarketplaceProvider" NOT NULL,
    "sellerId" TEXT NOT NULL,
    "externalItemId" TEXT NOT NULL,
    "externalVariationId" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "price" DOUBLE PRECISION,
    "currency" TEXT,
    "availableQuantity" INTEGER,
    "sku" TEXT,
    "sellerCustomField" TEXT,
    "gtin" TEXT,
    "color" TEXT,
    "size" TEXT,
    "categoryId" TEXT,
    "userProductId" TEXT,
    "familyId" TEXT,
    "imageUrl" TEXT,
    "syncState" TEXT NOT NULL DEFAULT 'active',
    "version" INTEGER NOT NULL DEFAULT 1,
    "firstImportId" TEXT NOT NULL,
    "lastImportId" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marketplace_external_listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketplace_listing_links" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "externalListingId" TEXT NOT NULL,
    "produtoId" TEXT NOT NULL,
    "varianteId" TEXT,
    "matchedBy" TEXT NOT NULL,
    "confirmedBy" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketplace_listing_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "marketplace_imports_storeId_provider_startedAt_idx" ON "marketplace_imports"("storeId", "provider", "startedAt");

-- CreateIndex
CREATE INDEX "marketplace_external_listings_storeId_provider_sellerId_syn_idx" ON "marketplace_external_listings"("storeId", "provider", "sellerId", "syncState");

-- CreateIndex
CREATE UNIQUE INDEX "marketplace_external_listings_storeId_provider_sellerId_ext_key" ON "marketplace_external_listings"("storeId", "provider", "sellerId", "externalItemId", "externalVariationId");

-- CreateIndex
CREATE UNIQUE INDEX "marketplace_external_listings_id_storeId_key" ON "marketplace_external_listings"("id", "storeId");

-- CreateIndex
CREATE UNIQUE INDEX "marketplace_listing_links_externalListingId_key" ON "marketplace_listing_links"("externalListingId");

-- CreateIndex
CREATE INDEX "marketplace_listing_links_storeId_produtoId_varianteId_idx" ON "marketplace_listing_links"("storeId", "produtoId", "varianteId");

-- CreateIndex
CREATE UNIQUE INDEX "marketplace_listing_links_externalListingId_storeId_key" ON "marketplace_listing_links"("externalListingId", "storeId");

-- AddForeignKey
ALTER TABLE "marketplace_imports" ADD CONSTRAINT "marketplace_imports_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketplace_external_listings" ADD CONSTRAINT "marketplace_external_listings_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketplace_listing_links" ADD CONSTRAINT "marketplace_listing_links_externalListingId_storeId_fkey" FOREIGN KEY ("externalListingId", "storeId") REFERENCES "marketplace_external_listings"("id", "storeId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "marketplace_listing_links" ADD CONSTRAINT "marketplace_listing_links_produtoId_storeId_fkey" FOREIGN KEY ("produtoId", "storeId") REFERENCES "estoque_produtos"("id", "storeId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "marketplace_listing_links" ADD CONSTRAINT "marketplace_listing_links_varianteId_storeId_produtoId_fkey" FOREIGN KEY ("varianteId", "storeId", "produtoId") REFERENCES "vestuario_variantes"("id", "storeId", "produtoId") ON DELETE CASCADE ON UPDATE RESTRICT;

