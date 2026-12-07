# Matriz de revalidação dos achados — OPS-V3-CRITICAL-INTEGRITY-HARDENING-A1-001

Base: `origin/main` `c84849a` (a mesma da auditoria `OPS-V3-PREMIUM-FULL-MATURITY-AUDIT-001`).
Método: leitura do código real + reprodução por teste contra os writers reais em PostgreSQL
descartável (loopback, dados sintéticos). Cada achado confirmado tem teste que **falha na
`main` sem a correção** e **passa nesta branch** (ver `MATRIZ_TESTES_REGRESSAO.md`).

Classificações: CONFIRMADO E CORRIGIDO · CONFIRMADO E BLOQUEADO (exige decisão/autorização) ·
FALSO POSITIVO · JÁ CORRIGIDO NA MAIN · RECLASSIFICADO · NÃO REPRODUZIDO.

Nenhuma afirmação sobre incidente real em Production: a auditoria e esta revalidação são de
código e de banco descartável. Não houve leitura nem escrita em banco produtivo.

## P0 originais

| ID | Severidade auditada | Classificação | Severidade final | Evidência da revalidação | Correção |
|---|---|---|---|---|---|
| **F01** Saga não atômica do Atendimento Rápido | P0 | **CONFIRMADO E CORRIGIDO** | P0 | Na `main`: (a) a compensação cancelava só o JSONB, sem consultar o ledger — falha depois do recebimento deixava **OS cancelada com dinheiro no caixa**; (b) a coluna Prisma `status` não acompanhava a conclusão (`EmAnalise` com payload `entregue`); (c) sem idempotência: reenvio/duplo clique criava **segunda OS e segunda cobrança** (teste: 2 recebimentos para o mesmo atendimento). | `compensacao-os.ts` (novo) consulta o título sob a trava da OS: sem recebimento → cancela OS (payload + coluna) e título; com recebimento → mantém a OS, marca `conclusaoPendente` e orienta "finalizar novamente". `operacaoId` por atendimento (gerado uma vez pela tela), reivindicado na OS sob advisory lock; reenvio com a mesma operação **retoma** a OS original (replay do `receberOSV3`) e conclui; conclusão grava a coluna. |
| **F02** RBAC: técnico movimenta dinheiro | P0 | **CONFIRMADO E CORRIGIDO** (parte técnico) · **CONFIRMADO E BLOQUEADO** (parte "caixa bloqueado") | P0 | Matriz oficial (`enterprise-permissions.ts`): `tecnico.gerarCobranca = false`. Mesmo assim `receberOSV3`, `estornarRecebimentoOSV3` e `lancarOSAPrazoV3` exigiam só `editarOs`. Teste na `main`: técnico recebeu. | Movimentar dinheiro (receber, estornar, a prazo, reconhecer confirmação pendente, `faturamento*` pelo patch — ver N02) passa a exigir `editarOs && gerarCobranca` — **mesma regra que o recebimento misto já usava**: alinhamento à política existente, não regra nova. Execução de serviço (editar, entregar OS quitada) não mudou. **Bloqueado:** dar ao perfil `caixa` acesso ao PDV de Serviço exige mudar a matriz (nova política comercial) → decisão do Founder. |
| **F03** Cliente gravado antes da permissão | P0 | **CONFIRMADO E CORRIGIDO** | P0 | Na `main` o Atendimento Rápido de técnico criava cliente/OS e recebia (sem `gerarCobranca`). Caminhos equivalentes revistos: Orçamento Rápido e Nova OS já checam `criarOs` antes do cliente. | Autorização completa do fluxo (`criarOs && editarOs && gerarCobranca && entregarOs`) **antes de qualquer efeito**; teste prova zero cliente/OS/dinheiro. |
| **F04** Campos do servidor no patch genérico | P0 | **CONFIRMADO E CORRIGIDO** (mais amplo que o auditado) | P0 | `updateOSPayload` (perfil `editarOs`) aceitava qualquer `*V3`/`*V4`/`estoque*`: `operacaoStatusV3` (status autoritativo), `entregaSemCobrancaV3` (autorização de entrega sem cobrança **em nome de outra pessoa**), `estoqueConsumido`, `entregaV3`, `comercialV4`, `atendimentoRapidoV3`… Impacto real refinado: a guarda de entrega só aceita "sem cobrança" em OS de **total zero/sem preço** — o forjamento entregava essas OS sem autorização real e com auditoria falsa; OS com saldo positivo seguiam bloqueadas pela guarda. | `semCamposFinanceirosDoServidorV3` descarta todo campo `*V<n>` e `estoque<X>` (exceto `aberturaV3`, que já tinha merge guardado). Único consumidor: o patch genérico; writers dedicados V3/V4 não passam por ele. |

