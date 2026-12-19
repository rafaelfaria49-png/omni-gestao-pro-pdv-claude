/**
 * Hash estável de insumos do quote. NÃO é segurança: o servidor recalcula tudo no commit; o hash só
 * detecta que algo mudou entre o quote e o fechamento. Puro (sem node:crypto) para rodar em qualquer runtime.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  const obj = value as Record<string, unknown>
  return `{${Object.keys(obj).filter((k) => obj[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`
}

function fnv1a32(text: string, seed: number): number {
  let h = seed >>> 0
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/** Dois FNV-1a de 32 bits com sementes diferentes → 16 caracteres hex. */
export function stableHash(value: unknown): string {
  const text = canonicalJson(value)
  const a = fnv1a32(text, 0x811c9dc5)
  const b = fnv1a32(text, 0x01234567)
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0")
}
