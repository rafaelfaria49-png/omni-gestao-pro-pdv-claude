// ============================================================================
// Novo atendimento falado: o que a pessoa disse vira campos para conferir.
// ----------------------------------------------------------------------------
// Módulo PURO, sem IA: digitar não custa nada. Cada coisa reconhecida sai da frase antes de
// procurar a próxima, para o "11" do iPhone não virar preço nem DDD. O que não foi dito volta
// vazio: nada aqui é inventado, e a pessoa confere tudo antes de salvar.
// ============================================================================

import { diaDaSemana, extrairData, somarDias } from "@/lib/gestor-money-assistente/datas";
import { extensoParaDigitos, literalParaCentavos } from "@/lib/gestor-money-assistente/texto";
import { acharAparelho, aparelhoForaDoCatalogo, type AparelhoLido, type NomesDeAparelho } from "./aparelho";

export const FRASE_MAX = 600;

export interface OpcaoDePreco {
  rotulo: string;
  centavos: number;
}

export interface ServicoLido {
  nome: string;
  /** Preço dito para este serviço. `null` = não foi dito. */
  centavos: number | null;
  /** "Original 650, paralela 350": mais de uma qualidade para o cliente escolher. */
  opcoes?: OpcaoDePreco[];
}

export interface FraseLida {
  tipo: "orcamento" | "os" | null;
  nome: string;
  /** Só os números ditos. Sem DDD quando a pessoa não falou. */
  telefone: string;
  aparelho: AparelhoLido | null;
  outrosAparelhos: AparelhoLido[];
  servicos: ServicoLido[];
  /** O problema como a pessoa contou ("tela quebrada", "não carrega"). */
  defeito: string;
  prazoTexto: string;
  previsao: { dia: string; hora: string } | null;
  garantiaDias: number | null;
  /** Algo dito que este atendimento não registra (ex.: sinal pago). */
  avisos: string[];
}

/** Minúsculas e sem acento, com as mesmas posições do original. */
function plano(texto: string): string {
  return Array.from(texto, (c) => (c.length > 1 ? " ".repeat(c.length) : (c.normalize("NFD")[0] ?? " ").toLowerCase()[0] ?? " ")).join("");
}

const DIGITO_FALADO: Record<string, string> = {
  zero: "0", um: "1", uma: "1", dois: "2", duas: "2", tres: "3", quatro: "4", cinco: "5", seis: "6", meia: "6", sete: "7", oito: "8", nove: "9",
};

/** "trezentos e cinquenta" → "350"; "nove nove um um um" → "99111". Não mexe no resto da frase. */
function numerosEmDigitos(original: string): string {
  return original.replace(/\p{L}+(?:[ \t]+\p{L}+)*/gu, (trecho) => {
    const palavras = trecho.split(/[ \t]+/);
    const simples = palavras.map((p) => plano(p));
    const numero = (i: number) => simples[i] !== undefined && extensoParaDigitos(simples[i]!) !== simples[i];
    const saida: string[] = [];
    for (let i = 0; i < palavras.length; ) {
      // Telefone ditado algarismo por algarismo: só vale com quatro ou mais seguidos.
      let d = i;
      while (d < simples.length && DIGITO_FALADO[simples[d]!] !== undefined) d += 1;
      if (d - i >= 4) {
        saida.push(simples.slice(i, d).map((p) => DIGITO_FALADO[p]).join(""));
        i = d;
        continue;
      }
      if (!numero(i)) {
        saida.push(palavras[i]!);
        i += 1;
        continue;
      }
      let fim = i + 1;
      while (numero(fim) || (simples[fim] === "e" && numero(fim + 1))) fim += 1;
      saida.push(extensoParaDigitos(simples.slice(i, fim).join(" ")));
      i = fim;
    }
    return saida.join(" ");
  });
}

/** Frase da qual se vai tirando o que já foi entendido. O lugar tirado vira "|" e separa as palavras em volta. */
class Restante {
  plano: string;
  constructor(readonly original: string) {
    this.plano = plano(original);
  }
  apagar(inicio: number, fim: number) {
    this.plano = this.plano.slice(0, inicio) + "|".repeat(fim - inicio) + this.plano.slice(fim);
  }
  tirar(re: RegExp): RegExpExecArray | null {
    const m = re.exec(this.plano);
    if (m) this.apagar(m.index, m.index + m[0].length);
    return m;
  }
  dito(m: RegExpExecArray): string {
    return this.original.slice(m.index, m.index + m[0].length).replace(/\s+/g, " ").trim();
  }
}