## Achado novo (não listado na auditoria)

| ID | Classificação | Severidade | Evidência | Correção |
|---|---|---|---|---|
| **N01** Status pelo patch genérico | **CONFIRMADO E CORRIGIDO** | P1 (elevado: cancela título financeiro) | `updateOSPayload({ status: "cancelada" })` exigia só `editarOs`; `updateOSStatus` exige `cancelarOs`/`entregarOs`. Técnico cancelava OS (e a Conta a Receber vinculada) pelo patch. | `updateOSPayload` exige a mesma permissão do status pedido (`entregarOs` / `cancelarOs`). |
| **N02** `faturamento*` pelo patch genérico (revisão independente) | **CONFIRMADO E CORRIGIDO** | P0 (dinheiro: cancela título **já recebido** sem estorno) | `updateOSPayload({ faturamentoPendente: false })` → `cancelContaReceberFromOS` sem `exigirSemRecebimento`; `faturamentoTotal` reescrevia o valor do título. Só `editarOs`. Teste na `main`: técnico teve o patch aceito sobre OS paga. Nenhum chamador legítimo do patch envia `faturamento*`. | Patch com qualquer `faturamento*` exige `gerarCobranca` (a mesma exigência do `gerarCobrancaOSAction`). |
| **N03** Entrega pelo status legado pula a guarda financeira V3 (revisão independente) | **CONFIRMADO E BLOQUEADO** | P1 | `updateOSStatus` e `updateOSPayload({ status: "entregue" })` (perfil com `entregarOs`) não passam por `registrarEntregaV3`: OS V3 fica com coluna `Entregue` e `operacaoStatusV3` anterior; OS sem `operacaoStatusV3` cai no fallback "entregue" sem guarda. Pré-existente. | Corrigir exige rotear o status legado V2 de OS V3 para a entrega V3 em todas as superfícies (mudança transversal entre HUBs) → plano na Fase B. Esta fase só exigiu a permissão correta (N01). |

### Achados da revisão independente sobre o código desta fase (corrigidos antes do commit)

| ID | Problema | Correção | Teste |
|---|---|---|---|
| R-P1-1 | Falha ANTES do recebimento + reenvio da mesma operação: a OS cancelada mantinha o marcador da operação e toda nova tentativa era recusada (criando outra OS cancelada a cada clique). | A compensação "cancelada" libera a operação (`operacaoIdLiberada`). | PG "revisão P1-1" |
| R-P2-1 | Reenvio com a operação de um pagamento pendente, mas OUTRO pedido (outro cliente/serviço com mesmo valor/forma), retomaria e concluiria a OS antiga como se fosse o novo atendimento; e fechar/reabrir o modal V4 perdia a operação (2ª cobrança). | Chave do pedido gravada na reivindicação e exigida na retomada; telas guardam a operação por loja (sobrevive a fechar/reabrir) e só a reaproveitam para o MESMO pedido. | PG "revisão P2-1" + unit `atendimento-rapido-model.test.ts` |
| R-P2-3 | Exigir `gerarCobranca` para a entrega "sem cobrança" era regra comercial nova (não auditada) e travaria a entrega de retorno em garantia pelo técnico. | **Revertido** (`entrega-actions.ts` igual à `main`). Com F04 corrigido, o técnico autoriza pelo caminho próprio e a auditoria grava quem autorizou de fato. Mudança de política fica para decisão do Founder. | PG F04 (técnico autoriza garantia; ator real gravado) |

