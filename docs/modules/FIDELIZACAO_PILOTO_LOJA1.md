# Clube RafaCell — piloto `loja-1` (RafaCell Assistec), homologação física e configuração recomendada

> PR #474 · 20/12/2026. Complementa o [runbook](./FIDELIZACAO_RELEASE_RUNBOOK.md) (§0.1 publicação, §3 piloto).
> Nada aqui foi aplicado em produção. Dados de produção lidos só com `BEGIN READ ONLY`.
>
> **Aprovado pelo Founder em 20/12/2026:** mapeamento de categorias, níveis
> Essencial/Plus/Premium/VIP e orçamento mensal de R$ 500, como em
> `fidelizacao-piloto-loja-1.rules.json`. Publicação em produção continua dependendo da
> autorização final e dos caixas fechados.

## 1. Escopo do piloto

- **Loja:** somente `loja-1` (RAFACELL ASSISTEC). Nenhuma outra loja entra na allowlist.
- **Resgate de cashback: desligado.** Sem `LOYALTY_REDEEM_FISCAL_APPROVED`, o servidor recusa
  qualquer resgate (`pdv-adapter.ts`; provado no staging: cotação com resgate → 409, contexto
  do PDV `fiscalRedeemAllowed=false`). O cliente acumula cashback e pontos, vê a carteira no
  portal e sobe de nível; usar o saldo só depois do parecer fiscal (D1).
- **Flags de runtime da produção (após a publicação, gate separado):**
  `LOYALTY_ENABLED_STORE_IDS=loja-1`, `LOYALTY_KILL_SWITCH=0`, sem `LOYALTY_REDEEM_FISCAL_APPROVED`,
  sem `LOYALTY_UI_DEMO`, sem `STOCK_ATOMIC_HOLDS_LAB`. Os três cenários (atual, publicação com
  `LOYALTY_KILL_SWITCH=1`, piloto) passaram no preflight do servidor de São Paulo em 20/12.
- **Criação do programa:** `POST /api/loyalty/config` com `rules` =
  [`fidelizacao-piloto-loja-1.rules.json`](./fidelizacao-piloto-loja-1.rules.json) (o botão do
  HUB sem `rules` usa o padrão antigo com níveis em inglês). Procedimento no §5.

## 2. Mapeamento de categorias (estoque real da `loja-1` → Clube)

Fonte: `estoque_produtos` da `loja-1` (≈300 produtos ativos, 38 categorias de texto livre) e
vendas de 90 dias (458 vendas, R$ 24.962; só **16** com cliente identificado).
Taxas = cashback por nível (Essencial / Plus / Premium / VIP). 1 ponto por R$ 1 nas mercadorias.
Item com margem < 35% ou sem custo não gera cashback (trava de margem), qualquer que seja a categoria.

| Categoria do Clube | Taxas | Categorias do estoque | Faturado 90 dias |
|---|---|---|---|
| Capinhas e películas | 5 / 10 / 12 / 15% | Peliculas, Capinha silicone, Capinha transparente, CAPINHA CARTEIRA, CAPINHA IPHONE, Case iphone, case_iphone | R$ 7.275 |
| Cabos e adaptadores | 3 / 4 / 5 / 7% | Cabos de celular, CABOS, CABO HDMI, ADAPTADORES | R$ 1.144 |
| Carregadores, fontes e fones | 2 / 3 / 4 / 5% | Carregador de celular, Fontes, Fones ouvido | R$ 2.419 |
| Caixas de som | 1 / 2 / 3 / 4% | Caixa de som/ radio | R$ 615 |
| Outros acessórios e eletrônicos (nova) | 1 / 2 / 2 / 3% | Eletrônicos, Suportes, Teclado mouse, TECLADO MOUSE, MOUSE SEM FIO, MOUSE COM FIO, ACESSORIOS PC, Controles, Video game, JOGOS, PENDRIVE, Tv box, Lampadas luzes led, Copos e garrafa termicos, COPOS GARRAFAS TERMICOS, Maquina cabelo | R$ 1.786 |
| Celulares novos (só pontos, 0,1/R$) | 0% | CELULAR | R$ 4.820 |
| Celulares seminovos (só pontos, 0,2/R$) | 0% | Aparelhos | R$ 1.000 |
| Liquidação (nada) | 0% | COPA DO MUNDO 2026 | — |
| Assistência técnica (via OS, 0,5 pt/R$) | 0% | serviços da OS | — |

**Sem categoria do Clube (não acumulam):** `produto` (38 itens genéricos, R$ 1.062 em 90 dias),
`(sem categoria)` (11), `LEHMOX`, `PERFUMES`, `HOMOLOGACAO PILOTO` (inativo) e linhas avulsas
sem produto (R$ 5.451 em 90 dias). Recomendação: recategorizar no cadastro os 38 itens
`produto` e unificar grafias (`CABOS` → `Cabos de celular`, copos/teclados duplicados); o
mapeamento já cobre as duas grafias enquanto isso. Categoria nova criada no estoque só acumula
depois de entrar no mapeamento (nova versão de regras no HUB).

## 3. Nomes dos níveis (sugestão)

| Código | Recomendado | Alternativa A | Alternativa B | Critério |
|---|---|---|---|---|
| T0 | **Essencial** | Conectado | Cliente Clube | adesão |
| T1 | **Plus** | Turbo | Bronze* | 100 pontos em 12 meses |
| T2 | **Premium** | Fibra | Prata* | 300 pontos + compras em 2 dias diferentes |
| T3 | **VIP** | Ultra | Ouro* | 500 pontos + compras em 3 dias diferentes |

\* Bronze/Prata/Ouro são também os nomes dos planos SaaS do OmniGestão; por isso não são a recomendação.

