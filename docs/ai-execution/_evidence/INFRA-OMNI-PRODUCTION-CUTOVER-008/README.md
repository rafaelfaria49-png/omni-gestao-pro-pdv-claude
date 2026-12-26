# INFRA-OMNI-PRODUCTION-CUTOVER-008 — evidência (em andamento)

Autorizado pelo Founder em 2026-12-19: execução de ponta a ponta do corte para AWS.
Sem segredos neste documento.

## 1. AWS — plano e orçamentos

- **Orçamentos criados antes do upgrade.** São só alertas por e-mail, sem ação automática. O destinatário
  é o mesmo do orçamento já existente "Omni Marketplace QA".

| Orçamento | Limite | Créditos | Alertas |
|---|---|---|---|
| `Omni AWS - cobranca no cartao` | US$ 1/mês | incluídos (avisa quando a cobrança líquida chega ao cartão) | real > 50%, real > 100%, previsão > 100% |
| `Omni AWS - consumo bruto` | US$ 45/mês | excluídos (consumo antes dos créditos) | real > 80%, real > 100%, previsão > 100% |

- **Upgrade do plano** (settings.aws.com → Billing → Upgrade) concluído em 2026-12-19.
  - **Limite de gastos NÃO definido.** No fluxo novo, ao atingir o limite o projeto é **pausado**: os
    recursos param e, após 90 dias, são excluídos. Isso contraria "sem desligamento automático da produção".
  - O limite recomendado pela AWS (US$ 23) ficaria abaixo do consumo atual.
  - Forma de pagamento: o cartão que já constava na conta. Créditos mantidos (US$ 110,88).
- **Após o upgrade, `sa-east-1` continua negado** (`lightsail:GetRegions` e `ec2:DescribeAvailabilityZones`
  AccessDenied). Liberar São Paulo exige a ativação dos **recursos avançados**, um passo à parte e irreversível.
  - A tela de ativação pede um **e-mail novo** para a conta gerencial, diferente do e-mail atual da conta,
    com código de verificação. Depende do Founder.
