/**
 * Desenha a arte num canvas de 1080 de largura. Roda no navegador, sem rede e sem IA.
 *
 * A prévia da tela É este desenho: o arquivo baixado sai igual. As cores vêm da marca da loja
 * (conteúdo da arte, não tema do sistema).
 */
import { caber, encaixar, type Encaixe } from "./encaixe"
import { BRANCO, comAlfa, corLegivel, misturar, textoSobre, TINTA, type Marca, type PrecoArte } from "./marca"
import { MEDIDAS, type Formato, type Modelo } from "./tipos"

export type Imagem = { fonte: CanvasImageSource; largura: number; altura: number; recortada: boolean }

export type DadosArte = {
  modelo: Modelo
  formato: Formato
  titulo: string
  nome: string
  preco: PrecoArte | null
  marca: Pick<Marca, "nome" | "corPrincipal" | "corEscura" | "corDestaque">
  logo: Imagem | null
  foto: Imagem | null
}

/** Modelos que combinam com a foto que existe. O primeiro é o que abre. */
export function modelosPara(foto: Pick<Imagem, "recortada"> | null): Modelo[] {
  if (!foto) return ["cor", "aviso", "vitrine"]
  return foto.recortada ? ["cor", "luz", "noite", "vitrine"] : ["foto", "cor", "vitrine"]
}

const L = 1080
const M = 64
type Caixa = { x: number; y: number; largura: number; altura: number }