// ── Telefone ────────────────────────────────────────────────────────────────
const TELEFONE_COM_DDD = /(?<!\d)(?:\+?55[\s.-]*)?\(?0?([1-9]\d)\)?[\s.-]*((?:9[\s.-]?)?\d{4}[\s.-]?\d{4})(?!\d)/;
const TELEFONE_SEM_DDD = /(?<!\d)(9[\s.-]?\d{4}[\s.-]?\d{4}|[2-5]\d{3}[\s-]?\d{4})(?!\d)/;

function lerTelefone(r: Restante): string {
  const m = r.tirar(TELEFONE_COM_DDD) ?? r.tirar(TELEFONE_SEM_DDD);
  return m ? m.slice(1).join("").replace(/\D/g, "") : "";
}

/** Número dito sem DDD recebe o da loja, que aparece na tela para conferir. */
export function completarDdd(telefone: string, telefoneDaLoja: string | null | undefined): string {
  const d = telefone.replace(/\D/g, "");
  if (d.length !== 8 && d.length !== 9) return d;
  const loja = (telefoneDaLoja ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  // "(00) 00000-0000" é o exemplo que fica no cadastro de quem ainda não preencheu.
  return /^[1-9]{2}\d{8,9}$/.test(loja) ? loja.slice(0, 2) + d : d;
}

// ── Garantia e prazo ────────────────────────────────────────────────────────
const DIAS_POR: Record<string, number> = { d: 1, m: 30, a: 365 };

/** "90 dias", "6 meses", "1 ano" → dias. */
export function periodoEmDias(texto: string): number | null {
  const m = /(\d{1,3}|uma?)\s*(dia|mes|ano)/.exec(plano(texto));
  return m ? (Number(m[1]) || 1) * DIAS_POR[m[2]![0]!]! : null;
}

function lerGarantia(r: Restante): number | null {
  const m = r.tirar(/\b(?:(?:com|e|da|dou)\s+)?garantia\s*(?:de|por|e|:)?\s*(?:\d{1,3}|uma?)\s*(?:dias?|mes(?:es)?|anos?)\b/)
    ?? r.tirar(/\b(?:com\s+)?(?:\d{1,3}|uma?)\s*(?:dias?|mes(?:es)?|anos?)\s+(?:de|na)\s+garantia\b/);
  return m ? periodoEmDias(m[0]) : null;
}

const SEMANA = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];
const SEMANA_ROTULO = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
/** O que costuma vir colado no prazo e não é nome, preço nem serviço. */
const ANTES =
  "(?:\\b(?:vai\\s+)?(?:ficar?|ficara|fica|entreg\\w+|entrega|retir\\w+|busc\\w+|peg\\w+|previsao|prazo)\\s+)?(?:\\bpront[oa]\\s+)?(?:\\b(?:prazo|previsao|entrega)\\s+)?(?:\\b(?:para|pra|pro|ate|em|no|na|de|dentro\\s+de|daqui\\s+a)\\s+)?(?:\\b(?:o|a|as)\\s+)?";
const HORA = "(?:\\s*(?:,\\s*)?(?:a\\s+partir\\s+d\\w+|ate|pelas|as|umas)\\s*(?:as\\s+)?(\\d{1,2})(?:\\s*(?:h|:|horas?)\\s*(\\d{2})?)?(?:\\s*(?:da|de)\\s+(manha|tarde|noite))?)?";
/** "deixou hoje", "traz amanhã": é quando o aparelho chega, não o prazo. */
const CHEGADA = /(?:deix\w+|trouxe|traz\w*|cheg\w+|veio|vem|comprou|quebrou|caiu|parou)\s+(?:aqui\s+|na\s+loja\s+)?$/;

const br = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

function rotuloDoDia(dia: string, hoje: string): string {
  if (dia === hoje) return "hoje";
  const nome = dia === somarDias(hoje, 1) ? "amanhã" : SEMANA_ROTULO[diaDaSemana(dia)]!;
  return `${nome}, ${br(dia)}`;
}

/** Dias úteis: pula sábado e domingo. Feriado a loja ajusta na conferência. */
function somarUteis(dia: string, n: number): string {
  let d = dia;
  for (let faltam = n; faltam > 0; ) {
    d = somarDias(d, 1);
    const s = diaDaSemana(d);
    if (s !== 0 && s !== 6) faltam -= 1;
  }
  return d;
}

type Prazo = { texto: string; dia: string; hora: string };

