BEGIN;
SET LOCAL lock_timeout = '500ms';

CREATE TABLE "gm_assist_web_conversas" (
  "userId" TEXT NOT NULL,
  "perfilId" TEXT NOT NULL,
  "versaoEstado" INTEGER NOT NULL DEFAULT 0,
  "estado" JSONB NOT NULL,
  "historico" JSONB NOT NULL DEFAULT '[]',
  CONSTRAINT "gm_assist_web_conversas_pkey" PRIMARY KEY ("userId", "perfilId"),
  CONSTRAINT "gm_assist_web_conversas_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "gm_assist_web_conversas_perfilId_fkey" FOREIGN KEY ("perfilId")
    REFERENCES "financeiro_perfis"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "gm_assist_web_conversas_perfilId_idx" ON "gm_assist_web_conversas"("perfilId");
ALTER TABLE "gm_assist_web_conversas" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "gm_assist_web_conversas" FORCE ROW LEVEL SECURITY;

CREATE POLICY "gm_assist_web_sessao_perfil" ON "gm_assist_web_conversas"
  USING (
    NOT public.gm_papel_g006()
    AND "userId" = nullif(current_setting('app.gm_web_user', true), '')
    AND "perfilId" = nullif(current_setting('app.gm_web_perfil', true), '')
  )
  WITH CHECK (
    NOT public.gm_papel_g006()
    AND "userId" = nullif(current_setting('app.gm_web_user', true), '')
    AND "perfilId" = nullif(current_setting('app.gm_web_perfil', true), '')
  );

REVOKE ALL ON public."gm_assist_web_conversas" FROM PUBLIC;

COMMIT;
