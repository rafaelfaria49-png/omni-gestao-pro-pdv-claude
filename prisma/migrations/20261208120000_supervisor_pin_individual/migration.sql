-- OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004 · supervisor INDIVIDUAL por PIN (fecha o achado F-3).
-- Migration ADITIVA: três tabelas NOVAS. Nenhuma coluna ou linha de tabela existente é criada, alterada,
-- copiada ou apagada (users / admin_users / admin_user_stores / stores ficam intactos).
-- NÃO copia o PIN global para ninguém: as tabelas nascem vazias; o provisionamento é manual, por pessoa
-- (runbook docs/security/RUNBOOK_SUPERVISOR_PIN_INDIVIDUAL_004.md).
-- Sem esta migration o código detecta as tabelas ausentes e o PIN
-- global segue o contrato anterior (SUPERVISOR_PIN_STORE_IDS) — o deploy do código antes do schema não
-- derruba PDV, Caixa nem Operações.
-- NÃO aplicar em Production sem autorização do Founder. Reversão (antes de provisionar): down.sql.

BEGIN;
SET LOCAL lock_timeout = '500ms';

-- CreateTable
CREATE TABLE "supervisor_credentials" (
    "id" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "pinHash" TEXT NOT NULL,
    "credentialVersion" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "expiresAt" TIMESTAMP(3),
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "pinRotatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supervisor_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supervisor_store_grants" (
    "id" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "actions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "grantVersion" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "expiresAt" TIMESTAMP(3),
    "grantedById" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supervisor_store_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supervisor_store_policies" (
    "storeId" TEXT NOT NULL,
    "legacyGlobalPinAllowed" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supervisor_store_policies_pkey" PRIMARY KEY ("storeId")
);

-- CreateIndex
CREATE UNIQUE INDEX "supervisor_credentials_adminUserId_key" ON "supervisor_credentials"("adminUserId");

-- CreateIndex
CREATE INDEX "supervisor_store_grants_storeId_active_idx" ON "supervisor_store_grants"("storeId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "supervisor_store_grants_credentialId_storeId_key" ON "supervisor_store_grants"("credentialId", "storeId");

-- AddForeignKey
ALTER TABLE "supervisor_credentials" ADD CONSTRAINT "supervisor_credentials_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supervisor_store_grants" ADD CONSTRAINT "supervisor_store_grants_credentialId_fkey" FOREIGN KEY ("credentialId") REFERENCES "supervisor_credentials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supervisor_store_grants" ADD CONSTRAINT "supervisor_store_grants_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supervisor_store_policies" ADD CONSTRAINT "supervisor_store_policies_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;


COMMIT;
