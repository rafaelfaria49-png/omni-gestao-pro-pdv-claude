# OPS-V3-FOUNDATION-COMPLETENESS-A2-001 — Planos para aprovação e decisões de produto

> Nada deste documento foi implementado como mudança de política, de schema ou de permissão.
> Cada seção traz o estado real (com prova), o plano proposto e a decisão que cabe ao dono.

---

## Etapa 4 — Flag `baixaEstoqueV3` (estoque por peça)

### Estado real (provado)

- O adapter oficial (`lib/operacoes/adapters/os-estoque.ts › buildEstoqueMovimentosFromOS`) baixa
  **toda peça que casa com um produto do catálogo** (por `produtoId`, `id` legado ou `sku`). A
  flag `baixaEstoqueV3` gravada pela Nova OS (`lib/operacoes-v3/nova-os-actions.ts:215`) **não é lida**.
- Teste de caracterização: `lib/operacoes/adapters/os-estoque.test.ts` ›
  "A2-001 · Etapa 4 · `baixaEstoqueV3` é ignorada pelo adapter" — `false`, `true` e ausente baixam 5→4.
- **Impacto de honrar a flag hoje (o motivo do bloqueio):**
  - o checkbox "Baixa estoque" da Nova OS V3 nasce **desmarcado**
    (`NovaOSEnterpriseModalV3.tsx:206`, `useState(false)`);
  - portanto quase toda peça criada pela Nova OS V3 tem `baixaEstoqueV3: false` **sem decisão
    explícita do operador**;
  - honrar `false` pararia de baixar estoque de peças reais vinculadas ao catálogo:
    estoque comercial inflado e custo da OS sem a peça.
- Linhas criadas depois, pelo editor de orçamento (`salvarOrcamentoV3`), não carregam a flag
  (ausente = legado, baixa).

### Plano proposto (nenhuma mudança sem aprovação)

1. **Tri-estado explícito**: novo campo `movimentaEstoqueV3: "sim" | "nao"`, gravado **só** quando o
   operador escolhe. O `baixaEstoqueV3: false` histórico é tratado como **ausente** (legado = baixa).
   - Alternativa: mudar o default da UI para "Sim" e só então honrar `false` dos registros **novos**,
     com uma data de corte.
2. Regra única no adapter, aplicada igual em consumo, delta de revisão e restauração:
   - `"sim"` → baixa real no ledger;
   - `"nao"` → sem movimento físico; o custo continua no comercial, como custo sem estoque;
   - ausente → comportamento legado.
3. Estorno, cancelamento, troca, garantia e edição seguem a mesma regra:
   - nunca restaurar o que não foi baixado;
   - a idempotência continua pela chave `StockIdempotency.osConsumo/osEstorno`.
4. **Sem mudança retroativa**: OS já consumidas não são reprocessadas.
5. Testes a escrever **antes** da troca:
   - a caracterização acima vira a nova matriz `sim/nao/ausente × consumo/delta/restauração`;
   - mais um caso PG de "peça não-movimentada + cancelamento não devolve nada".

### Já entregue nesta etapa (sem mudança de política)

- **Retry e feedback da baixa best-effort (F11c):**
  - `registrarEntregaV3ComResultado` devolve `aviso` quando a OS foi entregue, mas a baixa falhou:
    último evento de estoque é `estoque_sync_erro` e não há `estoqueConsumido`;
  - V3 (`PosVendaV3`) e V4 (`runWrite`) mostram o aviso no lugar de "Entrega registrada";
  - o retry da V4 usa `consumirEstoqueOSV3ComResultado`, então o motivo real chega ao operador
    (antes era lançado e virava texto genérico em produção);
  - prova PG: `test/ops-v3-foundation-a2-001/entrega-cancelamento.pg.test.ts › F11c`, com falha
    simulada só no adapter: estoque 10 → aviso → retry → 9 → replay `already_consumed` → 9.
- **Pendente (UI, Antigravity):** a V3 não tem botão "Baixar peças do estoque". A V4 tem. O aviso
  da V3 aponta para a execução da OS.

**Decisão necessária (D-ESTOQUE):** tri-estado com campo novo (recomendado) ou mudança de default
com data de corte.

---

## Etapa 5 — Matriz de permissão do Caixa para OS (proposta, sem código)

### Estado real

