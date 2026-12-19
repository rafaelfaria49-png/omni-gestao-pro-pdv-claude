# SAAS-003 — Cobrança recorrente da mensalidade (Asaas)

> Estado: **implementado e provado em laboratório sintético**. **Sandbox Asaas NÃO homologado**
> (sem credenciais de Sandbox nesta etapa). **Produção desligada por literal no código.**
> Nenhuma cobrança real, nenhuma ativação comercial, nenhum cadastro público.

## 1. Oferta preservada (sem alteração)

Plano **Vendas e Estoque**, **R$ 69,90 por loja/mês**, **7 dias grátis**, **2 usuários por loja**,
sem cartão no cadastro e sem cobrança automática no cadastro.

Propostas implementadas. Todas **dependem do aceite do Founder**, e nenhuma muda a oferta pública.

| Id | Proposta | Onde |
|---|---|---|
| D-01 | Provedor Asaas | `lib/saas/billing/asaas.ts` |
| D-02 | Sem boleto (só Pix mensal e cartão por checkout hospedado) | `criarAssinaturaPix` usa `billingType: PIX`; o checkout usa só `CREDIT_CARD` |
| D-03 | Preço por loja: total = R$ 69,90 × lojas da organização, sempre calculado no servidor | `planejarContratacao` |
| D-06 | Cobrança Pix avulsa gerada pelo Asaas 5 dias antes do vencimento (padrão do Asaas para assinaturas) | homologar no Sandbox (§7) |
| D-07 | 3 dias de carência, depois modo limitado; **nunca cancela sozinho** | `fimDaCarencia`, `entitlement.ts`, `transicoes.ts` |
| D-13 | Contratar durante o teste mantém os dias grátis: o 1º vencimento é no dia do fim do teste | `primeiroVencimento` |

## 2. Ambientes

| Ambiente | Como liga | Proteções |
|---|---|---|
| **Laboratório sintético** | `SAAS_COBRANCA=on`, `SAAS_COBRANCA_AMBIENTE=laboratorio`, `SAAS_LABORATORIO_ID`, `ASAAS_WEBHOOK_TOKEN` (≥ 32 caracteres) | Banco em loopback, fora da Vercel, **atestado pela marca no próprio banco** (a mesma do 001B). Provedor em memória; nada sai da máquina. |
| **Sandbox Asaas** | `SAAS_COBRANCA_AMBIENTE=sandbox` + `ASAAS_API_KEY=$aact_hmlg_…` + token | A origem é fixa em `https://api-sandbox.asaas.com/v3`, sem override por requisição e sem seguir redirect. Recusado com `VERCEL_ENV=production`. Uma chave `$aact_prod_` é recusada. |
| **Produção** | — | `COBRANCA_PRODUCAO_LIBERADA = false` (literal). Nenhuma variável liga. |

Outros literais desligados:
- `CARTAO_SANDBOX_HOMOLOGADO = false`: no Sandbox o cartão fica indisponível até a homologação.
- `PIX_AUTOMATICO_HOMOLOGADO = false`: as assinaturas são criadas com `pixAutomaticAuthorizationMode: DISABLED`.

O cartão **durante o teste** é recusado em todo ambiente (`cartaoPreservaInicioFuturo=false`). A
documentação oficial não diz se o checkout cobra na hora ou só no `nextDueDate`, e o pedido proíbe
qualquer modalidade que não preserve o início depois dos dias grátis.

## 3. Persistência (migration aditiva `20261214120000_saas_billing_asaas`)

**`subscriptions`** recebe 5 colunas novas:
- `provedorAmbiente`, `metodoPagamento`
- `statusAntesSuspensao`: o estado comercial sob uma suspensão administrativa
- `geracaoCobranca`: geração do contrato, que forma as chaves de idempotência
- `ultimaConciliacaoEm`

As tabelas novas:
- **`billing_charges`**: cobrança espelhada, sempre reconsultada. É única por (provedor, id). Valor em centavos inteiros, moeda BRL, `divergencia`.
- **`billing_events`**: evento do webhook, durável e único por (provedor, eventoId). Status pendente, processando, processado, ignorado ou revisão. Tem lease (`lockedBy`/`lockedUntil`), cerca e backoff.
- **`billing_operations`**: intenção durável de efeito externo, gravada antes do I/O. Chave única por geração. Status pendente, executando, concluída, desconhecida, falhou ou revisão. Tem lease e cerca.

