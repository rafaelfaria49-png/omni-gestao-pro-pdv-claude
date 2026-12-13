# Checklist — fechamento e reabertura dos caixas legados (regras de posse A3/B-2)

GOAL: OPS-V3-PREMIUM-FINAL-INTEGRATION-RELEASE-READINESS-001 · 2026-12-11. Nada executado em Production.

## Por que
A partir do deploy de **#438** (Operações V3) e **#445** (rotas legadas — PDV F5, lote, sangria/suprimento,
Financeiro HUB), lançar dinheiro numa sessão exige **posse**: `payload.aberturaV3.usuarioId` igual ao usuário
logado. Toda sessão aberta **antes** do deploy não tem essa autoria ⇒ **legada** ⇒ recebimento recusado
(`403 sessao_caixa_nao_autorizada`, ou mensagem na V3) salvo co-assinatura de supervisor escopada à sessão. A
Central de Correção (#448, desligada) é ainda mais estrita: só a sessão própria, sem co-assinatura.

## Antes da janela (T-1 dia)
- [ ] Comunicar às lojas: no dia X, fechar o caixa antes do horário Y; reabrir depois pelo PDV.
- [ ] Listar caixas abertos (somente leitura, executor autorizado):
```sql
SELECT id, "storeId", operador, "terminalId", "abertaEm",
       payload->'aberturaV3'->>'usuarioId' AS autor
  FROM "sessoes_caixa" WHERE status = 'ABERTA' ORDER BY "storeId", "abertaEm";
```
- [ ] Para cada linha com `autor` NULL: anotar loja/operador/terminal — essa gaveta precisa ser fechada.
- [ ] Confirmar quem tem `SUPERVISOR_PIN_STORE_IDS` (contenção) e se há supervisores individuais a provisionar (#446, runbook 004 §2).

## Na janela (antes do 1º merge)
- [ ] Cada operador **fecha o próprio caixa** pelo fluxo normal (conferência + calculadora): saldo final conferido,
      sangria se aplicável. **Nunca** fechar por SQL.
- [ ] Re-rodar a consulta: 0 sessões `ABERTA` (pré-check P5 do runbook).
- [ ] Sessão que não puder ser fechada pelo dono (operador ausente): fechamento pelo gerente pelo fluxo de fechamento
      com registro do motivo; não reabrir em nome de outra pessoa.

## Depois do deploy (#438/#445 no ar)
- [ ] Cada operador **reabre pelo PDV, logado com a própria conta, com terminal** (rota `/api/ops/caixa/abrir`
      grava `aberturaV3.usuarioId`).
- [ ] Conferir (somente leitura): toda sessão `ABERTA` tem `autor` preenchido.
- [ ] Smoke por loja: receber 1 OS na V3 (R1 do E2E) e 1 conta no PDV F5 na sessão própria.
- [ ] Turno compartilhado (dois operadores numa gaveta): instruir — cada um abre o próprio caixa, ou o supervisor
      co-assina a sessão do outro (`caixa_os_sessao_compartilhada`). **UI de co-assinatura nas telas legadas está
      pendente** (B-2 §3): hoje só mostram a mensagem; por isso, na prática, **cada operador com o próprio caixa**.

## Rollback operacional
- Se uma loja ficar sem conseguir receber: verificar se a sessão é legada/alheia (consulta acima); fechar e reabrir
  pelo dono. Não editar `payload` por SQL para "dar autoria".
