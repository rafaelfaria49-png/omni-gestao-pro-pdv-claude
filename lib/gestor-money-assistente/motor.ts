/**
 * Motor conversacional do Gestor Money — orquestração de turnos.
 *
 * Invariantes (testadas em motor.*.test.ts):
 * 1. Escrita (G004 ou PortaPlanejamento) SOMENTE em `confirmar()`, após confirmação da versão exata
 *    do rascunho, com contexto "edit" emitido pela PortaAutorizacao no momento da escrita.
 * 2. Identidade vem do Principal; a mensagem nunca informa usuário, perfil ou loja.
 * 3. Mesma mensagem (mensagemId) nunca é processada duas vezes.
 * 4. Estado EM_EXECUCAO é gravado (CAS) ANTES da chamada ao G004; a chave G004 é
 *    estável por versão, então reenvio após falha incerta é idempotente.
 * 5. Valores de consulta vêm somente da PortaConsulta (G005).
 */
import { createHash } from "node:crypto"
import { categoriaReconhecida, mesmaCategoria } from "./categorias"
import { executarConsulta } from "./consultas"
import { ehConsultaLoja, executarConsultaLoja } from "./consultas-loja"
import { diaCivil } from "./datas"
import { entradaSchema, normalizarEntrada, type EntradaNormalizada } from "./entradas"
import { contaDoLembrete, extrairCampos, interpretar, pareceGastoSemVerbo, pedeParaApagar, pedidoDeAjuda } from "./interpretacao"
import { conferirLeituraIA } from "./interpretacao-ia"
import { propostaDoRascunho, rotuloIntencao, dividirParcelas } from "./mapeamento-g004"
import { detectarCandidatosDuplicidade, rotuloMotivoDuplicidade } from "./multimodal/duplicidade"
import { avisoDoLimite, categoriaDita, ehConsultaPlanejamento, ehPlanejamento, nomeDaConta, responderPlanejamento, rotuloRepeticaoDita, vencimentoFixo, type TipoConsultaPlanejamento } from "./planejamento"
import { formatarCentavos, formatarDataCivil, maiuscula, normalizarTexto } from "./texto"
import {
  INTENCOES_COM_CONTRATO_G004, INTENCOES_ESCRITA,
  type Campo, type DadosRascunho, type DependenciasMotor, type FaturaCiclo, type EstadoConversa, type Extracao, type IntencaoEscrita,
  type Interpretacao, type PagamentoRecente, type PerfilAutorizado, type PerfilRef, type PlanoConsulta, type Principal, type Rascunho, type RespostaAssistente,
} from "./tipos"

const TTL_PADRAO_MS = 15 * 60_000
const JANELA_DUPLICIDADE_MS = 10 * 60_000
const ORDEM_FATURA: Campo[] = ["perfil", "cartao", "fatura", "valor", "formaPagamento", "conta"]
const ORDEM_PERGUNTAS: Campo[] = ["perfil", "jaFoiPago", "duplicidade", "descricao", "categoria", "valor", "titulo", "formaPagamento", "conta", "contaDestino", "cartao", "parcelas", "vencimento"]

type Turno = {
  principal: Principal
  deps: DependenciasMotor
  chave: string
  estado: EstadoConversa
  agora: Date
  hoje: string
  mensagens: string[]
  codigo: string
  respostaId: string
  confirmacao?: RespostaAssistente["confirmacao"]
  escrita?: RespostaAssistente["escritaFinanceira"]
  avisoLimite?: string
  vinculoDocumento?: RespostaAssistente["vinculoDocumento"]
  consulta?: RespostaAssistente["consulta"]
  entrada: { mensagemId: string; respondendoA?: string; confirmacaoToken?: string }
}

class ConflitoConcorrente extends Error {}

export const FORMA_ROTULO: Record<string, string> = { pix: "Pix", dinheiro: "dinheiro", debito: "débito",
  transferencia: "transferência", boleto: "boleto", credito: "cartão de crédito" }

const FORMAS_PERGUNTADAS = ["pix", "dinheiro", "debito", "transferencia", "boleto"] as const

export function chaveConversa(principal: Principal, conversaId: string) {
  return `${principal.userId}::${conversaId}`
}

// ─── Entrada pública ───────────────────────────────────────────────────────

export async function processarMensagem(principal: Principal, bruta: unknown, deps: DependenciasMotor): Promise<RespostaAssistente> {
  const parsed = entradaSchema.safeParse(bruta)
  if (!parsed.success) {
    return { mensagens: ["Não consegui ler essa mensagem. Nada foi registrado."], codigo: "entrada_invalida", respostaId: deps.novoId() }
  }
  const entrada = parsed.data
  const chave = chaveConversa(principal, entrada.conversaId)
  const anterior = await deps.repositorio.respostaRegistrada(chave, entrada.mensagemId)
  if (anterior) return { ...anterior, duplicada: true }

  const estado = (await deps.repositorio.carregar(chave)) ?? { versaoEstado: 0, aplicadosRecentes: [] }
  const agora = deps.agora()
  const t: Turno = { principal, deps, chave, estado: structuredClone(estado), agora, hoje: diaCivil(agora),
    mensagens: [], codigo: "ok", respostaId: deps.novoId(),
    entrada: { mensagemId: entrada.mensagemId, respondendoA: entrada.respondendoA, confirmacaoToken: entrada.confirmacaoToken } }
  let resposta: RespostaAssistente
  try {
    expirarSeVencido(t)
    const norm = normalizarEntrada(entrada)
    await despachar(t, norm)
    resposta = montarResposta(t)
    await persistir(t, resposta)
  } catch (e) {
    if (e instanceof ConflitoConcorrente) {
      if (deps.repositorio.salvarComResposta) {
        const repetida = await deps.repositorio.respostaRegistrada(chave, entrada.mensagemId)
        if (repetida) return { ...repetida, duplicada: true }
      }
      // Não registra a resposta: o reenvio da mesma mensagem será reprocessado sobre o estado novo.
      return { mensagens: ["Recebi outra mensagem ao mesmo tempo. Envie novamente, por favor."], codigo: "conflito_concorrente", respostaId: t.respostaId }
    }
    throw e
  }
  if (!deps.repositorio.salvarComResposta) {
    await deps.repositorio.registrarResposta(chave, entrada.mensagemId, resposta)
  }
  return resposta
}

/**
 * Reconciliação de falha incerta sem mensagem do usuário (worker/G006 futuro).
 * Reenvia a MESMA chave G004 — se o primeiro envio já tinha sido gravado, o G004
 * devolve o resultado existente; nunca grava duas vezes.
 */
export async function reconciliarPendencia(principal: Principal, conversaId: string, deps: DependenciasMotor): Promise<RespostaAssistente | null> {
  const chave = chaveConversa(principal, conversaId)
  const estado = await deps.repositorio.carregar(chave)
  const r = estado?.rascunho
  if (!estado || !r || (r.estado !== "INCERTO" && r.estado !== "EM_EXECUCAO") || !r.envio) return null
  const agora = deps.agora()
  const t: Turno = { principal, deps, chave, estado: structuredClone(estado), agora, hoje: diaCivil(agora),
    mensagens: [], codigo: "ok", respostaId: deps.novoId(), entrada: { mensagemId: `reconciliacao:${deps.novoId()}` } }
  try {
    await executar(t, t.estado.rascunho!)
    await persistir(t)
  } catch (e) {
    if (e instanceof ConflitoConcorrente) return null
    throw e
  }
  return montarResposta(t)
}

// ─── Despacho ──────────────────────────────────────────────────────────────

async function despachar(t: Turno, norm: EntradaNormalizada) {
  t.mensagens.push(...norm.avisos)
  // Documentos sem efeito financeiro comprovado (extrato / não financeiro) jamais geram operação automática.
  if (norm.efeitoDocumento === "EXTRATO_INFORMATIVO" || norm.efeitoDocumento === "SEM_EFEITO_FINANCEIRO") {
    t.codigo = "documento_sem_efeito_financeiro"
    t.mensagens.push("Nenhum lançamento financeiro automático foi gerado a partir deste documento.")
    return
  }
  const interp = interpretar(norm.texto, t.hoje)
  if (norm.textoDoDocumento) respeitarDocumento(interp, norm)
  combinarCampos(interp, norm)
  if (interp.sinaisSuspeitos.length) {
    t.codigo = "comando_recusado"
    t.mensagens.push("Não executo esse tipo de pedido. Posso registrar gastos, contas a pagar, compras no cartão e pagamentos, e responder consultas sobre os seus dados.")
    if (t.estado.rascunho) t.mensagens.push("A operação pendente continua aguardando, sem alterações.")
    return
  }
  const r = t.estado.rascunho

  if (norm.proveniencia !== "TEXTO" && (
    interp.intencao === "CANCELAMENTO" ||
    (interp.intencao === "CONFIRMACAO" && !(r?.estado === "COLETANDO" && r.perguntaAtual === "jaFoiPago")) ||
    r?.perguntaAtual === "duplicidade" || r?.perguntaAtual === "perspectivaComercial"
  )) {
    t.codigo = "acao_requer_resposta_direta"
    t.mensagens.push("Responda diretamente à proposta para confirmar, cancelar ou escolher uma opção.")
    return
  }

  if (r && (r.estado === "EM_EXECUCAO" || r.estado === "INCERTO")) {
    if (interp.intencao === "CONFIRMACAO") {
      if (!t.deps.exigirRespostaConfirmacao || (r.confirmacaoMensagemId && t.entrada.respondendoA === r.confirmacaoMensagemId)) return executar(t, r)
      t.codigo = "confirmacao_desatualizada"
      t.mensagens.push("Responda à proposta original para verificar esta operação.")
      return
    }
    if (interp.intencao === "CONSULTA" && interp.consulta) return responderConsulta(t, interp, norm.texto)
    t.codigo = "aguardando_reconciliacao"
    t.mensagens.push("Ainda estou verificando se a última operação foi concluída. Ela não será registrada duas vezes.",
      t.deps.exigirRespostaConfirmacao ? "Responda “/gestor sim” à proposta original para verificar agora."
        : "Responda “sim” para eu verificar agora. Correções e cancelamento ficam bloqueados até a verificação.")
    return
  }

  if (norm.campos.vendaNoDocumento) {
    if (r) {
      t.codigo = "rascunho_pendente"
      t.mensagens.push("Conclua ou cancele a proposta aberta antes de enviar outro comprovante.")
      return
    }
    return iniciarRascunho(t, "DESPESA", norm.campos, norm)
  }

  // Enquanto aguarda resposta a "Ela já foi paga?" (nota fiscal / cupom), "sim"/"não" respondem à pergunta — NÃO confirmam gravação!
  if (r && r.perguntaAtual === "jaFoiPago") {
    if (interp.intencao === "CANCELAMENTO") {
      t.estado.rascunho = undefined
      t.codigo = "cancelado"
      t.mensagens.push("Operação cancelada. Nada foi registrado.")
      return
    }
    if (interp.intencao === "CONSULTA") return responderConsulta(t, interp, norm.texto)
    return complementar(t, r, interp, norm)
  }

  switch (interp.intencao) {
    case "CANCELAMENTO":
      if (!r) { t.codigo = "nada_pendente"; t.mensagens.push("Não há operação pendente para cancelar."); return }
      t.estado.rascunho = undefined
      t.codigo = "cancelado"
      t.mensagens.push("Operação cancelada. Nada foi registrado.")
      return
    case "CONFIRMACAO":
      if (!r) { t.codigo = "nada_pendente"; t.mensagens.push("Não há nenhuma operação aguardando confirmação."); return }
      if (r.estado !== "AGUARDANDO_CONFIRMACAO") {
        t.codigo = "faltam_dados"
        t.mensagens.push("Ainda faltam dados para concluir.")
        return perguntarOuResumir(t, r)
      }
      return confirmar(t, r)
    case "NEGACAO":
      if (!r) { t.codigo = "nada_pendente"; t.mensagens.push("Tudo bem. Não há operação pendente."); return }
      t.codigo = "aguardando_correcao"
      t.mensagens.push("Certo, o que devo corrigir? Pode dizer, por exemplo, “o valor é 300”, “foi no débito” ou “cancelar”.")
      return
    case "CONSULTA":
      return responderConsulta(t, interp, norm.texto)
    default:
      break
  }

  if (interp.extracao.soNaTela) {
    t.codigo = "so_na_tela"
    t.mensagens.push(interp.extracao.soNaTela === "LIMITE"
      ? "Para tirar um limite, abra Gestor Money › Categorias e toque na categoria. Para trocar o valor, diga por exemplo: “limite de 500 para mercado”. Nada foi alterado."
      : "Para mudar ou desligar uma conta fixa, abra Gestor Money › Contas fixas e toque nela. Nada foi alterado.")
    return
  }
  if (r) return complementar(t, r, interp, norm)

  // "foi 45 de lanche" conta um gasto; logo depois de um lançamento, é tentativa de corrigir o que já foi gravado.
  const recente = t.estado.aplicadosRecentes.some(a => t.agora.getTime() - new Date(a.em).getTime() < JANELA_DUPLICIDADE_MS)
  if (interp.intencao === "CORRECAO" && !recente && interp.extracao.categoria && /^fo(?:i|ram)\b/i.test(norm.texto.trim()) && pareceGastoSemVerbo(norm.texto, interp.extracao)) {
    interp.intencao = "DESCONHECIDO"
  }
  if (interp.intencao === "CORRECAO") {
    t.codigo = "correcao_sem_rascunho"
    t.mensagens.push("Não há operação pendente para corrigir. Lançamentos já registrados são corrigidos por estorno no HUB Financeiro — nada foi alterado.")
    return
  }
  if (interp.intencao === "DESCONHECIDO" && pedeParaApagar(norm.texto)) {
    t.codigo = "apagar_nao_suportado"
    t.mensagens.push("Por aqui eu não apago lançamentos já registrados: a correção é por estorno, em Gestor Money › Movimentos. Nada foi alterado.")
    return
  }
  const comLoja = async () => Boolean(t.deps.loja) && (await t.deps.autorizacao.listarPerfis(t.principal)).some(p => p.ref.tipo === "EMPRESA")
  const pedido = norm.textoDoDocumento ? null : pedidoDeAjuda(norm.texto)
  if (pedido === "AJUDA") {
    t.codigo = "ajuda"
    t.mensagens.push(...textoDeAjuda(await comLoja()))
    return
  }
  if (pedido === "OBRIGADO") {
    t.codigo = "ok"
    t.mensagens.push("Por nada! Quando quiser, é só contar o próximo.")
    return
  }
  if (pedido === "LEMBRETE") {
    if (interp.intencao === "CONTA_FIXA") return iniciarRascunho(t, "CONTA_FIXA", { ...interp.extracao, lembrete: true }, norm)
    const conta = contaDoLembrete(norm.texto, t.hoje)
    if (conta) return iniciarRascunho(t, "DIVIDA", conta, norm)
    t.codigo = "lembrete_so_de_contas"
    t.mensagens.push("Eu lembro de contas com vencimento. Diga, por exemplo, “me lembra de pagar 1500 de aluguel dia 10”. Nada foi registrado.")
    return
  }
  const semVerbo = interp.intencao === "DESCONHECIDO" && !interp.perguntaSemResposta && pareceGastoSemVerbo(norm.texto, interp.extracao)
  if (t.deps.interpreteIA && !norm.textoDoDocumento && !semVerbo
    && (interp.perguntaSemResposta || interp.intencao === "DESCONHECIDO")) {
    const lida = conferirLeituraIA(await t.deps.interpreteIA.ler({ userId: t.principal.userId, texto: norm.texto, hoje: t.hoje }), norm.texto, t.hoje)
    if (lida === "AJUDA") {
      t.codigo = "ajuda"
      t.mensagens.push(...textoDeAjuda(await comLoja()))
      return
    }
    if (lida?.consulta) return responderConsulta(t, lida, norm.texto)
    if (lida) Object.assign(interp, lida, { perguntaSemResposta: false })
  }
  if (interp.perguntaSemResposta && !norm.textoDoDocumento) {
    t.codigo = "pergunta_sem_resposta"
    t.mensagens.push(`Ainda não sei responder essa pergunta. Pode perguntar, por exemplo: ${await comLoja()
      ? "“quanto vendi hoje?”, “qual o produto mais vendido?”, “quantas OS estão abertas?”, “quanto a Maria deve?” ou “quanto gastei no mês?”"
      : "“quanto gastei no mês?”, “quais contas vão vencer?” ou “quanto tenho a receber?”"}. Nada foi registrado.`)
    return
  }
  if (semVerbo) interp.intencao = "DESPESA"
  const intencao = norm.aguardandoConfirmacaoPagamento ? "DESPESA" : intencaoEscrita(interp)
  if (!intencao) {
    t.codigo = "nao_entendi"
    t.mensagens.push("Não entendi. Posso registrar, por exemplo: “gastei 250 no mercado no Pix”, “estou devendo 800 para o fornecedor, vence dia 10”, “comprei 600 em 3 vezes no cartão” — ou responder “quanto gastei este mês?”. Para ver tudo, diga “ajuda”.")
    return
  }
  return iniciarRascunho(t, intencao, interp.extracao, norm)
}

