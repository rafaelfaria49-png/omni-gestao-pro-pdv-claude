-- OMNI-SAAS-001B — cadastro self-service, verificação de email, recuperação de senha. ADITIVA.
-- Cria signup_requests, password_reset_tokens, saas_rate_limits e a coluna opcional
-- organizations."origemCadastroId" (idempotência do provisionamento).
-- Nenhuma linha existente é lida, reescrita ou apagada. Sem DROP, sem TRUNCATE, sem backfill.
-- Tokens: só sha256 no banco. Depende de 20261124120000_saas_fundacao_comercial.
-- Não executar em Production sem autorização específica do proprietário
-- (procedimento: docs/comercial/SAAS_001B_CADASTRO_SELF_SERVICE.md §Migration em Production).

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "origemCadastroId" TEXT;

-- CreateTable
CREATE TABLE "signup_requests" (
    "id" TEXT NOT NULL,
    "emailNormalizado" TEXT NOT NULL,
    "emailAberto" TEXT,
    "chaveTesteEmail" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "nomeLoja" TEXT NOT NULL,
    "whatsapp" TEXT NOT NULL,
    "documento" TEXT,
    "senhaHash" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiraEm" TIMESTAMPTZ(3) NOT NULL,
    "usadoEm" TIMESTAMPTZ(3),
    "envios" INTEGER NOT NULL DEFAULT 1,
    "ultimoEnvioEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "termosVersao" TEXT NOT NULL,
    "privacidadeVersao" TEXT NOT NULL,
    "avisoFiscalVersao" TEXT NOT NULL,
    "consentimentoEm" TIMESTAMPTZ(3) NOT NULL,
    "ipHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pendente',
    "motivoFalha" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "signup_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiraEm" TIMESTAMPTZ(3) NOT NULL,
    "usadoEm" TIMESTAMPTZ(3),
    "invalidadoEm" TIMESTAMPTZ(3),
    "ipHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saas_rate_limits" (
    "escopo" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "janelaInicio" TIMESTAMPTZ(3) NOT NULL,
    "contagem" INTEGER NOT NULL DEFAULT 0,
    "atualizadoEm" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saas_rate_limits_pkey" PRIMARY KEY ("escopo","chave","janelaInicio")
);

-- CreateIndex
CREATE UNIQUE INDEX "signup_requests_emailAberto_key" ON "signup_requests"("emailAberto");

-- CreateIndex
CREATE UNIQUE INDEX "signup_requests_tokenHash_key" ON "signup_requests"("tokenHash");

-- CreateIndex
CREATE INDEX "signup_requests_emailNormalizado_idx" ON "signup_requests"("emailNormalizado");

-- CreateIndex
CREATE INDEX "signup_requests_status_expiraEm_idx" ON "signup_requests"("status", "expiraEm");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_tokenHash_key" ON "password_reset_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_adminUserId_createdAt_idx" ON "password_reset_tokens"("adminUserId", "createdAt");

-- CreateIndex
CREATE INDEX "saas_rate_limits_janelaInicio_idx" ON "saas_rate_limits"("janelaInicio");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_origemCadastroId_key" ON "organizations"("origemCadastroId");

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_origemCadastroId_fkey" FOREIGN KEY ("origemCadastroId") REFERENCES "signup_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Integridade (não expressável no datamodel do Prisma).
ALTER TABLE "signup_requests" ADD CONSTRAINT "signup_requests_status_check"
  CHECK ("status" IN ('pendente', 'provisionado', 'expirado', 'falhou'));
ALTER TABLE "signup_requests" ADD CONSTRAINT "signup_requests_envios_check"
  CHECK ("envios" BETWEEN 1 AND 4);
-- Só cadastro pendente ocupa o email (no máximo um aberto por email, via UNIQUE).
ALTER TABLE "signup_requests" ADD CONSTRAINT "signup_requests_email_aberto_check"
  CHECK ((("status" = 'pendente') = ("emailAberto" IS NOT NULL)) AND ("emailAberto" IS NULL OR "emailAberto" = "emailNormalizado"));
-- Fora de "pendente" o hash da senha não fica guardado no cadastro.
ALTER TABLE "signup_requests" ADD CONSTRAINT "signup_requests_senha_check"
  CHECK ("status" = 'pendente' OR "senhaHash" = '');
ALTER TABLE "signup_requests" ADD CONSTRAINT "signup_requests_provisionado_check"
  CHECK ("status" <> 'provisionado' OR "usadoEm" IS NOT NULL);
ALTER TABLE "signup_requests" ADD CONSTRAINT "signup_requests_campos_check"
  CHECK (length(btrim("nome")) > 0 AND length(btrim("nomeLoja")) > 0 AND "whatsapp" ~ '^[0-9]{10,13}$' AND ("documento" IS NULL OR "documento" ~ '^([0-9]{11}|[0-9]{14})$'));
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_janela_check"
  CHECK ("expiraEm" > "createdAt");
ALTER TABLE "saas_rate_limits" ADD CONSTRAINT "saas_rate_limits_contagem_check"
  CHECK ("contagem" >= 0);
-- Organização self-service sempre nasce de um cadastro verificado.
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_self_service_origem_check"
  CHECK ("origem" <> 'self_service' OR "origemCadastroId" IS NOT NULL);
