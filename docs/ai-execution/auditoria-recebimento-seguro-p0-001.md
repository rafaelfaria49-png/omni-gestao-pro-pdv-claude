# Auditoria Forense (Somente Leitura) — `OMNI-OPERACOES-V3-RECEBIMENTO-SEGURO-P0-001`

> **Data da auditoria:** 2026-12-29 (horário `America/Sao_Paulo`)
> **Alvo:** banco de produção AWS São Paulo (`sa-east-1` / `54.232.230.181`, build ativo `0f0f2ec91d48`)
> **Modo de execução:** `SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY; BEGIN TRANSACTION READ ONLY; ... ROLLBACK;`
> **Garantia de integridade:** **nenhum registro histórico financeiro, de OS, de caixa ou de estoque foi alterado.**

---

## 1. Resultado individual das OSs auditadas (`00023`, `00030`, `00038` e `00039`)

| Código OS | ID | Loja | Status atual | Abertura (SP) | Pagamento (SP) | `diff_seg` | `pagamentoPrevisto.forma` | Valor / Forma(s) | Conta a Receber | Mov. Financeira | Sessão de Caixa | Veredito |
|---|---|---|---|---|---|---:|---|---|---|---|---|---|
| **`OS-2026-00023`** | `cmt7rgwod0003jl04eawnhozl` | `loja-1` | `entregue` | `2026-08-24 18:41:39` | `2026-08-24 19:06:44` | `1505s` (~25m) | `a_combinar` | R\$ 145,00 · PIX | `cmt7sd5x80005ie04qxmslr1y` (`pendente`)* | `0`* | `FECHADA` (`RAFAEL`) | **Não foi quitação antecipada na abertura** (OS de teste `"Validacao V4 QA R2"`, paga após `Pronta`). |
| **`OS-2026-00030`** | `cmv2v82ll0004l806wog6zciw` | `loja-1` | `entregue` | `2026-10-10 17:47:19` | `2026-10-10 17:49:17` | `118s` (1m58s) | `a_combinar` | R\$ 300,00 · Débito R\$ 200 + Dinheiro R\$ 100 | `cmv2valg70000jn06y5ses7n9` (`pago`) | `0`* | `FECHADA` (`RAFAEL`) | **Não foi quitação antecipada na abertura** (split consciente após `Pronta`, entregue a `CARLOS`). |
| **`OS-2026-00038`** | `cmxtlp8wl0001id0849stzvyy` | `loja-1` | `entregue` | `2026-12-18 20:09:56` | `2026-12-18 20:12:36` | `160s` (2m40s) | `a_combinar` | R\$ 260,00 · Dinheiro R\$ 250 + Débito R\$ 10 | `cmxtlsocm0000l508gj1rvaj7` (`pago`) | `1` (R\$ 260,00) | `FECHADA` (`RAFAEL`) | **Íntegra — não foi quitação antecipada** (percorreu todo o fluxo até `Recebida`, entregue a `LETICIA MELO` com baixa de estoque auditada). |
| **`OS-2026-00039`** | `cmy8zx2ko0028pcobmw9xxogl` | `loja-1` | `pronta` | `2026-12-29 14:44:28` | `2026-12-29 14:44:28` | **`0s`** | `a_combinar` | R\$ 280,00 · PIX | `cmy8zx2ow002bpcoba3q4l2bv` (`pago`) | `1` (R\$ 280,00) | **`ABERTA`** (`cmy8tdmvz0002pcobz3sutofh`, `RAFAEL`) | **ÚNICO INCIDENTE CONFIRMADO DE QUITAÇÃO ANTECIPADA INDEVIDA NA ABERTURA.** |

