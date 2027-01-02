import "server-only";

// Novo atendimento falado: a gravação vira texto. É a única parte paga, e só roda quando a pessoa grava.

import { semCreditoNoProvedor } from "@/lib/gestor-money-assistente/multimodal/contratos";
import { MODELO_VOZ } from "@/lib/gestor-money-assistente/modelos-ia";
import { FRASE_MAX } from "./frase";

const ENDERECO = "https://api.openai.com/v1/audio/transcriptions";
const ESPERA_MS = 45_000;
/** Ajuda a transcrição a escrever certo os nomes de aparelho e de serviço. */
const ASSUNTO =
  "Atendente de assistência técnica de celulares no Brasil: cliente, telefone, orçamento, ordem de serviço, iPhone 11, Galaxy A54, Moto G54, Redmi Note 12, Poco X6, " +
  "troca de tela, bateria, conector de carga, câmera, alto-falante, incell, original, garantia de 90 dias, fica pronto amanhã, 350 reais.";

const DIGITE = "Você pode digitar, ou usar o microfone do teclado do celular.";
export type Transcricao = { ok: true; texto: string } | { ok: false; status: number; mensagem: string };

/** Formatos que o gravador do navegador entrega. */
export function extensaoDaGravacao(tipo: string | null): { mime: string; ext: string } | null {
  const mime = (tipo ?? "").split(";")[0]!.trim().toLowerCase();
  if (mime === "audio/webm") return { mime, ext: "webm" };
  if (mime === "audio/mp4" || mime === "audio/x-m4a") return { mime, ext: "m4a" };
  if (mime === "audio/ogg") return { mime, ext: "ogg" };
  return null;
}

export async function transcreverAtendimento(
  bytes: Uint8Array<ArrayBuffer>,
  formato: { mime: string; ext: string },
  fetchFn: typeof fetch = fetch,
): Promise<Transcricao> {
  const chave = process.env.OPENAI_API_KEY?.trim();
  if (!chave) return { ok: false, status: 503, mensagem: `O áudio não está ligado neste servidor. ${DIGITE}` };
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: formato.mime }), `atendimento.${formato.ext}`);
  form.append("model", MODELO_VOZ);
  form.append("languages[]", "pt");
  form.append("response_format", "json");
  form.append("prompt", ASSUNTO);
  try {
    const res = await fetchFn(ENDERECO, { method: "POST", redirect: "error", headers: { Authorization: `Bearer ${chave}` }, body: form, signal: AbortSignal.timeout(ESPERA_MS) });
    if (await semCreditoNoProvedor(res)) return { ok: false, status: 503, mensagem: `O crédito da IA acabou. ${DIGITE}` };
    if (!res.ok) {
      console.error("[atendimento-falado] transcrição recusada", res.status);
      return { ok: false, status: 502, mensagem: `Não consegui ouvir agora. Grave de novo. ${DIGITE}` };
    }
    const texto = String(((await res.json()) as { text?: unknown }).text ?? "").replace(/\s+/g, " ").trim().slice(0, FRASE_MAX);
    return texto ? { ok: true, texto } : { ok: false, status: 422, mensagem: "Não entendi o áudio. Grave de novo, mais perto do microfone." };
  } catch (e) {
    console.error("[atendimento-falado] transcrição falhou", e instanceof Error ? e.name : "erro");
    return { ok: false, status: 504, mensagem: `A transcrição demorou demais. Grave de novo. ${DIGITE}` };
  }
}
