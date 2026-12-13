export const GESTOR_MONEY_DASHBOARD_PATH = "/dashboard/gestor-money"

export function destinoAposLogin(callbackUrl: unknown): string {
  return callbackUrl === GESTOR_MONEY_DASHBOARD_PATH ? GESTOR_MONEY_DASHBOARD_PATH : "/dashboard"
}