Integridade:
- 15 CHECKs.
- O gatilho `saas_billing_sem_exclusao` impede DELETE e TRUNCATE em cobranças e eventos.
- `down.sql` recusa o rollback se já houver dado de cobrança.
- Provado em PG descartável: aplicar → rollback → reaplicar → drift zero.

## 4. Fluxos

**Contratar** (`POST /api/saas/assinatura` com `{acao:"contratar", metodo, documento?, confirmacao:true}`):
1. **Transação curta.** Trava a assinatura (`FOR UPDATE`). Recusa se houver operação em revisão.
2. Resolve o plano e as lojas **no servidor**.
3. Decide o modo:
   - **teste**: mantém os dias grátis;
   - **reativação**: cancelada ainda no período; a nova assinatura começa no fim do período pago;
   - **imediata**: vencida ou cancelada fora do período.
4. Valida o CPF/CNPJ. O documento é gravado só se ainda não existir, nunca sobrescrito.
5. **Cliente no provedor (organização).** A intenção `cliente:<ambiente>:<org>` é gravada antes do I/O. Busca pela referência `omni-org:<org>` antes de criar.
6. **Uma única intenção de contrato por geração**, `contrato:<org>:<geração>`, para Pix **e** cartão:
   duas modalidades (ou duas abas) nunca criam duas recorrências. Cartão é recusado enquanto houver Pix
   desta geração não falhado.
   **Pix:** busca por `omni:<org>:<geração>` antes de criar. A assinatura achada ou criada é
   **revalidada** (cliente, valor, referência; reconsulta quando já estava concluída). Divergente →
   operação em revisão, nunca vinculada.
   **Cartão:** checkout sem busca, então um resultado incerto nunca recria. A URL é gravada junto com
   a conclusão, sob a mesma cerca. Um checkout expirado só abre nova geração depois de uma conciliação
   bem-sucedida no mesmo pedido (pago e não vinculado → vincula, em vez de virar 2ª recorrência).
7. **Transação curta.** Vincula com CAS (compare-and-set de versão) + `subscription_history`:
   - trialing segue trialing e grava `graceEndsAt`;
   - vencida vira `pending_payment`;
   - cancelada no período vira `active`;
   - sob suspensão, o efeito vai para `statusAntesSuspensao`.
8. Conciliação imediata (reconsulta das cobranças).

**Pagamento:**
1. O webhook chega e o evento é gravado.
2. A cobrança é reconsultada na API.
3. `decidirEfeitoCobranca` valida o cliente, a assinatura da própria organização, o ambiente, a moeda BRL e o valor exato.
4. A cobrança vira `active`, com período [vencimento, +1 mês) e a carência do próximo vencimento. `limitedSince` é limpo.

**Vencimento:**
- Uma cobrança vencida descoberta leva a `past_due`, ainda **pleno** até `graceEndsAt`.
- Depois da carência, o modo fica limitado pela própria data na leitura; o cron apenas materializa.

**Monotonia da cobrança:** um snapshot reconsultado antes de outro (worker lento) nunca rebaixa o
status gravado. A ordem é pendente/vencida < paga < estorno parcial/contestada < estornada.

**Ordem:** pagar a cobrança mais nova com uma anterior em aberto não avança o período (vai para
revisão e é reavaliado a cada conciliação). A tela sempre oferece a mais **antiga**.

**Estorno, estorno parcial e chargeback** do período atual (aplicado **uma vez**; a reconciliação não
repete a revogação nem avança `limitedSince`):
- vão para `past_due` sem nova carência, ficando limitado já (ou ao fim de um teste ainda vigente);
- abrem revisão.

**Pagamento parcial ou valor diferente** → cobrança `divergente` + revisão, **sem** acesso.

**Cancelar renovação:**
- O `DELETE` no provedor é idempotente. Se o resultado for incerto, reconsulta antes de concluir.
- O acesso continua até o fim do período pago (`canceledAt`, `cancelAtPeriodEnd`).
- Nenhum dado é apagado e nenhum usuário é desativado.
- Uma nova geração é iniciada.

**Suspensão** (plataforma, SAAS-002 + 003):
- preserva `statusAntesSuspensao`;
- pagamentos durante a suspensão são aplicados ao estado anterior e **não** levantam a suspensão;
- `reativarAssinatura` recalcula pelas evidências e datas, sem novo teste.

**Troca de administrador:** a assinatura é da **organização**. Outro ADMIN com papel OWNER ou BILLING
vê `ja_contratada`, sem duplicar, cancelar ou transferir nada.

