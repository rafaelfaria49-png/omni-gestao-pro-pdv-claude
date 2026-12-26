/**
 * Valores dos enums fiscais do schema, sem importar o runtime do Prisma Client.
 *
 * `@/generated/prisma` resolve, no navegador, para o stub `index-browser` (lista de
 * modelos e enums do schema inteiro). Validadores puros usados pela UI importam
 * daqui (INFRA-OMNI-LINUX-RELEASE-004). `satisfies Record<E, E>` quebra o typecheck
 * se o schema ganhar, perder ou renomear um valor.
 */
import type {
  AmbienteFiscal as PrismaAmbienteFiscal,
  ModeloFiscal as PrismaModeloFiscal,
  RegimeTributario as PrismaRegimeTributario,
} from "@/generated/prisma"

export const AmbienteFiscal = {
  HOMOLOGACAO: "HOMOLOGACAO",
  PRODUCAO: "PRODUCAO",
} as const satisfies { [K in PrismaAmbienteFiscal]: K }
export type AmbienteFiscal = PrismaAmbienteFiscal

export const ModeloFiscal = {
  NFCE: "NFCE",
  SAT: "SAT",
  NFE: "NFE",
} as const satisfies { [K in PrismaModeloFiscal]: K }
export type ModeloFiscal = PrismaModeloFiscal

export const RegimeTributario = {
  SIMPLES_NACIONAL: "SIMPLES_NACIONAL",
  SIMPLES_NACIONAL_EXCESSO: "SIMPLES_NACIONAL_EXCESSO",
  REGIME_NORMAL: "REGIME_NORMAL",
  MEI: "MEI",
} as const satisfies { [K in PrismaRegimeTributario]: K }
export type RegimeTributario = PrismaRegimeTributario
