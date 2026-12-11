// ============================================================================
// Operações V3 — Motor monetário pt-BR canônico (GOAL 005 §7 / C1).
// ----------------------------------------------------------------------------
// Elimina bugs clássicos de `<input type="number">` (como "0100,00" ao digitar
// sobre zero) e distingue explicitamente custo ausente (`null`) de zero (`0`).
// ============================================================================

/** Arredondamento monetário seguro para 2 casas decimais. */
export function roundMoney2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Interpreta entrada monetária em pt-BR ou formato numérico colado.
 * - `""` / espaços → `null` (ausente)
 * - `"100"` → `100`
 * - `"100,50"` / `"100.50"` → `100.5`
 * - `"1.234,56"` / `"R$ 1.234,56"` → `1234.56`
 * - `"0100,00"` → `100`
 * - Entrada inválida (negativa quando não permitida ou texto não numérico) → `NaN`
 */
export function parseBRLInput(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? roundMoney2(raw) : Number.NaN;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;

  // Remove prefixo R$ e espaços internos (incluindo NBSP).
  const cleaned = trimmed.replace(/^R\$\s*/i, "").replace(/[\s\u00A0]+/g, "");
  if (!cleaned) return null;

  // Permite dígitos, ponto, vírgula e sinal opcional apenas no início.
  if (!/^-?[\d.,]+$/.test(cleaned)) return Number.NaN;

  const hasComma = cleaned.includes(",");
  const hasDot = cleaned.includes(".");
  let normalized = cleaned;

  if (hasComma && hasDot) {
    // Último separador define a casa decimal (suporta 1.234,56 e 1,234.56).
    const lastComma = cleaned.lastIndexOf(",");
    const lastDot = cleaned.lastIndexOf(".");
    if (lastComma > lastDot) {
      normalized = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = cleaned.replace(/,/g, "");
    }
  } else if (hasComma) {
    const parts = cleaned.split(",");
    if (parts.length > 2) return Number.NaN;
    normalized = `${parts[0]}.${parts[1]}`;
  } else if (hasDot) {
    const parts = cleaned.split(".");
    // Ex.: "1.234" ou "1.234.567" (milhar pt-BR) vs "100.50" (decimal).
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && parts[0].length <= 3)) {
      normalized = parts.join("");
    }
  }

  const num = Number(normalized);
  if (!Number.isFinite(num)) return Number.NaN;
  return roundMoney2(num);
}

/**
 * Formata número para exibição dentro do campo monetário (`"1.234,56"`, sem `"R$"`).
 * Retorna `""` para `null` / `undefined` / `NaN`.
 */
export function formatBRLInput(value: number | null | undefined, opts?: { emptyWhenZero?: boolean }): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  if (opts?.emptyWhenZero && value === 0) return "";
  return roundMoney2(value).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