function comHora(dia: string, hoje: string, h?: string, min?: string, turno?: string): Prazo {
  let n = h ? Number(h) : NaN;
  if (turno && turno !== "manha" && n < 12) n += 12;
  const valida = n >= 0 && n <= 23 && Number(min ?? 0) <= 59;
  const hora = valida ? `${String(n).padStart(2, "0")}:${(min ?? "00").padStart(2, "0")}` : "";
  const texto = rotuloDoDia(dia, hoje) + (hora ? ` às ${Number(hora.slice(0, 2))}h${hora.endsWith("00") ? "" : hora.slice(3)}` : "");
  return { texto: texto.replace(/^./, (l) => l.toUpperCase()), dia, hora };
}

function lerPrazo(r: Restante, hoje: string): Prazo | null {
  const fixo = r.tirar(new RegExp(`${ANTES}\\b(na hora|mesmo dia|proximo dia util)\\b`));
  if (fixo) {
    if (fixo[1] === "proximo dia util") return comHora(somarUteis(hoje, 1), hoje);
    return { texto: fixo[1] === "na hora" ? "Na hora" : "No mesmo dia", dia: hoje, hora: "" };
  }
  const horas = r.tirar(new RegExp(`${ANTES}(?<!\\bas\\s+)\\b(meia|uma|\\d{1,2})\\s*(hora|horas|hrs?|h|min|mins|minutos?)\\b(?:\\s+e\\s+meia)?`));
  if (horas) {
    const meiaHora = horas[1] === "meia";
    const n = horas[1] === "uma" ? 1 : Number(horas[1]);
    const minutos = meiaHora || horas[2]!.startsWith("m");
    const meia = /e\s+meia$/.test(horas[0]) ? " e meia" : "";
    return { texto: minutos ? `${meiaHora ? 30 : n} minutos` : `${n} ${n === 1 ? "hora" : "horas"}${meia}`, dia: hoje, hora: "" };
  }
  const dias = r.tirar(new RegExp(`${ANTES}\\b(uma|\\d{1,2})\\s*(dias?|semanas?)(\\s+ute(?:is|l))?\\b`));
  if (dias) {
    const n = (dias[1] === "uma" ? 1 : Number(dias[1])) * (dias[2]!.startsWith("s") ? 7 : 1);
    const uteis = !!dias[3];
    const dia = uteis ? somarUteis(hoje, n) : somarDias(hoje, n);
    return { texto: `${n} ${n === 1 ? "dia" : "dias"}${uteis ? (n === 1 ? " útil" : " úteis") : ""}, até ${br(dia)}`, dia, hora: "" };
  }
  const quando = new RegExp(
    `${ANTES}\\b(depois de amanha|amanha|hoje|semana que vem|(?:${SEMANA.slice(1, 6).join("|")})(?:[- ]feira)?|sabado|domingo|dia \\d{1,2}(?:\\/\\d{1,2})?|\\d{1,2}\\/\\d{1,2})\\b(?:\\s+(?:de\\s+)?(manha|tarde|noite)\\b)?${HORA}`,
    "g",
  );
  for (const m of r.plano.matchAll(quando)) {
    const [, dito, turnoSolto, h, min, turno] = m as unknown as [string, string, string?, string?, string?, string?];
    // "segunda" sozinha também é "segunda vez"; só vale como dia com "feira" ou com algo antes ("pra segunda").
    const inicioDia = m[0].indexOf(dito);
    if (SEMANA.slice(1, 6).includes(dito) && !m[0].slice(0, inicioDia).trim()) continue;
    if (CHEGADA.test(r.plano.slice(0, m.index + inicioDia))) continue;
    const semana = SEMANA.findIndex((s) => dito.startsWith(s));
    const dia =
      dito === "semana que vem" ? somarDias(hoje, 7)
      : semana >= 0 ? somarDias(hoje, (semana - diaDaSemana(hoje) + 7) % 7 || 7)
      : extrairData(dito, hoje, "FUTURO")?.dia;
    if (!dia) continue;
    r.apagar(m.index, m.index + m[0].length);
    const p = comHora(dia, hoje, h, min, turno);
    return !p.hora && turnoSolto ? { ...p, texto: `${p.texto}, ${turnoSolto === "manha" ? "de manhã" : turnoSolto === "tarde" ? "à tarde" : "à noite"}` } : p;
  }
  const soHora = r.tirar(new RegExp(`${ANTES}\\b(?:ate\\s+|pel)?as\\s+(\\d{1,2})(?:\\s*(?:h\\b|:|horas?)\\s*(\\d{2})?|(?=\\s+da\\s+(?:manha|tarde|noite)))(?:\\s*da\\s+(manha|tarde|noite))?`));
  return soHora ? comHora(hoje, hoje, soHora[1], soHora[2], soHora[3]) : null;
}

