# Runbook — supervisor por PIN individual (SECURITY-004)

Desenho e mapa de impacto: [SUPERVISOR_PIN_ESTRUTURAL_004.md](SUPERVISOR_PIN_ESTRUTURAL_004.md).
**Nada deste runbook foi executado em Production.** Cada passo marcado 🔒 exige autorização explícita do Founder.

## 0. Pré-requisitos
- PR 004 revisada e com CI verde. Nenhum merge sem autorização.
- `PIN_HASH_PEPPER` e `PIN_AUTHORIZATION_SECRET` já existem em Production (os mesmos do PIN atual). Não trocar.
- Backup / branch Neon do banco de Production antes do merge 🔒 (ponto de retorno).
- Janela sem uso intenso. A migration só cria tabelas, mas usa `lock_timeout = 500ms` nas FKs para
  `admin_users`/`stores`. Se houver contenção, ela **aborta inteira** (é atômica) e o deploy falha.

## 1. Ativação (deploy) 🔒
1. Merge da PR. O `vercel-build` roda `prisma migrate deploy` e aplica `20261208120000_supervisor_pin_individual`.
2. Conferir (somente leitura):
   ```sql
   SELECT to_regclass('public.supervisor_credentials') IS NOT NULL AS credenciais,
          to_regclass('public.supervisor_store_grants') IS NOT NULL AS vinculos,
          to_regclass('public.supervisor_store_policies') IS NOT NULL AS politicas;
   SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations
    WHERE migration_name = '20261208120000_supervisor_pin_individual';
   ```
3. Logo após o deploy **nada muda para o usuário**. As tabelas estão vazias, todas as lojas aceitam o PIN global
   (política padrão) e a env `SUPERVISOR_PIN_STORE_IDS` continua valendo como antes.
4. Se o `migrate deploy` falhar por lock timeout (Prisma `P3009`): não insistir no deploy. Marcar como revertida
   🔒 `npx prisma migrate resolve --rolled-back 20261208120000_supervisor_pin_individual` (com `DIRECT_URL` de
   Production). Nada foi criado, porque a migration é atômica. Repetir em janela mais calma.

## 2. Provisionamento inicial (por loja; sem copiar o PIN global)
A API é `GET/POST /api/admin/supervisores`, com o header `x-assistec-loja-id: <loja>` e a sessão da conta logada.
1. **Cada supervisor define o próprio PIN** (logado com a própria conta; exige a senha da conta):
   `POST {"op":"definir_pin","senhaAtual":"…","novoPin":"<6–12 dígitos>"}`.
   - Papel exigido: ADMIN, GERENTE ou SUPER_ADMIN. Sequências e repetições (`123456`, `111111`) são recusadas.
     A validade é de 180 dias.
   - **Não** usar o PIN global como PIN individual. Ninguém define o PIN de outra pessoa.
2. **O ADMIN da loja concede o vínculo**: `POST {"op":"conceder_loja","adminUserId":"<conta>","actions":[...]?}`.
   - Sem `actions`, o vínculo vale para todas as ações. A pessoa precisa ser membro da loja (`AdminUserStore`)
     e já ter PIN.
   - Ações conhecidas: `estornar_venda`, `edicao_os_v3`, `caixa_os_sessao_compartilhada`,
     `os_entrega_sem_cobranca`. Um vínculo restrito não vale como autorização genérica do PDV.
3. Conferir: `GET` → `supervisores` (id e nome), `pinGlobalAceitoNaLoja`, `minhaCredencial`.
4. Teste de fumaça na loja: o operador pede a autorização com o PIN individual e confere em `logs_auditoria`:
   ```sql
   SELECT "createdAt", action, detail FROM logs_auditoria
    WHERE source IN ('api/auth/admin','supervisor-credentials','supervisor-pin-inline')
      AND metadata::jsonb->>'storeId' = '<loja>' ORDER BY "createdAt" DESC LIMIT 20;
   ```

## 3. Cutover do PIN global (por loja) 🔒 (decisão da loja/Founder)
- Condição: a loja tem ≥1 supervisor individual válido. A API recusa o desligamento sem isso (`loja_sem_supervisor`).
- `POST {"op":"politica_pin_global","legacyGlobalPinAllowed":false}`, feito pelo ADMIN da loja ou pela plataforma.
- Efeito imediato naquela loja: o PIN global não emite mais, e um token legado já emitido é recusado no consumo
  (`store_not_eligible`). As outras lojas não mudam.
- Para lojas de **clientes**, o alvo é o cutover assim que houver supervisor individual. Nunca habilitar o PIN
  global numa loja de cliente para contornar a falta de supervisor.

