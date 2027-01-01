-- GESTOR-MONEY-COMPLETO-001 · Contas fixas (repetição) e limite mensal por categoria.
-- Aditiva: uma tabela nova e uma coluna opcional. Nenhuma linha existente é alterada.
-- Rollback: down.sql nesta pasta (recusa se houver dados).
BEGIN;
SET LOCAL lock_timeout = '500ms';

-- AlterTable
ALTER TABLE "categorias_gastos" ADD COLUMN "limiteMensalCentavos" DECIMAL(20,0);
ALTER TABLE "categorias_gastos" ADD CONSTRAINT "categorias_gastos_limite_mensal_chk"
  CHECK ("limiteMensalCentavos" IS NULL OR ("natureza" = 'DESPESA' AND "limiteMensalCentavos" > 0 AND "limiteMensalCentavos" <= 9000000000000));

-- CreateTable
CREATE TABLE "gm_recorrencias" (
    "id" TEXT NOT NULL,
    "perfilId" TEXT NOT NULL,
    "storeId" TEXT,
    "natureza" TEXT NOT NULL,
    "descricao" TEXT NOT NULL,
    "contraparte" TEXT,
    "valorCentavos" DECIMAL(20,0) NOT NULL,
    "valorVaria" BOOLEAN NOT NULL DEFAULT false,
    "categoriaId" TEXT,
    "frequencia" TEXT NOT NULL DEFAULT 'MENSAL',
    "dia" INTEGER NOT NULL,
    "proximoEm" DATE NOT NULL,
    "fimEm" DATE,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criadoPorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "gm_recorrencias_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gm_recorrencias_perfilId_ativo_proximoEm_idx" ON "gm_recorrencias"("perfilId", "ativo", "proximoEm");

-- AddForeignKey
ALTER TABLE "gm_recorrencias" ADD CONSTRAINT "gm_recorrencias_perfilId_fkey" FOREIGN KEY ("perfilId") REFERENCES "financeiro_perfis"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "gm_recorrencias" ADD CONSTRAINT "gm_recorrencias_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "gm_recorrencias" ADD CONSTRAINT "gm_recorrencias_categoriaId_perfilId_fkey" FOREIGN KEY ("categoriaId", "perfilId") REFERENCES "categorias_gastos"("id", "perfilId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Domínios fechados (o código valida antes; o banco recusa valor fora do contrato).
ALTER TABLE "gm_recorrencias" ADD CONSTRAINT "gm_recorrencias_natureza_chk" CHECK ("natureza" IN ('PAGAR','RECEBER'));
ALTER TABLE "gm_recorrencias" ADD CONSTRAINT "gm_recorrencias_frequencia_chk" CHECK ("frequencia" IN ('SEMANAL','MENSAL','ANUAL'));
ALTER TABLE "gm_recorrencias" ADD CONSTRAINT "gm_recorrencias_dia_chk" CHECK ("dia" BETWEEN 1 AND 31);
ALTER TABLE "gm_recorrencias" ADD CONSTRAINT "gm_recorrencias_valor_chk" CHECK ("valorCentavos" > 0 AND "valorCentavos" <= 9000000000000);
ALTER TABLE "gm_recorrencias" ADD CONSTRAINT "gm_recorrencias_texto_chk"
  CHECK (char_length("descricao") BETWEEN 1 AND 200 AND ("contraparte" IS NULL OR char_length("contraparte") BETWEEN 1 AND 200));

-- Perfil, loja e categoria do mesmo escopo: a mesma conferência dos títulos e das categorias.
CREATE TRIGGER gastos_recorrencia_escopo BEFORE INSERT OR UPDATE ON "gm_recorrencias" FOR EACH ROW EXECUTE FUNCTION gastos_validar_escopo();

-- Mesmo contrato de RLS das demais tabelas do Gestor Money: linha pessoal só para o dono declarado na transação.
ALTER TABLE "gm_recorrencias" ENABLE ROW LEVEL SECURITY;
CREATE POLICY gm_runtime_escopo ON "gm_recorrencias" FOR ALL
  USING (NOT gm_papel_g006() AND ("storeId" IS NOT NULL
    OR ("perfilId" IS NOT NULL AND "perfilId" = gm_perfil_pessoal_contexto())))
  WITH CHECK (NOT gm_papel_g006() AND ("storeId" IS NOT NULL
    OR ("perfilId" IS NOT NULL AND "perfilId" = gm_perfil_pessoal_contexto())));

REVOKE ALL ON public."gm_recorrencias" FROM PUBLIC;

-- Runtimes restritos (grants explícitos, sem DELETE). Sem os papéis (dev/CI), nada a fazer.
DO $$
DECLARE papel text;
BEGIN
  FOREACH papel IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format('REVOKE ALL ON public."gm_recorrencias" FROM %I', papel);
    END IF;
  END LOOP;
  FOREACH papel IN ARRAY ARRAY['omni_runtime_v2', 'preview_runtime', 'staging_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public."gm_recorrencias" TO %I', papel);
    END IF;
  END LOOP;
END $$;

COMMIT;
