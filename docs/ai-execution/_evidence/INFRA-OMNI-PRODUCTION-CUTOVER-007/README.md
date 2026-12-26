# INFRA-OMNI-PRODUCTION-CUTOVER-007 — evidência

Data: 2026-12-18/19 · Branch `infra/omni-self-hosting-003` (sem merge) · Sem segredos neste documento.
Procedimento consolidado: `docs/deploy/selfhost/PRODUCTION_RUNBOOK.md`, Parte II (§5–§8).

## Restrições respeitadas

- Nenhuma ativação do plano pago AWS e nenhum servidor novo.
- Nenhuma alteração em DNS, Vercel, Meta, Neon de produção (só leitura) ou main.
- Mudanças só no staging (Lightsail Ohio, banco Neon de teste).
- Na AWS houve apenas uma alteração operacional autorizada pelo escopo de staging: a regra da porta 22 do
  staging foi trocada para o novo IP público do Founder, e o IP antigo foi removido.

## 1. AWS — São Paulo, créditos e custo (somente leitura)

- **Bloqueio de região.** SCP gerenciada `p-6xs4owhw`, instrução `RegionFloor`. `describe-policy` dá
  AccessDenied. Com Advanced Features ativado, a política fica editável e aceita `sa-east-1`.
- **Ativação.** É irreversível, remove os limites de gasto e cobra no cartão o que passar do crédito.
- **Créditos.** Ficam preservados: US$ 110,88, plano com expiração em 2027-06-04.
- **Lightsail São Paulo = Ohio** (Pricing API). 2 GB = US$ 0,01612/h ≈ US$ 12/mês. A franquia de
  transferência em SP é a metade.
- Detalhe e riscos: runbook §5.

## 2. Produção 2 GB — validação real

O staging rodou com o limite de 2 GB imposto ao serviço (systemd `MemoryMax=1700M`), de 5 a 100 conexões.

| Medida | Resultado |
|---|---|
| Erros | 0 |
| Reinícios | 0 |
| `MemoryPeak` | 546 MB |
| SSR p50 | 241 ms (c5) → 4,0 s (c100) |

O limite é a CPU, não a memória. Os créditos de burst ficaram em ~22% depois dos testes. O drop-in de 2 GB
foi removido. Tabela completa: runbook §6.

## 3. Numeração de vendas entre terminais — corrigida e provada

- **Causa no staging.** O gate do writer v2 só aceitava a Vercel de produção, então o staging caía no
  v1 (número gerado no cliente), que colide entre terminais.
- **Produção.** Read-only, 5 semanas: 100% das vendas com `numeroSequencial` + `clientSaleId`. A produção
  já usa o v2.
- **Correção (commit `8c78c80`).**
  - `sale-numbering-runtime-gate.ts` homologa o v2 no self-host de staging **só** com o ID exato
    `omni-gestao-pro-selfhost-staging`, `preview` e a flag `true`. São 8 casos v1 negativos testados.
  - O preflight de produção recusa `SALE_SERVER_NUMBERING_ENABLED` ≠ `true`.
- **Staging.**
  - Release `8c78c804c7ab` publicada: trava de schema 45/45.
  - Flag ligada e código `PV01` provisionado na loja sintética.
  - `GET /api/ops/venda-persist/v2` → `{"writer":"v2","reason":"enabled"}`.
- **Prova de concorrência.** 3 terminais simultâneos (PDV1/2/3) × 2 rodadas → 6/6 vendas.
  - No banco de teste, read-only: 6 vendas, **6 números distintos (1–6)**, 6 `clientSaleId`, **0 duplicados**.
  - O mesmo teste colidia no GOAL 006.

## 4. Kanban e E2E

- `OSKanban.tsx`: a grade passou de `overflow-hidden` para `auto-rows-[minmax(16rem,1fr)] overflow-y-auto`.
  As colunas colapsavam a 720 px de altura e cortavam os cards.
