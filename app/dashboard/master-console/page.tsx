import { redirect } from "next/navigation"

/** O Master Console virou parte da Gestão da Rede; o endereço antigo continua valendo. */
export default function MasterConsolePage() {
  redirect("/dashboard/unidades")
}
