"use client"

import { useEffect } from "react"
import { isLoyaltyError, LOYALTY_ERROR_MESSAGES_PT } from "@/lib/loyalty/contracts"
import { HubState } from "@/components/fidelizacao/hub/HubStates"

export default function FidelizacaoError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[fidelizacao] error boundary:", error)
  }, [error])
  const code = isLoyaltyError(error) ? error.code : (error.digest ? `LOYALTY_READ_FAILED · ${error.digest}` : "LOYALTY_READ_FAILED")
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <HubState kind="erro" errorCode={code} onRetry={reset} />
      {isLoyaltyError(error) ? <p className="text-sm text-muted-foreground">{LOYALTY_ERROR_MESSAGES_PT[error.code]}</p> : null}
    </div>
  )
}
