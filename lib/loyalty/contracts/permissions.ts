/**
 * Omni Loyalty — permissões DERIVADAS da matriz existente (GOAL 003 · C0).
 *
 * C0 não altera `lib/auth/*`. A rota `/dashboard/fidelizacao` continua fechada por `canAccessPage`
 * (rota desconhecida = só autoridade de plataforma) até a regra de acesso ser autorizada (auth).
 * Toda API revalida no servidor; estes booleanos só escondem ações na UI.
 */
import type { EnterprisePermissions } from "@/lib/auth/enterprise-permissions"

export type LoyaltyPermissions = {
  /** HUB: painel, membros, campanhas, relatórios. */
  viewHub: boolean
  /** Ver valores de custo/margem no simulador e nos relatórios (mesma regra dos custos da OS). */
  viewMargins: boolean
  /** Consultar carteira e usar cashback no PDV/OS (o caixa precisa disso). */
  useAtCounter: boolean
  /** Ajuste manual de saldo: além disto, exige PIN individual de supervisor + motivo. */
  adjustBalance: boolean
  /** Editar rascunho e simular. */
  editRules: boolean
  /** Publicar versão de regras e ligar/pausar o programa. */
  publishRules: boolean
  manageCampaigns: boolean
  viewAudit: boolean
}

export function loyaltyPermissionsFrom(p: EnterprisePermissions): LoyaltyPermissions {
  const manage = p.admin.configuracoes
  return {
    viewHub: manage || p.hubs.relatorios,
    viewMargins: p.operacoes.verCustos,
    useAtCounter: p.hubs.vendas || p.pdv.receberOs,
    adjustBalance: manage && p.financeiro.edit,
    editRules: manage,
    publishRules: manage && p.financeiro.edit,
    manageCampaigns: manage,
    viewAudit: p.auditoria,
  }
}