## 5. Webhook `POST /api/webhooks/billing/asaas`

O endpoint processa cada pedido nesta ordem:
1. Falha fechado: cobrança desligada ou token não configurado → 503.
2. Token `asaas-access-token` comparado em tempo constante (sha256 + `timingSafeEqual`) → 401 se errado.
3. Corpo até 64 KiB (413); JSON (400); `id`, `event` e o id do recurso validados por regex (400).
4. Tipo não tratado → 200 ignorado.
5. Registro durável (único) → um evento repetido dá 200 `duplicado`, sem efeito.
6. Processamento imediato com lease. **O corpo nunca é prova**: o efeito vem só da reconsulta.
   - Falha depois do registro → 200; o worker do cron recupera.
   - Falha ao registrar → 500; o Asaas reenvia.
7. Logs: apenas tipo e contadores. Nada do corpo, nenhum id, nenhum dado pessoal.

Eventos `PIX_AUTOMATIC_*` são gravados e **ignorados** (gate próprio, não homologado).

## 6. Cron (`/api/cron/saas`, já protegido)

Quando a cobrança está ligada num ambiente válido, `conciliarCobrancas`:
1. Processa eventos pendentes ou com lease vencido. O retry tem backoff; depois de 8 tentativas o evento vai para revisão.
2. Concilia operações **desconhecidas** (ou com lease vencido), nunca criando:
   - criação de cliente ou assinatura: pela busca. A assinatura Pix conciliada é **vinculada** pelo
     mesmo caminho validado do clique;
   - checkout incerto: sem busca, vai para **revisão** depois da validade (70 min);
   - cancelamento incerto: retomado (o DELETE é idempotente); sem prova, vai para revisão após 3
     tentativas. A tela mantém "Cancelar" disponível nesse caso.
3. Reconsulta assinaturas vinculadas:
   - sem conciliação há 6 h;
   - em atraso ou aguardando pagamento, a cada 15 min;
   - perto da renovação, a cada 1 h.

Toda tentativa grava `ultimaConciliacaoEm`, com ou sem erro, então uma organização que não progride vai
para o fim da fila e não trava as demais. Uma cobrança com erro não impede as outras.

Isso cobre webhook perdido, pagamento atrasado e divergência. O **acesso não depende do cron**: as datas
gravadas decidem na leitura.

Notificações (`notification_outbox`, canal `interno`, reservadas ao SAAS-005; nada é enviado):
- `cobranca_pagamento_confirmado`
- `cobranca_pagamento_pendente`
- `cobranca_renovacao`
- `cobranca_cancelamento`
- `cobranca_reativacao`
- `assinatura_teste_vencido`

O worker do outbox agora só reivindica o canal `email`.

## 7. Homologação no Sandbox — roteiro para o Founder

Pré-requisitos:
- Conta **Sandbox** Asaas criada **pelo Founder** (este trabalho não cria conta nem aceita termos).
- Um Preview da Vercel (não Production) com:
  - `SAAS_COBRANCA=on`
  - `SAAS_COBRANCA_AMBIENTE=sandbox`
  - `ASAAS_API_KEY=$aact_hmlg_…`
  - `ASAAS_WEBHOOK_TOKEN=<32+ caracteres aleatórios>`
- Migration aplicada no banco do Preview (procedimento do 001A, só esta migration).
- No painel Sandbox → Integrações → Webhooks:
  - URL `https://<preview>/api/webhooks/billing/asaas`, com o **mesmo token**;
  - eventos de **Cobranças**, **Assinaturas** e **Checkout**.

Verificações (anotar evidências; **não** use dados reais de clientes):
1. **Pix no teste:** contrate em uma loja de teste no dia 3. Confira no painel Sandbox:
   - `nextDueDate` = dia do fim do teste;
   - **quando** a cobrança é gerada (esperado: 5 dias antes, D-06);
   - que o Asaas **não** envia e-mail nem SMS (`notificationDisabled`).
2. **Pagamento:** use "Confirmar pagamento" do Sandbox. Espere status `active` na tela e um evento `processado` em `billing_events`.
3. **Filtro por referência:** confirme que `GET /v3/subscriptions?externalReference=` filtra (a conciliação de resultado incerto depende disso).
4. **Cartão (bloqueado por padrão):** só depois de provar, em conta Sandbox, que:
   - o checkout com `chargeTypes: [RECURRENT]` e `subscription.nextDueDate` futuro **não** cobra antes da data;
   - o `externalReference` chega à assinatura criada.

   Então ligue `CARTAO_SANDBOX_HOMOLOGADO` (mudança de código revisada). Sem a primeira prova, o cartão no teste continua recusado.