function textoDeAjuda(comLoja: boolean): string[] {
  return ["É só contar do seu jeito, por texto, voz ou foto. Eu monto o lançamento e você confirma antes de salvar.",
    "Para lançar:\n• “gastei 50 no posto no Pix”\n• “comprei 600 em 3 vezes no cartão”\n• “tenho que pagar 1500 de aluguel dia 10”\n• “recebi 200 de um cliente”",
    "Para consultar:\n• “extrato da semana”\n• “resumo do mês”\n• “qual meu saldo?”\n• “quais contas vencem esta semana?”",
    "Para se planejar:\n• “internet 120 todo dia 10”\n• “limite de 400 para mercado”\n• “quanto vai sobrar este mês?”",
    ...(comLoja ? ["Da loja:\n• “quanto vendi hoje?”\n• “quantas OS estão abertas?”\n• “quanto a Maria deve?”"] : [])]
}

/** Texto lido do papel é dado: não escolhe o perfil ("Loja X" é o vendedor) nem inverte entrada e saída. */
function respeitarDocumento(interp: Interpretacao, norm: EntradaNormalizada) {
  delete interp.extracao.perfil
  delete interp.extracao.perfilTexto
  if (interp.intencao === "CONFIRMACAO" || interp.intencao === "CANCELAMENTO") return
  if (norm.efeitoDocumento === "RECEBIMENTO_DECLARADO") {
    interp.intencao = "RECEITA"
    delete interp.extracao.categoria
  } else if (norm.efeitoDocumento === "OBRIGACAO_NAO_PAGA") interp.intencao = "DIVIDA"
  else if (norm.efeitoDocumento === "COMPROVANTE_PAGAMENTO_DECLARADO"
    && !["DESPESA", "PAGAMENTO", "PAGAMENTO_FATURA"].includes(interp.intencao)) interp.intencao = "DESPESA"
}

function combinarCampos(interp: Interpretacao, norm: EntradaNormalizada) {
  if (norm.proveniencia === "TEXTO" || interp.intencao === "CONSULTA") return
  const prov: DadosRascunho["proveniencia"] = {}
  for (const [k, v] of Object.entries(norm.campos)) {
    if (v === undefined) continue
    ;(interp.extracao as Record<string, unknown>)[k] = v
    prov[k as keyof Extracao] = norm.proveniencia
  }
  if (norm.campos.valorCentavos) delete interp.extracao.valoresAmbiguos
  ;(interp.extracao as DadosRascunho).proveniencia = prov
  if (interp.intencao === "DESCONHECIDO" && (interp.extracao.valorCentavos || interp.extracao.valoresAmbiguos?.length)) {
    interp.intencao = norm.efeitoDocumento === "OBRIGACAO_NAO_PAGA" ? "DIVIDA" : "DESPESA"
  }
}

function intencaoEscrita(interp: Interpretacao): IntencaoEscrita | null {
  const i = interp.intencao
  if (!(INTENCOES_ESCRITA as readonly string[]).includes(i)) return null
  const e = interp.extracao
  if (i === "DESPESA" && e.formaPagamento === "credito") return (e.parcelas ?? 1) > 1 ? "PARCELAMENTO" : "COMPRA_CREDITO"
  return i as IntencaoEscrita
}

// ─── Rascunho ──────────────────────────────────────────────────────────────

async function iniciarRascunho(t: Turno, intencao: IntencaoEscrita, extracao: Extracao, norm: EntradaNormalizada) {
  if (!(INTENCOES_COM_CONTRATO_G004 as readonly string[]).includes(intencao) && !(ehPlanejamento(intencao) && t.deps.planejamento)) {
    t.codigo = "sem_contrato_financeiro"
    const valor = extracao.valorCentavos ? ` de ${formatarCentavos(extracao.valorCentavos)}` : ""
    const quem = extracao.contraparte ? ` (${extracao.contraparte})` : ""
    t.mensagens.push(`Entendi: ${rotuloIntencao({ intencao })}${valor}${quem}.`,
      "O registro desse tipo de operação pelo assistente ainda não está disponível — nada foi gravado. Use o HUB Financeiro para registrar.")
    return
  }
  const perfis = await t.deps.autorizacao.listarPerfis(t.principal)
  if (!perfis.length) {
    t.codigo = "sem_perfil"
    t.mensagens.push("Você não tem um perfil financeiro autorizado para registrar operações.")
    return
  }
  // Transferências entre domínios Pessoal ↔ Empresa não possuem contrato automático no G004 (TRANSFERENCIA_INTERNA vale só no mesmo perfil).
  if (intencao === "TRANSFERENCIA" && extracao.transferenciaEntreDominios) {
    const temPessoal = perfis.some(p => p.ref.tipo === "PESSOAL")
    const temEmpresa = perfis.some(p => p.ref.tipo === "EMPRESA")
    if ((temPessoal && temEmpresa) || /\b(empresa|loja|pj|cnpj)\b/i.test(norm.texto)
      || (t.deps.exigirTokenConfirmacao && /\b(pessoal|particular)\b/i.test(norm.texto))) {
      t.codigo = "transferencia_entre_dominios_nao_suportada"
      t.mensagens.push(
        "No assistente, uma transferência só pode ligar contas do mesmo perfil.",
        "Para manter o isolamento contábil, registre a saída no perfil de origem e a entrada no perfil de destino separadamente. Nada foi registrado."
      )
      return
    }
  }
  const r: Rascunho = {
    id: t.deps.novoId(), versao: 1, intencao, estado: "COLETANDO",
    dados: {
      ...extracao,
      ...(norm.aguardandoConfirmacaoPagamento ? { aguardandoConfirmacaoPagamento: true } : {}),
    },
    pendencias: [],
    criadoEm: t.agora.toISOString(), atualizadoEm: t.agora.toISOString(),
    expiraEm: new Date(t.agora.getTime() + (t.deps.ttlRascunhoMs ?? TTL_PADRAO_MS)).toISOString(),
    mensagemOrigemId: t.entrada.mensagemId,
  }
  // Comprovante de venda depende do lado (compra ou venda), então o perfil dele continua sendo perguntado.
  const sugerido = extracao.perfilAmbiguo || (t.deps.perfilDaTela && extracao.vendaNoDocumento) ? undefined
    : t.deps.perfilDaTela ?? t.estado.ultimoPerfil
  const escolhido = escolherPerfil(perfis, extracao, sugerido)
  if (escolhido === "INDISPONIVEL") {
    t.codigo = "perfil_indisponivel"
    t.mensagens.push("Não encontrei esse perfil entre os que você pode usar. Nada foi registrado.")
    return
  }
  if (escolhido) {
    r.perfil = escolhido.ref; r.perfilRotulo = escolhido.rotulo
    if (!escolherPerfil(perfis, extracao)) r.dados.presumidos = { perfil: t.deps.perfilDaTela ? "TELA" : "ULTIMO" }
  }
  t.estado.rascunho = r
  await resolverDados(t, r)
  if (t.estado.rascunho) await perguntarOuResumir(t, t.estado.rascunho)
}

function escolherPerfil(perfis: PerfilAutorizado[], e: Extracao, ultimo?: PerfilRef): PerfilAutorizado | null | "INDISPONIVEL" {
  if (e.perfil === "PESSOAL") return perfis.find(p => p.ref.tipo === "PESSOAL") ?? "INDISPONIVEL"
  const empresas = perfis.filter(p => p.ref.tipo === "EMPRESA")
  if (e.perfil === "EMPRESA") {
    if (e.perfilTexto) {
      const alvo = normalizarTexto(e.perfilTexto)
      const achados = empresas.filter(p => [p.rotulo, ...(p.apelidos ?? [])].some(n => normalizarTexto(n).includes(alvo.replace(/^loja /, "")) || normalizarTexto(n) === alvo))
      return achados.length === 1 ? achados[0] : achados.length ? null : "INDISPONIVEL"
    }
    if (!empresas.length) return "INDISPONIVEL"
    // "da loja" com mais de uma loja: vale a sugerida (aberta na tela ou usada por último).
    return empresas.length === 1 ? empresas[0] : empresas.find(p => p.ref.perfilId === ultimo?.perfilId) ?? null
  }
  if (perfis.length === 1) return perfis[0]
  // Perfil aberto na tela ou usado antes: aparece no resumo e pode ser trocado antes de confirmar.
  return ultimo ? perfis.find(p => p.ref.perfilId === ultimo.perfilId) ?? null : null
}

function perfisOrdenados(perfis: PerfilAutorizado[]) {
  return [...perfis].sort((a, b) => (a.ref.tipo === b.ref.tipo ? a.rotulo.localeCompare(b.rotulo) : a.ref.tipo === "PESSOAL" ? -1 : 1))
}

