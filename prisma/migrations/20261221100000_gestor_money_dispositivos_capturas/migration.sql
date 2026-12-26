-- GM-CONEXOES-ANDROID-001 · Central de Conexões do Gestor Money (aditiva, só tabelas novas).
-- Nenhuma tabela existente é alterada. Desligado sem GESTOR_MONEY_DISPOSITIVOS=ligado.
-- Rollback: down.sql nesta pasta (recusa se houver dados).
BEGIN;
SET LOCAL lock_timeout = '500ms';

-- CreateTable
CREATE TABLE "gm_dispositivo_pareamentos" (
    "id" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "codigoHash" CHAR(64) NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'PENDENTE',
    "pendenteUsuario" TEXT,
    "expiraEm" TIMESTAMPTZ(3) NOT NULL,
    "criadoEm" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "decididoEm" TIMESTAMPTZ(3),

    CONSTRAINT "gm_dispositivo_pareamentos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gm_dispositivos" (
    "id" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "pareamentoId" TEXT NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "nome" TEXT NOT NULL,
    "plataforma" TEXT NOT NULL,
    "modelo" TEXT,
    "appVersao" TEXT,
    "estado" TEXT NOT NULL DEFAULT 'ATIVO',
    "permissoes" JSONB NOT NULL DEFAULT '{}',
    "criadoEm" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "ultimoAcessoEm" TIMESTAMPTZ(3),
    "ultimaSincronizacaoEm" TIMESTAMPTZ(3),
    "revogadoEm" TIMESTAMPTZ(3),
    "revogacaoMotivo" TEXT,
    "aparelhoHash" CHAR(64),

    CONSTRAINT "gm_dispositivos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gm_dispositivo_eventos" (
    "id" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "dispositivoId" TEXT,
    "tipo" TEXT NOT NULL,
    "detalhe" TEXT,
    "criadoEm" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "gm_dispositivo_eventos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gm_capturas_notificacao" (
    "id" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "dispositivoId" TEXT NOT NULL,
    "chaveIdempotencia" CHAR(64) NOT NULL,
    "appPacote" TEXT NOT NULL,
    "instituicao" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "direcao" TEXT NOT NULL,
    "valorCentavos" BIGINT NOT NULL,
    "ocorridoEm" TIMESTAMPTZ(3) NOT NULL,
    "descricao" TEXT,
    "estado" TEXT NOT NULL DEFAULT 'PENDENTE',
    "possivelDuplicataDe" TEXT,
    "operacaoRef" TEXT,
    "criadoEm" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "decididoEm" TIMESTAMPTZ(3),

    CONSTRAINT "gm_capturas_notificacao_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "gm_dispositivo_pareamentos_codigoHash_key" ON "gm_dispositivo_pareamentos"("codigoHash");

-- CreateIndex
CREATE UNIQUE INDEX "gm_dispositivo_pareamentos_pendenteUsuario_key" ON "gm_dispositivo_pareamentos"("pendenteUsuario");

-- CreateIndex
CREATE INDEX "gm_dispositivo_pareamentos_adminUserId_criadoEm_idx" ON "gm_dispositivo_pareamentos"("adminUserId", "criadoEm");

-- CreateIndex
CREATE UNIQUE INDEX "gm_dispositivos_pareamentoId_key" ON "gm_dispositivos"("pareamentoId");

-- CreateIndex
CREATE UNIQUE INDEX "gm_dispositivos_tokenHash_key" ON "gm_dispositivos"("tokenHash");

-- CreateIndex
CREATE INDEX "gm_dispositivos_adminUserId_estado_idx" ON "gm_dispositivos"("adminUserId", "estado");

-- CreateIndex
CREATE INDEX "gm_dispositivos_adminUserId_aparelhoHash_idx" ON "gm_dispositivos"("adminUserId", "aparelhoHash");

-- CreateIndex
CREATE INDEX "gm_dispositivo_eventos_adminUserId_criadoEm_idx" ON "gm_dispositivo_eventos"("adminUserId", "criadoEm");

-- CreateIndex
CREATE INDEX "gm_capturas_notificacao_adminUserId_estado_ocorridoEm_idx" ON "gm_capturas_notificacao"("adminUserId", "estado", "ocorridoEm");

-- CreateIndex
CREATE INDEX "gm_capturas_notificacao_dispositivoId_idx" ON "gm_capturas_notificacao"("dispositivoId");

-- CreateIndex
CREATE UNIQUE INDEX "gm_capturas_notificacao_adminUserId_chaveIdempotencia_key" ON "gm_capturas_notificacao"("adminUserId", "chaveIdempotencia");

-- AddForeignKey
ALTER TABLE "gm_dispositivo_pareamentos" ADD CONSTRAINT "gm_dispositivo_pareamentos_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gm_dispositivos" ADD CONSTRAINT "gm_dispositivos_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gm_dispositivos" ADD CONSTRAINT "gm_dispositivos_pareamentoId_fkey" FOREIGN KEY ("pareamentoId") REFERENCES "gm_dispositivo_pareamentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gm_dispositivo_eventos" ADD CONSTRAINT "gm_dispositivo_eventos_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gm_capturas_notificacao" ADD CONSTRAINT "gm_capturas_notificacao_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gm_capturas_notificacao" ADD CONSTRAINT "gm_capturas_notificacao_dispositivoId_fkey" FOREIGN KEY ("dispositivoId") REFERENCES "gm_dispositivos"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Domínios fechados (o código valida antes; o banco recusa valor fora do contrato).
ALTER TABLE "gm_dispositivo_pareamentos" ADD CONSTRAINT "gm_dispositivo_pareamentos_estado_chk"
  CHECK ("estado" IN ('PENDENTE','CONFIRMADO','CANCELADO','EXPIRADO'));
ALTER TABLE "gm_dispositivos" ADD CONSTRAINT "gm_dispositivos_estado_chk"
  CHECK ("estado" IN ('ATIVO','REVOGADO'));
ALTER TABLE "gm_dispositivos" ADD CONSTRAINT "gm_dispositivos_revogacao_chk"
  CHECK (("estado" = 'REVOGADO') = ("revogadoEm" IS NOT NULL));
ALTER TABLE "gm_capturas_notificacao" ADD CONSTRAINT "gm_capturas_notificacao_estado_chk"
  CHECK ("estado" IN ('PENDENTE','CONFIRMADA','REJEITADA'));
ALTER TABLE "gm_capturas_notificacao" ADD CONSTRAINT "gm_capturas_notificacao_direcao_chk"
  CHECK ("direcao" IN ('ENTRADA','SAIDA'));
ALTER TABLE "gm_capturas_notificacao" ADD CONSTRAINT "gm_capturas_notificacao_valor_chk"
  CHECK ("valorCentavos" > 0 AND "valorCentavos" <= 100000000000);
ALTER TABLE "gm_capturas_notificacao" ADD CONSTRAINT "gm_capturas_notificacao_descricao_chk"
  CHECK ("descricao" IS NULL OR char_length("descricao") <= 80);

REVOKE ALL ON public."gm_dispositivo_pareamentos" FROM PUBLIC;
REVOKE ALL ON public."gm_dispositivos" FROM PUBLIC;
REVOKE ALL ON public."gm_dispositivo_eventos" FROM PUBLIC;
REVOKE ALL ON public."gm_capturas_notificacao" FROM PUBLIC;

-- Runtime de produção (NOBYPASSRLS, grants explícitos). Sem o papel (dev/CI), nada a fazer.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'omni_runtime_v2') THEN
    GRANT SELECT, INSERT, UPDATE ON public."gm_dispositivo_pareamentos" TO omni_runtime_v2;
    GRANT SELECT, INSERT, UPDATE ON public."gm_dispositivos" TO omni_runtime_v2;
    GRANT SELECT, INSERT ON public."gm_dispositivo_eventos" TO omni_runtime_v2;
    GRANT SELECT, INSERT, UPDATE ON public."gm_capturas_notificacao" TO omni_runtime_v2;
  END IF;
END $$;

COMMIT;
