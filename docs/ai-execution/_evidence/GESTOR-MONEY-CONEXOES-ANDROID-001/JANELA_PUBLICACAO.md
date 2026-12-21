# Janela única de publicação — Central de Conexões + app Android (PR #477)

**Estado:** preparado, **NÃO executado**. Cada passo marcado 🔒 exige o "pode publicar" do Founder.
Base: `docs/deploy/selfhost/PRODUCTION_RUNBOOK.md` e `MIGRATIONS.md` (fluxo oficial; nada novo aqui).

## 0. Fatos conferidos (somente leitura, 2026-12-21)
- Produção (`app.omnigestaopro.tech`, AWS) em `0790dc6`; banco de produção com todas as migrations da `main`
  até `20261216090000_omni_loyalty_portal_and_offers`; `gm_dispositivos` **não existe**; migration desta PR **não aplicada**.
- `runtime.env` de produção já tem `GESTOR_MONEY_ENABLED` e `GESTOR_MONEY_PILOT_STORE_IDS`; **não** tem `GESTOR_MONEY_DISPOSITIVOS`.
- A P03 (`20261116090000_identificadores_etiquetas_p03`) continua pendente de propósito → **proibido `migrate deploy` em produção**
  (aplicaria a P03 junto). Esta migration entra sozinha, como nas janelas anteriores.
- Migration aditiva (4 tabelas novas, sem tocar tabela existente): não exige parar o serviço nem janela sem venda.
- Staging: mesma migration aplicada em 2026-12-21 (banco Ohio) com GRANT mínimo; ver §5 do README.

## 1. Pré-janela (sem tocar produção)
1. CI da #477 toda verde (Auto-fix ligado).
2. Homologação no S22 concluída no staging (checklist do README §8), com evidências.
3. ✅ Cláusula de privacidade do app Android em `app/privacy/page.tsx` (PT + EN) **nesta PR**, sobre a `main` com a
   #433 (publicada em 2026-12-21, `4a7b80a`). Textos aprovados pelo Founder na GOAL 015. Ao publicar, atualizar a
   vigência em `lib/legal/entidade.ts` para a data da janela. A flag não é ligada sem essa cláusula no ar.
4. Founder lê este plano e diz **"pode publicar"** (uma vez, para a janela inteira).

## 2. Sequência da janela (≈ 20 min)
| # | Passo | Comando / ação | Volta atrás |
|---|---|---|---|
| 1 🔒 | Snapshot do banco | Neon › projeto de produção › Branches › *Create branch* (`pre-gm-dispositivos-AAAAMMDD`) a partir de `main` agora. Anotar o ID | — |
| 2 🔒 | Prova somente leitura | `npx prisma migrate status` (owner, 5432): pendentes = P03 + `20261221100000_gestor_money_dispositivos_capturas` + `20261221110000_gestor_money_capturas_operacao_unica` | — |
| 3 🔒 | Aplicar **só** estas 2 migrations, nesta ordem | Para cada uma (`…100000_gestor_money_dispositivos_capturas`, depois `…110000_gestor_money_capturas_operacao_unica`): `npx prisma db execute --file prisma/migrations/<nome>/migration.sql` (owner, 5432) e `npx prisma migrate resolve --applied <nome>` | `down.sql` (recusa se houver dados) + `migrate resolve --rolled-back` |
| 4 🔒 | Conferir permissões | A migration já faz `REVOKE ALL FROM PUBLIC` e o GRANT mínimo a `omni_runtime_v2` (sem DELETE). Conferir em `information_schema.role_table_grants` | — |
| 5 🔒 | Merge da #477 na `main` | Merge manual pelo Founder (sem auto-merge). A Vercel ignora o build (Ignored Build Step) | `git revert` do merge |
| 6 🔒 | Pacote de produção | `gh workflow run selfhost-linux-release.yml --ref main -f arch=x64 -f deploy_env=production` | — |
| 7 🔒 | Publicar | `OMNI_PRODUCTION_SSH=ubuntu@app.omnigestaopro.tech scripts/selfhost/publish-production.sh applied` e depois `OMNI_PRODUCTION_SSH=… OMNI_CONFIRM_PRODUCTION=<sha12> scripts/selfhost/publish-production.sh <run-id>` | `publish-production.sh rollback` (trava de schema; a migration aditiva não impede) |
| 8 🔒 | Ligar a flag | Backup do `runtime.env` (0640), acrescentar `GESTOR_MONEY_DISPOSITIVOS=ligado`, `systemctl restart omni-gestao` | Apagar a linha e reiniciar: as rotas voltam a 404 na hora |
| 9 | Verificar | `/api/version` = sha12; `/api/gestor-money/status` READY; Conexões abre no painel; `POST /api/gestor-money/dispositivo/parear` com código inválido → 400 (não 404) | — |
| 10 | APK de produção | Entregar `GestorMoney-1.0.0.apk` (pacote `tech.omnigestaopro.money`, servidor `app.omnigestaopro.tech`) | Desinstalar |
| 11 | Piloto | Founder pareia o S22, liga a captura para 1 banco e observa 48 h antes de ampliar | Desconectar no painel |

## 3. Rollback (do mais leve ao mais pesado)
1. **Flag:** remover `GESTOR_MONEY_DISPOSITIVOS` + restart → Central some, app recebe 404, nada é apagado.
2. **Código:** `publish-production.sh rollback` (a release anterior não conhece as tabelas novas e funciona igual).
3. **Schema:** `down.sql` só com as tabelas vazias; nunca restaurar o snapshot por causa de código (RUNBOOK §1.3).

## 4. Fora desta janela (independente)
- Meta / App Review / #433: **não bloqueia** esta janela, e esta janela não bloqueia a Meta.
- Número 8812: nada aqui toca WhatsApp; Coexistence segue com a PR própria.
