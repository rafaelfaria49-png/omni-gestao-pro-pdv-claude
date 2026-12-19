/**
 * Modelos de email da plataforma.
 * - SAAS-001A: `saas.teste_infra` (técnico).
 * - SAAS-001B: verificação de cadastro, conta já existente, boas-vindas, redefinição de senha e
 *   aviso de senha alterada. A régua (D1/D3/D5…) é do SAAS-005.
 *
 * Links com token: a outbox guarda só `linkCifrado` (token cifrado, ver lib/saas/tokens.ts). O
 * link é montado AQUI, no envio, com o token no fragmento (`#t=`). Se o segredo ou a URL base
 * faltarem, o modelo devolve null → a outbox registra falha permanente; nada sai sem link válido.
 * Textos em rascunho operacional; textos comerciais/jurídicos finais dependem do proprietário.
 */

import { decifrarToken, montarLinkComToken, segredoAplicacao, urlBaseAplicacao } from "@/lib/saas/tokens"

export type EmailRenderizado = { assunto: string; texto: string }

type Env = Record<string, string | undefined>
type Dados = Record<string, unknown>

const texto = (v: unknown, max = 160): string => (typeof v === "string" ? v.replace(/[\r\n]+/g, " ").trim().slice(0, max) : "")

function linkDe(dados: Dados, caminho: string, env: Env): string | null {
  const segredo = segredoAplicacao(env)
  const base = urlBaseAplicacao(env)
  if (!segredo || !base) return null
  const token = decifrarToken(dados.linkCifrado, segredo)
  return token ? montarLinkComToken(base, caminho, token) : null
}

function urlDe(caminho: string, env: Env): string | null {
  const base = urlBaseAplicacao(env)
  return base ? `${base}${caminho}` : null
}

const MODELOS: Record<string, (dados: Dados, env: Env) => EmailRenderizado | null> = {
  "saas.teste_infra": (dados) => ({
    assunto: "OmniGestão Pro — teste da infraestrutura de email",
    texto: `Mensagem técnica de verificação da infraestrutura de email da plataforma.${typeof dados.referencia === "string" ? `\nReferência: ${dados.referencia.slice(0, 64)}` : ""}`,
  }),

  "saas.cadastro.verificacao": (dados, env) => {
    const link = linkDe(dados, "/cadastro/verificar", env)
    if (!link) return null
    const nome = texto(dados.nome, 80)
    const loja = texto(dados.nomeLoja, 120)
    return {
      assunto: "Confirme seu cadastro no OmniGestão Pro",
      texto: [
        `Olá${nome ? `, ${nome}` : ""}.`,
        "",
        `Recebemos um pedido para criar a conta da loja "${loja}" no OmniGestão Pro — Vendas e Estoque.`,
        "Para confirmar o seu email e criar a conta, abra o link abaixo (vale por 24 horas e só pode ser usado uma vez):",
        "",
        link,
        "",
        "Ao confirmar, sua loja é criada com 7 dias de teste gratuito. Nenhuma cobrança é feita automaticamente.",
        "Se não foi você, ignore este email: nenhuma conta será criada.",
      ].join("\n"),
    }
  },

  "saas.cadastro.conta_existente": (_dados, env) => {
    const login = urlDe("/login", env)
    const recuperar = urlDe("/recuperar-senha", env)
    if (!login || !recuperar) return null
    return {
      assunto: "Você já tem uma conta no OmniGestão Pro",
      texto: [
        "Recebemos um pedido de cadastro com este email, mas ele já está ligado a uma conta.",
        "",
        `Para entrar: ${login}`,
        `Esqueceu a senha? ${recuperar}`,
        "",
        "Se não foi você, ignore este email. Nada foi alterado na sua conta.",
      ].join("\n"),
    }
  },

  "saas.cadastro.boas_vindas": (dados, env) => {
    const login = urlDe("/login", env)
    if (!login) return null
    const comTeste = dados.comTeste === true
    return {
      assunto: "Sua conta no OmniGestão Pro está pronta",
      texto: [
        `A loja "${texto(dados.nomeLoja, 120)}" foi criada.`,
        comTeste
          ? "Seu teste gratuito de 7 dias começou agora. Nenhuma cobrança é feita automaticamente."
          : "O período de teste gratuito já foi usado por este contato; a conta foi criada sem um novo teste. Fale com a equipe para contratar.",
        "",
        `Entre com o seu email e a senha que você criou: ${login}`,
      ].join("\n"),
    }
  },

  "saas.cadastro.nao_concluido": (_dados, env) => {
    const login = urlDe("/login", env)
    const recuperar = urlDe("/recuperar-senha", env)
    if (!login || !recuperar) return null
    return {
      assunto: "Não foi possível concluir seu cadastro no OmniGestão Pro",
      texto: [
        "Este email passou a ter uma conta antes da confirmação do cadastro, então nenhuma loja nova foi criada.",
        `Para entrar: ${login}`,
        `Esqueceu a senha? ${recuperar}`,
      ].join("\n"),
    }
  },

  "saas.senha.redefinir": (dados, env) => {
    const link = linkDe(dados, "/redefinir-senha", env)
    if (!link) return null
    return {
      assunto: "Criar uma nova senha no OmniGestão Pro",
      texto: [
        "Recebemos um pedido para criar uma nova senha para a sua conta.",
        "Abra o link abaixo (vale por 1 hora e só pode ser usado uma vez):",
        "",
        link,
        "",
        "Ao trocar a senha, todos os acessos abertos em outros aparelhos são encerrados.",
        "Se não foi você, ignore este email: a senha atual continua valendo.",
      ].join("\n"),
    }
  },

  "saas.senha.alterada": (_dados, env) => {
    const recuperar = urlDe("/recuperar-senha", env)
    if (!recuperar) return null
    return {
      assunto: "Sua senha do OmniGestão Pro foi alterada",
      texto: [
        "A senha da sua conta acabou de ser alterada e os acessos abertos foram encerrados.",
        `Se não foi você, crie uma nova senha agora: ${recuperar} — e fale com a equipe.`,
      ].join("\n"),
    }
  },
}

export function modeloExiste(modelo: string): boolean {
  return Object.prototype.hasOwnProperty.call(MODELOS, modelo)
}

export function renderizarModelo(modelo: string, dados: unknown, env: Env = process.env): EmailRenderizado | null {
  if (!modeloExiste(modelo)) return null
  const d = dados && typeof dados === "object" && !Array.isArray(dados) ? (dados as Dados) : {}
  return MODELOS[modelo](d, env)
}
