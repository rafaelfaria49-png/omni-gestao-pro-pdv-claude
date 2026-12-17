/**
 * Modelos de email da plataforma (PT-BR, versão texto + HTML responsivo) — SAAS-001A / 001B / 005.
 *
 * Garantias de segurança e conformidade (§4, §6, §7):
 * - Todo dado fornecido pelo usuário passa por `escaparHtml` no HTML e `textoSeguro` no texto/assunto
 *   (sem injeção HTML, sem CRLF em cabeçalhos).
 * - Links são montados EXCLUSIVAMENTE a partir da origem oficial (`urlBaseAplicacao(env)`).
 * - Tokens de verificação/redefinição vêm cifrados em `dados.linkCifrado` e são colocados no fragmento `#t=`.
 * - Nenhum modelo inclui CPF, senha, token em claro fora do link de verificação/reset, dados de cartão
 *   ou payloads brutos de cobrança.
 * - Comunicações OPCIONAIS (dicas, retenção) incluem link seguro de descadastro sem login (`#descadastrar=`).
 *   Comunicações ESSENCIAIS (conta, segurança, cobrança/contrato) explicam a natureza transacional.
 * - Todos os textos comerciais permanecem sujeitos à aprovação expressa do Founder antes de qualquer envio real.
 */

import { decifrarToken, montarLinkComToken, segredoAplicacao, urlBaseAplicacao } from "@/lib/saas/tokens"
import {
  categoriaOpcionalDoModelo,
  resolverIdentidadeEmailPlataforma,
} from "@/lib/saas/comunicacao/politica"
import {
  gerarTokenDescadastro,
  montarLinkDescadastroSeguro,
} from "@/lib/saas/comunicacao/descadastro"

export type EmailRenderizado = {
  assunto: string
  texto: string
  html?: string
  replyTo?: string
  headers?: Record<string, string>
}

type Env = Record<string, string | undefined>
type Dados = Record<string, unknown>

const textoSeguro = (v: unknown, max = 160): string =>
  typeof v === "string" ? v.replace(/[\r\n\u0000]+/g, " ").trim().slice(0, max) : ""

