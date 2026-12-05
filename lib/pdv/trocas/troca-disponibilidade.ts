/**
 * OMNI-PDV-TROCAS-DEVOLUCOES-INTEGRIDADE-HISTORICO-P1-001
 *
 * Núcleo PURO de trocas/devoluções — sem Prisma, sem rede. É a única regra de:
 *  - identidade da linha original (`lineIndex` = posição em `Venda.payload.lines`, com
 *    fallback para `ItemVenda` quando a venda legada não tem payload);
 *  - quantidade já devolvida por linha (devoluções PERSISTIDAS no servidor — nunca o
 *    `qtyReturned` do localStorage, que é só reflexo otimista de um terminal);
 *  - valor devolvido (proporcional ao total líquido da venda, centavo a centavo, sem
 *    nunca ultrapassar o valor efetivamente pago na linha somando devoluções parciais);
 *  - destino físico de cada linha (produto volta ao estoque; serviço, item avulso ou
 *    produto removido nunca geram movimento inventado).
 *
 * PADARIA-KG-FULL-STACK-CURRENT-MAIN-RECONCILIATION-001 — linha vendida POR PESO (contrato
 * manual KG da pilha #315/#335) é devolvível em kg com 3 casas quando a linha foi VERIFICADA
 * contra `venda_itens` (`verificarLinhasKg`). Toda conta de quantidade e valor dessas linhas
 * usa unidades mínimas inteiras (gramas × centavos) — nunca Float em milésimos.
 */
import { resolveSaleLineItemType, type SaleLineItemType } from "@/lib/sale-line-classification"
import { isVirtualSaleLine } from "@/lib/os-pdv-virtual-lines"

export const TROCA_PAYLOAD_SCHEMA = "pdv-troca-v1" as const

export function arredonda2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : ""
}