const sentidoDoDinheiro = (i: IntencaoEscrita) => (i === "RECEITA" || i === "RECEBIMENTO" ? "entrada" as const : "saida" as const)

/** Completa forma e conta não ditas com o último lançamento confirmado que combina com o que foi dito. */
function lembrarPagamento(t: Turno, r: Rascunho, contas: ReadonlyArray<{ id: string; nome: string }>) {
  const d = r.dados
  // Em comprovante, o que não está legível é perguntado.
  if (d.tipoDocumento || d.documentoHash || d.semSugestaoPagamento || d.formaPagamento === "credito") return
  const m = (t.estado.pagamentosRecentes ?? []).find(p => p.perfilId === r.perfil?.perfilId && p.sentido === sentidoDoDinheiro(r.intencao)
    && (!d.formaPagamento || p.forma === d.formaPagamento) && (!d.carteiraId || p.carteiraId === d.carteiraId) && contas.some(c => c.id === p.carteiraId))
  if (!m) return
  d.formaPagamento = m.forma
  d.carteiraId = m.carteiraId
  d.carteiraNome = contas.find(c => c.id === m.carteiraId)!.nome
  d.presumidos = { ...d.presumidos, pagamento: true }
}

/** Limpa tudo que pertence ao perfil anterior — nada é copiado entre perfis. */
function limparResolvidos(d: DadosRascunho) {
  delete d.carteiraId; delete d.carteiraNome; delete d.carteiraDestinoId; delete d.carteiraDestinoNome; delete d.cicloId; delete d.cicloRotulo
  delete d.cicloRestanteCentavos; delete d.alocacoesFatura; delete d.cartaoDica; delete d.categoriaId; delete d.cartaoId; delete d.cartaoNome
  delete d.cicloIds; delete d.tituloId; delete d.tituloDescricao; delete d.tituloRestanteCentavos; delete d.opcoes
  delete d.duplicidadeCandidatos; delete d.duplicidadeVerificadaChave; delete d.duplicidadeIgnorada; delete d.semSugestaoPagamento
  if (d.presumidos?.pagamento) delete d.formaPagamento
  delete d.presumidos
  if (d.vendaNoDocumento) {
    delete d.perspectivaComercial
    delete d.aguardandoConfirmacaoPagamento
  }
}

async function contextoLeitura(t: Turno, r: Rascunho): Promise<unknown | null> {
  if (!r.perfil) return null
  const acesso = await t.deps.autorizacao.contexto(t.principal, r.perfil, "view")
  if (!acesso.ok) {
    t.estado.rascunho = undefined
    t.codigo = "acesso_revogado"
    t.mensagens.push("Seu acesso a esse perfil não está mais autorizado. A operação foi descartada e nada foi registrado.")
    return null
  }
  return acesso.contexto
}

/** Resolve IDs dentro do perfil do rascunho, sempre por leitura autorizada (nunca do texto). */
async function resolverDados(t: Turno, r: Rascunho) {
  const d = r.dados
  const ctx = await contextoLeitura(t, r)
  if (!ctx) return
  if (d.vendaNoDocumento) {
    if (r.perfil?.tipo === "EMPRESA") {
      const conferencia = await t.deps.vendasComerciais?.conferir(ctx, d.vendaNoDocumento).catch(() => null)
      if (conferencia?.situacao === "ENCONTRADA") {
        t.estado.rascunho = undefined
        t.codigo = "venda_original_encontrada"
        t.mensagens.push(
          `Encontrei a venda ${conferencia.numeroVenda} neste perfil. Use o comprovante original no histórico de vendas como referência para este arquivo.`,
          "Nenhuma nova receita, entrada bancária ou movimentação de estoque foi registrada.",
        )
        return
      }
      if (conferencia?.situacao !== "NAO_ENCONTRADA") {
        t.estado.rascunho = undefined
        t.codigo = conferencia ? "venda_original_a_verificar" : "consulta_venda_indisponivel"
        t.mensagens.push(conferencia
          ? "O comprovante pode corresponder a uma venda da própria loja. Confira o original no histórico de vendas. Nada foi registrado."
          : "Não consegui conferir as vendas deste perfil agora. Tente novamente mais tarde. Nada foi registrado.")
        return
      }
    }
    if (!d.perspectivaComercial) return
  }
  if (!d.aguardandoConfirmacaoPagamento) {
  if (d.formaPagamento === "credito" && r.intencao === "DESPESA") r.intencao = (d.parcelas ?? 1) > 1 ? "PARCELAMENTO" : "COMPRA_CREDITO"
  if ((r.intencao === "COMPRA_CREDITO" || r.intencao === "PARCELAMENTO") && d.formaPagamento && d.formaPagamento !== "credito") {
    r.intencao = "DESPESA"; delete d.cartaoId; delete d.cicloIds
  }
  if (r.intencao === "COMPRA_CREDITO" && (d.parcelas ?? 1) > 1) r.intencao = "PARCELAMENTO"
  if (r.intencao === "LIMITE_CATEGORIA" && !d.categoriaId) {
    const cat = categoriaDita(await t.deps.cadastros.listarCategorias(ctx), d)
    if (cat) { d.categoriaId = cat.id; d.categoria = cat.nome }
  } else if (!d.categoriaId && (d.categoria || d.descricao && USA_CATEGORIA.includes(r.intencao) && d.natureza !== "RECEBER")) {
    // Sem palavra conhecida, vale o nome da categoria dito na frase: "ração no pet shop" → Pet shop.
    const cats = await t.deps.cadastros.listarCategorias(ctx)
    const cat = d.categoria ? cats.find(c => mesmaCategoria(c.nome, d.categoria!)) : categoriaDita(cats, { categoriaDita: d.descricao })
    if (cat) { d.categoriaId = cat.id; d.categoria = cat.nome }
  }
  if (r.intencao === "DESPESA" || r.intencao === "PAGAMENTO" || r.intencao === "RECEITA" || r.intencao === "RECEBIMENTO") {
    if (!d.carteiraId) {
      const contas = (await t.deps.cadastros.listarContas(ctx)).filter(c => c.ativo && c.tipo !== "credito")
      const alvo = d.conta ? normalizarTexto(d.conta) : null
      if (!alvo) lembrarPagamento(t, r, contas)
      const candidatas = d.carteiraId ? [] : alvo ? contas.filter(c => normalizarTexto(c.nome).includes(alvo))
        : d.formaPagamento === "dinheiro" ? contas.filter(c => ["dinheiro", "caixa"].includes(c.tipo)) : contas
      // Dinheiro vivo nunca é atribuído sozinho a uma conta de banco: sem caixa cadastrado, pergunta.
      const escolha = candidatas.length === 1 ? candidatas[0] : !d.carteiraId && !alvo && contas.length === 1 && d.formaPagamento !== "dinheiro" ? contas[0] : null
      if (escolha) { d.carteiraId = escolha.id; d.carteiraNome = escolha.nome }
      else if (alvo && !candidatas.length) {
        t.mensagens.push(`Não encontrei a conta “${d.conta}” neste perfil.`)
        delete d.conta
        d.semSugestaoPagamento = true
      }
    }
    if (d.carteiraId && !d.formaPagamento) {
      const contas = (await t.deps.cadastros.listarContas(ctx)).filter(c => c.ativo && c.tipo !== "credito")
      if (["dinheiro", "caixa"].includes(contas.find(c => c.id === d.carteiraId)?.tipo ?? "")) d.formaPagamento = "dinheiro"
      else lembrarPagamento(t, r, contas)
    }
  }
  if (r.intencao === "TRANSFERENCIA") {
    const contas = (await t.deps.cadastros.listarContas(ctx)).filter(c => c.ativo && c.tipo !== "credito")
    const achar = (nome?: string) => {
      if (!nome) return undefined
      const alvo = normalizarTexto(nome), c = contas.filter(x => normalizarTexto(x.nome).includes(alvo))
      if (c.length !== 1) { t.mensagens.push(`Não encontrei uma única conta “${nome}” neste perfil.`); return null }
      return c[0]
    }
    if (!d.carteiraId) { const o = achar(d.conta); if (o) { d.carteiraId = o.id; d.carteiraNome = o.nome } else if (o === null) delete d.conta }
    if (!d.carteiraDestinoId) {
      const o = achar(d.contaDestino)
      if (o) { d.carteiraDestinoId = o.id; d.carteiraDestinoNome = o.nome } else if (o === null) delete d.contaDestino
    }
    if (d.carteiraId && d.carteiraId === d.carteiraDestinoId) {
      t.mensagens.push("A conta de origem e a de destino são a mesma.")
      delete d.carteiraDestinoId; delete d.carteiraDestinoNome; delete d.contaDestino
    }
  }
  if (r.intencao === "COMPRA_CREDITO" || r.intencao === "PARCELAMENTO") {
    if (!d.cartaoId) {
      const cartoes = await t.deps.cadastros.listarCartoes(ctx)
      const alvo = d.conta ? normalizarTexto(d.conta) : null
      const candidatos = alvo ? cartoes.filter(c => normalizarTexto(c.nome).includes(alvo)) : cartoes
      if (candidatos.length === 1) { d.cartaoId = candidatos[0].id; d.cartaoNome = candidatos[0].nome }
      else if (!cartoes.length) {
        t.estado.rascunho = undefined
        t.codigo = "sem_cartao"
        t.mensagens.push("Não há cartão de crédito cadastrado neste perfil. Cadastre o cartão no HUB Financeiro. Nada foi registrado.")
        return
      }
    }
    if (d.cartaoId && !d.cicloIds && d.valorCentavos) {
      const n = d.parcelas ?? 1
      const ciclos = await t.deps.cadastros.resolverCiclos(ctx, { cartaoId: d.cartaoId, dataCompra: d.dataEconomica ?? t.hoje, parcelas: n })
      if (!ciclos || ciclos.length !== n) {
        t.estado.rascunho = undefined
        t.codigo = "ciclos_insuficientes"
        t.mensagens.push(`O cartão ${d.cartaoNome ?? ""} não tem faturas cadastradas para ${n} parcela${n === 1 ? "" : "s"}. Cadastre os ciclos da fatura no HUB Financeiro. Nada foi registrado.`.replace("  ", " "))
        return
      }
      d.cicloIds = ciclos
    }
  }
  }
  if ((r.intencao === "PAGAMENTO" || r.intencao === "RECEBIMENTO") && !d.tituloId) {
    const abertos = (await titulosDoRascunho(t, r, ctx)).filter(x => BigInt(x.restanteCentavos) > BigInt(0))
    const alvo = d.contraparte ? normalizarTexto(d.contraparte) : null
    const candidatos = alvo ? abertos.filter(x => normalizarTexto(`${x.descricao} ${x.contraparte}`).includes(alvo)) : abertos
    if (!abertos.length) {
      t.estado.rascunho = undefined
      t.codigo = "sem_titulo_aberto"
      t.mensagens.push(`Não encontrei contas a ${r.intencao === "RECEBIMENTO" ? "receber" : "pagar"} em aberto neste perfil. Nada foi registrado.`)
      return
    }
    if (candidatos.length === 1) selecionarTitulo(d, candidatos[0])
    else d.opcoes = (candidatos.length ? candidatos : abertos).slice(0, 5).map(x => ({ id: x.id,
      rotulo: `${x.descricao}${x.contraparte ? ` (${x.contraparte})` : ""} — ${formatarCentavos(x.restanteCentavos)}, vence ${formatarDataCivil(x.vencimento)}` }))
  }
  if (r.intencao === "PAGAMENTO_FATURA") {
    // Contrato canônico #405: cartões, limites e faturas por ciclo (consultarCartoesGasto) + PAGAR_FATURA (G004).
    const cartoes = (await t.deps.cadastros.listarFaturas(ctx)).filter(c => c.ativo)
    if (!cartoes.length) {
      t.estado.rascunho = undefined
      t.codigo = "sem_cartao"
      t.mensagens.push("Não há cartão de crédito cadastrado neste perfil. Nada foi registrado.")
      return
    }
    if (!d.cartaoId) {
      for (const dica of [d.conta, d.contaDestino]) {
        if (!dica) continue
        const c = cartoes.filter(x => normalizarTexto(x.nome).includes(normalizarTexto(dica)))
        if (c.length === 1) {
          d.cartaoId = c[0].id; d.cartaoNome = c[0].nome; d.cartaoDica = dica
          // A menção consumida pelo cartão não vira conta de pagamento; a conta vem da outra menção ou da pergunta.
          if (dica === d.conta) delete d.conta; else delete d.contaDestino
          break
        }
      }
      if (!d.cartaoId && cartoes.length === 1) { d.cartaoId = cartoes[0].id; d.cartaoNome = cartoes[0].nome }
    }
    if (!d.carteiraId) {
      const dica = d.conta ?? d.contaDestino
      const contas = (await t.deps.cadastros.listarContas(ctx)).filter(c => c.ativo && c.tipo !== "credito")
      const candidatas = dica ? contas.filter(c => normalizarTexto(c.nome).includes(normalizarTexto(dica))) : contas
      if (candidatas.length === 1 && (dica || contas.length === 1)) { d.carteiraId = candidatas[0].id; d.carteiraNome = candidatas[0].nome }
    }
    const cartao = cartoes.find(c => c.id === d.cartaoId)
    if (cartao && !d.cicloId) {
      const abertas = cartao.ciclos.filter(c => c.ativo && BigInt(c.restanteCentavos) > BigInt(0))
        .sort((a, b) => (a.vencimento < b.vencimento ? -1 : a.vencimento > b.vencimento ? 1 : 0))
      if (!abertas.length) {
        t.estado.rascunho = undefined
        t.codigo = "fatura_sem_saldo"
        t.mensagens.push(`O cartão ${cartao.nome} não tem fatura com valor em aberto. Nada foi registrado.`)
        return
      }
      if (abertas.length === 1) selecionarFatura(d, abertas[0])
      else d.opcoes = abertas.slice(0, 6).map(c => ({ id: c.id, rotulo: rotuloFatura(c) }))
    }
    if (d.cicloId && d.quitar && d.cicloRestanteCentavos) d.valorCentavos = d.cicloRestanteCentavos
    if (d.cicloId && d.valorCentavos && d.cicloRestanteCentavos && BigInt(d.valorCentavos) > BigInt(d.cicloRestanteCentavos)) {
      t.mensagens.push(`O valor informado é maior que o saldo em aberto da fatura (${formatarCentavos(d.cicloRestanteCentavos)}).`)
      delete d.valorCentavos; delete d.alocacoesFatura
    }
    if (d.cicloId && d.valorCentavos && !d.alocacoesFatura) {
      // Plano canônico #405 (`planejarPagamentoFaturaGasto`, só leitura): restante e alocação por título do ciclo.
      const plano = await t.deps.cadastros.planejarFatura(ctx, { cicloId: d.cicloId,
        ...(d.quitar && d.valorCentavos === d.cicloRestanteCentavos ? { quitar: true } : { valorCentavos: d.valorCentavos }) })
      if (!plano.ok) {
        t.mensagens.push(plano.codigo === "valor_acima_saldo_fatura"
          ? "O valor é maior que o saldo em aberto da fatura. Informe o valor novamente."
          : "Não consegui calcular a fatura agora. Nada foi registrado.")
        delete d.valorCentavos
        if (plano.codigo !== "valor_acima_saldo_fatura") { delete d.cicloId; delete d.cicloRotulo; delete d.cicloRestanteCentavos }
      } else {
        d.cicloRestanteCentavos = plano.restanteCentavos
        d.valorCentavos = plano.valorCentavos
        d.alocacoesFatura = plano.alocacoes.map(a => ({ tituloId: a.tituloId, valorCentavos: a.valorCentavos }))
      }
    }
  }
  if ((r.intencao === "PAGAMENTO" || r.intencao === "RECEBIMENTO") && d.tituloRestanteCentavos && d.valorCentavos
    && BigInt(d.valorCentavos) > BigInt(d.tituloRestanteCentavos)) {
    t.mensagens.push(`O valor informado é maior que o saldo em aberto (${formatarCentavos(d.tituloRestanteCentavos)}).`)
    delete d.valorCentavos
  }
  // Detecção de duplicidade (5 camadas) para entradas com comprovante/documento ou hash/id de transação — estritamente no perfil autorizado (`ctx`).
  const temEvidenciaDocumento = Boolean(d.documentoHash || d.identificadorTransacao || d.numeroDocumento || d.tipoDocumento)
  if (temEvidenciaDocumento && r.perfil && !d.duplicidadeIgnorada && (d.valorCentavos || d.documentoHash || d.identificadorTransacao || d.numeroDocumento)) {
    const dataReferencia = d.dataEconomica ?? t.hoje
    const contaNome = d.carteiraNome ?? d.conta
    const chaveVerif = JSON.stringify([
      r.perfil.perfilId, d.documentoHash, d.identificadorTransacao, d.numeroDocumento, d.valorCentavos,
      dataReferencia, d.contraparte, d.descricao, contaNome,
    ])
    if (d.duplicidadeVerificadaChave !== chaveVerif) {
      const candidatos = await detectarCandidatosDuplicidade({
        ctx,
        criterios: {
          perfilId: r.perfil.perfilId,
          sha256: d.documentoHash,
          identificadorTransacao: d.identificadorTransacao,
          numeroDocumento: d.numeroDocumento,
          valorCentavos: d.valorCentavos,
          dataReferencia,
          contraparte: d.contraparte,
          descricao: d.descricao,
          contaNome,
        },
        recentesConversa: t.estado.aplicadosRecentes,
        portaDuplicidade: t.deps.duplicidade,
      })
      d.duplicidadeCandidatos = candidatos.length ? candidatos : undefined
      d.duplicidadeVerificadaChave = chaveVerif
    }
  }
}