- `CAIXA` (`lib/auth/enterprise-permissions.ts:140`):
  - `hubs.operacoes = false` e todas as `operacoes.*` estão `false`;
  - tem `pdv.abrirCaixa/fecharCaixa`, `hubs.vendas`, `hubs.caixaHistorico` e módulos `cash/pdv/sales`.
- Receber OS exige `operacoes.editarOs && operacoes.gerarCobranca`
  (`pdv-servico-actions.ts:476`, `:942`, `:758`, `:1132`). Hoje o Caixa **não recebe OS**.
- Desde a A2, `getOrdem` (detalhe com senha, credenciais e fotos) exige `hubs.operacoes`, e o Caixa
  é negado (teste PG F12).

### Matriz proposta (reuso de permissões existentes, sem `hubs.operacoes` amplo)

| Ação do Caixa | Permitido? | Gate proposto (reuso) |
|---|---|---|
| Localizar OS da própria loja (número, cliente, total, saldo) | Sim | `pdv.abrirCaixa` + módulo `cash` + loja na sessão; projeção **sem** senha, credenciais e fotos (DTO F12) |
| Ver resumo de pagamento (total, recebido, saldo, a prazo autorizado) | Sim | mesmo gate; leitura de `lerPagamentoV3` |
| Receber com caixa aberto (quitar ou parcial, formas do PDV) | Sim | `pdv.abrirCaixa` + sessão de caixa **ABERTA do próprio operador**; nova action dedicada `receberOSNoCaixaV3`, que chama o mesmo `receberOSV3` por dentro |
| Imprimir recibo / comprovante | Sim | mesmo gate; só o comprovante do recebimento |
| Editar diagnóstico, orçamento, peças ou execução | **Não** | continua `operacoes.editarOs` |
| Ver senha, credenciais ou fotos | **Não** | `getOrdem` continua com `hubs.operacoes` |
| Conceder desconto | **Não** | o caixa recebe o saldo vigente; desconto só pelo orçamento |
| Lançar a prazo / autorizar entrega sem cobrança | **Não** | continua `editarOs && gerarCobranca` (gerente) |
| Estornar recebimento | **Não** | continua `editarOs && gerarCobranca` |

- **Garantia × cortesia:**
  - a entrega legítima em garantia (OS de retorno, sem valor) continua com quem tem `entregarOs`;
  - a dispensa comercial (cortesia ou "sem cobrança") exige autorização financeira
    (`autorizarEntregaSemCobranca`), que o técnico não tem;
  - o técnico **não** vira autorizador financeiro.

**Decisões necessárias:**

- **D-CAIXA-1:** o Caixa recebe parcial ou só quitação?
- **D-CAIXA-2:** o Caixa pode registrar a entrega após quitar (hoje `entregarOs` é do técnico)?

---

## Etapa 6 — Status `Cancelada` na coluna Prisma (plano, sem migration)

### Estado real

- O enum `StatusOrdemServico` tem só `Aberto | EmAnalise | Pronto | Entregue`
  (`prisma/schema.prisma:727`).
- `cancelada → prisma: "Aberto"` (`components/operacoes/lovable/utils/os-status.ts:111-118`). Toda
  OS cancelada aparece como **Aberto** para quem lê a coluna.
- Consumidores da coluna (amostra mapeada):
  - `app/api/dashboard/elite/route.ts:113`: KPI "abertas" (`in: ["Aberto","EmAnalise"]`) **conta canceladas**;
  - `lib/whatsapp/ai-conversation-analysis.ts:333`: conjunto `OPEN`;
  - `app/actions/ordens.ts` e `lib/operacoes/services/hydration-service.ts`: tipos literais;
  - `app/dashboard/clientes/ClientesPageClient.tsx:1876-1878` e `app/dashboard/os/OsPageClient.tsx`;
  - importador avançado (`merger.ts`/`persistidor.ts`);
  - `lib/os-status.ts`.
- A fonte de verdade operacional é o payload (`operacaoStatusV3`); V3 e V4 leem o payload.

### Plano

1. **Migration aditiva** `ALTER TYPE "StatusOrdemServico" ADD VALUE 'Cancelada'`. É não-transacional
   no PG < 12: aplicar isolada, fora de transação, e conferir a versão do Neon.