\* *Observações históricas (somente leitura, sem alteração automática):*
- `OS-2026-00023` (24/08/2026) e `OS-2026-00030` (10/10/2026) são anteriores à unificação completa do espelho em `movimentacoes_financeiras`; além disso, `OS-2026-00023` (registro de validação QA) mantém o título CR `cmt7sd5x80005ie04qxmslr1y` como `pendente` apesar de `pagamentoV3 = quitado` e entrada de caixa em sessão fechada. Nenhuma correção automática foi executada.
- Nenhuma outra OS da base produtiva apresentou `diff_seg = 0` ou quitação no momento da abertura.

---

## 2. Tratamento recomendado para a `OS-2026-00039` (manual e auditado, mediante decisão humana)

Como a sessão de caixa `cmy8tdmvz0002pcobz3sutofh` (operador `RAFAEL`) onde a entrada indevida de R\$ 280,00 (PIX) foi lançada ainda está **ABERTA** e a OS encontra-se em `Pronta` (não entregue):

1. Após a publicação da PR **#511** em produção, abrir a `OS-2026-00039` na aba **Recebimento** (ou no **PDV de Serviço**).
2. Acionar **"Estornar último recebimento"** informando o motivo auditável (ex.: *"Estorno de quitação antecipada indevida na abertura — incidente OS-2026-00039"*).
3. O motor financeiro oficial (`estornarRecebimentoOSV3`) reverterá o lançamento no caixa aberto atual, reabrirá o saldo de R\$ 280,00 no título `cmy8zx2ow002bpcoba3q4l2bv` e preservará toda a trilha na timeline e auditoria financeira.
4. Caso a sessão de caixa já tenha sido fechada até o momento da regularização, não reabrir o caixa fechado: seguir o fluxo auditado com autorização de supervisor.

---

## 3. Procedimento padronizado de publicação definitiva na AWS São Paulo (com backup e rollback)

Conforme `docs/deploy/selfhost/PRODUCTION_RUNBOOK.md` e `scripts/selfhost/publish-production.sh`:

- **Estado verificado em AWS São Paulo (`ubuntu@54.232.230.181` / `app.omnigestaopro.tech`):**
  - Release atual ativa: `0f0f2ec91d48` (`omni-gestao.service` `active`).
  - Releases preservadas para rollback: `0f0f2ec91d48`, `92be79d0f5b3`, `a00f68d96148`, `54fe399a1287`, `1b22d24a1d66`.
  - Migrations aplicadas em produção: **52 migrations** (PR #511 adiciona **0 migrations** — `schema_guard` 100% compatível).
- **Passos padronizados quando o Founder autorizar o go-live (sem Vercel):**
  1. **Snapshot / Backup Neon (sa-east-1):** criar branch/snapshot de segurança do banco produtivo no console Neon antes da janela (rollback de código não desfaz dados, mas garante ponto de recuperação).
  2. **Merge da PR #511 na `main`** (squash/merge após aprovação humana).
  3. **Gerar artefato Linux de produção a partir da `main`:**
     ```bash
     gh workflow run selfhost-linux-release.yml --ref main -f arch=x64 -f deploy_env=production
     ```
  4. **Conferir schema sem trocar nada (READ ONLY):**
     ```bash
     OMNI_PRODUCTION_SSH=ubuntu@54.232.230.181 scripts/selfhost/publish-production.sh applied
     ```
  5. **Publicar com confirmação explícita do SHA-12 do merge na `main`** (`omni-deploy` valida SHA-256, `schema_guard` READ ONLY, troca symlink atomicamente, reinicia `omni-gestao.service` e faz rollback automático se o healthcheck falhar):
     ```bash
     OMNI_PRODUCTION_SSH=ubuntu@54.232.230.181 OMNI_CONFIRM_PRODUCTION=<sha12_da_main> \
       scripts/selfhost/publish-production.sh <run_id_production>
     ```
  6. **Verificação pós-publicação:** confirmar `/api/version` = `<sha12_da_main>` e status `active`.
  7. **Rollback imediato (se necessário — zero perda de dados):**
     ```bash
     OMNI_PRODUCTION_SSH=ubuntu@54.232.230.181 scripts/selfhost/publish-production.sh rollback
     ```