function num(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

/** Linha da venda original, com identidade estável e códigos do snapshot quando existirem. */
export type LinhaVendaOriginal = {
  lineIndex: number
  inventoryId: string
  /** `Produto.id` capturado no carrinho (quando a venda o registrou). */
  produtoId: string
  name: string
  quantity: number
  unitPrice: number
  lineTotal: number
  itemType: SaleLineItemType
  isAvulso: boolean
  /** Linha de aparelho controlado por IMEI (devolução pela unidade física exata). */
  isDevice: boolean
  /** `deviceSale.aparelhoId` da linha (unidade física vendida); vazio fora de aparelho. */
  aparelhoId: string
  /** Seleção modelo/cor de acessório (dado passivo, só exibição). */
  accessoryLabel: string
  /** Códigos gravados NA VENDA (snapshot histórico). Nunca preenchido a partir do cadastro atual. */
  snapshotSku: string
  snapshotBarcode: string
  /**
   * Código operacional gravado na linha no momento da venda (`inventoryId` quando ele é
   * SKU/EAN e não o id técnico do produto). É dado histórico real — vendas antigas não têm
   * campo próprio de código, mas o PDV gravava aqui o código bipado/selecionado.
   */
  codigoNaVenda: string
  /**
   * Linha vendida POR PESO (KG, quantidade fracionária — pilha Padaria #315/#335). Não é
   * arredondada nem tratada como unidade: o fluxo de troca a recusa explicitamente até o
   * contrato de devolução fracionada (#336) existir.
   */
  porPeso: boolean
  /**
   * Gramas vendidas na linha KG VERIFICADA (payload `quantityUnit: "KG"` + `ItemVenda.quantidadeKg`
   * idêntico, venda com marcador do protocolo). `null` = linha por peso fora do contrato
   * (legado/inconsistente): segue recusada, nunca arredondada nem reinterpretada.
   */
  kgGramas: number | null
  /** `ItemVenda.id` gravado na linha pelo escritor KG (`line.itemId`). */
  itemId: string
  /** `ItemVenda.inventoryId` da linha KG verificada: chave do teto no banco (`f8_kg_return_saldo_disp`). */
  itemInventoryId: string
}

/** Gramas exatas de um texto/número em kg com até 3 casas (`"0.350"`, `0.35`). `null` fora do contrato. */
export function gramasExatas(v: unknown): number | null {
  const t = typeof v === "number" ? (Number.isFinite(v) ? String(v) : "") : typeof v === "string" ? v.trim() : ""
  const m = /^(\d{1,12})(?:\.(\d{1,3}))?$/.exec(t)
  if (!m) return null
  const g = Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0"))
  return Number.isSafeInteger(g) && g > 0 ? g : null
}

/**
 * Gramas de um valor lido do BANCO (`Decimal(65,30)`): zeros à direita da escala são
 * removidos antes da regra de 3 casas ("0.350000…" = 350 g; "0.3501" continua inválido).
 * Entrada do operador usa `gramasExatas` direto (sem tolerância de escala).
 */
export function gramasDoBanco(v: unknown): number | null {
  if (v === null || v === undefined) return null
  const t = String(v).trim()
  return gramasExatas(/^\d+\.\d+$/.test(t) ? t.replace(/0+$/, "").replace(/\.$/, "") : t)
}

/** Quantidade da linha em unidades mínimas inteiras (KG verificado = gramas; demais = unidades). */
export function unidadesMinimas(linha: Pick<LinhaVendaOriginal, "kgGramas">, quantidade: number): number {
  return linha.kgGramas !== null ? Math.round(quantidade * 1000) : quantidade
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

export type ItemVendaRow = {
  inventoryId: string | null
  nome: string
  /** Nulo em linha vendida por peso (pilha KG grava o peso em outra coluna). */
  quantidade: number | null
  precoUnitario: number
  lineTotal: number
  /** Peso exato (Decimal) da linha KG; ausente/nulo em UN. */
  quantidadeKg?: unknown
}

/** `inventoryId` que é código de balcão (SKU/EAN), não id técnico (cuid) nem linha virtual. */
function codigoOperacional(inventoryId: string, produtoId: string): string {
  if (!inventoryId || inventoryId === produtoId || isVirtualSaleLine(inventoryId)) return ""
  if (/^c[a-z0-9]{20,}$/.test(inventoryId)) return ""
  return inventoryId
}

function accessoryLabelFrom(sel: unknown): string {
  const o = asRecord(sel)
  if (!o) return ""
  const modelo = [str(o.deviceBrand), str(o.deviceModelName)].filter(Boolean).join(" ")
  const cor = str(o.customColorLabel) || str(o.colorLabel)
  const partes = [modelo, cor].filter(Boolean)
  return partes.join(" · ")
}

/**
 * Deriva as linhas da venda. `payload.lines` é a fonte rica (itemType, produtoId, avulso,
 * acessório); `ItemVenda` é o fallback de vendas legadas sem snapshot de linhas.
 */
export function linhasDaVenda(payload: unknown, itens: ItemVendaRow[]): LinhaVendaOriginal[] {
  const p = asRecord(payload)
  const raw = p && Array.isArray(p.lines) ? (p.lines as unknown[]) : null
  if (raw && raw.length > 0) {
    return raw.map((rawLine, lineIndex) => {
      const l = asRecord(rawLine) ?? {}
      const inventoryId = str(l.inventoryId)
      const rawQty = num(l.quantity)
      const porPeso = l.quantityUnit === "KG" || l.vendaPorPeso === true || !Number.isInteger(rawQty)
      const quantity = porPeso ? Math.max(0, rawQty) : Math.max(0, Math.round(rawQty))
      const unitPrice = num(l.unitPrice)
      const lineTotal = l.lineTotal !== undefined ? num(l.lineTotal) : arredonda2(unitPrice * quantity)
      const itemType = resolveSaleLineItemType({
        inventoryId,
        itemType: (l.itemType as SaleLineItemType | undefined) ?? null,
        isAvulso: l.isAvulso === true,
      })
      return {
        lineIndex,
        inventoryId,
        produtoId: str(l.produtoId),
        name: str(l.name) || "Item",
        quantity,
        unitPrice,
        lineTotal,
        itemType,
        isAvulso: itemType === "avulso",
        isDevice: Boolean(asRecord(l.deviceSale)),
        aparelhoId: str(asRecord(l.deviceSale)?.aparelhoId),
        accessoryLabel: accessoryLabelFrom(l.accessorySelection),
        snapshotSku: str(l.sku),
        snapshotBarcode: str(l.barcode) || str(l.codigoBarras),
        codigoNaVenda: itemType === "produto" ? codigoOperacional(inventoryId, str(l.produtoId)) : "",
        porPeso,
        // Só a linha do contrato KG (`quantityUnit: "KG"`) é candidata; a verificação contra o
        // banco (`verificarLinhasKg`) decide. Peso legado (sem o contrato) nunca vira gramas.
        kgGramas: porPeso && l.quantityUnit === "KG" ? gramasExatas(rawQty) : null,
        itemId: str(l.itemId),
        itemInventoryId: "",
      }
    })
  }
  return itens.map((it, lineIndex) => {
    const inventoryId = it.inventoryId ?? ""
    const itemType = resolveSaleLineItemType({ inventoryId })
    const kgTexto = it.quantidadeKg === null || it.quantidadeKg === undefined ? null : String(it.quantidadeKg)
    return {
      lineIndex,
      inventoryId,
      produtoId: "",
      name: it.nome || "Item",
      quantity: it.quantidade == null ? (kgTexto !== null ? Math.max(0, Number(kgTexto) || 0) : 0) : Math.max(0, Math.round(it.quantidade)),
      unitPrice: it.precoUnitario,
      lineTotal: it.lineTotal,
      itemType,
      isAvulso: itemType === "avulso",
      isDevice: false,
      aparelhoId: "",
      accessoryLabel: "",
      snapshotSku: "",
      snapshotBarcode: "",
      codigoNaVenda: "",
      // ItemVenda sem quantidade inteira (KG grava o peso em outra coluna) = venda por peso.
      porPeso: it.quantidade == null || !Number.isInteger(it.quantidade),
      // Venda legada SEM payload de linhas: sem `itemId` não há verificação de identidade — recusada.
      kgGramas: null,
      itemId: "",
      itemInventoryId: "",
    }
  })
}

/**
 * Confirma as linhas KG contra `venda_itens` (fonte que o banco usa para o teto). A linha só
 * vira devolvível por peso quando: a venda carrega o marcador do protocolo manual KG, o
 * `itemId` do payload aponta para um `ItemVenda` com `quantidadeKg` e o peso é idêntico ao
 * do payload. Qualquer divergência zera `kgGramas` (fail-closed, sem reinterpretar saldo).
 */
export function verificarLinhasKg(
  linhas: LinhaVendaOriginal[],
  ctx: { vendaManualKg: boolean; itens: Array<{ id?: string; inventoryId: string | null; quantidade: number | null; quantidadeKg?: unknown }> },
): LinhaVendaOriginal[] {
  return linhas.map((l) => {
    if (l.kgGramas === null) return l
    const row = ctx.vendaManualKg && l.itemId ? ctx.itens.find((i) => i.id === l.itemId) : undefined
    const gramasBanco = row && row.quantidade === null && row.quantidadeKg != null ? gramasDoBanco(row.quantidadeKg) : null
    const inv = (row?.inventoryId ?? "").trim()
    if (gramasBanco === null || gramasBanco !== l.kgGramas || !inv) return { ...l, kgGramas: null }
    return { ...l, itemInventoryId: inv }
  })
}

/** Devolução persistida (qualquer origem: fluxo novo `pdv-troca-v1` ou rota legada). */
export type DevolucaoPersistida = {
  id: string
  localId: string
  tipo: string
  at: Date | string
  payload: unknown
  /** Valor devolvido gravado no documento (financeiro), quando disponível. */
  valorTotal?: number
  itens: Array<{ inventoryId: string | null; nome: string; quantidade: number | null; quantidadeKg?: unknown }>
}

export type AlocacaoLinha = {
  lineIndex: number
  devolvido: number
  devolucoes: Array<{ localId: string; quantidade: number }>
}

/** Linhas explícitas (`lineIndex`) gravadas pelo fluxo novo. */
function linhasExplicitas(payload: unknown): Array<{ lineIndex: number; quantidade: number }> | null {
  const p = asRecord(payload)
  if (!p || p.schema !== TROCA_PAYLOAD_SCHEMA || !Array.isArray(p.linhas)) return null
  const out: Array<{ lineIndex: number; quantidade: number }> = []
  for (const raw of p.linhas as unknown[]) {
    const l = asRecord(raw)
    if (!l) continue
    const lineIndex = Math.trunc(num(l.lineIndex))
    // Linha KG grava `gramas` (inteiro exato); `quantidade` (kg) é só leitura humana.
    const gramas = typeof l.gramas === "number" && Number.isSafeInteger(l.gramas) && l.gramas > 0 ? l.gramas : null
    const quantidade = gramas !== null ? gramas / 1000 : Math.max(0, Math.round(num(l.quantidade)))
    if (lineIndex >= 0 && quantidade > 0) out.push({ lineIndex, quantidade })
  }
  return out
}

function chaveLegada(inventoryId: string, nome: string): string {
  return inventoryId ? `id:${inventoryId}` : `nome:${nome.trim().toLowerCase()}`
}

/**
 * Atribui devoluções persistidas às linhas da venda.
 *  - Fluxo novo: exato por `lineIndex`.
 *  - Legado (só `inventoryId`/`nome`): distribui em ordem pelas linhas com a mesma chave,
 *    limitado ao saldo de cada linha. Nada é contado duas vezes; o que não couber em
 *    nenhuma linha vai para `naoAlocado` (sinal de inconsistência, exibido à parte).
 */
export function alocarDevolucoes(
  linhas: LinhaVendaOriginal[],
  devolucoes: DevolucaoPersistida[],
): { porLinha: AlocacaoLinha[]; naoAlocado: Array<{ localId: string; nome: string; quantidade: number }> } {
  const porLinha: AlocacaoLinha[] = linhas.map((l) => ({ lineIndex: l.lineIndex, devolvido: 0, devolucoes: [] }))
  const naoAlocado: Array<{ localId: string; nome: string; quantidade: number }> = []
  const add = (idx: number, localId: string, q: number) => {
    const a = porLinha[idx]!
    a.devolvido = round3(a.devolvido + q)
    const ex = a.devolucoes.find((d) => d.localId === localId)
    if (ex) ex.quantidade = round3(ex.quantidade + q)
    else a.devolucoes.push({ localId, quantidade: q })
  }

  const ordenadas = [...devolucoes].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
  for (const dev of ordenadas) {
    const explicitas = linhasExplicitas(dev.payload)
    if (explicitas) {
      for (const e of explicitas) {
        if (e.lineIndex < linhas.length) add(e.lineIndex, dev.localId, e.quantidade)
        else naoAlocado.push({ localId: dev.localId, nome: `linha ${e.lineIndex}`, quantidade: e.quantidade })
      }
      continue
    }
    for (const it of dev.itens) {
      if (it.quantidade == null) {
        // Item KG sem `linhas` explícitas não tem identidade de linha: inconsistência visível,
        // nunca distribuída por nome/SKU (o teto do banco continua valendo).
        naoAlocado.push({ localId: dev.localId, nome: it.nome, quantidade: Number(String(it.quantidadeKg ?? 0)) || 0 })
        continue
      }
      let restante = Math.max(0, Math.round(it.quantidade))
      const chave = chaveLegada((it.inventoryId ?? "").trim(), it.nome)
      for (const l of linhas) {
        if (restante <= 0) break
        const chaveLinha = chaveLegada(l.inventoryId, l.name)
        const casaPorProduto = !!(it.inventoryId && l.produtoId && it.inventoryId.trim() === l.produtoId)
        if (chaveLinha !== chave && !casaPorProduto) continue
        if (l.porPeso) continue // legado inteiro nunca abate peso
        const livre = l.quantity - porLinha[l.lineIndex]!.devolvido
        if (livre <= 0) continue
        const q = Math.min(livre, restante)
        add(l.lineIndex, dev.localId, q)
        restante -= q
      }
      if (restante > 0) naoAlocado.push({ localId: dev.localId, nome: it.nome, quantidade: restante })
    }
  }
  return { porLinha, naoAlocado }
}

/**
 * Valor líquido de cada linha (indexado por `lineIndex`) com o desconto global rateado em
 * CENTAVOS pelo maior resto: a soma fecha exatamente em min(total da venda, soma das
 * linhas). Acréscimo nunca aumenta a devolução; rateio proporcional linha a linha podia
 * somar 1 centavo acima do pago (ex.: 20,00 em três linhas de 10,00 → 6,67 × 3 = 20,01).
 */
export function liquidosPorLinha(totalVenda: number, linhas: LinhaVendaOriginal[]): number[] {
  const brutos = linhas.map((l) => Math.max(0, Math.round(l.lineTotal * 100)))
  const soma = brutos.reduce((s, c) => s + c, 0)
  const alvo = Math.min(soma, Math.max(0, Math.round((Number.isFinite(totalVenda) ? totalVenda : soma / 100) * 100)))
  if (soma === 0 || alvo === soma) return brutos.map((c) => c / 100)
  const exatos = brutos.map((c) => (c * alvo) / soma)
  const base = exatos.map((x) => Math.floor(x))
  let resto = alvo - base.reduce((s, c) => s + c, 0)
  const ordem = exatos.map((x, i) => ({ i, f: x - Math.floor(x) })).sort((a, b) => b.f - a.f || a.i - b.i)
  for (const { i } of ordem) {
    if (resto <= 0) break
    base[i]! += 1
    resto -= 1
  }
  return base.map((c) => c / 100)
}

/**
 * Valor a devolver por `qtd` unidades de uma linha, dado o que já foi devolvido.
 * Calculado como diferença de acumulados arredondados → a soma das devoluções parciais
 * fecha EXATAMENTE no valor líquido da linha (sem centavo a mais ou a menos).
 */
export function valorDevolucaoLinha(linha: LinhaVendaOriginal, liquidoLinha: number, jaDevolvido: number, qtd: number): number {
  if (linha.quantity <= 0 || qtd <= 0) return 0
  if (linha.kgGramas !== null) {
    // KG: acumulado em centavos × gramas inteiros (meio centavo para cima). A última devolução
    // recebe exatamente o que falta do líquido pago da linha (absorve o arredondamento).
    const total = BigInt(linha.kgGramas)
    const cent = BigInt(Math.max(0, Math.round(liquidoLinha * 100)))
    const acum = (g: number) => {
      const gg = BigInt(Math.min(Math.max(0, g), linha.kgGramas!))
      return Number((BigInt(2) * cent * gg + total) / (BigInt(2) * total))
    }
    const antes = Math.round(jaDevolvido * 1000)
    return (acum(antes + Math.round(qtd * 1000)) - acum(antes)) / 100
  }
  const liquido = arredonda2(Math.max(0, liquidoLinha))
  const acumulado = (q: number) => arredonda2((liquido * Math.min(q, linha.quantity)) / linha.quantity)
  return arredonda2(acumulado(jaDevolvido + qtd) - acumulado(jaDevolvido))
}

export type DestinoFisico = "retorna_estoque" | "servico" | "sem_vinculo_estoque" | "aparelho_imei" | "nao_revendavel" | "venda_por_peso"

/** Destino físico pela identidade da LINHA histórica (não pelo cadastro atual). */
export function destinoFisicoDaLinha(l: LinhaVendaOriginal): DestinoFisico {
  if (l.porPeso) return "venda_por_peso"
  if (l.isDevice) return "aparelho_imei"
  if (l.itemType === "servico" || l.itemType === "ordem_servico") return "servico"
  if (l.itemType === "avulso" || !l.inventoryId || isVirtualSaleLine(l.inventoryId)) return "sem_vinculo_estoque"
  return "retorna_estoque"
}

export type LinhaComDisponibilidade = LinhaVendaOriginal & {
  devolvido: number
  disponivel: number
  devolucoes: Array<{ localId: string; quantidade: number }>
  destino: DestinoFisico
}

/**
 * `aparelhosIndisponiveis`: unidades cuja garantia DESTA venda já não está `ativa` (devolvida,
 * recomprada, cancelada) — a linha de aparelho correspondente fica com disponível 0.
 */
export function linhasComDisponibilidade(
  linhas: LinhaVendaOriginal[],
  devolucoes: DevolucaoPersistida[],
  aparelhosIndisponiveis?: ReadonlySet<string>,
): { linhas: LinhaComDisponibilidade[]; naoAlocado: Array<{ localId: string; nome: string; quantidade: number }> } {
  const { porLinha, naoAlocado } = alocarDevolucoes(linhas, devolucoes)
  return {
    linhas: linhas.map((l) => {
      const a = porLinha[l.lineIndex]!
      const unidadeFora = l.isDevice && !!l.aparelhoId && aparelhosIndisponiveis?.has(l.aparelhoId) === true
      return {
        ...l,
        devolvido: a.devolvido,
        disponivel: unidadeFora ? 0 : Math.max(0, round3(l.quantity - a.devolvido)),
        devolucoes: a.devolucoes,
        destino: destinoFisicoDaLinha(l),
      }
    }),
    naoAlocado,
  }
}

/**
 * `naoRevendavel`: o item voltou com defeito/sem condição de venda — NÃO retorna ao estoque
 * comercializável (P1-003). Tratamento explícito do operador, nunca inferido.
 */
export type PedidoLinhaDevolucao = {
  lineIndex: number
  /** UN: unidades inteiras. Ausente em linha KG. */
  quantidade?: number
  /** KG: peso em kg com até 3 casas (`"0.350"`). Exclusivo de linha vendida por peso. */
  quantidadeKg?: string
  naoRevendavel?: boolean
}

/** Política KG lida NO COMMIT pelo escritor (loja + schema). */
export type PoliticaKgDevolucao = { permitido: true } | { permitido: false; code: string; message: string }

export type ValidacaoLinhas =
  | { ok: true; linhas: Array<{ linha: LinhaComDisponibilidade; quantidade: number; gramas: number | null; valor: number; naoRevendavel: boolean }>; valorTotal: number }
  | { ok: false; code: string; message: string }

/**
 * Valida o pedido contra a disponibilidade SERVIDOR. Fail-closed em: linha inexistente,
 * linha repetida, quantidade não inteira/≤0, acima do disponível, aparelho IMEI sem unidade
 * identificada ou com quantidade ≠ 1 (aparelho é devolvido por UMA unidade física).
 */
export function validarLinhasDevolucao(
  disponiveis: LinhaComDisponibilidade[],
  pedido: PedidoLinhaDevolucao[],
  liquidos: number[],
  politicaKg: PoliticaKgDevolucao = { permitido: false, code: "DEVOLUCAO_POR_PESO_NAO_SUPORTADA", message: "Troca/devolução por peso indisponível." },
): ValidacaoLinhas {
  if (!Array.isArray(pedido) || pedido.length === 0) {
    return { ok: false, code: "SEM_LINHAS", message: "Selecione ao menos um item e a quantidade a devolver." }
  }
  const vistos = new Set<number>()
  const out: Array<{ linha: LinhaComDisponibilidade; quantidade: number; gramas: number | null; valor: number; naoRevendavel: boolean }> = []
  for (const p of pedido) {
    if (!Number.isInteger(p.lineIndex) || vistos.has(p.lineIndex)) {
      return { ok: false, code: "LINHA_INVALIDA", message: "Linha da venda inválida ou repetida." }
    }
    vistos.add(p.lineIndex)
    const linha = disponiveis.find((l) => l.lineIndex === p.lineIndex)
    if (!linha) return { ok: false, code: "LINHA_INEXISTENTE", message: "O item não consta nesta venda." }
    if (linha.destino === "venda_por_peso") {
      if (linha.kgGramas === null) {
        return {
          ok: false,
          code: "DEVOLUCAO_POR_PESO_NAO_SUPORTADA",
          message: `${linha.name} foi vendido por peso fora do contrato KG: troca/devolução não é suportada para esta linha.`,
        }
      }
      if (!politicaKg.permitido) return { ok: false, code: politicaKg.code, message: politicaKg.message }
      const g = p.quantidade === undefined ? gramasExatas(p.quantidadeKg) : null
      if (g === null) {
        return {
          ok: false,
          code: "QUANTIDADE_KG_INVALIDA",
          message: `${linha.name}: informe o peso devolvido em kg, maior que zero e com até 3 casas (mínimo 0,001 kg).`,
        }
      }
      if (typeof p.naoRevendavel !== "boolean") {
        return {
          ok: false,
          code: "CONDICAO_MERCADORIA_OBRIGATORIA_KG",
          message: `${linha.name}: informe se o produto volta ao estoque (apto para revenda) ou não.`,
        }
      }
      const livre = Math.max(0, linha.kgGramas - Math.round(linha.devolvido * 1000))
      if (g > livre) {
        const kg = (n: number) => `${(n / 1000).toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3, useGrouping: false })} kg`
        return {
          ok: false,
          code: "DEVOLUCAO_ACIMA_DO_DISPONIVEL",
          message: `${linha.name}: vendido ${kg(linha.kgGramas)}, já devolvido ${kg(Math.round(linha.devolvido * 1000))}, disponível ${kg(livre)}.`,
        }
      }
      const quantidade = g / 1000
      out.push({ linha, quantidade, gramas: g, valor: valorDevolucaoLinha(linha, liquidos[linha.lineIndex] ?? 0, linha.devolvido, quantidade), naoRevendavel: p.naoRevendavel })
      continue
    }
    if (p.quantidadeKg !== undefined || !Number.isInteger(p.quantidade) || (p.quantidade ?? 0) <= 0) {
      return { ok: false, code: "QUANTIDADE_INVALIDA", message: `Quantidade inválida para ${linha.name}.` }
    }
    const qtd = p.quantidade as number
    if (linha.destino === "aparelho_imei") {
      // Sem a unidade física gravada na linha não há como reverter garantia e unidade: fail-closed.
      if (!linha.aparelhoId) {
        return { ok: false, code: "APARELHO_REVERSAO_NAO_INTEGRADA", message: "Devolução de aparelho por IMEI ainda não é integrada." }
      }
      if (linha.quantity !== 1 || qtd !== 1) {
        return { ok: false, code: "APARELHO_QUANTIDADE_INVALIDA", message: `${linha.name}: aparelho por IMEI é devolvido por unidade (quantidade 1).` }
      }
      if (linha.disponivel <= 0) {
        return { ok: false, code: "APARELHO_JA_DEVOLVIDO", message: `${linha.name}: esta unidade já foi devolvida ou mudou de situação (recompra, cancelamento).` }
      }
    }
    if (qtd > linha.disponivel) {
      return {
        ok: false,
        code: "DEVOLUCAO_ACIMA_DO_DISPONIVEL",
        message: `${linha.name}: vendido ${linha.quantity}, já devolvido ${linha.devolvido}, disponível ${linha.disponivel}.`,
      }
    }
    out.push({ linha, quantidade: qtd, gramas: null, valor: valorDevolucaoLinha(linha, liquidos[linha.lineIndex] ?? 0, linha.devolvido, qtd), naoRevendavel: p.naoRevendavel === true })
  }
  return { ok: true, linhas: out, valorTotal: arredonda2(out.reduce((s, l) => s + l.valor, 0)) }
}

/** Status agregado da venda após devoluções (mesma regra da rota legada). */
export function statusVendaAposDevolucoes(statusAtual: string, linhas: LinhaComDisponibilidade[]): string {
  if (statusAtual === "cancelada") return statusAtual
  // Unidades mínimas por linha (KG = gramas): venda mista nunca soma kg com unidade em Float.
  const vendido = linhas.reduce((s, l) => s + unidadesMinimas(l, l.quantity), 0)
  const devolvido = linhas.reduce((s, l) => s + unidadesMinimas(l, l.devolvido), 0)
  if (vendido > 0 && devolvido >= vendido) return "devolvida"
  if (devolvido > 0) return "parcialmente_devolvida"
  return statusAtual
}

// ─── Plano financeiro da troca ───────────────────────────────────────────────

export type FormaDiferenca = "dinheiro" | "pix" | "debito" | "credito"

export type PlanoTroca = {
  valorDevolvido: number
  totalNovaCompra: number
  /** Parte do valor devolvido abatida na nova venda (crédito de troca consumido). */
  creditoAplicado: number
  /** Diferença paga pelo cliente (nova > devolvido). */
  diferenca: number
  /** Sobra a favor do cliente (devolvido > nova). */
  excedente: number
}

export function planoTroca(valorDevolvido: number, totalNovaCompra: number): PlanoTroca {
  const vd = arredonda2(valorDevolvido)
  const tn = arredonda2(totalNovaCompra)
  const creditoAplicado = arredonda2(Math.min(vd, tn))
  return {
    valorDevolvido: vd,
    totalNovaCompra: tn,
    creditoAplicado,
    diferenca: arredonda2(Math.max(0, tn - creditoAplicado)),
    excedente: arredonda2(Math.max(0, vd - creditoAplicado)),
  }
}

/** Breakdown da nova venda: crédito da troca + diferença na forma escolhida. */
export function paymentBreakdownDaTroca(plano: PlanoTroca, forma: FormaDiferenca) {
  const pb = { dinheiro: 0, pix: 0, cartaoDebito: 0, cartaoCredito: 0, carne: 0, aPrazo: 0, creditoVale: plano.creditoAplicado }
  if (plano.diferenca > 0) {
    if (forma === "dinheiro") pb.dinheiro = plano.diferenca
    else if (forma === "pix") pb.pix = plano.diferenca
    else if (forma === "debito") pb.cartaoDebito = plano.diferenca
    else pb.cartaoCredito = plano.diferenca
  }
  return pb
}
