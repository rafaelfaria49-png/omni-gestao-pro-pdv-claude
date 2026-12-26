-- Só para o cluster descartável da CI: reproduz em `omni_runtime_v2` o alcance que o papel tem em produção
-- (conferido por leitura em 26/12/2026). Sem isto o teste daria ao serviço tabelas que lá ele não alcança.
GRANT USAGE ON SCHEMA public TO omni_runtime_v2;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO omni_runtime_v2;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO omni_runtime_v2;
REVOKE ALL ON whatsapp_canais, whatsapp_gestao_inbox, gastos_jobs, gastos_job_eventos, gastos_worker_pulsos FROM omni_runtime_v2;
REVOKE INSERT, UPDATE, DELETE ON gastos_origens_canal FROM omni_runtime_v2;
REVOKE UPDATE, DELETE ON gm_dispositivo_eventos FROM omni_runtime_v2;
