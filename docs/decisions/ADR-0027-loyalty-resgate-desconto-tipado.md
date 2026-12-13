---
title: ADR-0027 · Omni Loyalty — resgate de cashback como desconto tipado e rateado
status: proposta
data: 2026-12-13
autor: Claude Code (GOAL 003 · C0)
revisores: [Founder, contador (D1)]
hub: crm
tags: [fidelizacao, cashback, desconto, fiscal, pdv, autoridade-servidor]
---

# ADR-0027 · Omni Loyalty — resgate de cashback como desconto tipado e rateado

> **Status:** proposta (aceite técnico no C0; ativação real depende da validação contábil/fiscal D1)
> **Decisão em uma frase:** o cashback usado numa venda entra como **desconto tipado, rateado por linha ao centavo e calculado pelo servidor**, nunca como forma de pagamento, e o saldo promocional nunca é tratado como dinheiro.

---

## 1. Contexto

O Clube (Omni Loyalty) dá cashback por compra, bônus de campanha e benefícios por nível. Na venda
seguinte o cliente pode usar parte do saldo. Precisávamos decidir **como esse uso aparece na venda**,
porque isso define caixa, fechamento, contas a receber, devolução e documento fiscal.

- Restrição 1: o vale-troca/crédito de devolução atual (`ClienteCredito`, `creditoVale`, tPag 21) é
  dinheiro devido ao cliente e **não pode ser reutilizado nem alterado** (ordem do Founder).
- Restrição 2: o tratamento fiscal/contábil do benefício **não pode ser presumido** (D1 pendente).
- Restrição 3: o core do PDV é protegido; a integração (C4) tem gate próprio.
- Restrição 4: o PDV pode estar offline e o relógio do terminal não é confiável.

**Estado atual relevante:**
- ADR-0026: o motor da venda descarta campos comerciais enviados pelo cliente e só grava o que o
  servidor constrói. O Clube segue o mesmo padrão.
- `lib/loyalty/engine/quote.ts` (C0): motor puro que já calcula tetos, rateio e cashback previsto.

---

## 2. Decisão

O uso de saldo do Clube é um **desconto** da venda, com tipo próprio, calculado e gravado pelo servidor.

**Detalhamento operacional:**
- O PDV envia só `SaleLoyaltyRequest` (`memberId`, `quoteHash`, `redeemCentavos`, cupom/troca/benefício).
  O servidor **recalcula** com o mesmo motor; se o máximo caiu, responde `QUOTE_STALE` e o operador
  confirma de novo. Nada é ajustado em silêncio.
- O resultado vira `payload.loyalty.discounts[]` com `{ lineIndex, kind: CASHBACK | COUPON | TRADE_IN |
  PERK_DISCOUNT, centavos }`, rateado pelas linhas elegíveis por maior resto (soma exata ao centavo).
- Para os totais da venda ele se soma ao **desconto global existente**; não cria forma de pagamento,
  não passa pelo caixa, não entra em sangria, fechamento nem contas a receber. No exemplo aprovado o
  caixa registra **R$ 129,70** (R$ 149,70 − R$ 20,00 de cashback).
- O saldo do Clube é **promocional** e não é dinheiro: não tem saque, não paga a prazo, não quita
  título, não entra no vale-troca. Lotes vencem (FEFO) e o uso tem teto por venda (25% normal; 50%
  combinado com campanha; nunca a soma).
- Resgate só em **mercadoria elegível com custo conhecido** (D4). Serviço, aparelho e liquidação ficam fora.
- **Offline**: sem uso de saldo, cupom ou troca; a pontuação é calculada no sync pela versão de
  regras vigente no horário do servidor.
- O documento fiscal recebe o desconto por um **adaptador** que só será ligado depois da validação
  contábil/fiscal (D1). Até lá o resgate fica desligado mesmo com a loja na allowlist.

**O que esta decisão NÃO inclui (escopo fechado):**
- Schema e migrations do ledger (C1, gate próprio).
- A alteração do core do PDV/`venda-persist` (C4, gate próprio).
- O tratamento contábil do passivo de cashback e o enquadramento fiscal do desconto (D1).
- Qualquer mudança no vale-troca/`ClienteCredito`.

---

## 3. Alternativas consideradas

| Alternativa | Prós | Contras | Por que não escolhida |
|---|---|---|---|
| A) Cashback como forma de pagamento no caixa | Simples na tela | Saldo promocional viraria dinheiro no caixa, sangria e fechamento; fiscal como pagamento sem validação | Mistura promoção com dinheiro; risco contábil |
| B) Reusar `ClienteCredito`/vale-troca (tPag 21) | Fluxo já existe | Vale-troca é dívida real com o cliente; misturar quebra devolução e auditoria | Proibido pelo Founder |
| C) Desconto global único, sem tipo | Mínima mudança | Não sabe qual linha devolver nem quanto estornar; relatório não separa campanha de cashback | Perde rastreabilidade |
| D) Desconto tipado e rateado, calculado no servidor (escolhida) | Devolução por linha exata; caixa intacto; auditoria por tipo; fiscal plugável | Exige rateio e recálculo no commit | — |

---

## 4. Consequências

### 4.1 Positivas
- Caixa, fechamento e recebíveis não mudam: o cashback nunca vira dinheiro.
- Devolução parcial estorna exatamente o que foi rateado na linha.
- O operador nunca vê valor mudar sem confirmação (`QUOTE_STALE`).
- O fiscal entra por adaptador quando D1 sair, sem mexer no motor.

### 4.2 Negativas / custos
- O commit da venda passa a recalcular o Clube (latência pequena; motor puro, sem I/O próprio).
- O PDV precisa tratar `QUOTE_STALE` (tela já desenhada no canvas aprovado: pagamento travado até escolher).

### 4.3 Riscos e mitigação
- Risco: carência de 7 dias reduz, mas não elimina, a perda em devolução depois da liberação.
  Mitigação: estorno até o saldo; o resto vira `PERDA_ABSORVIDA` registrada e visível no HUB.
- Risco: ativar o resgate antes de D1. Mitigação: resgate atrás de flag fail-closed + gate de ativação.