## 4. Recuperação (operação do dia a dia)

| Situação | Ação |
|---|---|
| Supervisor esqueceu o PIN | Define um novo com a própria senha (`definir_pin`). O PIN antigo e os tokens dele morrem. |
| Supervisor bloqueado (`423`) | Esperar 15 min. Se for ataque, revogar a credencial e investigar. |
| Saída de funcionário | O ADMIN revoga o vínculo (`revogar_loja`). A plataforma revoga a credencial (`revogar_credencial`). Desativar a conta também basta, com efeito imediato. |
| Credencial revogada por engano | A plataforma autoriza a redefinição (`reativar_credencial`). A credencial permanece inativa até a pessoa confirmar a senha e definir um PIN diferente. |
| PIN colide entre dois supervisores (`409 supervisor_required`) | A tela precisa enviar `supervisorId` (frontend pendente). Até lá, um dos dois troca o PIN. |
| Loja ficou sem supervisor depois do cutover | A plataforma pode religar o PIN global (`legacyGlobalPinAllowed:true`) em loja própria explicitamente listada em `SUPERVISOR_PIN_STORE_IDS` enquanto provisiona alguém. |

## 5. Rollback
1. **Rollback funcional** pela plataforma, com autorização. Religar o PIN global apenas em lojas próprias explicitamente listadas em `SUPERVISOR_PIN_STORE_IDS` (`politica_pin_global` = `true`).
2. **Rollback de código** 🔒: reverter o deploy na Vercel. O código antigo ignora as tabelas novas. Tokens
   individuais em circulação (15 min) deixam de ser aceitos, ou seja, falham fechado.
3. **Rollback de schema** 🔒 (último recurso; **apaga** credenciais, vínculos e políticas):
   rodar `prisma/migrations/20261208120000_supervisor_pin_individual/down.sql` e depois
   `DELETE FROM _prisma_migrations WHERE migration_name = '20261208120000_supervisor_pin_individual';`.
   O código 004 continua funcionando sem as tabelas (volta ao legado). Testado em PG descartável.

## 6. Contenção temporária até o cutover (`SUPERVISOR_PIN_STORE_IDS`)
Vale para hoje, com ou sem a 004. **Não presumir IDs de loja. Não alterar a env sem autorização** 🔒.
1. Levantamento (somente leitura, console Neon de Production):
   ```sql
   -- Supervisores do PIN global (espera-se 1).
   SELECT count(*) AS supervisores, count("pinHash") AS com_hash FROM users WHERE role IN ('ADMIN','admin');
   -- Lojas em que o PIN global foi usado nos últimos 90 dias.
   SELECT metadata::jsonb->>'storeId' AS loja, count(*) AS usos, max("createdAt") AS ultimo_uso
     FROM logs_auditoria
    WHERE source = 'api/auth/admin' AND action = 'PIN_SUPERVISOR_AUTORIZADO'
      AND "createdAt" > now() - interval '90 days'
    GROUP BY 1 ORDER BY 2 DESC;
   -- Cadastro das lojas (para o Founder classificar: própria × cliente).
   SELECT id, name, "createdAt" FROM stores ORDER BY "createdAt";
   -- Candidatos a supervisor individual por loja (membros com papel de supervisor, contas ativas).
   SELECT s.id AS loja, a.id AS conta, a.name, a.role
     FROM admin_user_stores m JOIN admin_users a ON a.id = m."adminUserId" JOIN stores s ON s.id = m."storeId"
    WHERE a.active AND a.role IN ('ADMIN','GERENTE','SUPER_ADMIN') ORDER BY s.id, a.role;
   ```
2. O **Founder** classifica cada loja da 2ª consulta. Só entram na lista as lojas **próprias** em que o PIN
   global é legítimo.
3. Vercel (projeto canônico, Production) 🔒: `SUPERVISOR_PIN_STORE_IDS=<ids>` + redeploy.
   - Lojas fora da lista ficam sem co-assinatura pelo PIN global até terem supervisor individual (§2).
   - As rotas `corrigir*` da venda **passam** a respeitar a lista com a 004 (N-1). Sem a 004, elas a ignoram.
4. Rollback da contenção: remover a variável + redeploy.
5. Depois da 004 aplicada e das lojas provisionadas, a lista encolhe até o PIN global ser aposentado (§7).

## 7. Aposentadoria do PIN global (fase futura; não nesta PR)
Só quando **todas** as lojas ativas tiverem supervisor individual e cutover feito, homologado em uso real.
Então: remover o fallback legado do emissor e do consumidor, remover a env e arquivar o `User` ADMIN global.