function rotuloParcelas(totalCentavos: string, n: number) {
  const partes = dividirParcelas(totalCentavos, n)
  return n === 1 ? "à vista" : partes[0] === partes[n - 1]
    ? `em ${n}x de ${formatarCentavos(partes[0])}` : `em ${n}x (1ª de ${formatarCentavos(partes[0])}, demais de ${formatarCentavos(partes[n - 1])})`
}

function rotuloFatura(c: FaturaCiclo) {
  return `Fatura ${c.competencia} — vence ${formatarDataCivil(c.vencimento)} — em aberto ${formatarCentavos(c.restanteCentavos)}`
}

function selecionarFatura(d: DadosRascunho, c: FaturaCiclo) {
  d.cicloId = c.id; d.cicloRotulo = `${c.competencia} (vence ${formatarDataCivil(c.vencimento)})`; d.cicloRestanteCentavos = c.restanteCentavos
  delete d.alocacoesFatura; delete d.opcoes
}

function titulosDoRascunho(t: Turno, r: Rascunho, ctx: unknown) {
  return r.intencao === "RECEBIMENTO" ? t.deps.cadastros.listarTitulosAReceber(ctx) : t.deps.cadastros.listarTitulosAbertos(ctx)
}

function selecionarTitulo(d: DadosRascunho, x: { id: string; descricao: string; restanteCentavos: string }) {
  d.tituloId = x.id; d.tituloDescricao = x.descricao; d.tituloRestanteCentavos = x.restanteCentavos; delete d.opcoes
  if (d.quitar) d.valorCentavos = x.restanteCentavos
}

function pendencias(r: Rascunho): Campo[] {
  const d = r.dados, p: Campo[] = []
  if (d.vendaNoDocumento && !d.perspectivaComercial) return [r.perfil ? "perspectivaComercial" : "perfil"]
  if (!r.perfil) p.push("perfil")
  if (d.duplicidadeCandidatos?.length && !d.duplicidadeIgnorada) p.push("duplicidade")
  if (d.aguardandoConfirmacaoPagamento) p.push("jaFoiPago")
  if (!d.valorCentavos) p.push("valor")
  if (r.intencao === "PAGAMENTO_FATURA") {
    if (!d.cartaoId) p.push("cartao")
    else if (!d.cicloId) p.push("fatura")
  }
  if (!d.aguardandoConfirmacaoPagamento && ["DESPESA", "PAGAMENTO", "PAGAMENTO_FATURA", "RECEITA", "RECEBIMENTO"].includes(r.intencao)) {
    if (!d.formaPagamento || d.formaPagamento === "credito") p.push("formaPagamento")
    if (!d.carteiraId) p.push("conta")
  }
  if ((r.intencao === "PAGAMENTO" || r.intencao === "RECEBIMENTO") && !d.tituloId) p.push("titulo")
  if (r.intencao === "TRANSFERENCIA") { if (!d.carteiraId) p.push("conta"); if (!d.carteiraDestinoId) p.push("contaDestino") }
  if ((r.intencao === "DIVIDA" || r.intencao === "CONTA_FIXA") && !d.vencimento) p.push("vencimento")
  if (r.intencao === "CONTA_FIXA" && !d.descricao) p.push("descricao")
  if (r.intencao === "LIMITE_CATEGORIA" && !d.categoriaId && !categoriaReconhecida(d.categoria)) p.push("categoria")
  if ((r.intencao === "COMPRA_CREDITO" || r.intencao === "PARCELAMENTO") && (!d.cartaoId || !d.cicloIds)) p.push("cartao")
  return (r.intencao === "PAGAMENTO_FATURA" ? ORDEM_FATURA : ORDEM_PERGUNTAS).filter(c => p.includes(c))
}

async function perguntarOuResumir(t: Turno, r: Rascunho) {
  r.pendencias = pendencias(r)
  if (r.pendencias.length) {
    r.estado = "COLETANDO"
    r.confirmacaoToken = undefined
    r.confirmacaoMensagemId = undefined
    if (r.versao === 1 && r.dados.presumidos?.perfil) t.mensagens.push(`Vou lançar em ${r.perfilRotulo}.`)
    await perguntar(t, r, r.pendencias[0])
    if (t.codigo === "ok") t.codigo = "pergunta"
    return
  }
  const mapeado = propostaDoRascunho(r, t.agora, t.hoje)
  // O limite de uma categoria nova só fica completo na confirmação, quando ela é criada.
  const faltaCriarCategoria = r.intencao === "LIMITE_CATEGORIA" && !r.dados.categoriaId && categoriaReconhecida(r.dados.categoria)
  if (!mapeado.ok && !faltaCriarCategoria) {
    // Pendência sem pergunta possível: não confirmar algo que o G004 recusaria.
    t.estado.rascunho = undefined
    t.codigo = "proposta_incompleta"
    t.mensagens.push("Não consegui montar a operação com segurança. Nada foi registrado; pode enviar de novo?")
    return
  }
  r.estado = "AGUARDANDO_CONFIRMACAO"
  r.perguntaAtual = undefined
  r.confirmacaoToken = createHash("sha256").update(JSON.stringify([r.id, r.versao, mapeado.ok ? mapeado.proposta : r.dados, r.perfil])).digest("hex").slice(0, 32)
  r.confirmacaoMensagemId = t.respostaId
  const assinatura = assinaturaRascunho(r, t.hoje)
  const igual = t.estado.aplicadosRecentes.find(a => a.assinatura === assinatura
    && t.agora.getTime() - new Date(a.em).getTime() < JANELA_DUPLICIDADE_MS)
  r.avisoDuplicidade = igual
    ? `Atenção: você registrou uma operação igual há ${Math.max(1, Math.round((t.agora.getTime() - new Date(igual.em).getTime()) / 60_000))} min. Se for outra, confirme; se for repetição, cancele.`
    : undefined
  t.mensagens.push(...resumo(r, t.hoje))
  if (r.avisoDuplicidade) t.mensagens.push(r.avisoDuplicidade)
  t.mensagens.push("Confirma?")
  t.confirmacao = { rascunhoId: r.id, versao: r.versao, token: r.confirmacaoToken }
  if (t.codigo === "ok") t.codigo = "aguardando_confirmacao"
}