2. **Código compatível com as duas versões (deploy antes do backfill):**
   - leitores tratam `Cancelada` (novos filtros `notIn: ["Cancelada","Entregue"]`);
   - o writer continua gravando `Aberto` para cancelada até a flag `OS_STATUS_CANCELADA_COLUNA` ligar.
3. **Backfill idempotente em lotes:**
   `UPDATE ordens_servico SET status='Cancelada' WHERE status='Aberto' AND payload->>'operacaoStatusV3'='cancelada'`
   (mais o legado `payload->>'status'='cancelada'`), com contagem antes e depois e registro do lote.
4. Ligar o writer (`operacaoStatusToPrismaStatus('cancelada') → 'Cancelada'`).
5. **Rollback:**
   - desligar a flag e rodar o backfill reverso (`Cancelada → Aberto`);
   - o valor do enum **não é removido**, porque PG não remove valor de enum sem recriar o tipo;
     fica dormente.
6. KPIs a revisar junto: dashboard elite, WhatsApp IA, Clientes, Kanban legado, relatórios, Estoque
   (cancelada já restaura) e Financeiro (título cancelado junto, contrato A1/A2).

**Decisão necessária (D-ENUM):** autorizar a migration e o backfill em PR própria (fora da A2), com
janela de deploy.

---

## Etapa 7 — Atendimento Rápido e garantia

### Integração ao fluxo oficial (avaliado)

- Recebimento:
  - o Atendimento Rápido já usa `receberOSV3` com a `operacaoId` do atendimento;
  - um replay nunca cobra duas vezes, e a retomada pela mesma `operacaoId` conclui a mesma OS;
  - a compensação consulta o ledger sob a trava da OS: sem dinheiro, cancela; com dinheiro, mantém.
- Conclusão:
  - o atendimento conclui a OS como `entregue` direto, **depois** do recebimento integral;
  - não passa por `registrarEntregaV3`;
  - sem peças, não há estoque; a garantia operacional fica `garantiaDias: 0`.
- Unificar com `registrarEntregaV3` exige revisar a saga (a trava consultiva da operação + a trava
  da OS). Proposta para a fase B: concluir chamando `registrarEntregaV3` com `dataEntrega`
  da conclusão, dentro da retomada idempotente.

### Cliente duplicado no reenvio concorrente (causa raiz)

- Em reenvio **simultâneo** da mesma `operacaoId` com cliente "novo":
  - as duas requisições passam pela retomada (nenhuma OS ainda reivindicou a operação);
  - as duas criam cliente e OS;
  - só uma vence a reivindicação. A perdedora cancela a própria OS, que não tem dinheiro, mas o
    **cliente criado fica**.
- Não há como reivindicar a operação **antes** de criar o cliente sem:
  - (a) um registro de reivindicação independente da OS (tabela nova = migration), ou
  - (b) uma chave idempotente na criação de cliente: id determinístico a partir de
    `(loja, operacaoId)` passado ao serviço de escrita de Cadastros (`createClient`). Isso toca
    outra frente.
- Segurar uma transação aberta durante criar cliente, criar OS e reivindicar foi descartado: com o
  pooler em `connection_limit=1`, as escritas internas esperariam a conexão presa.
- Não se mesclam clientes distintos: a deduplicação vale só para o mesmo `(loja, operacaoId)`.

**Decisão necessária (D-AR-CLIENTE):** opção (b) recomendada, com autorização para tocar o serviço
de escrita de clientes de Cadastros.

### Fonte única de garantia e escrita em leitura

- `getOrdem` executa `expirarGarantiasVencidas` (um `updateMany`) a cada leitura. A V4 usa `readOnly`.
- **Não é seguro remover agora:**
  - `garantia-actions.ts:136` e `garantia-operacional-service.ts:63/75` filtram `status: "ativa"`
    sem checar `dataFim`;
  - sem a manutenção na leitura, uma garantia vencida seria tratada como ativa nesses escritores.
- Plano:
  1. derivar o status efetivo na hidratação (`ativa && dataFim < agora ⇒ expirada`);
  2. fazer os escritores filtrarem `dataFim >= agora`;
  3. só então remover o `updateMany` da leitura.
- Fonte única: `GarantiaOrdemServico` (tabela) para garantia operacional e `payload.garantia`/termos
  para o documento. A unificação entra na fase B.