// ── Valores ─────────────────────────────────────────────────────────────────
const NUMERO = "(\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d{1,6}(?:[.,]\\d{1,2})?)(\\s*mil\\b)?";
const NAO_E_PRECO = "(?!\\s*(?:x\\b|vezes|gb\\b|giga|g\\b|%|por\\s*cento|dias?|horas?|h\\b|anos?|mes(?:es)?|polegadas?))(?![\\d/:.,]*\\d)";

interface ValorDito {
  centavos: number;
  posicao: number;
}

function lerValores(r: Restante, avisos: string[]): ValorDito[] {
  const sinal = r.tirar(new RegExp(`\\b(?:(?:deu|deixou|pagou|com)\\s+)?(?:de\\s+)?(?:sinal|entrada|adiantamento|adiantou)\\s+(?:de\\s+)?(?:r\\$\\s*)?${NUMERO}(?:\\s*(?:reais|real))?`))
    ?? r.tirar(new RegExp(`\\b(?:deu|deixou|pagou)\\s+(?:r\\$\\s*)?${NUMERO}\\s*(?:reais\\s+)?de\\s+(?:sinal|entrada)\\b`));
  if (sinal) avisos.push("O sinal não é registrado aqui. Depois de abrir a O.S., receba o valor nela, para entrar no caixa.");
  r.tirar(new RegExp(`\\b(?:em\\s+)?(?:ate\\s+)?\\d{1,2}\\s*(?:x|vezes)\\b(?:\\s+de\\s+(?:r\\$\\s*)?${NUMERO})?(?:\\s+sem\\s+juros)?`));
  const achar = (re: RegExp): ValorDito[] => {
    const valores: ValorDito[] = [];
    for (let m = r.tirar(re); m; m = r.tirar(re)) {
      const centavos = Number(literalParaCentavos(m[1]!, m[2]) ?? 0);
      if (centavos > 0) valores.push({ centavos, posicao: m.index });
    }
    return valores;
  };
  const certos = [
    ...achar(new RegExp(`\\b(?:(?:por|valor|preco|total|fica|custa|sai|cobr\\w+)\\s+(?:de\\s+|por\\s+|em\\s+|a\\s+)?)?r\\$\\s*${NUMERO}`)),
    ...achar(new RegExp(`\\b(?:(?:por|valor|preco|total|fica|custa|sai|cobr\\w+)\\s+(?:de\\s+|por\\s+|em\\s+|a\\s+)?)?${NUMERO}\\s*(?:reais|real|contos?|pilas?)\\b`)),
    ...achar(new RegExp(`\\b(?:por|valor|preco|fica|ficou|custa|cobr\\w+|total|sai|deu)\\s*:?\\s*(?:de\\s+|e\\s+|por\\s+|em\\s+|a\\s+)?${NUMERO}${NAO_E_PRECO}`)),
  ];
  // Número solto só vale como preço a partir de 10 ("tela 350"); abaixo disso é quantidade ou outra coisa.
  const soltos = achar(new RegExp(`(?<![\\d/:.,a-z])${NUMERO}${NAO_E_PRECO}(?![a-z])`)).filter((v) => v.centavos >= 1000);
  return [...certos, ...soltos].sort((a, b) => a.posicao - b.posicao);
}

