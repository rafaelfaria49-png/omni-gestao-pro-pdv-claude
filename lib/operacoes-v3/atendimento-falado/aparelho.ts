// ============================================================================
// Novo atendimento falado: achar na frase o aparelho do catálogo.
// ----------------------------------------------------------------------------
// Módulo PURO. Vale o nome MAIS LONGO do catálogo que aparece na frase ("iPhone 11 Pro"
// nunca vira "iPhone 11"). Nome que serve a mais de um aparelho volta com todos: quem
// escolhe é a pessoa.
// ============================================================================

import { tokensModelo } from "@/lib/cadastros/telas/modelo";
import type { CatalogoIndex } from "@/lib/catalogo-aparelhos/types";
import { STATUS_FORA_DA_BUSCA } from "@/lib/catalogo-aparelhos/types";

export interface AparelhoLido {
  marca: string;
  modelo: string;
}

/** Nome do catálogo em palavras ("iphone 11 pro") → aparelhos com esse nome. */
export type NomesDeAparelho = ReadonlyMap<string, readonly AparelhoLido[]>;

const MAX_PALAVRAS = 7;
const MAX_CANDIDATOS = 4;

/** Só vale como nome o que identifica sozinho: "a15", "iphone 11", "edge 40". Nunca "11" ou "note". */
function identifica(tokens: readonly string[]): boolean {
  return tokens.length > 1 ? tokens[0] === "iphone" || tokens.length > 2 || tokens.some((t) => /\d/.test(t)) : /^[a-z]+\d/.test(tokens[0] ?? "");
}

function semMarca(nome: string, marca: string): string {
  const resto = nome.toLowerCase().startsWith(`${marca.toLowerCase()} `) ? nome.slice(marca.length).trim() : nome.trim();
  return resto || nome.trim();
}

export function nomesDoCatalogo(index: Pick<CatalogoIndex, "models" | "aliasesByModelKey" | "canonicalKeyOf" | "modelByKey">): NomesDeAparelho {
  const nomes = new Map<string, AparelhoLido[]>();
  for (const original of index.models) {
    const modelo = index.modelByKey.get(index.canonicalKeyOf(original.modelKey)) ?? original;
    if (STATUS_FORA_DA_BUSCA.includes((modelo.status ?? "").toLowerCase())) continue;
    const aparelho = { marca: modelo.brand, modelo: semMarca(modelo.canonicalName, modelo.brand) };
    const escritas = [
      original.canonicalName,
      semMarca(original.canonicalName, original.brand),
      original.shortName,
      `${original.brand} ${original.shortName}`,
      ...(index.aliasesByModelKey.get(original.modelKey) ?? []).map((a) => a.alias),
    ];
    for (const escrita of escritas) {
      const tokens = tokensModelo(escrita ?? "");
      if (!tokens.length || !identifica(tokens)) continue;
      const chave = tokens.join(" ");
      const lista = nomes.get(chave) ?? [];
      if (!lista.some((a) => a.marca === aparelho.marca && a.modelo === aparelho.modelo)) lista.push(aparelho);
      nomes.set(chave, lista);
    }
  }
  return nomes;
}

export interface AparelhoNaFrase {
  aparelho: AparelhoLido;
  /** Outros aparelhos com o mesmo nome curto ("A15" da Samsung e da Oppo). */
  outros: AparelhoLido[];
  inicio: number;
  fim: number;
}

/** `frase` já em minúsculas e sem acento; as posições devolvidas são as dela. */
export function acharAparelho(frase: string, nomes: NomesDeAparelho): AparelhoNaFrase | null {
  const palavras = [...frase.matchAll(/[a-z0-9]+\+?/g)].map((m) => ({ inicio: m.index, fim: m.index + m[0].length }));
  let melhor: { tokens: number; achado: AparelhoNaFrase } | null = null;
  for (let i = 0; i < palavras.length; i += 1) {
    for (let j = i; j < Math.min(palavras.length, i + MAX_PALAVRAS); j += 1) {
      const inicio = palavras[i]!.inicio;
      const fim = palavras[j]!.fim;
      const trecho = frase.slice(inicio, fim);
      if (/[,;:|\n]|\.\s/.test(trecho)) break;
      const tokens = tokensModelo(trecho);
      const achados = nomes.get(tokens.join(" "));
      if (!achados?.length || (melhor && melhor.tokens >= tokens.length)) continue;
      const [aparelho, ...outros] = achados;
      melhor = { tokens: tokens.length, achado: { aparelho: aparelho!, outros: outros.slice(0, MAX_CANDIDATOS - 1), inicio, fim } };
    }
  }
  return melhor?.achado ?? null;
}