export function escaparHtml(valor: string): string {
  return valor
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function formatarMoedaCentavos(valorCentavos: unknown): string | null {
  if (typeof valorCentavos !== "number" || !Number.isFinite(valorCentavos) || valorCentavos < 0) return null
  const reais = (Math.round(valorCentavos) / 100).toFixed(2).replace(".", ",")
  return `R$ ${reais}`
}

function formatarDataBr(iso: unknown): string | null {
  if (typeof iso !== "string" || !iso.trim()) return null
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return null
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" })
}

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

function linkDescadastroOpcional(modelo: string, dados: Dados, env: Env): { url: string; apiOneClick: string } | null {
  const categoria = categoriaOpcionalDoModelo(modelo)
  if (!categoria) return null
  const orgId = textoSeguro(dados.organizationId, 80)
  const base = urlBaseAplicacao(env)
  const segredo = (env.SAAS_COMUNICACAO_DESCADASTRO_SECRET || env.AUTH_SECRET || env.NEXTAUTH_SECRET || "").trim()
  if (!orgId || !base || segredo.length < 16) return null
  const token = gerarTokenDescadastro({ organizationId: orgId, categoria }, segredo)
  return {
    url: montarLinkDescadastroSeguro(base, token),
    apiOneClick: `${base}/api/saas/comunicacao/descadastrar`,
  }
}

type OpcoesLayoutHtml = {
  titulo: string
  preheader: string
  paragrafos: string[]
  cta?: { rotulo: string; href: string }
  rodapeExtra?: string
  linkDescadastro?: string | null
  ehOpcional: boolean
}

function montarHtmlOmni(opts: OpcoesLayoutHtml): string {
  const paragrafosHtml = opts.paragrafos
    .map((p) => `<p style="margin:0 0 14px 0;color:#1e293b;font-size:15px;line-height:1.55;">${escaparHtml(p)}</p>`)
    .join("")
  const ctaHtml = opts.cta
    ? `<div style="margin:24px 0;">
        <a href="${escaparHtml(opts.cta.href)}" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:8px;">
          ${escaparHtml(opts.cta.rotulo)}
        </a>
      </div>`
    : ""
  const rodapeNota = opts.ehOpcional
    ? opts.linkDescadastro
      ? `Esta é uma comunicação opcional de acompanhamento do OmniGestão Pro. Você pode <a href="${escaparHtml(opts.linkDescadastro)}" style="color:#475569;text-decoration:underline;">cancelar o recebimento de mensagens opcionais</a> sem afetar avisos de segurança ou da sua assinatura.`
      : "Esta é uma comunicação opcional de acompanhamento do OmniGestão Pro. Você pode ajustar suas preferências em Configurações da loja."
    : "Esta é uma comunicação essencial relacionada à sua conta, segurança ou assinatura no OmniGestão Pro."

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escaparHtml(opts.titulo)}</title>
</head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <span style="display:none;max-height:0;overflow:hidden;opacity:0;">${escaparHtml(opts.preheader)}</span>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background:#0f172a;padding:18px 24px;">
              <span style="color:#ffffff;font-size:16px;font-weight:700;letter-spacing:-0.01em;">OmniGestão Pro</span>
              <span style="color:#94a3b8;font-size:12px;margin-left:8px;">Vendas e Estoque</span>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 24px 20px 24px;">
              <h1 style="margin:0 0 16px 0;color:#0f172a;font-size:20px;line-height:1.3;font-weight:700;">${escaparHtml(opts.titulo)}</h1>
              ${paragrafosHtml}
              ${ctaHtml}
              ${opts.rodapeExtra ? `<p style="margin:16px 0 0 0;color:#475569;font-size:13px;line-height:1.5;">${escaparHtml(opts.rodapeExtra)}</p>` : ""}
            </td>
          </tr>
          <tr>
            <td style="background:#f1f5f9;padding:16px 24px;border-top:1px solid #e2e8f0;">
              <p style="margin:0;color:#64748b;font-size:12px;line-height:1.5;">${rodapeNota}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

function finalizarRegua(
  modelo: string,
  dados: Dados,
  env: Env,
  conteudo: {
    assunto: string
    titulo: string
    preheader: string
    paragrafos: string[]
    cta?: { rotulo: string; href: string }
    rodapeExtra?: string
  },
): EmailRenderizado {
  const ehOpcional = categoriaOpcionalDoModelo(modelo) !== null
  const desc = ehOpcional ? linkDescadastroOpcional(modelo, dados, env) : null
  const identidade = resolverIdentidadeEmailPlataforma(env)

  const linhasTexto = [
    ...conteudo.paragrafos,
    ...(conteudo.cta ? ["", `${conteudo.cta.rotulo}: ${conteudo.cta.href}`] : []),
    ...(conteudo.rodapeExtra ? ["", conteudo.rodapeExtra] : []),
    "",
    ehOpcional
      ? desc
        ? `Para parar de receber mensagens opcionais deste tipo: ${desc.url}`
        : "Mensagem opcional do OmniGestão Pro. Você pode gerenciar preferências no painel da loja."
      : "Mensagem essencial sobre sua conta ou assinatura OmniGestão Pro.",
  ]

  const headers: Record<string, string> = {
    "X-Omni-Platform": identidade.identificacaoPlataforma,
    "X-Omni-Model": modelo,
  }
  if (desc) {
    headers["List-Unsubscribe"] = `<${desc.url}>`
  }

  return {
    assunto: textoSeguro(conteudo.assunto, 140),
    texto: linhasTexto.join("\n"),
    html: montarHtmlOmni({
      titulo: conteudo.titulo,
      preheader: conteudo.preheader,
      paragrafos: conteudo.paragrafos,
      cta: conteudo.cta,
      rodapeExtra: conteudo.rodapeExtra,
      linkDescadastro: desc?.url ?? null,
      ehOpcional,
    }),
    ...(identidade.replyTo ? { replyTo: identidade.replyTo } : {}),
    headers,
  }
}

const MODELOS: Record<string, (dados: Dados, env: Env) => EmailRenderizado | null> = {
  // ─── 001A / 001B (preservados com compatibilidade integral) ──────────────────────────────────
  "saas.teste_infra": (dados) => ({
    assunto: "OmniGestão Pro — teste da infraestrutura de email",
    texto: `Mensagem técnica de verificação da infraestrutura de email da plataforma.${typeof dados.referencia === "string" ? `\nReferência: ${dados.referencia.slice(0, 64)}` : ""}`,
  }),

  "saas.cadastro.verificacao": (dados, env) => {
    const link = linkDe(dados, "/cadastro/verificar", env)
    if (!link) return null
    const nome = textoSeguro(dados.nome, 80)
    const loja = textoSeguro(dados.nomeLoja, 120)
    const paragrafos = [
      `Olá${nome ? `, ${nome}` : ""}.`,
      `Recebemos um pedido para criar a conta da loja "${loja}" no OmniGestão Pro — Vendas e Estoque.`,
      "Para confirmar o seu email e criar a conta, abra o link abaixo (vale por 24 horas e só pode ser usado uma vez):",
      "Ao confirmar, sua loja é criada com 7 dias de teste gratuito. Nenhuma cobrança é feita automaticamente.",
      "Se não foi você, ignore este email: nenhuma conta será criada.",
    ]
    return {
      assunto: "Confirme seu cadastro no OmniGestão Pro",
      texto: [
        paragrafos[0],
        "",
        paragrafos[1],
        paragrafos[2],
        "",
        link,
        "",
        paragrafos[3],
        paragrafos[4],
      ].join("\n"),
      html: montarHtmlOmni({
        titulo: "Confirme seu cadastro",
        preheader: "Ative sua loja com 7 dias de teste gratuito no OmniGestão Pro.",
        paragrafos: [paragrafos[0], paragrafos[1], paragrafos[2]],
        cta: { rotulo: "Confirmar meu email", href: link },
        rodapeExtra: `${paragrafos[3]} ${paragrafos[4]}`,
        ehOpcional: false,
      }),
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
    const loja = textoSeguro(dados.nomeLoja, 120)
    return {
      assunto: "Sua conta no OmniGestão Pro está pronta",
      texto: [
        `A loja "${loja}" foi criada.`,
        comTeste
          ? "Seu teste gratuito de 7 dias começou agora. Nenhuma cobrança é feita automaticamente."
          : "O período de teste gratuito já foi usado por este contato; a conta foi criada sem um novo teste. Fale com a equipe para contratar.",
        "",
        `Entre com o seu email e a senha que você criou: ${login}`,
      ].join("\n"),
      html: montarHtmlOmni({
        titulo: "Sua conta está pronta",
        preheader: `A loja ${loja} já está preparada no OmniGestão Pro.`,
        paragrafos: [
          `A loja "${loja}" foi criada com sucesso.`,
          comTeste
            ? "Seu teste gratuito de 7 dias começou agora. Nenhum cartão foi solicitado e nenhuma cobrança é feita automaticamente."
            : "O período de teste gratuito já foi utilizado por este contato; a conta foi criada sem novo período gratuito. Você pode contratar sua assinatura diretamente pelo painel ou com a equipe.",
        ],
        cta: { rotulo: "Entrar no OmniGestão Pro", href: login },
        ehOpcional: false,
      }),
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
      html: montarHtmlOmni({
        titulo: "Redefinição de senha",
        preheader: "Link de uso único válido por 1 hora para criar nova senha.",
        paragrafos: [
          "Recebemos um pedido para criar uma nova senha para a sua conta no OmniGestão Pro.",
          "Este link vale por 1 hora e só pode ser usado uma vez. Ao concluir a alteração, todas as sessões abertas em outros aparelhos serão encerradas.",
        ],
        cta: { rotulo: "Criar nova senha", href: link },
        rodapeExtra: "Se você não solicitou esta alteração, ignore este email: sua senha atual continua valendo.",
        ehOpcional: false,
      }),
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
      html: montarHtmlOmni({
        titulo: "Senha alterada com sucesso",
        preheader: "Aviso de segurança da sua conta OmniGestão Pro.",
        paragrafos: [
          "A senha da sua conta acabou de ser alterada e todos os acessos abertos em outros aparelhos foram encerrados.",
          "Se não foi você quem realizou esta alteração, redefina sua senha imediatamente e entre em contato com o suporte.",
        ],
        cta: { rotulo: "Recuperar acesso agora", href: recuperar },
        ehOpcional: false,
      }),
    }
  },

  // ─── SAAS-005: Cadastro e utilização (§4) ────────────────────────────────────────────────────
  "saas.regua.boas_vindas": (dados, env) => {
    const painel = urlDe("/dashboard", env)
    if (!painel) return null
    const empresa = textoSeguro(dados.empresa, 120) || "sua loja"
    const fimTeste = formatarDataBr(dados.trialEndsAt)
    return finalizarRegua("saas.regua.boas_vindas", dados, env, {
      assunto: `Bem-vindo ao OmniGestão Pro, ${empresa}`,
      titulo: `Bem-vindo ao OmniGestão Pro`,
      preheader: "Seu ambiente de Vendas e Estoque com 7 dias gratuitos está pronto.",
      paragrafos: [
        `Olá! O ambiente da organização "${empresa}" já está ativo no OmniGestão Pro — Vendas e Estoque.`,
        fimTeste
          ? `Você tem acesso completo ao teste gratuito de 7 dias até ${fimTeste}, sem cartão de crédito e sem cobrança automática.`
          : "Você tem 7 dias de teste gratuito, sem cartão de crédito e sem cobrança automática.",
        "Comece cadastrando seus produtos principais, abrindo o caixa e registrando suas primeiras vendas.",
      ],
      cta: { rotulo: "Acessar meu painel", href: painel },
      rodapeExtra: "Se precisar de apoio durante a avaliação, fale com nossa equipe pela página de Suporte.",
    })
  },

  "saas.regua.primeiros_passos": (dados, env) => {
    const painel = urlDe("/dashboard", env)
    if (!painel) return null
    const empresa = textoSeguro(dados.empresa, 120) || "sua loja"
    return finalizarRegua("saas.regua.primeiros_passos", dados, env, {
      assunto: "Primeiros passos no OmniGestão Pro — organize sua loja em minutos",
      titulo: "Primeiros passos no seu teste gratuito",
      preheader: "Checklist rápido para começar a vender e controlar seu estoque hoje.",
      paragrafos: [
        `Para aproveitar ao máximo o teste gratuito de "${empresa}", sugerimos 3 passos simples:`,
        "1. Cadastre seus produtos mais vendidos no Estoque com preço e quantidade inicial.",
        "2. Abra o Caixa do dia e faça uma venda de teste no PDV para validar seu fluxo.",
        "3. Confira os relatórios de vendas e o controle de usuários nas Configurações.",
      ],
      cta: { rotulo: "Abrir meu painel", href: painel },
    })
  },

  "saas.regua.dicas_dia_3": (dados, env) => {
    const painel = urlDe("/dashboard", env)
    if (!painel) return null
    const empresa = textoSeguro(dados.empresa, 120) || "sua loja"
    return finalizarRegua("saas.regua.dicas_dia_3", dados, env, {
      assunto: "Dicas práticas para o seu 3º dia no OmniGestão Pro",
      titulo: "Aproveite ainda mais o OmniGestão Pro",
      preheader: "Recursos que economizam tempo no fechamento do caixa e na reposição de estoque.",
      paragrafos: [
        `Você está no terceiro dia de avaliação de "${empresa}" no OmniGestão Pro.`,
        "Dica 1: Use o fechamento de caixa ao fim do expediente para conferir entradas em dinheiro, Pix e cartão com precisão.",
        "Dica 2: Acompanhe o relatório de produtos com estoque baixo para antecipar compras sem perder vendas.",
        "Dica 3: Convide sua equipe respeitando o limite de usuários do plano para manter cada operação identificada por operador.",
      ],
      cta: { rotulo: "Continuar no painel", href: painel },
    })
  },

  "saas.regua.teste_vencendo_48h": (dados, env) => {
    const assinatura = urlDe("/dashboard/assinatura", env)
    if (!assinatura) return null
    const empresa = textoSeguro(dados.empresa, 120) || "sua loja"
    const fimTeste = formatarDataBr(dados.trialEndsAt)
    const valor = formatarMoedaCentavos(dados.valorCentavos)
    return finalizarRegua("saas.regua.teste_vencendo_48h", dados, env, {
      assunto: "Seu teste gratuito no OmniGestão Pro termina em 48 horas",
      titulo: "Seu teste gratuito está chegando ao fim",
      preheader: "Contrate antes do vencimento sem perder nenhum dia restante do seu teste.",
      paragrafos: [
        `O período de avaliação gratuita de "${empresa}" encerra${fimTeste ? ` em ${fimTeste}` : " em menos de 48 horas"}.`,
        "Nenhum dado será apagado. Após o término do teste, a loja passa para o modo limitado: consultas, relatórios e fechamento de caixa aberto continuam disponíveis, mas novas vendas e novos caixas ficam pausados até a contratação.",
        valor
          ? `Se contratar agora (${valor}/mês por contrato vigente), os dias restantes do seu teste são preservados integralmente.`
          : "Se contratar agora, os dias restantes do seu teste são preservados integralmente e nenhuma cobrança ocorre antes do fim do período gratuito.",
      ],
      cta: { rotulo: "Ver opções de contratação", href: assinatura },
    })
  },

  "saas.regua.teste_vencido": (dados, env) => {
    const assinatura = urlDe("/dashboard/assinatura", env)
    if (!assinatura) return null
    const empresa = textoSeguro(dados.empresa, 120) || "sua loja"
    return finalizarRegua("saas.regua.teste_vencido", dados, env, {
      assunto: "Seu teste gratuito terminou — seus dados continuam seguros",
      titulo: "Período de teste encerrado",
      preheader: "Sua loja entrou em modo limitado; seus dados e histórico permanecem preservados.",
      paragrafos: [
        `O período de teste gratuito de "${empresa}" foi encerrado.`,
        "Seus cadastros, histórico de vendas e relatórios continuam preservados e disponíveis para consulta. Novas vendas e aberturas de caixa ficam pausadas até a ativação da assinatura.",
        "Quando quiser continuar usando todos os recursos do plano, basta concluir a contratação pelo painel.",
      ],
      cta: { rotulo: "Ativar minha assinatura", href: assinatura },
    })
  },

  "saas.regua.convite_pos_teste_3d": (dados, env) => {
    const assinatura = urlDe("/dashboard/assinatura", env)
    if (!assinatura) return null
    const empresa = textoSeguro(dados.empresa, 120) || "sua loja"
    const valor = formatarMoedaCentavos(dados.valorCentavos)
    return finalizarRegua("saas.regua.convite_pos_teste_3d", dados, env, {
      assunto: "Pronto para voltar a vender com o OmniGestão Pro?",
      titulo: "Seus dados continuam aguardando por você",
      preheader: "Reative a operação completa da sua loja em poucos minutos.",
      paragrafos: [
        `Faz alguns dias que o teste gratuito de "${empresa}" foi encerrado, e tudo o que você configurou continua preservado no sistema.`,
        valor
          ? `Você pode ativar a assinatura do plano Vendas e Estoque pelo valor contratado de ${valor}/mês e retomar vendas, caixa e estoque imediatamente após a confirmação do pagamento.`
          : "Você pode ativar a assinatura do plano Vendas e Estoque pelo painel e retomar vendas, caixa e estoque imediatamente após a confirmação do pagamento.",
        "Se tiver alguma dúvida comercial ou técnica antes de decidir, nossa equipe de suporte está à disposição.",
      ],
      cta: { rotulo: "Retomar meu acesso completo", href: assinatura },
    })
  },

  // ─── SAAS-005: Assinatura e pagamento (§4) ───────────────────────────────────────────────────
  "saas.regua.pagamento_confirmado": (dados, env) => {
    const assinatura = urlDe("/dashboard/assinatura", env)
    if (!assinatura) return null
    const empresa = textoSeguro(dados.empresa, 120) || "sua loja"
    const valor = formatarMoedaCentavos(dados.valorCentavos)
    const proximoFim = formatarDataBr(dados.currentPeriodEnd)
    return finalizarRegua("saas.regua.pagamento_confirmado", dados, env, {
      assunto: "Pagamento confirmado — assinatura ativa no OmniGestão Pro",
      titulo: "Pagamento confirmado",
      preheader: "Sua assinatura do OmniGestão Pro está ativa.",
      paragrafos: [
        `Confirmamos o recebimento do pagamento da assinatura de "${empresa}"${valor ? ` no valor de ${valor}` : ""}.`,
        proximoFim
          ? `Seu acesso completo permanece garantido até ${proximoFim}.`
          : "Seu acesso completo ao OmniGestão Pro está ativo.",
        "Você pode consultar o histórico de mensalidades e a situação da assinatura a qualquer momento pelo painel.",
      ],
      cta: { rotulo: "Ver minha assinatura", href: assinatura },
    })
  },

  "saas.regua.pagamento_pendente": (dados, env) => {
    const assinatura = urlDe("/dashboard/assinatura", env)
    if (!assinatura) return null
    const empresa = textoSeguro(dados.empresa, 120) || "sua loja"
    const valor = formatarMoedaCentavos(dados.valorCentavos)
    const vencimento = formatarDataBr(dados.vencimento)
    return finalizarRegua("saas.regua.pagamento_pendente", dados, env, {
      assunto: "Cobrança disponível — assinatura OmniGestão Pro",
      titulo: "Pagamento pendente",
      preheader: "Sua cobrança da mensalidade está disponível no painel da assinatura.",
      paragrafos: [
        `Existe uma cobrança pendente para a assinatura de "${empresa}"${valor ? ` no valor de ${valor}` : ""}${vencimento ? `, com vencimento em ${vencimento}` : ""}.`,
        "Acesse a página Minha Assinatura no painel para visualizar os dados de pagamento atualizados e manter sua loja operando sem interrupções.",
      ],
      cta: { rotulo: "Acessar minha assinatura", href: assinatura },
      rodapeExtra: "Se você já realizou o pagamento, aguarde alguns minutos pela confirmação automática do provedor.",
    })
  },

  "saas.regua.renovacao_proxima": (dados, env) => {
    const assinatura = urlDe("/dashboard/assinatura", env)
    if (!assinatura) return null
    const empresa = textoSeguro(dados.empresa, 120) || "sua loja"
    const valor = formatarMoedaCentavos(dados.valorCentavos)
    const vencimento = formatarDataBr(dados.vencimento ?? dados.currentPeriodEnd)
    return finalizarRegua("saas.regua.renovacao_proxima", dados, env, {
      assunto: "Lembrete: sua renovação do OmniGestão Pro está próxima",
      titulo: "Renovação próxima da assinatura",
      preheader: "Confira os detalhes da próxima mensalidade da sua organização.",
      paragrafos: [
        `A renovação da assinatura de "${empresa}" está prevista${vencimento ? ` para ${vencimento}` : " para os próximos dias"}${valor ? `, no valor de ${valor}` : ""}.`,
        "Você pode conferir a situação da cobrança, o histórico de faturas ou gerenciar a renovação diretamente no painel.",
      ],
      cta: { rotulo: "Consultar minha assinatura", href: assinatura },
    })
  },

  "saas.regua.mensalidade_vencida": (dados, env) => {
    const assinatura = urlDe("/dashboard/assinatura", env)
    if (!assinatura) return null
    const empresa = textoSeguro(dados.empresa, 120) || "sua loja"
    const valor = formatarMoedaCentavos(dados.valorCentavos)
    const carenciaAte = formatarDataBr(dados.graceEndsAt)
    return finalizarRegua("saas.regua.mensalidade_vencida", dados, env, {
      assunto: "Atenção: mensalidade vencida no OmniGestão Pro",
      titulo: "Mensalidade em atraso",
      preheader: "Regularize sua mensalidade para evitar pausa em novas vendas e caixas.",
      paragrafos: [
        `Ainda não identificamos o pagamento da mensalidade vencida de "${empresa}"${valor ? ` (${valor})` : ""}.`,
        carenciaAte
          ? `Sua conta está em período de carência até ${carenciaAte}. Regularize antes dessa data para manter a operação completa sem passar para o modo limitado.`
          : "Regularize o pagamento pelo painel para manter o acesso completo sem restrições.",
        "Seus dados e relatórios permanecem protegidos e nenhum registro da loja é apagado.",
      ],
      cta: { rotulo: "Regularizar mensalidade", href: assinatura },
    })
  },

  "saas.regua.carencia_encerrando": (dados, env) => {
    const assinatura = urlDe("/dashboard/assinatura", env)
    if (!assinatura) return null
    const empresa = textoSeguro(dados.empresa, 120) || "sua loja"
    const carenciaAte = formatarDataBr(dados.graceEndsAt)
    return finalizarRegua("saas.regua.carencia_encerrando", dados, env, {
      assunto: "Último aviso: período de carência próximo do encerramento",
      titulo: "Carência próxima do fim",
      preheader: "Regularize para evitar a entrada da loja em modo limitado.",
      paragrafos: [
        `O prazo de carência da assinatura de "${empresa}" encerra${carenciaAte ? ` em ${carenciaAte}` : " em breve"}.`,
        "Após o fim da carência, a loja passa para o modo limitado: consultas e fechamento do caixa aberto continuam disponíveis, mas novas vendas e novos caixas ficam bloqueados até a confirmação do pagamento.",
        "Regularize pelo painel para restabelecer automaticamente o uso completo.",
      ],
      cta: { rotulo: "Regularizar agora", href: assinatura },
    })
  },

  "saas.regua.cancelamento": (dados, env) => {
    const assinatura = urlDe("/dashboard/assinatura", env)
    if (!assinatura) return null
    const empresa = textoSeguro(dados.empresa, 120) || "sua loja"
    const acessoAte = formatarDataBr(dados.acessoAte ?? dados.currentPeriodEnd)
    return finalizarRegua("saas.regua.cancelamento", dados, env, {
      assunto: "Confirmação de cancelamento da renovação — OmniGestão Pro",
      titulo: "Renovação cancelada",
      preheader: "Nenhuma nova mensalidade será cobrada; seus dados continuam preservados.",
      paragrafos: [
        `Confirmamos o cancelamento da renovação automática da assinatura de "${empresa}".`,
        acessoAte
          ? `Você mantém acesso completo até ${acessoAte}, fim do período já pago. Depois dessa data, a loja passa para o modo de consulta.`
          : "Nenhuma nova cobrança recorrente será emitida. Seus dados permanecem preservados para consulta.",
        "Caso decida retornar no futuro, você pode reativar a assinatura a qualquer momento pelo painel.",
      ],
      cta: { rotulo: "Ver detalhes da assinatura", href: assinatura },
    })
  },

  "saas.regua.reativacao": (dados, env) => {
    const assinatura = urlDe("/dashboard/assinatura", env)
    if (!assinatura) return null
    const empresa = textoSeguro(dados.empresa, 120) || "sua loja"
    const vencimento = formatarDataBr(dados.primeiroVencimento ?? dados.currentPeriodEnd)
    return finalizarRegua("saas.regua.reativacao", dados, env, {
      assunto: "Assinatura reativada no OmniGestão Pro",
      titulo: "Que bom ter você de volta",
      preheader: "A reativação da assinatura da sua organização foi registrada.",
      paragrafos: [
        `A reativação da assinatura de "${empresa}" no OmniGestão Pro foi registrada com sucesso.`,
        vencimento
          ? `Acompanhe o status da cobrança e o vencimento previsto (${vencimento}) diretamente na página Minha Assinatura.`
          : "Acompanhe o status da cobrança e do acesso completo diretamente na página Minha Assinatura.",
      ],
      cta: { rotulo: "Abrir minha assinatura", href: assinatura },
    })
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
