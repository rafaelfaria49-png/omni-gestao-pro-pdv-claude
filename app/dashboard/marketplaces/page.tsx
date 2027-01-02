import { redirect } from "next/navigation"

/** Endereço antigo: o Marketplace fica em /dashboard/marketplace. */
export default function MarketplacesPage() {
  redirect("/dashboard/marketplace")
}
