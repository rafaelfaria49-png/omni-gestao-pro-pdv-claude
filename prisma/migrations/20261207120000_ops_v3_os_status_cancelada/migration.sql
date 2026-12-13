-- OPS-V3-PRODUCT-CLOSURE-A3-001 · D-ENUM (aprovada pelo Founder).
-- Migration ADITIVA: novo valor `Cancelada` no enum da coluna colapsada `ordens_servico.status`.
-- Nenhuma linha é alterada aqui. Até a flag `OS_STATUS_CANCELADA_COLUNA=1` ser ligada, nenhum
-- writer grava o valor novo (OS cancelada continua `Aberto`, comportamento histórico). O histórico
-- é migrado depois, à parte, por `scripts/ops/backfill-os-status-cancelada.mjs` (dry-run padrão).
-- Rollback: desligar a flag e rodar o script com `--rollback` (Cancelada → Aberto). O valor do
-- enum permanece (PostgreSQL não remove valor de enum) e é inofensivo sem linhas que o usem.
ALTER TYPE "StatusOrdemServico" ADD VALUE IF NOT EXISTS 'Cancelada';