// ── Serviços e defeito ──────────────────────────────────────────────────────
/** Do mais específico para o mais geral: "tampa de vidro" não pode virar tela. */
const SERVICOS: ReadonlyArray<readonly [string, RegExp]> = [
  ["Aplicação de película", /\bpeliculas?\b/],
  ["Troca da tampa traseira", /\b(?:tampa|vidro)\s+(?:de\s+)?(?:traseir\w+|tras)\b|\btampa\b/],
  ["Troca da lente da câmera", /\b(?:vidro|lente)s?\s+(?:da\s+)?cameras?\b/],
  ["Troca da câmera traseira", /\bcameras?\s+traseiras?\b/],
  ["Troca da câmera frontal", /\bcameras?\s+fronta(?:l|is)\b/],
  ["Troca da câmera", /\bcameras?\b/],
  ["Troca do conector de carga", /\bconector\w*(?:\s+de\s+carga)?\b|\bdock\b|\b(?:entrada|porta|flex)\s+de\s+carga\b|\bnao\s+(?:esta\s+)?(?:carrega\w*|pega\s+carga)\b/],
  ["Troca de tela", /\btel(?:a|as|inha)\b|\bdisplay\b|\bfrontal\b|\bvisor\b|\bvidro\b|\btouch\b/],
  ["Troca de bateria", /\bbateria\b|\bnao\s+segura\s+(?:a\s+)?carga\b|\bdescarrega\w*\s+rapido\b/],
  ["Troca do alto-falante", /\b(?:alto|auto)[\s-]*falante\b|\bauricular\b/],
  ["Troca do microfone", /\bmicrofone\b/],
  ["Troca do botão", /\bbotao(?:\s+(?:power|home|de\s+volume|do\s+volume|de\s+ligar))?\b/],
  ["Reparo na placa", /\bplaca\b/],
  ["Desbloqueio", /\bdesbloque\w*\b|\bconta\s+google\b|\bfrp\b|\besqueceu\s+a\s+senha\b/],
  ["Formatação e atualização de software", /\bformata\w*\b|\bsoftware\b|\breinstala\w*\b|\batualiza\w*\b|\brestaura\w*\b/],
  ["Limpeza e desoxidação", /\blimpeza\b|\boxida\w*\b|\bmolh(?:ou|ado|ada)\b|\bcaiu\s+na\s+agua\b/],
  ["Backup e transferência de dados", /\bbackup\b|\b(?:passar|transferir)\s+(?:os\s+)?dados\b/],
];
const DIAGNOSTICO = /\bdiagnostico\b|\banalis\w+\b|\bavaliacao\b|\bnao\s+(?:esta\s+)?(?:liga\w*|funciona\w*)\b|\b(?:ver|descobrir)\s+o\s+(?:que|defeito|problema)\b/;
const OUTRO_SERVICO =
  /\b(troc\w*|arrum\w*|consert\w*|coloc\w*|instal\w*|repar\w*|sold\w*)\s+(?:(?:a|o|as|os|d[ao]s?|de|uma?|n[ao])\s+)?([a-z]{3,}(?:\s+(?:de|d[ao])\s+[a-z]{3,})?)/;
const DEFEITOS = [
  /\b(?:tela|vidro|tampa|camera|display|visor)\s+(?:\w+\s+)?(?:quebr|trinc|rach|manch|pisc|pret)\w*(?:\s+e\s+(?:quebr|trinc|rach|manch|pisc)\w*)?/,
  /\bnao\s+(?:esta\s+)?(?:lig|acend|carreg|funcion|reconhec|segur|sai|tem\s+som|da\s+imagem|da\s+sinal|pega)\w*(?:\s+(?:a\s+)?(?:carga|som|chip|imagem|sinal))?/,
  /\b(?:caiu\s+na\s+agua|molhou|bateria\s+\w*(?:estuf|inch|vici|fraca|ruim)\w*|descarrega\w*\s+rapido|reinicia\w*\s+sozinho|esta\s+travando|travando|esquentando|desligando\s+sozinho)\b/,
];

interface ServicoAchado {
  nome: string;
  posicao: number;
}

function lerServicos(r: Restante): ServicoAchado[] {
  const achados: ServicoAchado[] = [];
  for (const [nome, re] of SERVICOS) {
    const m = r.tirar(re);
    if (m) achados.push({ nome, posicao: m.index });
  }
  const geral = achados.length ? null : r.tirar(DIAGNOSTICO);
  if (geral) return [{ nome: "Diagnóstico", posicao: geral.index }];
  if (!achados.length) {
    const m = OUTRO_SERVICO.exec(r.plano);
    const peca = m?.[2] ?? "";
    if (m && !NAO_E_NOME.test(peca.split(" ")[0]!)) {
      const inicioPeca = m.index + m[0].length - peca.length;
      const dito = r.original.slice(inicioPeca, inicioPeca + peca.length).toLowerCase();
      const verbo = m[1]!.startsWith("troc") ? "Troca de" : m[1]!.startsWith("instal") || m[1]!.startsWith("coloc") ? "Instalação de" : "Conserto de";
      r.apagar(m.index, m.index + m[0].length);
      return [{ nome: `${verbo} ${dito}`, posicao: m.index }];
    }
  }
  return achados.sort((a, b) => a.posicao - b.posicao);
}

const QUALIDADE = /\b(original|paralela|incell|oled|amoled|premium|primeira linha|nacional|importada|compativel|similar|simples|com aro|sem aro)\b(?:\s+(?:sai|fica|custa|por|a|e|em|de|r\$))*[\s:|]*$/;
const DOIS_PRECOS = "Foi dito mais de um valor. Confira o preço de cada serviço.";