export function desenharArte(ctx: CanvasRenderingContext2D, d: DadosArte, familia: string): void {
  const A = MEDIDAS[d.formato].altura
  const story = d.formato === "story"
  /** No story o Instagram cobre o topo e o rodapé com os próprios botões. */
  const topo = story ? 190 : M
  const base = A - (story ? 270 : M)
  const { corPrincipal: cor, corEscura: escura, corDestaque: destaque } = d.marca

  // ── ferramentas ──
  const ajustar = (peso: number, tamanho: number, aperto: number) => {
    ctx.font = `${peso} ${tamanho}px ${familia}`
    if ("letterSpacing" in ctx) ctx.letterSpacing = `${(aperto * tamanho).toFixed(2)}px`
    // Letra apertada cola as palavras (e o "R$" no valor): o espaço volta ao normal.
    if ("wordSpacing" in ctx) ctx.wordSpacing = `${(-aperto * 1.9 * tamanho).toFixed(2)}px`
  }
  const medidor = (peso: number, aperto: number) => (linha: string) => { ajustar(peso, 100, aperto); return Math.max(0.01, ctx.measureText(linha).width / 100) }
  /** `y` é o topo da letra maiúscula. */
  const linha = (t: string, x: number, y: number, tamanho: number, tinta: string, o: { peso?: number; aperto?: number; direita?: boolean } = {}) => {
    ajustar(o.peso ?? 600, tamanho, o.aperto ?? -0.02)
    ctx.fillStyle = tinta
    ctx.textAlign = o.direita ? "right" : "left"
    ctx.textBaseline = "alphabetic"
    ctx.fillText(t, x, y + tamanho * 0.727)
  }
  const bloco = (e: Encaixe, x: number, y: number, entrelinha: number, tinta: string, peso: number, aperto: number) =>
    e.linhas.forEach((t, i) => linha(t, x, y + i * e.tamanho * entrelinha, e.tamanho, tinta, { peso, aperto }))

  const ET = 0.95
  const AT = -0.05
  const medirTitulo = (texto: string, largura: number, altura: number, maximo: number, linhas = 3) =>
    encaixar(medidor(800, AT), texto, { largura, altura, maximo, entrelinha: ET, linhas })
  const titulo = (e: Encaixe, x: number, y: number, tinta: string) => bloco(e, x, y, ET, tinta, 800, AT)

  const EN = 1.16
  const medirNome = (largura: number, linhas = 2, maximo = 46) =>
    encaixar(medidor(600, -0.02), d.nome, { largura, altura: maximo * EN * linhas, maximo, entrelinha: EN, linhas })
  const nome = (e: Encaixe, x: number, y: number, tinta: string) => bloco(e, x, y, EN, tinta, 600, -0.02)

  const retangulo = (c: Caixa, raio: number) => { ctx.beginPath(); ctx.roundRect(c.x, c.y, c.largura, c.altura, raio) }
  const pintar = (fundo: string | CanvasGradient, c: Caixa = { x: 0, y: 0, largura: L, altura: A }) => { ctx.fillStyle = fundo; ctx.fillRect(c.x, c.y, c.largura, c.altura) }

  const cabecalho = (tinta: string, y = topo) => {
    let x = M
    if (d.logo) {
      const quadrado = d.logo.largura / d.logo.altura < 1.3 && d.logo.altura / d.logo.largura < 1.3
      const t = caber(d.logo.largura, d.logo.altura, quadrado ? { largura: 76, altura: 76 } : { largura: 300, altura: 76 })
      const ly = y + 13 - t.altura / 2
      ctx.save()
      if (quadrado && !d.logo.recortada) { ctx.beginPath(); ctx.arc(x + t.largura / 2, ly + t.altura / 2, Math.min(t.largura, t.altura) / 2, 0, Math.PI * 2); ctx.clip() }
      ctx.drawImage(d.logo.fonte, x, ly, t.largura, t.altura)
      ctx.restore()
      if (!quadrado) return
      x += t.largura + 20
    }
    linha(d.marca.nome, x, y, 36, tinta, { peso: 700 })
  }

  /** Produto recortado dentro da área; devolve onde ficou. */
  const produto = (area: Caixa, ancora: "meio" | "baixo" = "meio", chao = false): Caixa => {
    const f = d.foto!
    const t = caber(f.largura, f.altura, area)
    const c = { ...t, x: area.x + (area.largura - t.largura) / 2, y: ancora === "baixo" ? area.y + area.altura - t.altura : area.y + (area.altura - t.altura) / 2 }
    if (chao) {
      // Elipse com degradê: o filtro de desfoque do canvas não existe em todo celular.
      ctx.save()
      ctx.translate(c.x + c.largura / 2, c.y + c.altura - 6)
      ctx.scale(1, 0.11)
      const s = ctx.createRadialGradient(0, 0, 0, 0, 0, c.largura * 0.62)
      s.addColorStop(0, "rgba(40, 48, 56, .55)")
      s.addColorStop(0.55, "rgba(40, 48, 56, .22)")
      s.addColorStop(1, "rgba(40, 48, 56, 0)")
      ctx.fillStyle = s
      ctx.fillRect(-c.largura, -c.largura, c.largura * 2, c.largura * 2)
      ctx.restore()
    }
    ctx.drawImage(f.fonte, c.x, c.y, c.largura, c.altura)
    return c
  }

  /** Moldura na proporção da foto, sem exagero: foto em pé não vira uma tira deitada. */
  const moldura = (area: Caixa, lado: "meio" | "direita"): Caixa => {
    const k = Math.min(2, Math.max(0.78, d.foto!.largura / d.foto!.altura))
    const t = caber(k, 1, area)
    return { ...t, x: area.x + (area.largura - t.largura) / (lado === "meio" ? 2 : 1), y: area.y + (area.altura - t.altura) / 2 }
  }

  /** Foto comum: preenche a caixa inteira, cortando as sobras. */
  const preencher = (c: Caixa, raio = 0, foco = 0.5) => {
    const f = d.foto!
    const k = Math.max(c.largura / f.largura, c.altura / f.altura)
    const [w, h] = [f.largura * k, f.altura * k]
    ctx.save()
    retangulo(c, raio)
    ctx.clip()
    ctx.drawImage(f.fonte, c.x + (c.largura - w) / 2, c.y + (c.altura - h) * foco, w, h)
    ctx.restore()
  }

  /** Etiqueta do preço apoiada em `fim`; devolve a altura usada (0 sem preço). */
  const etiqueta = (x: number, fim: number, fundo: string, tinta: string): number => {
    if (!d.preco) return 0
    const medir = medidor(800, -0.045)
    const valor = Math.min(108, 620 / medir(d.preco.valor))
    const parcelas = d.preco.parcelas
    const sub = 34
    const larguraSub = parcelas ? medidor(600, -0.01)(parcelas) * sub : 0
    const largura = Math.max(medir(d.preco.valor) * valor, larguraSub) + 72
    const altura = valor * 0.727 + (parcelas ? 30 + sub * 0.727 : 0) + 72
    retangulo({ x, y: fim - altura, largura, altura }, 20)
    ctx.fillStyle = fundo
    ctx.fill()
    linha(d.preco.valor, x + 34, fim - altura + 36, valor, tinta, { peso: 800, aperto: -0.045 })
    if (parcelas) linha(parcelas, x + 36, fim - 36 - sub * 0.727, sub, tinta, { aperto: -0.01 })
    return altura
  }

  const alto = d.foto ? d.foto.altura / d.foto.largura > 1.25 : false

  // ── modelos ──
  const desenhos: Record<Modelo, () => void> = {
    cor() {
      const tinta = textoSobre(cor)
      pintar(cor)
      if (!d.foto) {
        // Sem foto a própria letra é a imagem; o círculo dá profundidade sem inventar conteúdo.
        ctx.fillStyle = comAlfa(tinta, 0.09)
        ctx.beginPath(); ctx.arc(L - 120, A - (story ? 420 : 250), 430, 0, Math.PI * 2); ctx.fill()
      }
      cabecalho(tinta)
      const y = topo + 96
      const t = medirTitulo(d.titulo, L - 2 * M + 8, d.foto ? (story ? 470 : 350) : (story ? 900 : 740), d.foto ? 236 : 300, d.foto ? 3 : 4)
      titulo(t, M - 6, y, tinta)
      const abaixo = y + t.altura + 26
      if (d.foto?.recortada && alto) {
        const n = medirNome(420, 3)
        nome(n, M, abaixo + 14, tinta)
        produto({ x: 500, y: abaixo - 20, largura: 540, altura: base + (story ? 90 : 34) - abaixo + 20 }, "baixo")
        etiqueta(M, base, BRANCO, TINTA)
        return
      }
      const n = medirNome(L - 2 * M)
      nome(n, M, abaixo, tinta)
      const livre = abaixo + n.altura + 24
      if (d.foto && !d.foto.recortada) {
        const c = moldura({ x: M, y: livre, largura: L - 2 * M, altura: base - livre }, "direita")
        preencher(c, 32)
        etiqueta(c.largura > 800 ? c.x + 28 : M, base - 28, BRANCO, TINTA)
        return
      }
      const h = etiqueta(M, base, BRANCO, TINTA)
      if (d.foto) produto({ x: M, y: livre, largura: L - 2 * M, altura: base - h - (h ? 30 : 0) - livre })
    },

    luz() {
      pintar("#DDE2E6")
      ctx.save()
      ctx.transform(1, 0, -0.29, 1, 0, 0)
      for (const i of [0, 1, 2]) pintar("rgba(248, 250, 251, .92)", { x: 470 + i * 290, y: 0, largura: 200, altura: A })
      ctx.restore()
      const chao = base - (alto ? 90 : 250)
      const piso = ctx.createLinearGradient(0, chao, 0, A)
      piso.addColorStop(0, "#C6CED4")
      piso.addColorStop(1, "#D5DBDF")
      pintar(piso, { x: 0, y: chao, largura: L, altura: A - chao })
      cabecalho(TINTA)
      const y = topo + 96
      const t = medirTitulo(d.titulo, L - 2 * M, story ? 380 : 280, 158)
      titulo(t, M - 4, y, TINTA)
      const abaixo = y + t.altura + 26
      const valor = corLegivel(BRANCO, cor, escura)
      if (alto) {
        const n = medirNome(420, 3)
        nome(n, M, abaixo + 8, TINTA)
        produto({ x: 490, y: abaixo + 6, largura: 540, altura: chao + 52 - abaixo - 6 }, "baixo", true)
      } else {
        const n = medirNome(L - 2 * M)
        nome(n, M, abaixo, TINTA)
        const livre = abaixo + n.altura + 20
        produto({ x: 110, y: livre, largura: L - 220, altura: chao + 46 - livre }, "baixo", true)
      }
      etiqueta(M, base, BRANCO, valor)
    },

    noite() {
      const luz = textoSobre(escura) === BRANCO ? escura : misturar(escura, "#000000", 0.75)
      pintar(luz)
      const centro = story ? 800 : 520
      const g = ctx.createRadialGradient(L / 2, centro, 0, L / 2, centro, 760)
      g.addColorStop(0, misturar(cor, "#FFFFFF", 0.12))
      g.addColorStop(0.45, misturar(cor, luz, 0.62))
      g.addColorStop(1, luz)
      pintar(g)
      const t = medirTitulo(d.titulo, L - 2 * M, story ? 400 : 290, 150)
      const h = d.preco ? 116 : 0
      const yTitulo = base - h - (h ? 34 : 0) - t.altura
      const n = medirNome(L - 2 * M, 1, 42)
      const yNome = yTitulo - n.altura - 18
      produto({ x: 90, y: topo + 76, largura: L - 180, altura: yNome + 30 - topo - 76 })
      const sombra = ctx.createLinearGradient(0, yNome - 190, 0, yTitulo + 20)
      sombra.addColorStop(0, comAlfa(luz, 0))
      sombra.addColorStop(0.75, comAlfa(luz, 0.9))
      sombra.addColorStop(1, luz)
      pintar(sombra, { x: 0, y: yNome - 190, largura: L, altura: yTitulo - yNome + 210 })
      pintar(luz, { x: 0, y: yTitulo + 20, largura: L, altura: A - yTitulo })
      cabecalho(BRANCO)
      nome(n, M, yNome, BRANCO)
      titulo(t, M - 4, yTitulo, BRANCO)
      if (d.preco) {
        const medir = medidor(800, -0.045)
        const tam = Math.min(72, 460 / medir(d.preco.valor))
        const largura = medir(d.preco.valor) * tam + 52
        retangulo({ x: M, y: base - 100, largura, altura: 100 }, 16)
        ctx.fillStyle = cor
        ctx.fill()
        linha(d.preco.valor, M + 26, base - 50 - tam * 0.364, tam, textoSobre(cor), { peso: 800, aperto: -0.045 })
        if (d.preco.parcelas) {
          const sub = Math.min(36, (L - 2 * M - largura - 28) / medidor(500, -0.01)(d.preco.parcelas))
          linha(d.preco.parcelas, M + largura + 28, base - 50 - sub * 0.364, sub, BRANCO, { peso: 500, aperto: -0.01 })
        }
      }
    },

    vitrine() {
      pintar(BRANCO)
      cabecalho(TINTA)
      const faixa = { x: 0, y: A - (story ? 440 : 190), largura: L, altura: story ? 440 : 190 }
      const y = topo + 96
      const t = medirTitulo(d.titulo, L - 2 * M + 8, d.foto ? (story ? 460 : 350) : (story ? 1000 : 860), d.foto ? 210 : 300, d.foto ? 3 : 4)
      titulo(t, M - 6, y, TINTA)
      if (d.foto) {
        const livre = y + t.altura + 36
        const area = { x: M, y: livre, largura: L - 2 * M, altura: faixa.y - 44 - livre }
        if (d.foto.recortada) produto(area)
        else preencher(moldura(area, "meio"), 28)
      }
      pintar(cor, faixa)
      const tinta = textoSobre(cor)
      const meio = faixa.y + 95
      const medir = medidor(800, -0.04)
      const tam = d.preco ? Math.min(78, 430 / medir(d.preco.valor)) : 0
      const larguraPreco = d.preco ? Math.max(medir(d.preco.valor) * tam, d.preco.parcelas ? medidor(600, -0.01)(d.preco.parcelas) * 26 : 0) : 0
      const n = medirNome(L - 2 * M - larguraPreco - (d.preco ? 44 : 0), 2, 44)
      nome(n, M, meio - n.altura / 2 + n.tamanho * 0.2, tinta)
      if (d.preco) {
        const sub = d.preco.parcelas
        linha(d.preco.valor, L - M, meio - tam * 0.364 - (sub ? 22 : 0), tam, tinta, { peso: 800, aperto: -0.04, direita: true })
        if (sub) linha(sub, L - M, meio + tam * 0.364 + 2, 26, tinta, { aperto: -0.01, direita: true })
      }
    },

    foto() {
      pintar(escura)
      preencher({ x: 0, y: 0, largura: L, altura: A }, 0, 0.45)
      const t = medirTitulo(d.titulo, L - 2 * M, story ? 440 : 330, 172)
      const yPreco = base
      const medir = medidor(800, -0.045)
      const tam = d.preco ? Math.min(66, 440 / medir(d.preco.valor)) : 0
      const h = d.preco ? 92 : 0
      const yTitulo = yPreco - h - (h ? 34 : 0) - t.altura
      const n = medirNome(L - 2 * M, 1, 42)
      const yNome = yTitulo - n.altura - 18
      const cima = ctx.createLinearGradient(0, 0, 0, topo + 150)
      cima.addColorStop(0, "rgba(8, 9, 12, .62)")
      cima.addColorStop(1, "rgba(8, 9, 12, 0)")
      pintar(cima, { x: 0, y: 0, largura: L, altura: topo + 150 })
      const baixo = ctx.createLinearGradient(0, yNome - 300, 0, A)
      baixo.addColorStop(0, "rgba(8, 9, 12, 0)")
      baixo.addColorStop(0.42, "rgba(8, 9, 12, .74)")
      baixo.addColorStop(1, "rgba(8, 9, 12, .93)")
      pintar(baixo, { x: 0, y: yNome - 300, largura: L, altura: A - yNome + 300 })
      cabecalho(BRANCO)
      nome(n, M, yNome, BRANCO)
      titulo(t, M - 4, yTitulo, BRANCO)
      if (d.preco) {
        const largura = medir(d.preco.valor) * tam + 48
        retangulo({ x: M, y: yPreco - h, largura, altura: h }, 16)
        ctx.fillStyle = cor
        ctx.fill()
        linha(d.preco.valor, M + 24, yPreco - h / 2 - tam * 0.364, tam, textoSobre(cor), { peso: 800, aperto: -0.045 })
        if (d.preco.parcelas) {
          const sub = Math.min(36, (L - 2 * M - largura - 28) / medidor(500, -0.01)(d.preco.parcelas))
          linha(d.preco.parcelas, M + largura + 28, yPreco - h / 2 - sub * 0.364, sub, BRANCO, { peso: 500, aperto: -0.01 })
        }
      }
    },

    aviso() {
      const tinta = textoSobre(escura)
      pintar(escura)
      cabecalho(tinta)
      const h = etiqueta(M, base, cor, textoSobre(cor))
      const n = medirNome(L - 2 * M)
      const t = medirTitulo(d.titulo, L - 2 * M + 8, story ? 940 : 700, 340, 4)
      const y = base - h - (h ? 56 : 0) - t.altura
      titulo(t, M - 8, y, corLegivel(escura, destaque, cor, tinta))
      nome(n, M, y - n.altura - 24, tinta)
    },
  }
  ctx.clearRect(0, 0, L, A)
  desenhos[d.modelo]()
}
