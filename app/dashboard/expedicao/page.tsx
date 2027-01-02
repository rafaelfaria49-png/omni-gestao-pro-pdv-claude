import { redirect } from "next/navigation"

/** A Expedição só mostrava pedidos de exemplo; o endereço antigo leva ao início. */
export default function ExpedicaoPage() {
  redirect("/dashboard")
}