/** Preço colado no serviço certo: vale o mais perto, e vírgula ou "e" no meio afastam. */
function servicoDoValor(frase: string, v: ValorDito, mencoes: { nome: string; inicio: number; fim: number }[]): string | undefined {
  const distancia = (m: { inicio: number; fim: number }) => {
    const meio = m.fim <= v.posicao ? frase.slice(m.fim, v.posicao) : frase.slice(v.posicao, m.inicio).replace(/^(?:r\$\s*)?\d+(?:\.\d{3})*(?:,\d{1,2})?(?:\s*reais)?/, "");
    return meio.length + (/[,;.]|\be\b/.test(meio) ? 20 : 0);
  };
  return [...mencoes].sort((a, b) => distancia(a) - distancia(b))[0]?.nome;
}

/** Um preço por serviço quando fica claro qual é de qual; um preço só para vários serviços vira uma linha única. */
function juntarPrecos(original: string, servicos: ServicoAchado[], valores: ValorDito[], avisos: string[]): ServicoLido[] {
  const frase = plano(original);
  const unico = servicos.length === 1 ? servicos[0]! : null;
  if (!servicos.length) return valores.length ? [{ nome: "", centavos: valores[0]!.centavos }] : [];
  if (!valores.length) return servicos.map((s) => ({ nome: s.nome, centavos: null }));
  if (unico && valores.length > 1) {
    const opcoes = valores.map((v) => ({ v, q: QUALIDADE.exec(frase.slice(0, v.posicao)) })).filter((o) => o.q);
    if (opcoes.length === valores.length && opcoes.length <= 4 && new Set(opcoes.map((o) => o.q![1])).size === opcoes.length) {
      const rotulo = (q: RegExpExecArray) => original.slice(q.index, q.index + q[1]!.length).replace(/^./, (l) => l.toLocaleUpperCase("pt-BR"));
      return [{ nome: unico.nome, centavos: null, opcoes: opcoes.map((o) => ({ rotulo: rotulo(o.q!), centavos: o.v.centavos })) }];
    }
    avisos.push(DOIS_PRECOS);
    return [{ nome: unico.nome, centavos: valores[0]!.centavos }];
  }
  if (unico) return [{ nome: unico.nome, centavos: valores[0]!.centavos }];
  if (valores.length === 1) {
    const nome = servicos.map((s, i) => (i === 0 ? s.nome : s.nome[0]!.toLowerCase() + s.nome.slice(1))).join(" e ");
    return [{ nome, centavos: valores[0]!.centavos }];
  }
  const mencoes = servicos.flatMap(({ nome }) => {
    const re = new RegExp(SERVICOS.find(([n]) => n === nome)![1].source, "g");
    return [...frase.matchAll(re)].map((m) => ({ nome, inicio: m.index, fim: m.index + m[0].length }));
  });
  const porServico = new Map(valores.map((v) => [servicoDoValor(frase, v, mencoes), v.centavos]));
  const claro = valores.length === servicos.length && porServico.size === servicos.length;
  if (!claro) avisos.push(DOIS_PRECOS);
  return servicos.map((s) => ({ nome: s.nome, centavos: claro ? porServico.get(s.nome) ?? null : null }));
}

function lerDefeito(original: string): string {
  const r = new Restante(original);
  const ditos = DEFEITOS.map((re) => re.exec(r.plano)).filter((m) => m !== null).sort((a, b) => a.index - b.index).map((m) => r.dito(m));
  const texto = [...new Set(ditos)].join(", ").toLowerCase();
  return texto ? texto[0]!.toUpperCase() + texto.slice(1) : "";
}