const MARCAS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(iphone|ipad|apple|macbook|imac|apple watch)\b/, "Apple"], [/\b(samsung|galaxy)\b/, "Samsung"], [/\b(motorola|moto)\b/, "Motorola"],
  [/\b(xiaomi|redmi|poco)\b/, "Xiaomi"], [/\brealme\b/, "Realme"], [/\binfinix\b/, "Infinix"], [/\btecno\b/, "Tecno"],
  [/\b(asus|zenfone)\b/, "Asus"], [/\blg\b/, "LG"], [/\bnokia\b/, "Nokia"], [/\bdell\b/, "Dell"], [/\bacer\b/, "Acer"],
  [/\blenovo\b/, "Lenovo"], [/\bhp\b/, "HP"], [/\bpositivo\b/, "Positivo"], [/\bmultilaser\b/, "Multilaser"], [/\bjbl\b/, "JBL"],
  [/\b(playstation|ps ?[345]|sony)\b/, "Sony"], [/\b(xbox|microsoft)\b/, "Microsoft"], [/\b(nintendo|switch)\b/, "Nintendo"],
];

/** Aparelho fora do catálogo: a marca ou o tipo ditos e, colado neles, o modelo ("Moto X99 Plus", "notebook Dell"). */
const FORA_DO_CATALOGO =
  /\b(iphone|ipad|macbook|imac|apple watch|samsung|galaxy|motorola|moto|xiaomi|redmi|poco|realme|infinix|tecno|asus|zenfone|lg|nokia|notebook|laptop|computador|tablet|playstation|ps ?[345]|xbox|nintendo switch|videogame|smartwatch|televisao|tv|caixa de som)\b(?:\s+(?:\d{1,3}[a-z]?\b(?!\s*(?:reais|dias?|horas?|mil\b))|[a-z]{1,2}\d{1,4}[a-z]?\b|pro|max|plus|ultra|lite|mini|note|edge|air|se|xr|xs|x|series|slim|one|galaxy|moto|redmi|poco|iphone|samsung|apple|motorola|xiaomi|dell|acer|lenovo|hp|asus|lg|positivo|multilaser|jbl|sony)\b){0,5}/;

/** `frase` em minúsculas e sem acento; `original` com as mesmas posições, para guardar como a pessoa escreveu. */
export function aparelhoForaDoCatalogo(frase: string, original: string): AparelhoNaFrase | null {
  const m = FORA_DO_CATALOGO.exec(frase);
  if (!m) return null;
  const inicio = m.index;
  const fim = inicio + m[0].length;
  const marca = MARCAS.find(([re]) => re.test(m[0]))?.[1] ?? "";
  const dito = original.slice(inicio, fim).replace(/\s+/g, " ").trim();
  // "Tablet Samsung" e "notebook Dell": a marca já tem campo próprio.
  const semRepetir = dito.split(" ").filter((p, _i, todas) => todas.length === 1 || p.toLowerCase() !== marca.toLowerCase()).join(" ");
  const modelo = (marca === "Samsung" ? semRepetir.replace(/^(?=[asjmf]\d)/i, "Galaxy ") : semRepetir)
    .replace(/(^| )[a-z]/g, (l) => l.toUpperCase()).replace(/^I(?=Phone|Pad|Mac|phone|pad|mac)/, "i").replace(/^i([pm])/, (_, l: string) => `i${l.toUpperCase()}`);
  return { aparelho: { marca, modelo }, outros: [], inicio, fim };
}
