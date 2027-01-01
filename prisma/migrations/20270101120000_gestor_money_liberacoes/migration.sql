-- GESTOR-MONEY-LIBERACAO-001 · Liberação do Gestor Money por loja (tela da plataforma) e uso mensal de IA.
-- Aditiva: duas tabelas novas. Nenhuma linha existente é alterada; loja liberada por variável do servidor continua igual.
-- Rollback: down.sql nesta pasta (recusa se houver dados).
BEGIN;
SET LOCAL lock_timeout = '500ms';

-- CreateTable
CREATE TABLE "gm_liberacoes" (
    "storeId" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT false,
    "whatsapp" BOOLEAN NOT NULL DEFAULT false,
    "leiturasIaMes" INTEGER,
    "atualizadoPorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "gm_liberacoes_pkey" PRIMARY KEY ("storeId")
);

-- CreateTable
CREATE TABLE "gm_ia_uso" (
    "storeId" TEXT NOT NULL,
    "mes" TEXT NOT NULL,
    "textos" INTEGER NOT NULL DEFAULT 0,
    "audios" INTEGER NOT NULL DEFAULT 0,
    "arquivos" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gm_ia_uso_pkey" PRIMARY KEY ("storeId","mes")
);

-- AddForeignKey
ALTER TABLE "gm_liberacoes" ADD CONSTRAINT "gm_liberacoes_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "gm_ia_uso" ADD CONSTRAINT "gm_ia_uso_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "gm_liberacoes" ADD CONSTRAINT "gm_liberacoes_teto_chk" CHECK ("leiturasIaMes" IS NULL OR "leiturasIaMes" BETWEEN 0 AND 100000);
ALTER TABLE "gm_ia_uso" ADD CONSTRAINT "gm_ia_uso_mes_chk" CHECK ("mes" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
ALTER TABLE "gm_ia_uso" ADD CONSTRAINT "gm_ia_uso_quantidade_chk" CHECK ("textos" >= 0 AND "audios" >= 0 AND "arquivos" >= 0);

-- Só dados da loja (nada pessoal). Os papéis da fila do WhatsApp ficam de fora, como nas demais tabelas do módulo.
ALTER TABLE "gm_liberacoes" ENABLE ROW LEVEL SECURITY;
CREATE POLICY gm_runtime_escopo ON "gm_liberacoes" FOR ALL USING (NOT gm_papel_g006()) WITH CHECK (NOT gm_papel_g006());
ALTER TABLE "gm_ia_uso" ENABLE ROW LEVEL SECURITY;
CREATE POLICY gm_runtime_escopo ON "gm_ia_uso" FOR ALL USING (NOT gm_papel_g006()) WITH CHECK (NOT gm_papel_g006());

REVOKE ALL ON public."gm_liberacoes", public."gm_ia_uso" FROM PUBLIC;

-- Runtimes restritos (grants explícitos, sem DELETE). Sem os papéis (dev/CI), nada a fazer.
DO $$
DECLARE papel text;
BEGIN
  FOREACH papel IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format('REVOKE ALL ON public."gm_liberacoes", public."gm_ia_uso" FROM %I', papel);
    END IF;
  END LOOP;
  FOREACH papel IN ARRAY ARRAY['omni_runtime_v2', 'preview_runtime', 'staging_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public."gm_liberacoes", public."gm_ia_uso" TO %I', papel);
    END IF;
  END LOOP;
END $$;

COMMIT;
