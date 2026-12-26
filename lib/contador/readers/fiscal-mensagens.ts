/**
 * Texto de indisponibilidade da leitura fiscal do Contador HUB (puro, sem I/O).
 *
 * Separado de `fiscal.ts` porque aquele módulo carrega o Prisma por `import()`
 * dinâmico — importado por componente cliente, o webpack gerava um chunk público
 * com o Prisma Client (INFRA-OMNI-LINUX-RELEASE-004).
 */
import type { MotivoFiscalIndisponivel } from "@/lib/contador/readers/fiscal"

export function mensagemFiscalIndisponivel(motivo: MotivoFiscalIndisponivel | null | undefined): string {
  switch (motivo) {
    case "flag_off":
      return "Leitura fiscal desligada (CONTADOR_FISCAL_READER ≠ on). A fonte não foi consultada — isto não significa zero notas."
    case "store_nao_allowlisted":
      return "A loja ativa não está na allowlist CONTADOR_FISCAL_READER_STORE_ALLOWLIST. A fonte não foi consultada — isto não significa zero notas."
    case "config_invalida":
      return "CONTADOR_FISCAL_READER=on exige allowlist env-only não vazia. Configuração inválida — fonte não consultada (não é zero notas)."
    case "leitura_falhou":
      return "A leitura fiscal falhou. O estado não foi substituído por zero XML."
    default:
      return "Fonte fiscal indisponível (CONTADOR_FISCAL_READER). Não consultada nesta fase."
  }
}
