# Migrations no self-host: procedimento separado

> INFRA-OMNI-LINUX-RELEASE-004. **Só documentação. Nada aqui foi executado.**
> Toda execução em banco real exige um GOAL próprio com autorização explícita do Founder.

## 1. Regra estrutural

- **Build e migration nunca andam juntos.** `scripts/selfhost/build-release.mjs` recusa build com
  `MIGRATION_AUTHORITY_ENABLED`, `DATABASE_URL`, `DIRECT_URL`, `SHADOW_DATABASE_URL` ou
  `OMNI_AUDIT_DATABASE_URL` no ambiente. Também recusa qualquer passo com `migrate`, `db push` ou baseline.
  O `RELEASE.json` grava `"migrations": "not-executed"`.
- **O runtime nunca migra.** O `ExecStartPre` do systemd roda só o preflight, que não conecta ao banco.
  O serviço usa `DATABASE_URL` com o papel de runtime (sem DDL).
- **Sem autoridade automática fora da Vercel.** `scripts/migration-authority-guard.mjs` reconhece só o
  projeto Vercel canônico. No self-host ele devolve sempre `SKIP`, de propósito. A migration self-host é
  um ato humano, executado de uma estação de operação, nunca do servidor de aplicação.

## 2. Estado atual (referência)

- Em produção (Vercel) o guard também dá `SKIP`, porque `MIGRATION_AUTHORITY_ENABLED` não está ligado.
  As migrations recentes foram aplicadas à mão, com GRANT ao papel de runtime (ver as evidências das
  PRs de Operações V3).
- 46 migrations em `prisma/migrations/` (a última é `20261208120000_supervisor_pin_individual`).
- A reconciliação do histórico (`DB-MIGRATION-RECONCILIATION-001`) está **bloqueada** no repositório
  principal. Enquanto ela estiver aberta, nenhum `migrate deploy` contra produção é seguro.

## 3. Procedimento (quando houver GOAL autorizado)

Executar de uma estação de operação (não do servidor web), com o checkout **no mesmo SHA da release**:

1. **Congelar:** anunciar a janela, sem venda em curso nas lojas afetadas, e pausar o serviço só se a
   migration não for aditiva (`systemctl stop omni-gestao`).
2. **Ponto de restauração:** criar um branch/snapshot Neon do banco alvo e anotar o ID. É o rollback do
   dado, porque migration não tem "down".
3. **Prova somente leitura antes de escrever:**
   - `npx prisma migrate status` com `DIRECT_URL` do papel **owner** (porta 5432), só leitura.
   - `npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datasource prisma/schema.prisma --shadow-database-url <descartável>`
     contra uma cópia. O diff esperado é exatamente o das migrations pendentes.
4. **Ensaio:** aplicar primeiro em um branch Neon clonado do alvo, ou em um PG descartável restaurado, e
   rodar as suítes PG do módulo afetado.
5. **Aplicar:** `npx prisma migrate deploy` com o papel owner, a partir da estação, com `lock_timeout`
   curto. Um `lock timeout` vira `P3009` e exige `migrate resolve`, conforme o runbook do módulo.
6. **Permissões:** reaplicar os GRANT/REVOKE do papel de runtime descritos na migration ou no runbook
   do módulo. Tabela nova: o `GRANT … TO omni_runtime_v2` vai na própria migration (o grupo `loja` do CI reprova sem ele).
   A P03 (`20261116090000_identificadores_etiquetas_p03`) não traz GRANT: aplicar junto `scripts/ci/loja-runtime/p03-grants.sql`.
   Com a loja no login restrito (`LOJA_LOGIN_RESTRITO.md`), sem isso todo cadastro, venda e ajuste de estoque falha.
7. **Verificar:** rodar de novo `migrate status` (zero pendentes), subir ou reiniciar o serviço e
   rodar `homologate-staging.mjs` (em staging) ou os probes de saúde (em produção).
8. **Registrar:** em `docs/ai-execution/_evidence/<GOAL>/`, anotar o ID do snapshot, as migrations
   aplicadas e as contagens, nunca URLs nem senhas.

## 4. Ordem release × migration

| Tipo de migration | Ordem |
|---|---|
| Aditiva (tabela/coluna nova nullable, índice `CONCURRENTLY`) | migration → depois a release que a usa |
| Destrutiva/renomeação | release compatível com os dois esquemas → migration → release que remove o legado |
| Código antes do schema | **proibido**: derruba o módulo (precedente: Gestor Money) |

## 5. Rollback

- **Release:** trocar o symlink `current` para a release anterior e rodar `systemctl restart`
  (runbook §5).
- **Dado:** restaurar o branch/snapshot Neon do passo 2. É uma decisão do Founder, porque perde as
  escritas feitas depois do snapshot.