// ── Nome do cliente ─────────────────────────────────────────────────────────
const NAO_E_NOME = new RegExp(
  "^(?:" +
    [
      "troc\\w*", "arrum\\w*", "consert\\w*", "coloc\\w*", "instal\\w*", "repar\\w*", "sold(?:a|ar|ando)", "faz(?:er|endo|em)?", "fac(?:a|o)", "fez", "cri(?:a|ar|e)", "mont(?:a|ar|e)", "abr(?:a|e|ir|indo)", "anot\\w*", "registr\\w*", "quer\\w*",
      "precis\\w*", "pass(?:a|ar|ou|ando)", "cobr\\w*", "orc\\w*", "fic\\w*", "deix\\w*", "trouxe", "traz\\w*", "veio", "vem", "vai", "ped(?:iu|e|ir|indo)", "mand(?:a|ou|ar)", "lig(?:a|ou|ar)", "cheg\\w*", "quebr\\w*", "trinc\\w*",
      "rach(?:ou|ad\\w+)", "pag(?:a|ou|ar|amento)", "entreg\\w*", "busc\\w*", "ser[ai]", "esta(?:o|va|ndo)?", "ta", "tem", "ter", "e", "eh", "foi", "sao", "deu", "da", "de", "do", "das", "dos", "dele", "dela", "del[ea]s", "o", "a", "os", "as", "um", "uma", "uns",
      "para", "pra", "pro", "por", "com", "sem", "que", "se", "mas", "ou", "ao", "no", "na", "nos", "nas", "em", "ate", "ja", "nao", "sim", "ok", "so", "la", "ai", "aqui", "ali", "muito", "mais", "menos", "tudo", "bem", "bom", "boa",
      "ele", "ela", "eu", "voce", "me", "meu", "minha", "seu", "sua", "nosso", "nossa", "esse", "essa", "este", "esta", "isso",
      "ordem", "servicos?", "atendimento", "cadastr\\w*", "clientes?", "nome", "telefone", "fone", "whats\\w*", "zap", "numero", "contato", "celular\\w*", "aparelho\\w*", "smartphone", "modelo", "marca", "loja", "balcao",
      "valor", "preco", "total", "custa", "sai", "reais", "real", "mil", "pix", "dinheiro", "cartao", "debito", "credito", "vista", "parcel\\w*", "sinal", "entrada", "desconto", "garantia", "prazo", "previsao", "pront[oa]s?", "hora", "horas", "dias?", "meses", "mes", "ano",
      "hoje", "amanha", "ontem", "agora", "depois", "semana", "manha", "tarde", "noite", "domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado", "feira",
      "original", "premium", "incell", "oled", "primeira", "linha", "paralel\\w*", "nacional", "nov[oa]s?", "usad[oa]s?", "peca", "pecas", "defeito", "problema", "senha", "chip", "capa", "capinha", "carregador", "fone",
      "pret[oa]", "branc[oa]", "azul", "verde", "rosa", "roxo", "cinza", "prata", "dourad[oa]", "vermelh[oa]", "amarel[oa]", "lilas", "gb", "giga",
      "pro", "max", "plus", "ultra", "lite", "iphone", "samsung", "galaxy", "motorola", "moto", "xiaomi", "redmi", "poco", "realme", "apple",
    ].join("|") +
    ")$",
);
const LIGACAO = /^(?:da|de|do|das|dos|e)$/;
/** Estas cores também são sobrenome: só barram quando são a primeira palavra. */
const SOBRENOME_COR = /^(?:pret[oa]|branc[oa]|rosa|prata)$/;
const TRATAMENTO = /^(?:seu|sr|sra|senhor|senhora|dona|dr|dra|doutor|doutora)$/;

const maiuscula = (p: string) => p.toLocaleUpperCase("pt-BR") !== p.toLocaleLowerCase("pt-BR") && p[0] === p[0]!.toLocaleUpperCase("pt-BR");
const comoNome = (palavras: string[]) =>
  palavras.map((p) => (LIGACAO.test(plano(p)) ? p.toLowerCase() : maiuscula(p) && p !== p.toUpperCase() ? p : p[0]!.toLocaleUpperCase("pt-BR") + p.slice(1).toLowerCase())).join(" ");