async function perguntar(t: Turno, r: Rascunho, campo: Campo) {
  r.perguntaAtual = campo
  const d = r.dados
  const opcoes = (ops: Array<{ id: string; rotulo: string }>) => { d.opcoes = ops; return ops.map((o, i) => `${i + 1}) ${o.rotulo}`).join("\n") }
  switch (campo) {
    case "perfil": {
      const perfis = perfisOrdenados(await t.deps.autorizacao.listarPerfis(t.principal))
      t.mensagens.push(`Em qual perfil devo registrar?\n${opcoes(perfis.map(p => ({ id: p.ref.perfilId, rotulo: p.rotulo })))}`)
      return
    }
    case "valor":
      if (d.valoresAmbiguos?.length) {
        t.mensagens.push(`Encontrei mais de um valor na mensagem. Qual é o valor da operação?\n${opcoes(d.valoresAmbiguos.map(v => ({ id: v, rotulo: formatarCentavos(v) })))}`)
      } else if (r.intencao === "PAGAMENTO_FATURA" && d.cicloRestanteCentavos) {
        delete d.opcoes
        t.mensagens.push(`Quanto você pagou da fatura? Em aberto: ${formatarCentavos(d.cicloRestanteCentavos)} (ou diga “a fatura toda”).`)
      } else { delete d.opcoes; t.mensagens.push((r.intencao === "PAGAMENTO" || r.intencao === "RECEBIMENTO") && d.tituloRestanteCentavos
        ? `Quanto você ${r.intencao === "RECEBIMENTO" ? "recebeu" : "pagou"}? O saldo em aberto é ${formatarCentavos(d.tituloRestanteCentavos)}.`
        : r.intencao === "LIMITE_CATEGORIA" ? `Quanto pode gastar por mês em ${d.categoria}?` : r.intencao === "CONTA_FIXA" || d.lembrete ? `Qual é o valor${d.descricao ? ` de ${d.descricao}` : " da conta"}?` : "Qual foi o valor?") }
      return
    case "descricao":
      delete d.opcoes
      t.mensagens.push("Que conta é essa? (ex.: “internet”)")
      return
    case "categoria": {
      const ctx = await contextoLeitura(t, r)
      if (!ctx) return
      const categorias = await t.deps.cadastros.listarCategorias(ctx)
      if (!categorias.length) {
        t.estado.rascunho = undefined
        t.codigo = "sem_categoria"
        t.mensagens.push("Este perfil ainda não tem categorias de gasto. Abra Gestor Money › Categorias, crie as mais usadas com um toque e me mande de novo. Nada foi registrado.")
        return
      }
      t.mensagens.push(`O limite é para qual categoria?\n${opcoes([...categorias].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).slice(0, 30).map(c => ({ id: c.id, rotulo: c.nome })))}`)
      return
    }
    case "titulo":
      t.mensagens.push(`${r.intencao === "RECEBIMENTO" ? "Qual conta a receber foi paga?" : "Qual conta você pagou?"}\n${opcoes(d.opcoes ?? [])}`)
      return
    case "fatura":
      t.mensagens.push(`Qual fatura você pagou?\n${opcoes(d.opcoes ?? [])}`)
      return
    case "formaPagamento":
      t.mensagens.push(`${r.intencao === "RECEITA" || r.intencao === "RECEBIMENTO" ? "Como você recebeu?" : "Como foi pago?"}\n${
        opcoes(FORMAS_PERGUNTADAS.map(id => ({ id, rotulo: maiuscula(FORMA_ROTULO[id]) })))}`)
      return
    case "conta": {
      const ctx = await contextoLeitura(t, r)
      if (!ctx) return
      const contas = (await t.deps.cadastros.listarContas(ctx)).filter(c => c.ativo && c.tipo !== "credito")
      if (!contas.length) {
        t.estado.rascunho = undefined
        t.codigo = "sem_conta"
        t.mensagens.push("Não há conta ativa cadastrada neste perfil para registrar o pagamento. No Gestor Money, abra Contas, toque em Nova e depois me mande de novo. Nada foi registrado.")
        return
      }
      if (d.formaPagamento === "dinheiro" && !contas.some(c => ["dinheiro", "caixa"].includes(c.tipo))) {
        t.mensagens.push("Este perfil não tem uma conta de dinheiro (caixa) cadastrada.")
      }
      t.mensagens.push(`${r.intencao === "RECEITA" || r.intencao === "RECEBIMENTO" ? "Em qual conta entrou o dinheiro?" : "De qual conta saiu o dinheiro?"}\n${opcoes(contas.map(c => ({ id: c.id, rotulo: c.nome })))}`)
      return
    }
    case "contaDestino": {
      const ctx = await contextoLeitura(t, r)
      if (!ctx) return
      const contas = (await t.deps.cadastros.listarContas(ctx)).filter(c => c.ativo && c.tipo !== "credito" && c.id !== d.carteiraId)
      if (!contas.length) {
        t.estado.rascunho = undefined
        t.codigo = "sem_conta"
        t.mensagens.push("Não há outra conta ativa neste perfil para receber a transferência. Nada foi registrado.")
        return
      }
      t.mensagens.push(`Para qual conta foi o dinheiro?\n${opcoes(contas.map(c => ({ id: c.id, rotulo: c.nome })))}`)
      return
    }
    case "cartao": {
      const ctx = await contextoLeitura(t, r)
      if (!ctx) return
      const cartoes = await t.deps.cadastros.listarCartoes(ctx)
      t.mensagens.push(`${r.intencao === "PAGAMENTO_FATURA" ? "De qual cartão é a fatura?" : "Em qual cartão foi a compra?"}\n${opcoes(cartoes.map(c => ({ id: c.id, rotulo: c.nome })))}`)
      return
    }
    case "vencimento":
      delete d.opcoes
      t.mensagens.push(r.intencao !== "CONTA_FIXA" ? "Qual é o vencimento? (ex.: “dia 10” ou “15/12”)"
        : `${d.natureza === "RECEBER" ? "Em que dia ela entra" : "Em que dia ela vence"}? (ex.: ${d.frequencia === "SEMANAL" ? "“toda sexta”" : d.frequencia === "ANUAL" ? "“15/03”" : "“dia 10”"})`)
      return
    case "parcelas":
      t.mensagens.push("Em quantas parcelas?")
      return
    case "jaFoiPago": {
      delete d.opcoes
      const val = d.valorCentavos ? ` de ${formatarCentavos(d.valorCentavos)}` : ""
      const forn = d.contraparte ? ` (${d.contraparte})` : ""
      t.mensagens.push(
        `Identifiquei uma compra${val}${forn}. Ela já foi paga? (Responda “sim” com a forma/conta — ex.: “sim, paguei pelo Pix do PagBank” — ou “não” para registrar como conta a pagar.)`
      )
      return
    }
    case "perspectivaComercial":
      t.mensagens.push(`O que este comprovante representa em ${r.perfilRotulo ?? "seu perfil"}?\n${opcoes([
        { id: "compra", rotulo: "Uma compra feita neste perfil" },
        { id: "venda", rotulo: "Uma venda feita neste perfil" },
        { id: "cancelar", rotulo: "Cancelar" },
      ])}`)
      return
    case "duplicidade": {
      const principalCand = d.duplicidadeCandidatos![0]
      const desc = `${principalCand.descricao} — ${formatarCentavos(principalCand.valorCentavos)} em ${formatarDataCivil(principalCand.data)}`
      const motivoTxt = rotuloMotivoDuplicidade(principalCand.motivo)
      if (t.deps.exigirTokenConfirmacao) {
        t.mensagens.push("Para guardar o arquivo junto ao lançamento existente, use Comprovantes.")
      }
      t.mensagens.push(
        `Possível duplicidade neste perfil (${motivoTxt}): já existe “${desc}”. O que deseja fazer?\n` +
          opcoes([
            ...(t.deps.exigirTokenConfirmacao || principalCand.vinculoDisponivel === false ? [] : [
              { id: "vincular", rotulo: "Vincular este comprovante ao lançamento existente" },
            ]),
            { id: "nova_operacao", rotulo: "Registrar mesmo assim como outra operação separada" },
            { id: "cancelar", rotulo: "Cancelar proposta" },
          ])
      )
      return
    }
  }
}

export function resumo(r: Rascunho, hoje: string): string[] {
  const d = r.dados
  const valor = formatarCentavos(d.valorCentavos!)
  const data = d.dataEconomica && d.dataEconomica !== hoje ? formatarDataCivil(d.dataEconomica) : `hoje (${formatarDataCivil(hoje)})`
  const cat = d.categoria ? ` em ${d.categoria}` : ""
  const quem = d.contraparte ? ` — ${d.contraparte}` : ""
  const perfil = `Perfil: ${r.perfilRotulo ?? "—"}`
  const semCategoria = d.categoria && !d.categoriaId ? categoriaReconhecida(d.categoria) ? ` · Categoria nova: ${d.categoria}`
    : ` · Categoria “${d.categoria}” não cadastrada: ficará sem categoria` : ""
  const notasExtras: string[] = []
  if (d.naturezaMercadoria && r.intencao !== "RECEITA" && r.intencao !== "RECEBIMENTO") {
    notasExtras.push("Classificação: compra de mercadoria/peça (referência preparada para integração futura de compras/estoque; nenhuma entrada de estoque fictícia foi criada).")
  }
  const presumido = presumidoNoRascunho(r)
  if (presumido) notasExtras.push(`${presumido.texto} Se mudou, diga ${presumido.trocas.map(x => `“${x.toLowerCase()}”`).join(" ou ")}.`)
  if (d.documentoHash && !d.documentoId) {
    notasExtras.push("O arquivo foi usado para leitura temporária. O arquivamento depende da disponibilidade de armazenamento privado.")
  }
  let linhas: string[]
  switch (r.intencao) {
    case "DESPESA":
      linhas = [`Despesa de ${valor}${cat}${quem}.`, `Pagamento via ${FORMA_ROTULO[d.formaPagamento!]}.`,
        `Conta: ${d.carteiraNome} · Data: ${data} · ${perfil}${semCategoria}`]
      break
    case "DIVIDA":
      linhas = (d.parcelas ?? 1) > 1
        ? [`Conta a pagar de ${valor}${cat}${quem}, ${rotuloParcelas(d.valorCentavos!, d.parcelas!)}, uma por mês.`,
          `Primeiro vencimento: ${formatarDataCivil(d.vencimento!)}.`, `${perfil}${semCategoria}`]
        : [`Conta a pagar de ${valor}${cat}${quem}.`, `Vencimento: ${formatarDataCivil(d.vencimento!)}.`, `${perfil}${semCategoria}`]
      break
    case "COMPRA_CREDITO":
    case "PARCELAMENTO": {
      const parc = rotuloParcelas(d.valorCentavos!, d.parcelas ?? 1)
      linhas = [`Compra no crédito de ${valor}${cat}${quem}, ${parc}.`, `Cartão: ${d.cartaoNome} · Data: ${data} · ${perfil}${semCategoria}`]
      break
    }
    case "RECEITA":
      linhas = [`Receita de ${valor}${cat}${quem}.`, `Recebida via ${FORMA_ROTULO[d.formaPagamento!]}.`,
        `Conta: ${d.carteiraNome} · Data: ${data} · ${perfil}`]
      break
    case "RECEBIMENTO":
      linhas = [`Recebimento de ${valor} da conta a receber “${d.tituloDescricao}”${d.quitar ? " (quitação)" : ""}.`,
        `Via ${FORMA_ROTULO[d.formaPagamento!]} · Conta: ${d.carteiraNome} · Data: ${data} · ${perfil}`]
      break
    case "PAGAMENTO_FATURA":
      linhas = [`Pagamento de ${valor} da fatura ${d.cicloRotulo} do cartão ${d.cartaoNome}${d.cicloRestanteCentavos === d.valorCentavos ? " (quitação)" : ""}.`,
        `Via ${FORMA_ROTULO[d.formaPagamento!]} · Conta: ${d.carteiraNome} · Data: ${data} · ${perfil}`]
      break
    case "TRANSFERENCIA":
      linhas = [`Transferência de ${valor} entre contas do mesmo perfil.`,
        `De: ${d.carteiraNome} → Para: ${d.carteiraDestinoNome} · Data: ${data} · ${perfil}`, "Não conta como receita nem despesa."]
      break
    case "CONTA_FIXA":
      linhas = [`${rotuloIntencao(r)}: ${d.descricao}, ${d.valorVaria ? "cerca de " : ""}${valor}, ${rotuloRepeticaoDita(d)}.`,
        `Primeiro vencimento: ${formatarDataCivil(d.vencimento!)}. Ela entra sozinha na lista, 30 dias antes de vencer.`, `${perfil}${semCategoria}`]
      break
    case "LIMITE_CATEGORIA":
      linhas = [`Limite de ${valor} por mês para ${d.categoria}.`, `Aviso quando estiver perto de acabar. ${perfil}${semCategoria}`]
      break
    case "PAGAMENTO":
      linhas = [`Pagamento de ${valor} da conta “${d.tituloDescricao}”${d.quitar ? " (quitação)" : ""}.`,
        `Via ${FORMA_ROTULO[d.formaPagamento!]} · Conta: ${d.carteiraNome} · Data: ${data} · ${perfil}`]
      break
    default:
      linhas = [`${rotuloIntencao(r)} de ${valor}.`]
  }
  return [...linhas, ...notasExtras]
}

/** O que foi completado sem a pessoa ter dito, e as frases que trocam cada parte. */
export function presumidoNoRascunho(r: Rascunho): { texto: string; trocas: string[] } | undefined {
  const p = r.dados.presumidos
  if (!p?.perfil && !p?.pagamento) return undefined
  const partes = [p.perfil && (p.perfil === "TELA" ? "o perfil aberto na tela" : "o último perfil"), p.pagamento && "o pagamento da última vez"]
  return {
    texto: `Usei ${partes.filter(Boolean).join(" e ")}.`,
    trocas: [...(p.perfil ? [r.perfil?.tipo === "PESSOAL" ? "É da empresa" : "É pessoal"] : []), ...(p.pagamento ? ["Outro pagamento"] : [])],
  }
}

function assinaturaRascunho(r: Rascunho, hoje: string) {
  const d = r.dados
  return [r.perfil?.perfilId, r.intencao, d.valorCentavos, ...(r.intencao === "CONTA_FIXA" ? [normalizarTexto(d.descricao ?? "")] : []), d.categoria ?? "", d.tituloId ?? "", d.carteiraDestinoId ?? "", d.cicloId ?? "", d.dataEconomica ?? hoje].join("|")
}