5. **Chargeback:** use o endpoint de simulação do Sandbox e confira `past_due` sem carência nova.
6. **Webhook:**
   - token errado → 401;
   - repetição → `duplicado`;
   - pausar o webhook e confirmar que o cron concilia.
7. **Pix Automático:** fora do escopo até decisão própria (o gate continua desligado).

A liberação de **produção** exige decisão do Founder, uma mudança revisada do literal, chave `$aact_prod_`,
as variáveis em Production e a migration aplicada em Production (procedimento separado). **Nada disso
foi feito.**

## 8. Separação financeira

A mensalidade é receita da **plataforma** e não toca:
- `Venda`, `ItemVenda`
- `ContaReceberTitulo`, `MovimentacaoFinanceira`
- `SessaoCaixa`
- estoque e fiscal do lojista.

Provado em PG real por snapshot md5 antes e depois. A única escrita de venda no teste é o cenário R-06,
proposital e pelo motor real.

## 9. Correções herdadas do SAAS-002

- **R-02:** a loja **efetiva** (cookie) do Contador passa por uma checagem do plano da organização. Loja comercial sem `accountant` → `sem_permissao`; falha de leitura → recusa.
- **R-06:** uma venda pendente de sessão de caixa **fechada**, dentro da janela da assinatura, agora recebe `CAIXA_ORIGINAL_FECHADO`, o que leva ao "Sincronizar retroativo". Fora da janela, continua a recusa de assinatura. A fila offline está preservada.
- **Stripe legado:**
  - `/api/billing/checkout` responde 410 a membros e lojas de organização comercial. Falha ao verificar = recusa.
  - O gate de módulo `billing` já negava organizações sem Stripe.
  - O webhook Stripe grava só em `admin_users` e não lê nem escreve `subscriptions`.
  - Usuários legados ficam inalterados.

## 10. UI `/dashboard/assinatura`

A tela mostra:
- plano, valor mensal por loja e total, e status;
- dias de teste;
- próxima cobrança;
- vagas;
- forma de pagamento;
- histórico (com marca "sintética");
- Pix copia-e-cola (no laboratório: "SINTÉTICO — não pague").

Ações: contratar ou assinar mantendo os dias, reativar, pagar Pix, conferir pagamento e cancelar renovação.

Estados tratados: carregando, falha, aguardando pagamento, resultado desconhecido ou em revisão, e confirmação.

A faixa de ambiente é sempre visível. **Não há formulário de cartão.**

Acesso: qualquer usuário da loja vê. Só ADMIN com papel OWNER ou BILLING age.

## 11. Revisão independente

**1ª rodada: REQUEST_CHANGES** (3 P1, 5 P2, nits). Corrigido:
- **P1-1:** revogação por estorno repetida a cada conciliação.
- **P1-2:** Pix e cartão na mesma geração; o cron não vinculava o que conciliava.
- **P1-3:** cancelamento ou checkout incerto sem conciliação; "Cancelar" escondido.
- **P2-1:** regressão de status por snapshot antigo.
- **P2-2:** cron preso atrás de organizações sem progresso.
- **P2-3:** assinatura divergente vinculada.
- **P2-4:** tela pedindo a cobrança mais nova.
- **P2-5:** rota Pix aberta a funcionário.
- **Nits:**
  - URL do checkout sob cerca;
  - cancelamento sem período pago vira teste ou teste vencido;
  - cartão no último dia do teste é recusado;
  - estender teste já contratado é recusado;
  - rollback trava as tabelas.

Um teste PG para cada finding: `billing.pg.test.ts` → "revisão independente — correções (P1/P2)".

**2ª rodada: APPROVE_WITH_NITS.** Também tratado:
- **P2-A:** o vínculo confere a geração na linha travada; geração superada leva a operação para revisão e nada é vinculado.
- **P2-B:** status que regride no provedor vira revisão, sem efeito no acesso.
- **Fila do cron:** checkout dentro da validade fica fora da fila; cancelamento que não pode mais ser retomado vai para revisão.

Detalhe em `docs/ai-execution/_evidence/OMNI-SAAS-003-BILLING-SUBSCRIPTIONS-ASAAS/revisao-independente.md`.