function lerNome(r: Restante): string {
  let melhor = { nome: "", pontos: 0 };
  const frase = r.plano.replace(/\b(?:cliente|nome)\s*:/g, (m) => m.replace(":", " "));
  for (const trecho of frase.matchAll(/[a-z'.]+(?:[ \t]+[a-z'.]+)*/g)) {
    const palavras = [...trecho[0].matchAll(/[a-z']+/g)].map((m) => {
      const inicio = trecho.index + m.index;
      return { p: m[0], dita: r.original.slice(inicio, inicio + m[0].length) };
    });
    for (let i = 0; i < palavras.length; i += 1) {
      const { p, dita } = palavras[i]!;
      const grande = maiuscula(dita);
      // "a dona Rosa" é gente; "iPhone rosa" é cor.
      const gente = p === "rosa" && grande && /^(?:dona|cliente|para|pra|da|a)$/.test(palavras[i - 1]?.p ?? "");
      if (p.length < 2 || (NAO_E_NOME.test(p) && !gente) || TRATAMENTO.test(p)) continue;
      const nome = [dita];
      const comeco = i;
      for (let j = i + 1; j < palavras.length && nome.length < 6; j += 1) {
        const q = palavras[j]!;
        const seguinte = palavras[j + 1];
        const serve = (x: { p: string; dita: string } | undefined) =>
          !!x && x.p.length > 1 && (!NAO_E_NOME.test(x.p) || (SOBRENOME_COR.test(x.p) && maiuscula(x.dita))) && (grande ? maiuscula(x.dita) : nome.length < 3);
        if (LIGACAO.test(q.p) && q.p !== "e" && grande && serve(seguinte)) {
          nome.push(q.dita, seguinte!.dita);
          j += 1;
        } else if (serve(q)) nome.push(q.dita);
        else break;
        i = j;
      }
      const antes = palavras.slice(0, comeco).map((x) => x.p);
      const ultima = antes.at(-1) ?? "";
      const pontos =
        (/^(?:cliente|nome|chama(?:do|da)?)$/.test(ultima) || (ultima === "e" && /^(?:nome|cliente)$/.test(antes.at(-2) ?? "")) ? 100 : 0) +
        (TRATAMENTO.test(ultima) ? 70 : 0) +
        (/^(?:para|pra|pro|ao|do|da|de|o|a)$/.test(ultima) ? 40 : 0) +
        (comeco === 0 ? 30 : 0) +
        (grande ? 25 : 0) +
        Math.min(nome.length, 3);
      if (pontos > melhor.pontos) melhor = { nome: comoNome(nome), pontos };
    }
  }
  // Uma palavra perdida no meio da frase não é nome: melhor deixar vazio e a pessoa preencher.
  return melhor.pontos >= 26 ? melhor.nome.slice(0, 80) : "";
}

// ── Leitura ─────────────────────────────────────────────────────────────────
const E_ORCAMENTO = /\borcamento|\borcar\b|\bquanto\s+(?:fica|custa|sai)\b|\bsaber\s+(?:o\s+)?(?:preco|valor)\b/;
const E_OS = /\bordem\s+de\s+servico\b|\babr\w+\s+(?:uma?\s+)?(?:os|o\.s)\b|\b(?:uma?|nova)\s+o\.?s\b|\b(?:deixou|ficou)\s+(?:o\s+\w+\s+)?(?:aqui|na\s+loja)\b|^\s*o\.?s\b/;

export function lerFrase(texto: string, opcoes: { hoje: string; nomes: NomesDeAparelho }): FraseLida {
  const original = numerosEmDigitos(texto.normalize("NFC").slice(0, FRASE_MAX));
  const r = new Restante(original);
  const tipo = E_ORCAMENTO.test(r.plano) ? "orcamento" : E_OS.test(r.plano) ? "os" : null;
  r.tirar(E_OS);
  r.tirar(/\b(?:faz\w*|cri\w+|abr\w+|anot\w+|mont\w+)?\s*(?:um|o)?\s*\borcamento\b/);

  const noCatalogo = acharAparelho(r.plano, opcoes.nomes) ?? aparelhoForaDoCatalogo(r.plano, original);
  if (noCatalogo) r.apagar(noCatalogo.inicio, noCatalogo.fim);

  const telefone = lerTelefone(r);
  const garantiaDias = lerGarantia(r);
  const prazo = lerPrazo(r, opcoes.hoje);
  const avisos: string[] = [];
  const valores = lerValores(r, avisos);
  const servicos = juntarPrecos(original, lerServicos(r), valores, avisos);
  return {
    tipo,
    nome: lerNome(r),
    telefone,
    aparelho: noCatalogo?.aparelho ?? null,
    outrosAparelhos: noCatalogo?.outros ?? [],
    servicos,
    defeito: lerDefeito(original),
    prazoTexto: prazo?.texto ?? "",
    previsao: prazo ? { dia: prazo.dia, hora: prazo.hora } : null,
    garantiaDias,
    avisos,
  };
}

/** Prazo escrito à mão na conferência: "sexta às 15h" vira data; o que não for data fica como foi escrito. */
export function prazoEscrito(texto: string, hoje: string): { prazoTexto: string; previsaoDia: string; previsaoHora: string } {
  const escrito = texto.trim();
  const p = escrito ? lerPrazo(new Restante(numerosEmDigitos(/^(?:em|dia|na|no|pra|para|até|ate)\b/i.test(escrito) ? escrito : `para ${escrito}`)), hoje) : null;
  return p ? { prazoTexto: p.texto, previsaoDia: p.dia, previsaoHora: p.hora } : { prazoTexto: escrito, previsaoDia: "", previsaoHora: "" };
}