## P1 reclassificados nesta fase

| ID | Classificação | Severidade final | Evidência | Situação |
|---|---|---|---|---|
| **F09** Valor divergente com desconto | **RECLASSIFICADO** | P2 (exibição) | Só o card `ServicosExecutadosV3` somava itens sem desconto; cobrança, título e recibo usam `computeTotaisV3` (corretos). Sem risco financeiro. | Exibição corrigida (usa `computeTotaisV3`). "Cancelada como Em aberto na Lista" → Fase B (UI). |
| **F11** Prisma global em transação / estoque best-effort / `baixaEstoque` | **CONFIRMADO E CORRIGIDO** (prisma global) · **CONFIRMADO E BLOQUEADO** (`baixaEstoqueV3`) · Fase B (retry na UI) | P1 | `os-estoque.ts` resolvia produtos pelo pool global dentro da transação da OS (consumo e delta); `lancarOSAPrazoV3` lia período fechado pelo pool dentro da transação. | Adapter usa o `tx`; período fechado lido antes da transação. **Bloqueado:** honrar `baixaEstoqueV3` muda custo/estoque comercial (decisão de produto). `lib/comercial/os-custos-estoque.ts` (frente Comercial) também usa o pool — não tocado (fora de escopo). |
| **F12** Senhas em `listOrdens` / SVG XSS | Senhas: **CONFIRMADO E BLOQUEADO** (P1) · SVG: **NÃO REPRODUZIDO** (endurecido) | P1 / P3 | `listOrdens` devolve o payload inteiro (com credenciais do aparelho) a usuário **autenticado da mesma loja** com acesso ao módulo — exposição em massa a quem já é autorizado, não vazamento entre lojas. SVG: todos os pontos de exibição usam `<img>` (scripts não executam). | Senhas: exige DTO de listagem → mudança transversal das 19 telas → Fase B com plano. SVG: validadores de foto/assinatura só aceitam raster base64 (png/jpeg/webp/gif). |
| **F15** Dados perdidos / UTC-3 / assinatura | Assinatura: **CONFIRMADO E CORRIGIDO** · reset trap e UTC-3: **CONFIRMADO**, Fase B | P1 | Resize do canvas apagava o traço mantendo `temTraco=true` → PNG em branco salvo como assinatura. | Pad só reconfigura quando a largura muda e então exige novo traço. `atualizadoEm` reset trap e `new Date(input).toISOString()` do vencimento → Fase B (UI). |
| **F17** Garantias / escrita em leitura | **RECLASSIFICADO** | P2 | `getOrdem` faz `updateMany` de garantias vencidas (efeito colateral em leitura, sem lost update de payload). Tabela `GarantiaOrdemServico` sem writer V3 é dívida de fonte única. | Fase B (ADR de fonte única + expiração passiva). |
| **F18** Zod / OS órfã no Orçamento Rápido | OS órfã: **CONFIRMADO E CORRIGIDO** · Zod: Fase B | P1 | Técnico (sem `cancelarOs`) deixava OS órfã quando a materialização do orçamento falhava. | Fallback para a compensação do sistema (`compensarOSIncompletaV3`). Limites/Zod → Fase B. |

## Demais P1 (fora do escopo desta fase: UX/visual/documentos)

F05, F06, F07, F08, F10, F13, F14, F16 — **não revalidados aqui** (não são segurança, integridade
transacional, permissão ou privacidade). Ficam no backlog `docs/status/BACKLOG_OPERACOES.md`
para a Fase B. F13 (mensagens de erro ocultas em produção) e F14 (OS anterior interativa) têm
risco operacional e estão marcados como prioritários na Fase B.

## P2/P3

Inalterados (UX/organização/performance); registrados no handoff da Fase B.
