import { Skeleton } from "@/components/ui/skeleton"

export default function Loading() {
  return (
    <div role="status" aria-label="Carregando o WhatsApp" className="flex h-full min-h-0 min-w-0 flex-col bg-card">
      <div className="flex h-12 shrink-0 items-center gap-6 border-b border-border px-[18px]">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="hidden h-4 w-32 sm:block" />
        <Skeleton className="hidden h-4 w-24 sm:block" />
      </div>
      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="flex w-full shrink-0 flex-col gap-4 border-r border-border p-4 md:w-[308px]">
          <Skeleton className="h-11 w-full rounded-xl" />
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="size-[42px] shrink-0 rounded-full" />
              <div className="min-w-0 flex-1 space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-full" /></div>
            </div>
          ))}
        </div>
        <div className="hidden min-w-0 flex-1 bg-background md:block" />
      </div>
    </div>
  )
}