- Specs 05 e 09: título `WhatsApp HUB` (UI renomeada em `3d65968`).
- **E2E no staging (release `8c78c80`):**
  - specs 01, 02, 03, 04, 05, 06, 08, 09 e 10 → **11/11 aprovados** (3,3 min);
  - repetição ×2 de 02, 03, 05, 08 e 09 → **11/11** (3,5 min), sem instabilidade.

## 5. Desktop → `app.omnigestaopro.tech` (commit `6a9ed2e`, versão 1.1.0)

- O canal de produção usa só o domínio novo. O QA recusa as duas origens de produção.
- **Drenagem do legado.**
  - Ao abrir, uma janela oculta e sandboxed na **mesma partição** lê o localStorage da origem antiga e
    conta as vendas com `syncPending`. Quarentenas são ignoradas; valor corrompido conta como pendente.
  - Havendo pendente, o app abre a origem antiga (`drain-legacy`), que a política de navegação aceita
    porque `appOrigin` é a origem escolhida.
  - Troca para o domínio novo na abertura seguinte, com zero pendente.
- **Instalação preservada.** Mesmo appId, mesma partição `persist:omnigestao-production` e instalação
  por cima do 1.0.x.
- **Verificação.** Typecheck OK; vitest 42/42 (inclui `legacy-drain.test.ts` e `build-config.test.ts`).
- **CI Windows real (run `50421431064`, dispatch na branch, sem release).** Typecheck, unitários, E2E
  Electron, `make`, fuses e hashes OK. Instalação: **71/79**. Passaram instalar, reabrir, reinstalar,
  atualizar 1.1.0→1.1.1 com dados preservados e desinstalar preservando o perfil com vendas pendentes.
  As **8 falhas** são o mesmo par de checagens nas 4 aberturas: "login carregou da nuvem" e "sem tela de
  erro de conexão". Causa: `app.omnigestaopro.tech` **ainda não existe no DNS** (NXDOMAIN). Devem passar
  quando o DNS do corte for criado. Reexecutar este workflow é o gate antes de distribuir o 1.1.0.

## 6. P03 — compatível sem ativar (commit `c4658d3`)

- A produção tem 44/45 migrations aplicadas, 0 falhas. **Só a P03 está pendente** (read-only, 2026-12-19).
- As 13 entradas P03 (12 server actions + 1 rota) passam por `identificationEnabled`. Com
  `VESTUARIO_P03_ENABLED` ausente, nenhuma consulta toca as tabelas P03.
- Produção: `OMNI_MIGRATIONS_ALLOWED_PENDING=20261116090000_identificadores_etiquetas_p03`.
- **Nova trava.** O preflight recusa (`FEATURE_ENABLED_WITH_MIGRATION_PENDING`) a flag P03 ligada com a
  migration tolerada como pendente. 3 casos testados. Node tests 11/11.

## 7. Credenciais — `scripts/selfhost/transfer-runtime-env.sh`

Homologado no staging. Nenhum valor impresso; envio só por stdin.

| Caso | Resultado |
|---|---|
| Pull de produção local (2026-07, desatualizado) | **recusado localmente**, nada enviado. Faltam 8 obrigatórias; 21 `VERCEL*/TURBO*/NX*` seriam descartadas |
| Arquivo com valores vazios | enviado e **recusado pelo preflight do servidor** (`MISSING AUTH_SECRET/DATABASE_URL`); arquivo atual intocado, candidato apagado |
| Staging real, sem `--apply` | preflight OK, nada trocado |
| Staging real, `--apply` | aplicado, serviço ativo, 0 reinícios. Mesmos 13 nomes e valores. Ajuste feito: preservar comentários (byte a byte igual, 847 B). Backups apagados |

## 8. Repetição E2E

Specs 02, 03, 05, 08 e 09 com `--repeat-each 2`, depois do `--apply` do §7 (serviço reiniciado): **11/11 aprovados**.

## 9. Estado do staging ao final

- Release `8c78c804c7ab`.
- `SALE_SERVER_NUMBERING_ENABLED=true`.
- Loja sintética com código `PV01` (imutável depois da primeira venda).
- Drop-in de 2 GB removido.
- `cookie.txt` de carga apagado.
- Porta 22 restrita ao IP atual do Founder.