/** Só estas aproveitam o nome da categoria dito na descrição. */
const USA_CATEGORIA: readonly IntencaoEscrita[] = ["DESPESA", "DIVIDA", "COMPRA_CREDITO", "PARCELAMENTO", "CONTA_FIXA"]

/** Resposta complementar, correção ou nova intenção enquanto há rascunho aberto. */
const OUTRO_PAGAMENTO = /^(?:foi (?:em |n)?)?(?:outr[oa]|mudar|trocar|muda|troca)(?: [oa])? (?:pagamento|forma(?: de pagamento)?|conta)$/

async function complementar(t: Turno, r: Rascunho, interp: Interpretacao, norm: EntradaNormalizada) {
  const texto = normalizarTexto(norm.texto)
  // Em conta a pagar, data solta na conversa é vencimento (futuro); nos demais, data do fato (passado).
  const futuro = r.perguntaAtual === "vencimento" || (r.intencao === "DIVIDA" && !/\b(ontem|anteontem)\b/.test(texto))
  const campos: Extracao = { ...extrairCampos(norm.texto, t.hoje, { sentidoData: futuro ? "FUTURO" : "PASSADO" }), ...norm.campos }
  if (futuro && !campos.vencimento && campos.dataEconomica) { campos.vencimento = campos.dataEconomica; delete campos.dataEconomica }
  // Número solto respondendo outra pergunta (ex.: opção "1") nunca altera o valor.
  if (r.perguntaAtual && r.perguntaAtual !== "valor" && /^\d+([.,]\d{1,2})?$/.test(texto)) {
    delete campos.valorCentavos; delete campos.valoresAmbiguos
  }
  if (ehPlanejamento(r.intencao)) {
    for (const k of ["vencimento", "dataEconomica", "formaPagamento", "conta", "contaDestino", "parcelas", "descricao"] as const) delete campos[k]
    if (r.intencao === "CONTA_FIXA") {
      Object.assign(campos, vencimentoFixo(norm.texto, t.hoje, r.dados.frequencia))
      if (r.perguntaAtual === "descricao") campos.descricao = nomeDaConta(norm.texto)
    } else if (r.perguntaAtual === "categoria" && !/^\d+$/.test(texto)) campos.categoriaDita = texto
  }

  // Nova operação completa enquanto outra está aberta: não misturar.
  const nova = intencaoEscrita(interp)
  if (nova && interp.intencao !== "CORRECAO" && !(ehPlanejamento(nova) && nova === r.intencao) && campos.valorCentavos && r.dados.valorCentavos
    && campos.valorCentavos !== r.dados.valorCentavos && r.perguntaAtual !== "valor") {
    t.codigo = "rascunho_pendente"
    t.mensagens.push(`Você tem uma operação aberta: ${rotuloIntencao(r)} de ${formatarCentavos(r.dados.valorCentavos)}. Confirme ou cancele antes de iniciar outra.`)
    if (r.estado === "AGUARDANDO_CONFIRMACAO") t.confirmacao = { rascunhoId: r.id, versao: r.versao, token: r.confirmacaoToken! }
    return
  }

  // Resposta direta à pergunta multimodal "Ela já foi paga?" (texto ou áudio)
  if (r.perguntaAtual === "jaFoiPago") {
    const negacaoExplicita =
      interp.intencao === "NEGACAO"
      || /^(?:nao|n)\b/.test(texto)
      || /\b(?:ainda nao|nao foi|nao esta|nao ta|nao paguei|nao pago|nao paga|sem pagar|a pagar|em aberto|vou pagar|vai vencer|vence)\b/.test(texto)
    const respondeuSim =
      !negacaoExplicita
      && (interp.intencao === "CONFIRMACAO" || /\b(sim|ja foi|paguei|pago|paga|pix|debito|dinheiro|transferencia|cartao)\b/.test(texto))
    const respondeuNao = negacaoExplicita || (!respondeuSim && /\b(depois|boleto)\b/.test(texto))
    if (respondeuNao && !respondeuSim) {
      r.dados.aguardandoConfirmacaoPagamento = false
      r.intencao = "DIVIDA"
      delete r.dados.formaPagamento
      delete r.dados.cartaoId
      delete r.dados.cartaoNome
      delete r.dados.cicloIds
      delete r.dados.carteiraId
      delete r.dados.carteiraNome
      const camposDivida: Extracao = { ...campos }
      delete camposDivida.formaPagamento
      if (!camposDivida.vencimento && camposDivida.dataEconomica) {
        camposDivida.vencimento = camposDivida.dataEconomica
        delete camposDivida.dataEconomica
      }
      mesclar(r, camposDivida)
      r.versao += 1
      r.atualizadoEm = t.agora.toISOString()
      r.expiraEm = new Date(t.agora.getTime() + (t.deps.ttlRascunhoMs ?? TTL_PADRAO_MS)).toISOString()
      await resolverDados(t, r)
      if (t.estado.rascunho === r) await perguntarOuResumir(t, r)
      return
    }
    if (respondeuSim) {
      r.dados.aguardandoConfirmacaoPagamento = false
      const formaFinal = campos.formaPagamento ?? r.dados.formaPagamento
      const parcelasFinal = campos.parcelas ?? r.dados.parcelas ?? 1
      if (formaFinal === "credito" || parcelasFinal > 1) {
        r.intencao = parcelasFinal > 1 ? "PARCELAMENTO" : "COMPRA_CREDITO"
      } else {
        r.intencao = "DESPESA"
      }
      mesclar(r, campos)
      r.versao += 1
      r.atualizadoEm = t.agora.toISOString()
      r.expiraEm = new Date(t.agora.getTime() + (t.deps.ttlRascunhoMs ?? TTL_PADRAO_MS)).toISOString()
      await resolverDados(t, r)
      if (t.estado.rascunho === r) await perguntarOuResumir(t, r)
      return
    }
  }

  // Resposta textual natural para escolha de duplicidade ("vincular", "outra operação", "cancelar")
  if (r.perguntaAtual === "duplicidade") {
    if (/\b(vincular|mesma compra|mesmo lancamento|anexar|ligar)\b/.test(texto)) {
      if (t.deps.exigirTokenConfirmacao) return perguntarOuResumir(t, r)
      await aplicarOpcao(t, r, "duplicidade", { id: "vincular", rotulo: "Vincular" })
      return
    }
    if (/\b(outra operacao|outra compra|registrar outra|registrar mesmo assim|nao e duplicada|diferente)\b/.test(texto)) {
      await aplicarOpcao(t, r, "duplicidade", { id: "nova_operacao", rotulo: "Outra operação" })
      r.versao += 1
      r.atualizadoEm = t.agora.toISOString()
      await resolverDados(t, r)
      if (t.estado.rascunho === r) await perguntarOuResumir(t, r)
      return
    }
  }

  const perspectiva = r.perguntaAtual === "perspectivaComercial"
    ? /^(?:(?:foi |e )?(?:uma )?compra|eu comprei)$/.test(texto) ? "compra"
      : /^(?:(?:foi |e )?(?:uma )?(?:minha )?venda|eu vendi)$/.test(texto) ? "venda"
      : undefined
    : undefined
  const opcao = perspectiva ? r.dados.opcoes?.find(x => x.id === perspectiva)
    : /^\d{1,2}$/.test(texto) ? r.dados.opcoes?.[Number(texto) - 1] : undefined
  let mudou = false
  if (OUTRO_PAGAMENTO.test(texto) && r.dados.carteiraId && ["DESPESA", "PAGAMENTO", "PAGAMENTO_FATURA", "RECEITA", "RECEBIMENTO"].includes(r.intencao)) {
    const d = r.dados
    delete d.formaPagamento; delete d.conta; delete d.carteiraId; delete d.carteiraNome; delete d.presumidos?.pagamento
    d.semSugestaoPagamento = true
    mudou = true
  } else if (opcao && r.perguntaAtual) {
    mudou = await aplicarOpcao(t, r, r.perguntaAtual, opcao)
    if (t.estado.rascunho !== r) return
  } else if (r.perguntaAtual === "perfil" || campos.perfil) {
    const perfis = await t.deps.autorizacao.listarPerfis(t.principal)
    const e: Extracao = campos.perfil ? campos : { ...campos, perfil: "EMPRESA", perfilTexto: texto }
    const p = escolherPerfil(perfis, /pessoal|particular|casa/.test(texto) ? { perfil: "PESSOAL" } : e, t.deps.perfilDaTela)
    if (p && p !== "INDISPONIVEL") {
      if (r.dados.presumidos?.perfil) { delete r.dados.presumidos.perfil; mudou = true }
      if (p.ref.perfilId !== r.perfil?.perfilId) { limparResolvidos(r.dados); r.perfil = p.ref; r.perfilRotulo = p.rotulo; mudou = true }
    } else if (p === null && r.perfil && campos.perfil && !campos.perfilTexto) {
      // "é da empresa" com mais de uma loja: pergunta qual.
      limparResolvidos(r.dados); r.perfil = undefined; r.perfilRotulo = undefined; mudou = true
    } else if (r.perguntaAtual === "perfil" || p === "INDISPONIVEL") {
      t.mensagens.push("Não identifiquei esse perfil.")
    }
  }
  if (!opcao) mudou = mesclar(r, campos) || mudou
  if (!mudou) {
    t.codigo = "nao_entendi_complemento"
    t.mensagens.push("Não entendi a resposta.")
    return perguntarOuResumir(t, r)
  }
  r.versao += 1
  r.atualizadoEm = t.agora.toISOString()
  r.expiraEm = new Date(t.agora.getTime() + (t.deps.ttlRascunhoMs ?? TTL_PADRAO_MS)).toISOString()
  t.codigo = interp.intencao === "CORRECAO" ? "corrigido" : "ok"
  await resolverDados(t, r)
  if (t.estado.rascunho === r) await perguntarOuResumir(t, r)
}

async function aplicarOpcao(t: Turno, r: Rascunho, campo: Campo, opcao: { id: string; rotulo: string }): Promise<boolean> {
  const d = r.dados
  switch (campo) {
    case "perfil": {
      const p = (await t.deps.autorizacao.listarPerfis(t.principal)).find(x => x.ref.perfilId === opcao.id)
      if (!p) { t.mensagens.push("Esse perfil não está mais disponível."); return false }
      if (p.ref.perfilId !== r.perfil?.perfilId) limparResolvidos(d)
      r.perfil = p.ref; r.perfilRotulo = p.rotulo; delete d.opcoes
      return true
    }
    case "valor": d.valorCentavos = opcao.id; delete d.valoresAmbiguos; delete d.opcoes; return true
    case "conta": d.carteiraId = opcao.id; d.carteiraNome = opcao.rotulo; delete d.opcoes; return true
    case "formaPagamento": {
      const nova = opcao.id as DadosRascunho["formaPagamento"]
      soltarConta(d, nova)
      d.formaPagamento = nova; delete d.opcoes
      return true
    }
    case "contaDestino": d.carteiraDestinoId = opcao.id; d.carteiraDestinoNome = opcao.rotulo; delete d.opcoes; return true
    case "cartao": d.cartaoId = opcao.id; d.cartaoNome = opcao.rotulo; delete d.cicloIds; delete d.opcoes
      delete d.cicloId; delete d.cicloRotulo; delete d.cicloRestanteCentavos; delete d.alocacoesFatura; return true
    case "fatura": {
      const ctx = await contextoLeitura(t, r)
      if (!ctx) return false
      const ciclo = (await t.deps.cadastros.listarFaturas(ctx)).find(c => c.id === d.cartaoId)?.ciclos.find(c => c.id === opcao.id)
      if (!ciclo || BigInt(ciclo.restanteCentavos) <= BigInt(0)) { t.mensagens.push("Essa fatura não está mais em aberto."); return false }
      selecionarFatura(d, ciclo)
      return true
    }
    case "perspectivaComercial":
      if (opcao.id === "compra") {
        d.perspectivaComercial = "COMPRA"
        d.aguardandoConfirmacaoPagamento = d.formaPagamento !== "credito"
        delete d.opcoes
        return true
      }
      t.estado.rascunho = undefined
      t.codigo = opcao.id === "venda" ? "documento_venda_a_verificar" : "cancelado"
      t.mensagens.push(opcao.id === "venda"
        ? "Confira a venda no histórico correspondente. Este comprovante não confirma o recebimento. Nada foi registrado."
        : "Proposta cancelada. Nada foi registrado.")
      return false
    case "titulo": {
      const ctx = await contextoLeitura(t, r)
      if (!ctx) return false
      const x = (await titulosDoRascunho(t, r, ctx)).find(y => y.id === opcao.id)
      if (!x) { t.mensagens.push("Essa conta não está mais em aberto."); return false }
      selecionarTitulo(d, x)
      return true
    }
    case "categoria": d.categoriaId = opcao.id; d.categoria = opcao.rotulo; delete d.opcoes; return true
    case "duplicidade": {
      if (opcao.id === "cancelar") {
        t.estado.rascunho = undefined
        t.codigo = "cancelado"
        t.mensagens.push("Proposta cancelada. Nenhuma operação adicional foi registrada.")
        return false
      }
      if (opcao.id === "nova_operacao") {
        d.duplicidadeIgnorada = true
        delete d.duplicidadeCandidatos
        delete d.opcoes
        return true
      }
      if (opcao.id === "vincular") {
        const cand = d.duplicidadeCandidatos?.[0]
        if (!cand || !r.perfil || cand.vinculoDisponivel === false) {
          t.estado.rascunho = undefined
          t.codigo = "vinculo_indisponivel"
          t.mensagens.push("Não encontrei o lançamento de destino para vincular. Nada foi registrado.")
          return false
        }
        const acessoEdit = await t.deps.autorizacao.contexto(t.principal, r.perfil, "edit")
        if (!acessoEdit.ok) {
          t.estado.rascunho = undefined
          t.codigo = "acesso_revogado"
          t.mensagens.push("Seu acesso de edição a este perfil não está autorizado. Nada foi vinculado nem registrado.")
          return false
        }
        const arquivo = t.deps.midiaEfemera?.() ?? null
        let arquivadoPermanente = false
        let documentoId: string | undefined
        let motivoStorage: string | undefined
        if (!t.deps.arquivamento) {
          motivoStorage = "STORAGE_BLOQUEADO"
          t.mensagens.push("O armazenamento privado de comprovantes está indisponível.")
        } else if (!arquivo || !d.documentoHash || createHash("sha256").update(arquivo.bytes).digest("hex") !== d.documentoHash) {
          motivoStorage = "NAO_FORNECIDO"
          t.mensagens.push("O arquivo original deste comprovante já não está disponível nesta conversa.")
        } else {
          const resArq = await t.deps.arquivamento.arquivarEVincular(acessoEdit.contexto, {
            nomeArquivo: arquivo.nomeArquivo,
            conteudo: arquivo.bytes,
            alvo: { tipo: cand.alvoTipo, id: cand.alvoId },
          })
          if (resArq.arquivado) {
            arquivadoPermanente = true
            documentoId = resArq.documentoId
          } else {
            motivoStorage = resArq.motivo
            t.mensagens.push(resArq.mensagemUsuario)
          }
        }
        t.estado.rascunho = undefined
        t.codigo = arquivadoPermanente ? "documento_vinculado" : "vinculo_indisponivel"
        t.vinculoDocumento = {
          alvoTipo: cand.alvoTipo,
          alvoId: cand.alvoId,
          ...(documentoId ? { documentoId } : {}),
          arquivadoPermanente,
          ...(motivoStorage ? { motivoStorage } : {}),
        }
        t.mensagens.push(
          arquivadoPermanente
            ? `Comprovante vinculado ao lançamento existente “${cand.descricao}” (${formatarCentavos(cand.valorCentavos)}).`
            : "O comprovante ficou sem vínculo. Nenhum novo lançamento foi registrado."
        )
        return false
      }
      return false
    }
    default: return false
  }
}

