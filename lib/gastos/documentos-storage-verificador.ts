/**
 * G003-STORAGE — Wrapper server-only do verificador real de privacidade e escopo mínimo R2.
 * Re-exporta integralmente `documentos-storage-verificador-core.ts` com proteção `server-only`.
 */
import "server-only"
export {
  avaliarProvaPrivacidadeR2G003,
  criarVerificadorPrivacidadeR2Real,
  ENV_KEY_G003_STORAGE_ENABLED,
  ENV_KEY_R2_AUDIT_API_TOKEN,
  G003_STORAGE_DOWNLOAD_MAX_TTL_SEG,
  limparCacheVerificadorPrivacidadeR2,
  possuiProvaPrivacidadeR2EmCache,
  R2_BUCKET_NAME_RE,
  verificadorPrivacidadeR2Configurado,
  type CodigoBloqueioGateStorageG003,
  type CriarVerificadorPrivacidadeR2Options,
  type ProvaEscopoCredencialR2,
  type ProvaPrivacidadeBucketR2,
  type SondaS3EscopoPort,
  type VerificadorPrivacidadeR2G003,
} from "./documentos-storage-verificador-core"