## 4. Configuração recomendada do programa

| Parâmetro | Recomendado | Padrão do código | Motivo |
|---|---|---|---|
| Orçamento promocional mensal | **R$ 500** (aviso em 80%) | R$ 2.500 | Teto realista: com 100% das vendas identificadas o cashback seria ~R$ 160/mês no nível Essencial (~R$ 300 se todos fossem VIP); com a identificação atual (16 de 458 vendas) fica em ~R$ 6/mês |
| Validade do cashback | 90 dias | 90 | — |
| Liberação após a venda | 7 dias | 7 | cobre devolução/troca |
| Teto de pontos por dia | 150 | 150 | — |
| Trava de margem | 35%, custo desconhecido = inelegível | igual | protege itens de margem baixa (ex.: Copa 2026) |
| Benefícios (perks) | **nenhum no início** | 6 | reposição de película, kits e check-up são descontos/serviços com custo; ligar depois do 1º mês |
| Campanhas | nenhuma no início | — | medir a base primeiro |
| Resgate | **desligado** (D1) | — | parecer fiscal pendente |
| Painel do Clube no caixa | só PDV Assistência | — | os outros PDVs acumulam, mas não mostram o painel |
| Atalho do menu (`NEXT_PUBLIC_LOYALTY_HUB_NAV`, flag de build) | **desligado** em produção | desligado | ligado mostraria "Fidelização" a todas as lojas; o piloto acessa por `/dashboard/fidelizacao` (favorito) |

O arquivo `fidelizacao-piloto-loja-1.rules.json` já contém tudo isso e passou no schema do Clube.
No staging (programa de teste, versão 2 publicada em 20/12) a cotação do PDV deu: película 5%,
capinha 5%, cabo 3%, carregador 2%, caixa de som 1%, item da Copa 0% (liquidação) — nível Essencial.

## 5. Ativação na produção (depois da publicação; autorização própria)

1. Allowlist: editar `/etc/omni-gestao/runtime.env` com backup (`LOYALTY_ENABLED_STORE_IDS=loja-1`,
   `LOYALTY_KILL_SWITCH=0`), preflight com `systemd-run … -p EnvironmentFile=<candidato>`,
   instalar e `systemctl restart omni-gestao.service` fora do horário de venda.
2. Logado como ADMIN da `loja-1`, no console do navegador em `/dashboard/fidelizacao`:
   `fetch("/api/loyalty/config",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:"Clube RafaCell",timezone:"America/Sao_Paulo",regulamentoVersion:"<versão do regulamento>",rules:<conteúdo do JSON>})})`.
   Programa já existente → usar `config/draft` → `config/simulate` → `config/publish`.
3. Conferir no HUB: níveis em português, "resgate aguarda parecer fiscal", orçamento R$ 500.
4. Rollback leve: programa `ACUMULO_PAUSADO` no HUB; médio: `LOYALTY_KILL_SWITCH=1` + restart.

## 6. Homologação física (staging Ohio, banco de teste)

**Acesso:** `https://staging.omnigestaopro.tech` — duas camadas: basic auth (navegador pede
usuário/senha; arquivo `C:\Projetos\secrets\omni-staging-005\basic-auth.txt`) e login do app
(arquivo `C:\Projetos\secrets\omni-staging-005\homologacao-fisica-474.txt`, usuário ADMIN só da
loja de teste "Loja Preview Sintética"). Nada é real: banco Neon de teste, sem fiscal, sem WhatsApp.
Release no ar: `9f7c8cc` com as regras do piloto publicadas (níveis Essencial/Plus/Premium/VIP).

Massa pronta: cliente **Cliente QA Clube 474** (já membro, nível Essencial) e produtos
`(QA físico)`: Película 3D R$ 30, Capinha silicone R$ 40, Cabo tipo C R$ 25, Carregador 20 W
R$ 60, Caixa de som BT R$ 90 e Chaveiro Copa R$ 18 (margem baixa → 0%).

| # | Dispositivo | Roteiro | Esperado |
|---|---|---|---|
| 1 | Desktop/notebook (Chrome) | PDV Clássico: abrir caixa → cliente "Cliente QA Clube 474" → película + capinha + Copa → dinheiro | venda conclui; Fidelização → Membros: pendente sobe R$ 3,50 (1,50 + 2,00); Copa sem cashback; libera em 7 dias |
| 2 | Desktop | PDV Assistência com o mesmo cliente | painel do Clube no caixa mostra nível, saldo e "resgate aguarda parecer fiscal"; não há como usar saldo |
| 3 | Impressora térmica 80 mm | imprimir o comprovante da venda do item 1 | comprovante sai normal (largura, cortes, acentos); nenhuma regressão no layout |
| 4 | Android (Chrome) | HUB → membro → gerar convite do portal; no celular abrir o link/QR, definir PIN de 6 dígitos | carteira com o pendente, pontos, nível Essencial; sem opção de resgate |
| 5 | iPhone (Safari) | mesmo do item 4 com outro convite; depois registrar Passkey (Face ID) e entrar de novo só com ela | Passkey registra e autentica; sair encerra a sessão |
| 6 | Desktop | Vendas → cancelar a venda do item 1 | o pendente daquela venda é estornado no membro |
| 7 | Desktop | Operações: OS concluída e faturada para o cliente | pontos de serviço (0,5/R$), sem cashback |
| 8 | Teclado/leitor | PDV com leitor de código de barras e atalhos | fluxo igual ao de hoje |
| 9 | Desktop Windows (app 1.x) | **não testável no staging** (o app aponta para a produção) | validar depois da publicação, numa venda real da `loja-1` |

Registrar o resultado de cada item (ok / problema + print). O caixa de staging é de teste:
abrir e fechar à vontade.