const CAMPOS_MESCLAVEIS: Array<keyof Extracao> = ["valorCentavos", "categoria", "descricao", "dataEconomica", "vencimento",
  "formaPagamento", "conta", "contaDestino", "parcelas", "contraparte", "quitar", "documentoId", "dia", "categoriaDita"]

/** Dinheiro vivo e banco não dividem a mesma conta: ao trocar entre eles, a conta que a pessoa não disse é escolhida de novo. */
function soltarConta(d: DadosRascunho, nova: DadosRascunho["formaPagamento"]) {
  if (!d.conta && nova !== d.formaPagamento && (nova === "dinheiro" || d.formaPagamento === "dinheiro")) { delete d.carteiraId; delete d.carteiraNome }
}

function mesclar(r: Rascunho, campos: Extracao): boolean {
  const d = r.dados
  let mudou = false
  for (const k of CAMPOS_MESCLAVEIS) {
    const v = campos[k]
    if (v === undefined) continue
    if ((k === "formaPagamento" || k === "conta") && d.presumidos?.pagamento) { delete d.presumidos.pagamento; mudou = true }
    if (d[k] === v) continue
    if (k === "formaPagamento") soltarConta(d, v as DadosRascunho["formaPagamento"])
    ;(d as Record<string, unknown>)[k] = v
    mudou = true
    if (k === "valorCentavos" || k === "quitar") { delete d.valoresAmbiguos; delete d.cicloIds; delete d.alocacoesFatura }
    if (k === "conta") {
      delete d.carteiraId; delete d.carteiraNome
      // Na fatura, o cartão já escolhido não muda quando o usuário informa a conta de pagamento.
      if (r.intencao !== "PAGAMENTO_FATURA") { delete d.cartaoId; delete d.cartaoNome; delete d.cicloIds }
    }
    if (k === "contaDestino") { delete d.carteiraDestinoId; delete d.carteiraDestinoNome }
    if (k === "categoria" || k === "categoriaDita") delete d.categoriaId
    if (k === "parcelas" || k === "dataEconomica") delete d.cicloIds
    if (k === "contraparte" && r.intencao === "PAGAMENTO") { delete d.tituloId; delete d.tituloDescricao; delete d.tituloRestanteCentavos }
  }
  if (campos.valoresAmbiguos && !campos.valorCentavos && !d.valorCentavos) { d.valoresAmbiguos = campos.valoresAmbiguos; mudou = true }
  return mudou
}

// ─── Confirmação e execução ────────────────────────────────────────────────

async function confirmar(t: Turno, r: Rascunho) {
  const { confirmacaoToken, respondendoA } = t.entrada
  if (t.deps.exigirTokenConfirmacao && (!confirmacaoToken || !respondendoA)) {
    t.codigo = "confirmacao_explicita_necessaria"
    t.mensagens.push("Confira os dados e toque no botão Confirmar do cartão.")
    return perguntarOuResumir(t, r)
  }
  if ((t.deps.exigirRespostaConfirmacao && !respondendoA) || (confirmacaoToken && confirmacaoToken !== r.confirmacaoToken)
    || (respondendoA && respondendoA !== r.confirmacaoMensagemId)) {
    t.codigo = "confirmacao_desatualizada"
    t.mensagens.push("Essa confirmação é de uma versão anterior da operação. Confira o resumo atual:")
    return perguntarOuResumir(t, r)
  }
  await criarCategoriaNova(t, r)
  r.estado = "EM_EXECUCAO"
  r.envio = { grupoChave: `gm-conv:${r.id}:v${r.versao}`, chave: `gm-conv-op:${r.id}:v${r.versao}`, versao: r.versao }
  // Grava a intenção de executar ANTES de tocar o G004: um segundo processo perde o CAS.
  await persistir(t)
  return executar(t, r)
}

/** O resumo confirmado dizia "Categoria nova". Fica resolvida antes do envio, para um reenvio levar a mesma proposta. */
async function criarCategoriaNova(t: Turno, r: Rascunho) {
  const d = r.dados
  if (!r.perfil || d.categoriaId || !categoriaReconhecida(d.categoria)) return
  try {
    const acesso = await t.deps.autorizacao.contexto(t.principal, r.perfil, "edit")
    if (acesso.ok) d.categoriaId = (await t.deps.cadastros.criarCategoria(acesso.contexto, d.categoria)).id
  } catch {
    // O gasto não depende da categoria: segue sem ela. Limite sem categoria não é enviado.
  }
}

async function executar(t: Turno, r: Rascunho) {
  const envio = r.envio
  const mapeado = propostaDoRascunho(r, new Date(r.atualizadoEm), diaCivil(new Date(r.atualizadoEm)))
  if (!envio || !mapeado.ok) {
    t.estado.rascunho = undefined
    t.codigo = "proposta_incompleta"
    t.mensagens.push("Não consegui montar a operação com segurança. Nada foi registrado.")
    return
  }
  if (r.perfil === undefined) throw new Error("rascunho_sem_perfil")
  let acesso: Awaited<ReturnType<DependenciasMotor["autorizacao"]["contexto"]>>
  try {
    acesso = await t.deps.autorizacao.contexto(t.principal, r.perfil, "edit")
  } catch {
    // Autorização indisponível: nada foi enviado, mas o estado fica seguro para reenvio com a mesma chave.
    r.estado = "INCERTO"
    t.codigo = "resultado_incerto"
    t.mensagens.push("Não consegui validar seu acesso agora. A operação não será registrada duas vezes.",
      t.deps.exigirRespostaConfirmacao ? "Responda “/gestor sim” à proposta original para tentar de novo."
        : "Responda “sim” para tentar de novo com segurança.")
    return
  }
  if (!acesso.ok) {
    if (r.estado === "INCERTO") {
      t.codigo = "aguardando_reconciliacao"
      t.mensagens.push("Não foi possível verificar a operação agora porque o acesso ao perfil não foi confirmado.")
      return
    }
    t.estado.rascunho = undefined
    t.codigo = "acesso_revogado"
    t.mensagens.push("Seu acesso para registrar nesse perfil não está autorizado. Nada foi registrado.")
    return
  }
  let res
  try {
    const { proposta } = mapeado
    res = proposta.tipo === "CONTA_FIXA" || proposta.tipo === "LIMITE_CATEGORIA"
      ? await t.deps.planejamento?.aplicar(acesso.contexto, { chave: envio.chave, proposta }) ?? { ok: false as const, tipo: "DEFINITIVO" as const, codigo: "planejamento_indisponivel" }
      : await t.deps.execucao.executar(acesso.contexto, { grupoChave: envio.grupoChave, chave: envio.chave, proposta })
  } catch {
    res = { ok: false as const, tipo: "INCERTO" as const, codigo: "excecao" }
  }
  if (res.ok) {
    t.estado.rascunho = undefined
    t.estado.ultimoPerfil = r.perfil
    const { formaPagamento: forma, carteiraId } = r.dados
    if (forma && forma !== "credito" && carteiraId && r.intencao !== "TRANSFERENCIA") {
      const novo: PagamentoRecente = { perfilId: r.perfil.perfilId, sentido: sentidoDoDinheiro(r.intencao), forma, carteiraId }
      const igual = (p: PagamentoRecente) => p.perfilId === novo.perfilId && p.sentido === novo.sentido && p.forma === forma && p.carteiraId === carteiraId
      t.estado.pagamentosRecentes = [novo, ...(t.estado.pagamentosRecentes ?? []).filter(p => !igual(p))].slice(0, 20)
    }
    t.estado.aplicadosRecentes = [...t.estado.aplicadosRecentes
      .filter(a => t.agora.getTime() - new Date(a.em).getTime() < JANELA_DUPLICIDADE_MS),
      {
        assinatura: assinaturaRascunho(r, diaCivil(new Date(r.criadoEm))),
        em: t.agora.toISOString(),
        operacaoId: res.operacaoId,
        // Conta fixa e limite não são lançamentos: um comprovante nunca é "repetido" deles.
        ...(ehPlanejamento(r.intencao) ? {} : { perfilId: r.perfil.perfilId, valorCentavos: res.valorCentavos }),
        data: r.dados.dataEconomica ?? diaCivil(new Date(r.criadoEm)),
        ...(r.dados.contraparte ? { contraparte: r.dados.contraparte } : {}),
        ...(r.dados.descricao ?? r.dados.categoria ? { descricao: r.dados.descricao ?? r.dados.categoria } : {}),
        ...(r.dados.carteiraNome ? { contaNome: r.dados.carteiraNome } : {}),
        ...(r.dados.documentoHash ? { sha256: r.dados.documentoHash } : {}),
        ...(r.dados.identificadorTransacao ? { identificadorTransacao: r.dados.identificadorTransacao } : {}),
        ...(r.dados.numeroDocumento ? { numeroDocumento: r.dados.numeroDocumento } : {}),
        ...(res.alvoDocumento ? { alvoTipo: res.alvoDocumento.tipo, alvoId: res.alvoDocumento.id } : {}),
      }].slice(-20)
    // No WhatsApp, "registrado" é respondido pela fila depois do COMMIT do G004; "planejado" sai por aqui.
    t.codigo = ehPlanejamento(r.intencao) ? "planejado" : "registrado"
    t.escrita = { operacaoId: res.operacaoId, valorCentavos: res.valorCentavos }
    t.mensagens.push(`Registrado ✅ ${resumo(r, diaCivil(new Date(r.atualizadoEm)))[0]}`)
    if (r.dados.lembrete) t.mensagens.push("O aplicativo no celular (versão 1.3 em diante) avisa na véspera e no dia do vencimento.")
    t.avisoLimite = await limiteDepoisDoGasto(t, r, acesso.contexto)
    if (t.avisoLimite) t.mensagens.push(t.avisoLimite)
    return
  }
  if (res.tipo === "INCERTO") {
    r.estado = "INCERTO"
    t.codigo = "resultado_incerto"
    t.mensagens.push("Não consegui confirmar se a operação foi concluída. Ela NÃO será registrada duas vezes.",
      t.deps.exigirRespostaConfirmacao ? "Responda “/gestor sim” à proposta original para verificar."
        : "Responda “sim” para eu verificar com segurança.")
    return
  }
  // DEFINITIVO: o servidor recusou antes do COMMIT. Nova versão → novas chaves G004.
  r.envio = undefined
  r.versao += 1
  const definitivo = MOTIVOS_DEFINITIVOS[res.codigo]
  if (definitivo?.encerra) {
    t.estado.rascunho = undefined
    t.codigo = "recusado"
    t.mensagens.push(`${definitivo.texto} Nada foi registrado.`)
    return
  }
  t.codigo = "recusado_corrigivel"
  t.mensagens.push(`${definitivo?.texto ?? res.mensagem ?? "O servidor não aceitou a operação."} Nada foi registrado. Corrija os dados ou diga “cancelar”.`)
  return perguntarOuResumir(t, r)
}

