/** Nome de cada app de banco que o celular pode acompanhar. Espelha `NotificationParser.INSTITUICOES` do app Android. */
const BANCOS: Record<string, string> = {
  "com.nu.production": "Nubank",
  "com.itau": "Itaú",
  "com.itau.empresas": "Itaú Empresas",
  "br.com.itau.personnalite": "Itaú Personnalité",
  "com.bradesco": "Bradesco",
  "br.com.bradesco.next": "next",
  "br.com.bb.android": "Banco do Brasil",
  "br.com.gabba.Caixa": "Caixa",
  "br.gov.caixa.tem": "Caixa Tem",
  "com.santander.app": "Santander",
  "br.com.intermedium": "Inter",
  "com.c6bank.app": "C6 Bank",
  "com.picpay": "PicPay",
  "com.mercadopago.wallet": "Mercado Pago",
  "br.com.uol.ps.myaccount": "PagBank",
  "com.sicoob.cooperado": "Sicoob",
  "br.com.sicredi.app": "Sicredi",
  "com.btg.pactual.banking": "BTG",
  "br.com.original.bank": "Original",
  "com.neon": "Neon",
  "br.com.stone": "Stone",
  "com.infinitepay.app": "InfinitePay",
  "br.com.cielo.app": "Cielo",
  "com.samsung.android.spay": "Samsung Wallet",
  "com.google.android.apps.walletnfcrel": "Google Wallet",
}

/** "PagBank, Inter e mais 2". */
export function nomesDosBancos(pacotes: string[]): string {
  const nomes = pacotes.flatMap((p) => BANCOS[p] ?? []).sort((a, b) => a.localeCompare(b, "pt-BR"))
  const mostrados = nomes.slice(0, 2)
  const resto = pacotes.length - mostrados.length
  if (mostrados.length === 0) return resto === 0 ? "Nenhum" : `${resto} ${resto === 1 ? "aplicativo" : "aplicativos"}`
  return mostrados.join(", ") + (resto > 0 ? ` e mais ${resto}` : "")
}
