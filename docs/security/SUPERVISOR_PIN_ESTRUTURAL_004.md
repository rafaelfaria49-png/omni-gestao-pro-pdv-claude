# Supervisor por PIN — correção estrutural (F-3)

GOAL: OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004 (2026-12-08). Base: `claude/ops-v3-a3-caixa-001` (#438) `f28dec1`.
Anterior: [SUPERVISOR_PIN_AUDITORIA_E_PROPOSTA_003.md](SUPERVISOR_PIN_AUDITORIA_E_PROPOSTA_003.md) (contenção F-1/F-2 + proposta).
Operação: [RUNBOOK_SUPERVISOR_PIN_INDIVIDUAL_004.md](RUNBOOK_SUPERVISOR_PIN_INDIVIDUAL_004.md).

> **Estado:** implementado em branch isolada (PR DRAFT). Migration **aditiva**, testada **só** em PostgreSQL
> local descartável. **Não aplicada em Production. Não publicada. Não homologada.** Enquanto isso, F-3 continua
> aberto em Production (contido apenas por `SUPERVISOR_PIN_STORE_IDS`, se configurada).
>
> ⚠️ **Fazer merge desta PR aplica a migration em Production**: o `vercel-build` roda `prisma migrate deploy`.
> O merge exige autorização do Founder e a janela descrita no runbook.

## 1. Resultado em uma frase
O supervisor deixa de ser um `User` global com um PIN que vale em qualquer loja. Passa a ser uma **conta real**
(`AdminUser`) com **PIN próprio** (hash), **vínculo explícito por loja** (e, opcionalmente, por ação),
revogação imediata, expiração, bloqueio persistente e trilha de auditoria. O PIN global continua funcionando
**loja a loja**, até o administrador daquela loja desligá-lo. O PIN global não é copiado para ninguém.

## 2. Auditoria da proposta 003 (§5): o que foi mantido e o que mudou

| Proposta 003 | Decisão 004 | Por quê |
|---|---|---|
| `AdminUser.pinHash` (coluna nova na conta) | Tabela própria **`SupervisorCredential`** (1:1 com `AdminUser`) | Bloqueio, versão, expiração, revogação e rotação precisam de colunas próprias. Pôr tudo em `admin_users` mexe na tabela do login (núcleo de auth). A tabela separada deixa `admin_users` intacta e o rollback vira um `DROP` das tabelas novas. |
| Pertença = `AdminUserStore` da loja | Pertença **E** vínculo explícito **`SupervisorStoreGrant`** (loja + ações) | Ser membro de uma loja não basta para co-assinar dinheiro: todo GERENTE seria supervisor automaticamente. O vínculo é concedido pelo ADMIN da loja (ou pela plataforma) e pode ser restrito por ação. A pertença real (a mesma regra do `auth.ts`: `AdminUserStore`, senão `lojaId`) continua sendo exigida, e ela é revalidada a cada uso. |
| Revogação por `sessionVersion` | **`credentialVersion`** própria. Conta, papel, pertença e vínculo também são revalidados a cada uso. | `sessionVersion` é da sessão de login: derrubar os logins derrubaria as co-assinaturas, e trocar o PIN derrubaria os logins. Com versões separadas, a rotação do PIN invalida só os tokens daquele PIN. |
| Transição pelo `SUPERVISOR_PIN_STORE_IDS` | Env **+ política por loja** (`SupervisorStorePolicy.legacyGlobalPinAllowed`) | O cutover passa a ser decisão da loja, registrada no banco e auditada, sem redeploy. Desligar o PIN global de uma loja exige ≥1 supervisor individual válido ali, para não deixar a loja sem quem co-assine. A env continua valendo como teto. |
| PIN deixa de ser `@unique` global; busca por loja | Busca **por loja**. Colisão vira **409 `supervisor_required`** e a tela escolhe quem assina (`supervisorId`). | Unicidade checada na hora de definir o PIN seria um oráculo: "esse PIN já é de alguém". Por isso a colisão é resolvida na emissão, e ninguém é autorizado quando o PIN casa com dois supervisores. |
| Token `supervisorKind: "store_admin"` | Token `supervisorKind: "store"` + `credentialId` + `credentialVersion` (HMAC). Token sem esses campos = legado. | O consumidor sabe exatamente qual credencial revalidar. Tokens antigos (legado) seguem válidos onde o legado é aceito. |
| (não previsto) | O administrador global **não** co-assina sem vínculo explícito | O PIN operacional não pode virar acesso irrestrito de plataforma. A plataforma pode se conceder vínculo, e isso fica auditado. |
| (não previsto) | Token individual **nunca** abre `isAdminSession` (trilha global `/api/audit/logs`) | Vínculo de loja não é autoridade de plataforma. |

## 3. Achados novos (fora do que a 003 cobriu): corrigidos nesta PR

### N-1 · Rotas `corrigir*` de venda aceitavam o PIN global em qualquer loja — **P1 (corrigido)**
As cinco rotas de correção de venda recebem o PIN no corpo e chamavam `authenticateSupervisorPin` direto:
`app/api/vendas/[id]/corrigir`, `corrigir-itens`, `corrigir-item-meta`, `corrigir-parcelas` e `corrigir-titulo`.
Elas **ignoravam `SUPERVISOR_PIN_STORE_IDS`**, então a contenção da 003 não as alcançava. Agora todas passam por
`autenticarSupervisorPinInline`, com o mesmo escopo por loja, vínculo e política da emissão.

### N-2 · Rotas `corrigir*` sem limite de tentativas de PIN — **P1 (corrigido)**
A 003 registrou "F-4: sem achado novo", mas essas rotas não tinham rate limit: eram um oráculo de força bruta
do PIN (6 dígitos). Agora usam **o mesmo orçamento por usuário** da emissão
(`pin-supervisor:v3:user:<id>`). Errar nas rotas também consome as tentativas da emissão, e vice-versa. Cada
falha é auditada (`supervisor-pin-inline`).

### Vínculo das parcelas nas operações de venda
Cancelamento, correção, sincronização e devoluções monetárias usam títulos da própria venda e loja.
O vínculo explícito e exclusivo identifica a venda. A chave histórica continua válida quando corresponde a
um único pedido. Se o título for compartilhado ou a chave for ambígua, a operação retorna 409. A criação
concorrente de uma parcela também retorna 409 quando a chave já pertence a uma linha diferente da validada.

### Defeitos pegos pela suíte PG real antes do commit (no código novo)
- `pg_advisory_xact_lock` via `$queryRaw` (retorno `void`) quebrava toda definição de PIN → `$executeRaw`.
- O bloqueio persistente gravava `lockedUntil` no fuso da **sessão do banco**: num banco em −03:00, o bloqueio
  ficava 2h45 no passado e simplesmente não acontecia. Agora a conversão para UTC é explícita.
- A regex de `supervisorId` da emissão tinha perdido o `\w`, então a escolha de supervisor nunca era aceita.
  Corrigido; o teste de colisão cobre o caso.

## 4. Desenho

### 4.1 Modelo (migration `20261208120000_supervisor_pin_individual`, aditiva)
- `supervisor_credentials`: `adminUserId` (único), `pinHash` (HMAC-pepper + bcrypt, o mesmo esquema do PIN
  legado), `credentialVersion`, `active`, `expiresAt`, `failedAttempts`, `lockedUntil`, `pinRotatedAt`,
  `revokedAt/revokedById`, `createdById`.
- `supervisor_store_grants`: `(credentialId, storeId)` único, `actions[]` (vazio = todas), `active`,
  `expiresAt`, `grantVersion`, `grantedById`, `revokedAt/revokedById`.
- `supervisor_store_policies`: `storeId` (PK), `legacyGlobalPinAllowed` (padrão `true`), `updatedById`.
- FKs com `ON DELETE CASCADE` para `admin_users`/`stores`. Nenhuma coluna existente é alterada.
  `SET LOCAL lock_timeout = '500ms'` dentro de `BEGIN/COMMIT`.

### 4.2 Fluxos
- **Provisionar.** A pessoa (ADMIN/GERENTE/SUPER_ADMIN) define o **próprio** PIN, confirmando a senha da conta
  (`POST /api/admin/supervisores {op:"definir_pin"}`). O PIN tem 6 a 12 dígitos; sequências e repetições são
  recusadas. A validade é de 180 dias. Depois, o ADMIN da loja (ou a plataforma) concede o vínculo
  (`conceder_loja`). Ninguém define o PIN de outra pessoa, e nenhum PIN é gerado ou copiado.
- **Emitir** (`POST /api/auth/admin`, único emissor).
  - Valem as verificações de antes: sessão, `canAccessStore`, loja existente e orçamento de tentativas.
  - A emissão procura primeiro os supervisores **individuais vinculados à loja**: pertença, papel, conta ativa,
    credencial e vínculo vigentes, e a ação permitida.
  - O PIN global só entra se a loja ainda o aceitar (env + política) **e** nenhum supervisor tiver sido escolhido.
  - Respostas:
    - `409 supervisor_required`: colisão, ou loja com supervisores demais para busca sem escolha.
    - `423 supervisor_locked`.
    - `403 store_forbidden`: a loja não tem quem co-assine.
- **Consumir.** O consumidor central (`verifyScoped…` / `verifyGeneric…`) chama `revalidarSupervisor` a cada uso:
  - **Individual:** a credencial precisa estar ativa, não revogada, não vencida e na **mesma versão**. A conta
    precisa estar ativa, com papel de supervisor e com pertença à loja. O vínculo da loja precisa estar ativo,
    não revogado, não vencido, da mesma versão e com a ação permitida.
  - **Legado:** a env e a política da loja precisam aceitar o PIN global, e o `User` ADMIN precisa existir.
  - As ações novas que movem dinheiro (sessão de caixa de outro operador, entrega sem cobrança) revalidam
    **dentro da transação** em modo `strict`: o PIN global exige a loja **listada**. A edição completa da OS
    também revalida na transação.
- **Revogar** (efeito imediato, inclusive sobre token já emitido):
  - o vínculo pode ser revogado pelo ADMIN da loja ou pela própria pessoa;
  - a credencial pode ser revogada pela plataforma ou pela própria pessoa;
  - perder a pertença, ser rebaixado de papel ou ter a conta desativada também revoga.
  - A plataforma autoriza a redefinição de uma credencial revogada. O supervisor precisa confirmar sua senha e criar outro PIN antes de voltar a co-assinar.
- **Rotacionar.** A rotação aumenta `credentialVersion`: os tokens do PIN antigo morrem e o PIN antigo deixa de
  casar. As dispensas gravadas guardam `credentialId` e `grantVersion`. A rotação normal preserva a dispensa, mas revogar o vínculo ou a credencial invalida as autorizações anteriores mesmo após uma nova concessão.
- **Bloquear.** Com supervisor escolhido, 5 erros dirigidos bloqueiam a credencial por 15 minutos.
  - O bloqueio fica **no banco**: vale entre instâncias serverless e o incremento é atômico.
  - Sem escolha não há bloqueio por pessoa, porque isso deixaria derrubar todos os supervisores. Nesse caso vale
    o orçamento por usuário (em memória, por instância), o mesmo da 003.
- **Auditar.** Toda gestão grava em `logs_auditoria` (`source = supervisor-credentials`) na mesma transação.
  - Ações registradas: PIN definido, PIN rotacionado, vínculo concedido ou revogado, credencial revogada ou
    reativada, política alterada.
  - A emissão registra o tipo (`individual`, credencial) ou `legado`; colisões ficam em `PIN_SUPERVISOR_COLISAO`.
  - Nenhum PIN vai para log.

### 4.3 Compatibilidade de deploy
- **Código antes da migration:** `supervisorIndividualInstalado()` consulta `to_regclass`, que é seguro dentro
  de transação. Sem as tabelas, a aplicação usa a política legada. A leitura acompanha a aplicação e a reversão da migration sem cache de disponibilidade.
- **Migration antes do código:** as tabelas novas ficam vazias e o código antigo as ignora.
- **Rollback de código** com a migration aplicada: o código antigo ignora as tabelas, e os tokens individuais
  emitidos não são entendidos pelo código antigo (são recusados, ou seja, falham fechado).

## 5. Mapa de impacto

| Fluxo | Arquivo / consumidor | Efeito na loja **sem** supervisor individual | Efeito na loja **com** supervisor individual |
|---|---|---|---|
| PDV: desconto/liberação genérica | `payment-modal.tsx`, `pdv-supermercado.tsx` → `POST`/`GET /api/auth/admin` (genérico) | igual a hoje (PIN global, conforme env/política) | o PIN do supervisor vinculado (sem restrição de ação) libera |
| PDV: correção de venda | 5 rotas `app/api/vendas/[id]/corrigir*` (PIN no corpo) | **muda**: passa a respeitar `SUPERVISOR_PIN_STORE_IDS` e o rate limit (N-1/N-2) | o PIN individual vale; o de outra loja não |
| Caixa: estorno de venda | `lib/vendas/guard-estorno-venda.ts` (escopado `estornar_venda`) | igual | individual vale; revogado = nega na hora |
| Caixa: gate de supervisor | `supervisor-gate-dialog.tsx`, `conferencia-estorno-dialog.tsx` | igual | igual ao PDV |
| Caixa V3: sessão de outro operador | `caixa-sessao-autorizacao.ts` (`strict`, na transação) | só com a loja **listada** na env (como na 003) | **funciona sem a env**: é o caminho estrutural |
| Caixa V3: entrega sem cobrança | `entrega-actions.ts` (dispensa + revalidação na entrega) | só com a loja listada | funciona sem a env; dispensa grava `supervisorKind` + `credentialId` |
| Operações V3: edição completa | `edicao-completa-actions.ts` (revalida na tx) | igual | individual vale |
| Trilha global de auditoria | `isAdminSession` → `/api/audit/logs` | igual (só token legado + plataforma) | token individual **não** abre |
| Rotação do PIN global | `/api/admin/supervisor-pin` | igual (fora do escopo; continua só plataforma) | — |

**UI.** Não há tela nova nesta PR. As telas atuais enviam `{pin}` e continuam funcionando quando o PIN casa com
um único supervisor. Colisão e bloqueio chegam como `409`/`423` com mensagem. A escolha do supervisor na tela e a
gestão (definir PIN, conceder vínculo, política) ficam para o frontend, conforme o handoff do Antigravity.
Até lá, a gestão é feita pela API `GET/POST /api/admin/supervisores`.

## 6. Riscos residuais
- **P1 (Production):** F-3 continua aberto em Production até a migration ser aplicada, as lojas serem
  provisionadas e o PIN global ser desligado loja a loja. Contenção até lá: runbook §6.
- **P2:** o orçamento por usuário é em memória e vale por instância. O bloqueio individual é persistente; o
  global não.
- **Decisão do Founder:** a autoassinatura é permitida e auditada. Um GERENTE com PIN e vínculo pode co-assinar
  a própria operação, como já acontece hoje com o PIN global.
- **P3:** o PIN legado (`users.pin` em claro) continua existindo para rollback (contrato anterior, fora do escopo).