/** Lê o limite já com o gasto gravado. Falhar aqui não muda o que foi registrado. */
async function limiteDepoisDoGasto(t: Turno, r: Rascunho, ctx: unknown): Promise<string | undefined> {
  const d = r.dados
  if (r.intencao !== "DESPESA" || !d.categoriaId || !t.deps.planejamento || (d.dataEconomica ?? t.hoje).slice(0, 7) !== t.hoje.slice(0, 7)) return undefined
  const limite = (await t.deps.planejamento.limites(ctx).catch(() => [])).find(l => l.categoriaId === d.categoriaId)
  return limite && avisoDoLimite(limite)
}

const MOTIVOS_DEFINITIVOS: Record<string, { texto: string; encerra?: boolean }> = {
  acesso_negado: { texto: "Você não tem permissão para registrar nesse perfil.", encerra: true },
  periodo_fechado: { texto: "O período dessa data está fechado.", encerra: false },
  saldo_insuficiente: { texto: "A conta não tem saldo suficiente." },
  saldo_conta_insuficiente: { texto: "A conta de origem não tem saldo suficiente." },
  transferencia_mesma_conta: { texto: "A conta de origem e a de destino precisam ser diferentes." },
  conta_indisponivel: { texto: "A conta de destino não está disponível." },
  origem_ausente: { texto: "Não consegui retomar a operação com segurança." },
  titulo_indisponivel: { texto: "Essa conta a pagar não está mais disponível.", encerra: true },
  pagamento_acima_saldo: { texto: "O valor é maior que o saldo em aberto da conta." },
  categoria_indisponivel: { texto: "A categoria não está disponível neste perfil." },
  carteira_indisponivel: { texto: "A conta escolhida não está disponível." },
  ciclo_indisponivel: { texto: "A fatura do cartão não está disponível.", encerra: true },
  valor_acima_saldo_titulo: { texto: "O valor é maior que o saldo em aberto da conta." },
  valor_acima_saldo_fatura: { texto: "O valor é maior que o saldo em aberto da fatura." },
  alocacao_fatura_invalida: { texto: "O saldo da fatura mudou desde o resumo." },
  limite_cartao_insuficiente: { texto: "O cartão não tem limite disponível para essa compra.", encerra: true },
  ciclo_cartao_divergente: { texto: "As faturas escolhidas não pertencem ao mesmo cartão.", encerra: true },
  fatura_ausente: { texto: "Não consegui identificar a fatura com segurança." },
  revisao_expirada: { texto: "A operação expirou antes de ser concluída." },
}

// ─── Consulta ──────────────────────────────────────────────────────────────

/** Vendas, produtos, OS e compras só existem na loja: valem mesmo com a aba Pessoal aberta, e a resposta diz de qual loja são. */
async function responderSobreLoja(t: Turno, plano: PlanoConsulta, lojas: PerfilAutorizado[], e: Extracao, daTela?: PerfilRef) {
  const lembrete = () => {
    if (t.estado.rascunho) t.mensagens.push("Lembrete: ainda há uma operação em andamento.")
  }
  if (!ehConsultaLoja(plano)) return
  if (!t.deps.loja) { t.codigo = "loja_so_no_app"; t.mensagens.push("Vendas, ordens de serviço e clientes da loja eu consulto só no aplicativo Gestor Money."); return lembrete() }
  if (e.perfil === "PESSOAL") { t.codigo = "consulta_so_da_loja"; t.mensagens.push("Vendas, ordens de serviço e compras de clientes são da loja; no Pessoal não há esse registro."); return lembrete() }
  if (!lojas.length) { t.codigo = "consulta_so_da_loja"; t.mensagens.push("Essa pergunta é sobre a loja, e o seu usuário não tem nenhuma loja liberada no Gestor Money."); return lembrete() }
  // "da loja" sem nome não desempata duas lojas: vale a que está aberta na tela.
  const loja = lojas.length === 1 && !e.perfilTexto ? lojas[0] : escolherPerfil(lojas, e.perfilTexto ? e : {}, daTela)
  if (loja === "INDISPONIVEL") { t.codigo = "perfil_indisponivel"; t.mensagens.push("Não encontrei essa loja entre as que você pode consultar."); return lembrete() }
  if (!loja) {
    t.codigo = "consulta_perfil_ambiguo"
    t.mensagens.push(`De qual loja? ${perfisOrdenados(lojas).map(p => p.rotulo).join(", ")}. Abra a loja no topo da tela e pergunte de novo.`)
    return lembrete()
  }
  const acesso = await t.deps.autorizacao.contexto(t.principal, loja.ref, "view")
  if (!acesso.ok) { t.codigo = "acesso_revogado"; t.mensagens.push("Seu acesso a esse perfil não está autorizado."); return lembrete() }
  try {
    const res = await executarConsultaLoja(plano, acesso.contexto, t.deps.loja, t.hoje, loja.rotulo)
    t.mensagens.push(...res.mensagens)
    t.codigo = res.semAcesso ? "loja_sem_acesso" : "consulta"
    if (!res.semAcesso) t.consulta = { tipo: plano.tipo, fonte: "REGISTROS_DA_LOJA", asOf: t.agora.toISOString() }
  } catch {
    t.codigo = "consulta_indisponivel"
    t.mensagens.push("Não consegui consultar os registros da loja com segurança agora. Tente de novo em instantes.")
  }
  lembrete()
}

async function responderConsulta(t: Turno, interp: Interpretacao, texto: string) {
  const perfis = await t.deps.autorizacao.listarPerfis(t.principal)
  if (!perfis.length) { t.codigo = "sem_perfil"; t.mensagens.push("Você não tem um perfil financeiro autorizado para consultar."); return }
  const e = extrairCampos(texto, t.hoje)
  // Em pergunta, "na loja" é a própria loja ("quanto gastei na loja?"); "na loja de roupas" continua sendo lugar.
  if (!e.perfil && /\b(?:na|a|minha) loja\b(?! de\b)/.test(normalizarTexto(texto)) && !/\bpessoal\b/.test(normalizarTexto(texto))) e.perfil = "EMPRESA"
  const daTela = t.deps.perfilDaTela ?? t.estado.ultimoPerfil
  if (ehConsultaLoja(interp.consulta!)) return responderSobreLoja(t, interp.consulta, perfis.filter(p => p.ref.tipo === "EMPRESA"), e, daTela)
  const escolhido = escolherPerfil(perfis, e, daTela)
  if (escolhido === "INDISPONIVEL") { t.codigo = "perfil_indisponivel"; t.mensagens.push("Não encontrei esse perfil entre os que você pode consultar."); return }
  if (!escolhido) {
    t.codigo = "consulta_perfil_ambiguo"
    t.mensagens.push(`Sobre qual perfil? ${perfisOrdenados(perfis).map(p => p.rotulo).join(", ")}. Repita a pergunta indicando o perfil (ex.: “quanto gastei este mês no pessoal?”).`)
    return
  }
  const acesso = await t.deps.autorizacao.contexto(t.principal, escolhido.ref, "view")
  if (!acesso.ok) { t.codigo = "acesso_revogado"; t.mensagens.push("Seu acesso a esse perfil não está autorizado."); return }
  let plano = interp.consulta!
  if (plano.tipo === "FATURAMENTO") {
    // "Faturei" é venda na loja e dinheiro recebido no Pessoal.
    if (escolhido.ref.tipo === "EMPRESA" && t.deps.loja) return responderSobreLoja(t, { ...plano, tipo: "VENDAS" }, [escolhido], {}, daTela)
    plano = { ...plano, tipo: "RECEITAS" }
  }
  try {
    if (ehConsultaPlanejamento(plano)) {
      const linhas = await responderPlano(t, plano, acesso.contexto)
      if (linhas) {
        t.mensagens.push(...linhas, `(${escolhido.rotulo})`)
        t.codigo = "consulta"
        t.consulta = { tipo: plano.tipo, fonte: "PLANEJAMENTO", asOf: t.agora.toISOString() }
        t.estado.ultimoPerfil = escolhido.ref
        return lembrarRascunho(t)
      }
      // Nenhuma categoria com limite: a pergunta pode ser sobre o cartão.
      plano = { ...plano, tipo: "LIMITES" }
      if (t.deps.planejamento) t.mensagens.push("Nenhuma categoria tem limite neste mês. Para criar, diga por exemplo: “limite de 400 para mercado”.")
    }
    const res = await executarConsulta(plano, acesso.contexto, t.deps.consulta, t.hoje, escolhido.rotulo)
    t.mensagens.push(...res.mensagens)
    if (plano.tipo === "CLIENTE_DEVE" && escolhido.ref.tipo === "PESSOAL" && perfis.some(p => p.ref.tipo === "EMPRESA")) {
      t.mensagens.push("Olhei só no Pessoal. Se for cliente da loja, pergunte na aba Empresa.")
    }
    t.codigo = "consulta"
    t.consulta = { tipo: plano.tipo, fonte: "G005_CONSULTA_CANONICA", asOf: res.asOf, versaoCalculo: res.versaoCalculo }
    t.estado.ultimoPerfil = escolhido.ref
  } catch {
    t.codigo = "consulta_indisponivel"
    t.mensagens.push("Não consegui consultar os dados financeiros com segurança agora. Tente de novo em instantes.")
  }
  lembrarRascunho(t)
}

function lembrarRascunho(t: Turno) {
  if (t.estado.rascunho?.estado === "AGUARDANDO_CONFIRMACAO") t.mensagens.push("Lembrete: há uma operação aguardando sua confirmação.")
  else if (t.estado.rascunho?.estado === "COLETANDO") t.mensagens.push("Lembrete: ainda há uma operação em andamento.")
}

async function responderPlano(t: Turno, plano: PlanoConsulta & { tipo: TipoConsultaPlanejamento }, ctx: unknown): Promise<string[] | null> {
  if (t.deps.planejamento) return responderPlanejamento(plano, ctx, t.deps.planejamento, t.hoje)
  return plano.tipo === "LIMITES_CATEGORIA" ? null : ["Essa resposta está disponível no aplicativo Gestor Money."]
}

// ─── Estado ────────────────────────────────────────────────────────────────

function expirarSeVencido(t: Turno) {
  const r = t.estado.rascunho
  if (!r || (r.estado !== "COLETANDO" && r.estado !== "AGUARDANDO_CONFIRMACAO")) return
  if (t.agora.getTime() < new Date(r.expiraEm).getTime()) return
  t.estado.rascunho = undefined
  t.mensagens.push("A operação pendente expirou por segurança e não foi registrada.")
}

async function persistir(t: Turno, resposta?: RespostaAssistente) {
  const anterior = t.estado.versaoEstado
  const proximo = { ...t.estado, versaoEstado: anterior + 1 }
  const repo = t.deps.repositorio
  const salvo = resposta && repo.salvarComResposta
    ? await repo.salvarComResposta(t.chave, proximo, anterior, t.entrada.mensagemId, resposta)
    : await repo.salvar(t.chave, proximo, anterior)
  if (!salvo) throw new ConflitoConcorrente()
  t.estado.versaoEstado = anterior + 1
}

function montarResposta(t: Turno): RespostaAssistente {
  const r = t.estado.rascunho
  return {
    mensagens: t.mensagens, codigo: t.codigo, respostaId: t.respostaId,
    ...(r ? { rascunho: { id: r.id, versao: r.versao, estado: r.estado, intencao: r.intencao, pendencias: r.pendencias } } : {}),
    ...(t.confirmacao && r?.estado === "AGUARDANDO_CONFIRMACAO" ? { confirmacao: t.confirmacao } : {}),
    ...(t.escrita ? { escritaFinanceira: t.escrita } : {}),
    ...(t.avisoLimite ? { avisoLimite: t.avisoLimite } : {}),
    ...(t.vinculoDocumento ? { vinculoDocumento: t.vinculoDocumento } : {}),
    ...(t.consulta ? { consulta: t.consulta } : {}),
  }
}
