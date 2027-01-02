import type { Metadata } from "next"
import { EstudioMarketing } from "@/components/marketing/estudio/EstudioMarketing"

export const metadata: Metadata = { title: "Marketing · OmniGestão Pro", description: "Artes e legendas prontas com os produtos da loja." }

export default function MarketingEstudioPage() {
  return <EstudioMarketing />
}
