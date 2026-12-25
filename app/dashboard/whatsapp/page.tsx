export const dynamic = "force-dynamic"

import WhatsAppOperationalHub from "@/components/whatsapp/WhatsAppOperationalHub"

export default function WhatsAppPage() {
  return (
    <div className="w-full h-full min-w-0 flex flex-col overflow-hidden bg-background">
      <WhatsAppOperationalHub />
    </div>
  )
}
