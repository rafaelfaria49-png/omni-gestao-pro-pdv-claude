-- WHATSAPP-MULTICLIENTE-001 · Chave do WhatsApp por loja (cifrada) e ajustes da resposta automática.
-- Aditiva: duas colunas opcionais em "whatsapp_phone_numbers" e uma tabela nova. Nenhuma linha existente muda:
-- número sem chave guardada continua usando a variável do servidor (tokenEnvKey).
-- NÃO aplicar em produção sem autorização. Rollback: down.sql nesta pasta.
BEGIN;
SET LOCAL lock_timeout = '500ms';

ALTER TABLE "whatsapp_phone_numbers"
  ADD COLUMN "tokenCifrado" TEXT,
  ADD COLUMN "tokenExpiraEm" TIMESTAMP(3);

CREATE TABLE "whatsapp_respostas_automaticas" (
    "storeId" TEXT NOT NULL,
    "modo" TEXT NOT NULL DEFAULT 'desligado',
    "config" JSONB NOT NULL,
    "atualizadoPorId" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_respostas_automaticas_pkey" PRIMARY KEY ("storeId")
);

ALTER TABLE "whatsapp_respostas_automaticas" ADD CONSTRAINT "whatsapp_respostas_automaticas_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Integridade fora do modelo Prisma. A chave só entra cifrada: "v1." + partes em base64url.
ALTER TABLE "whatsapp_phone_numbers" ADD CONSTRAINT "whatsapp_phone_numbers_token_cifrado_chk"
  CHECK ("tokenCifrado" IS NULL OR "tokenCifrado" ~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$');
ALTER TABLE "whatsapp_respostas_automaticas" ADD CONSTRAINT "whatsapp_respostas_automaticas_modo_chk"
  CHECK ("modo" IN ('desligado', 'ensaio', 'ligado') AND jsonb_typeof("config") = 'object');

ALTER TABLE "whatsapp_respostas_automaticas" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."whatsapp_respostas_automaticas" FROM PUBLIC;
CREATE POLICY omni_runtime_access ON public."whatsapp_respostas_automaticas" FOR ALL
  USING (current_user IN ('omni_runtime_v2', 'preview_runtime', 'staging_runtime'))
  WITH CHECK (current_user IN ('omni_runtime_v2', 'preview_runtime', 'staging_runtime'));

DO $$
DECLARE papel text;
BEGIN
  FOREACH papel IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format('REVOKE ALL ON TABLE public."whatsapp_respostas_automaticas" FROM %I', papel);
    END IF;
  END LOOP;
  FOREACH papel IN ARRAY ARRAY['omni_runtime_v2', 'preview_runtime', 'staging_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format('REVOKE ALL ON TABLE public."whatsapp_respostas_automaticas" FROM %I', papel);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public."whatsapp_respostas_automaticas" TO %I', papel);
    END IF;
  END LOOP;
END $$;

COMMIT;
