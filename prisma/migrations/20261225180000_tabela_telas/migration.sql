-- TABELA-TELAS-001 — tabela de preços de telas por loja (duas tabelas novas).
-- ADITIVA: não altera, lê ou bloqueia nenhuma tabela existente além da referência a "stores".
-- NÃO aplicar em produção sem autorização. Reversão: down.sql (apaga só estas duas tabelas).
BEGIN;

CREATE TABLE "telas_config_loja" (
    "storeId" TEXT NOT NULL,
    "regra" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "telas_config_loja_pkey" PRIMARY KEY ("storeId")
);

CREATE TABLE "telas_precos_modelos" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "marca" TEXT NOT NULL DEFAULT '',
    "modelo" TEXT NOT NULL,
    "modeloKey" TEXT NOT NULL,
    "opcoes" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "telas_precos_modelos_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "telas_precos_modelos_storeId_modeloKey_key" ON "telas_precos_modelos"("storeId", "modeloKey");

ALTER TABLE "telas_config_loja" ADD CONSTRAINT "telas_config_loja_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "telas_precos_modelos" ADD CONSTRAINT "telas_precos_modelos_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Integridade de domínio (fora do modelo Prisma).
ALTER TABLE "telas_config_loja" ADD CONSTRAINT "telas_config_loja_regra_check" CHECK (jsonb_typeof("regra") = 'object');
ALTER TABLE "telas_precos_modelos" ADD CONSTRAINT "telas_precos_modelos_modelo_check"
  CHECK (length(btrim("modelo")) > 0 AND length("modeloKey") > 0 AND jsonb_typeof("opcoes") = 'object');

-- Custos de compra são dados internos: sem acesso público, só o papel do aplicativo.
DO $$
DECLARE
  tbl TEXT;
  rt_role TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['telas_config_loja', 'telas_precos_modelos'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', tbl);
    EXECUTE format(
      'CREATE POLICY omni_runtime_access ON public.%I FOR ALL USING (current_user IN (''omni_runtime_v2'', ''preview_runtime'', ''staging_runtime'')) WITH CHECK (current_user IN (''omni_runtime_v2'', ''preview_runtime'', ''staging_runtime''))',
      tbl);
    FOREACH rt_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = rt_role) THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', tbl, rt_role);
      END IF;
    END LOOP;
    FOREACH rt_role IN ARRAY ARRAY['omni_runtime_v2', 'preview_runtime', 'staging_runtime'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = rt_role) THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', tbl, rt_role);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO %I', tbl, rt_role);
      END IF;
    END LOOP;
  END LOOP;
END
$$;

COMMIT;
