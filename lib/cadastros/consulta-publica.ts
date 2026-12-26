/**
 * Endereço pelo CEP (ViaCEP) e empresa pelo CNPJ (BrasilAPI) para as fichas do Cadastros HUB.
 *
 * Só o número consultado sai do sistema: nem loja, nem usuário, nem o que já foi digitado.
 * O resultado é sugestão para conferência humana; nada aqui grava e nada serve de fonte
 * fiscal (`lib/fiscal/certificate/lookup-provider.ts` continua sem fonte aprovada).
 */
import { padronizarNomeCadastro } from "@/lib/cadastros/nome-cadastro"
import { isValidCnpj } from "@/lib/fiscal/fiscal-validators"

export type EnderecoPorCep = { cep: string; rua: string; bairro: string; cidade: string; uf: string }
export type EmpresaPorCnpj = {
  cnpj: string
  nomeFantasia: string
  razaoSocial: string
  endereco: string
  telefone: string
  email: string
  /** Situação cadastral como a Receita informa ("Ativa", "Baixada", "Inapta"…). */
  situacao: string
}
export type FalhaConsulta = { ok: false; motivo: "invalido" | "nao_encontrado" | "indisponivel"; message: string }
export type ConsultaCep = { ok: true; endereco: EnderecoPorCep } | FalhaConsulta
export type ConsultaCnpj = { ok: true; empresa: EmpresaPorCnpj } | FalhaConsulta

export const TEMPO_LIMITE_CONSULTA_MS = 8_000

const digitos = (valor: unknown) => String(valor ?? "").replace(/\D/g, "")
const texto = (valor: unknown, limite = 160) => (typeof valor === "string" ? valor : "").replace(/\s+/g, " ").trim().slice(0, limite)

/** "01310100" → "01310-100", inclusive enquanto a pessoa digita. */
export function mascararCep(valor: unknown): string {
  const d = digitos(valor).slice(0, 8)
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d
}

/** "11222333000181" → "11.222.333/0001-81", inclusive enquanto a pessoa digita. */
export function mascararCnpj(valor: unknown): string {
  const d = digitos(valor).slice(0, 14)
  return d
    .replace(/^(\d{2})(\d)/, "$1.$2")
    .replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1/$2")
    .replace(/(\/\d{4})(\d)/, "$1-$2")
}

export const cepCompleto = (valor: unknown) => digitos(valor).length === 8

const falha = (motivo: FalhaConsulta["motivo"], message: string): FalhaConsulta => ({ ok: false, motivo, message })

/** `null` = o serviço respondeu que não existe. Qualquer outro problema vira exceção. */
async function buscarJson(url: string, buscar: typeof fetch): Promise<Record<string, unknown> | null> {
  const resposta = await buscar(url, {
    headers: { Accept: "application/json", "User-Agent": "consulta-cadastro/1.0" },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(TEMPO_LIMITE_CONSULTA_MS),
  })
  if (resposta.status === 404 || resposta.status === 400) return null
  if (!resposta.ok) throw new Error("CONSULTA_INDISPONIVEL")
  const corpo: unknown = await resposta.json()
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) throw new Error("CONSULTA_INDISPONIVEL")
  return corpo as Record<string, unknown>
}

export async function consultarCep(valor: unknown, buscar: typeof fetch = fetch): Promise<ConsultaCep> {
  const cep = digitos(valor)
  if (cep.length !== 8) return falha("invalido", "O CEP tem 8 números. Confira e busque de novo.")
  try {
    const r = await buscarJson(`https://viacep.com.br/ws/${cep}/json/`, buscar)
    if (!r || r.erro) return falha("nao_encontrado", "Esse CEP não existe. Confira os números ou preencha o endereço à mão.")
    const uf = texto(r.uf, 2).toUpperCase()
    return {
      ok: true,
      endereco: { cep: mascararCep(cep), rua: texto(r.logradouro), bairro: texto(r.bairro, 120), cidade: texto(r.localidade, 120), uf: /^[A-Z]{2}$/.test(uf) ? uf : "" },
    }
  } catch {
    return falha("indisponivel", "A busca de CEP não respondeu. Preencha o endereço à mão ou tente de novo.")
  }
}

/** A Receita devolve tudo em maiúsculas; só o texto todo em maiúsculas é ajustado. */
const nomeLegivel = (valor: unknown, limite?: number) => padronizarNomeCadastro(texto(valor, limite), "pessoa")

export async function consultarCnpj(valor: unknown, buscar: typeof fetch = fetch): Promise<ConsultaCnpj> {
  const cnpj = digitos(valor)
  if (!isValidCnpj(cnpj)) return falha("invalido", "Esse CNPJ não é válido. Confira os 14 números.")
  try {
    const r = await buscarJson(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, buscar)
    if (!r) return falha("nao_encontrado", "Não achei empresa com esse CNPJ. Preencha os dados à mão.")
    const razaoSocial = nomeLegivel(r.razao_social)
    if (!razaoSocial) throw new Error("CONSULTA_INDISPONIVEL")
    const rua = nomeLegivel([texto(r.descricao_tipo_de_logradouro, 40), texto(r.logradouro)].filter(Boolean).join(" "))
    const fone = digitos(r.ddd_telefone_1)
    return {
      ok: true,
      empresa: {
        cnpj: mascararCnpj(cnpj),
        nomeFantasia: nomeLegivel(r.nome_fantasia),
        razaoSocial,
        endereco: [rua, texto(r.numero, 20), nomeLegivel(r.complemento, 80), nomeLegivel(r.bairro, 80), nomeLegivel(r.municipio, 80), texto(r.uf, 2).toUpperCase()].filter(Boolean).join(", "),
        telefone: fone.length === 10 || fone.length === 11 ? fone : "",
        email: texto(r.email, 254).toLowerCase(),
        situacao: nomeLegivel(r.descricao_situacao_cadastral, 40),
      },
    }
  } catch {
    return falha("indisponivel", "A busca de empresa não respondeu. Preencha os dados à mão ou tente de novo.")
  }
}
