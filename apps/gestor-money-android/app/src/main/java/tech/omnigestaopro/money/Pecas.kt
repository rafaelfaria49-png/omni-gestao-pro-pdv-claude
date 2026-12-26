package tech.omnigestaopro.money

import android.app.Activity
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.InputFilter
import android.text.InputType
import android.text.Spannable
import android.text.SpannableString
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.text.style.StyleSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.widget.AppCompatEditText
import androidx.appcompat.widget.SwitchCompat
import androidx.core.content.ContextCompat
import androidx.core.content.res.ResourcesCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/*
 * Peças das telas nativas (sem XML), com as mesmas medidas e cores da página:
 * cartão de canto 20 dp, toque mínimo de 48 dp, título em Space Grotesk.
 */

internal fun Context.dp(v: Int) = (v * resources.displayMetrics.density).toInt()
internal fun Context.cor(id: Int) = ContextCompat.getColor(this, id)

private const val MATCH = ViewGroup.LayoutParams.MATCH_PARENT
private const val WRAP = ViewGroup.LayoutParams.WRAP_CONTENT

internal fun medida(largura: Int = MATCH, altura: Int = WRAP, peso: Float = 0f, topo: Int = 0, inicio: Int = 0) =
    LinearLayout.LayoutParams(largura, altura, peso).apply { topMargin = topo; marginStart = inicio }

internal fun TextView.fonteDaMarca() {
    typeface = ResourcesCompat.getFont(context, R.font.space_grotesk) ?: Typeface.DEFAULT_BOLD
    fontVariationSettings = "'wght' 600"
    letterSpacing = -0.02f
}

internal fun Context.coluna(vararg filhos: View): LinearLayout = LinearLayout(this).apply {
    orientation = LinearLayout.VERTICAL
    filhos.forEach(::addView)
}

internal fun Context.linha(vararg filhos: View): LinearLayout = LinearLayout(this).apply {
    orientation = LinearLayout.HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    filhos.forEach(::addView)
}

internal fun Context.texto(t: CharSequence, tamanho: Float = 15f, forte: Boolean = false, cor: Int = R.color.gm_texto) = TextView(this).apply {
    text = t
    textSize = tamanho
    setTextColor(cor(cor))
    if (forte) typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    setLineSpacing(0f, 1.12f)
    includeFontPadding = false
    layoutParams = medida()
}

internal fun Context.titulo(t: String, tamanho: Float = 26f, cor: Int = R.color.gm_texto) = texto(t, tamanho, cor = cor).apply {
    fonteDaMarca()
    ViewCompat.setAccessibilityHeading(this, true)
}

internal fun Context.icone(id: Int, cor: Int = R.color.gm_primaria, tamanho: Int = 22) = ImageView(this).apply {
    setImageResource(id)
    imageTintList = ColorStateList.valueOf(cor(cor))
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    layoutParams = medida(dp(tamanho), dp(tamanho))
}

internal fun Context.fundo(cor: Int, raio: Int, borda: Int? = null): GradientDrawable = GradientDrawable().apply {
    cornerRadius = dp(raio).toFloat()
    setColor(cor(cor))
    borda?.let { setStroke(maxOf(1, dp(1)), cor(it)) }
}

internal fun Context.comToque(base: Drawable, raio: Int): Drawable =
    RippleDrawable(ColorStateList.valueOf(cor(R.color.gm_primaria) and 0x26FFFFFF), base, fundo(R.color.gm_cartao, raio))

internal fun Context.cartao(vararg filhos: View): LinearLayout = coluna(*filhos).apply {
    background = fundo(R.color.gm_cartao, 20, R.color.gm_borda)
    setPadding(dp(16), dp(4), dp(16), dp(4))
    layoutParams = medida()
}

internal fun Context.divisoria() = View(this).apply {
    setBackgroundColor(cor(R.color.gm_borda))
    layoutParams = medida(altura = maxOf(1, dp(1)))
}

internal enum class Estilo { CHEIO, CONTORNO, TEXTO, PERIGO }

internal fun Context.botao(t: String, estilo: Estilo = Estilo.CHEIO, icone: Int? = null, topo: Int = 10, onClick: () -> Unit) = texto(t, 16f, true).apply {
    val corDoTexto = when (estilo) {
        Estilo.CHEIO -> R.color.gm_sobre_primaria
        Estilo.PERIGO -> R.color.gm_perigo
        else -> R.color.gm_texto
    }
    setTextColor(cor(corDoTexto))
    gravity = Gravity.CENTER
    minHeight = dp(if (estilo == Estilo.CHEIO) 54 else 50)
    setPadding(dp(16), dp(8), dp(16), dp(8))
    background = comToque(
        when (estilo) {
            Estilo.CHEIO -> fundo(R.color.gm_primaria, 16)
            Estilo.CONTORNO -> fundo(R.color.gm_cartao, 16, R.color.gm_borda)
            else -> GradientDrawable()
        }, 16,
    )
    layoutParams = medida(topo = dp(topo))
    comIcone(icone, if (estilo == Estilo.CHEIO) corDoTexto else R.color.gm_primaria)
    papelDeBotao()
    setOnClickListener { onClick() }
}

/** Ícone colado ao texto, mesmo com o texto centralizado num botão largo. */
internal fun TextView.comIcone(id: Int?, corDoIcone: Int) {
    if (id == null) return
    val d = ContextCompat.getDrawable(context, id)!!.mutate()
    d.setTint(context.cor(corDoIcone))
    d.setBounds(0, 0, context.dp(20), context.dp(20))
    val marca = SpannableString("\u00A0  $text")
    marca.setSpan(object : android.text.style.ImageSpan(d) {
        override fun getSize(p: Paint, t: CharSequence?, s: Int, e: Int, fm: Paint.FontMetricsInt?) = d.bounds.width()
        override fun draw(c: Canvas, t: CharSequence?, s: Int, e: Int, x: Float, top: Int, y: Int, bottom: Int, p: Paint) {
            val fm = p.fontMetricsInt
            c.save()
            c.translate(x, y + (fm.descent + fm.ascent) / 2f - d.bounds.height() / 2f)
            d.draw(c)
            c.restore()
        }
    }, 0, 1, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
    contentDescription = text.toString()
    text = marca
}

internal fun View.papelDeBotao(classe: String = "android.widget.Button") {
    isClickable = true
    isFocusable = true
    accessibilityDelegate = object : View.AccessibilityDelegate() {
        override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
            super.onInitializeAccessibilityNodeInfo(host, info)
            info.className = classe
        }
    }
}

/** Topo das telas de dentro: Voltar, título e uma linha de apoio. */
internal fun Activity.cabecalho(t: String, detalhe: String): View {
    val voltar = icone(R.drawable.ic_voltar, R.color.gm_texto, 48).apply {
        setPadding(dp(12), dp(12), dp(12), dp(12))
        background = comToque(GradientDrawable(), 24)
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
        contentDescription = "Voltar"
        papelDeBotao()
        setOnClickListener { finish() }
    }
    return linha(voltar, coluna(titulo(t, 20f), texto(detalhe, 14f, cor = R.color.gm_suave).apply { layoutParams = medida(topo = dp(3)) }).apply {
        layoutParams = medida(0, peso = 1f, inicio = dp(4))
    }).apply {
        minimumHeight = dp(64)
        layoutParams = medida().apply { marginStart = -dp(10) }
    }
}

/** Texto de apoio com ícone, sem caixa. */
internal fun Context.nota(id: Int, t: String) = linha(
    icone(id, R.color.gm_suave, 20),
    texto(t, 14f, cor = R.color.gm_suave).apply { layoutParams = medida(0, peso = 1f, inicio = dp(12)) },
).apply {
    gravity = Gravity.TOP
    layoutParams = medida(topo = dp(18))
    setPadding(dp(6), 0, dp(6), 0)
}

internal fun Context.faixaDeAviso(t: String) = linha(
    icone(R.drawable.ic_alerta, R.color.gm_aviso_texto, 20),
    texto(t, 15f, true, R.color.gm_aviso_texto).apply { layoutParams = medida(0, peso = 1f, inicio = dp(10)) },
).apply {
    background = fundo(R.color.gm_aviso, 16)
    setPadding(dp(14), dp(12), dp(14), dp(12))
    layoutParams = medida(topo = dp(10))
}

/** Linha com interruptor: o toque vale na linha inteira. */
internal class LinhaInterruptor(ctx: Context, t: String, detalhe: String, ligado: Boolean, private val aoMudar: (Boolean) -> Unit) : LinearLayout(ctx) {
    private val chave = SwitchCompat(ctx)
    private val apoio = ctx.texto(detalhe, 14f, cor = R.color.gm_suave).apply { layoutParams = medida(topo = ctx.dp(3)) }

    init {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        minimumHeight = ctx.dp(72)
        setPadding(0, ctx.dp(12), 0, ctx.dp(12))
        addView(ctx.coluna(ctx.texto(t, 16f, true), apoio).apply { layoutParams = medida(0, peso = 1f) })
        chave.apply {
            showText = false
            isChecked = ligado
            isClickable = false
            isFocusable = false
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
            thumbDrawable = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setSize(ctx.dp(30), ctx.dp(30))
                setColor(ctx.cor(R.color.gm_marca_texto))
                setStroke(ctx.dp(3), 0)
            }
            trackDrawable = GradientDrawable().apply {
                cornerRadius = ctx.dp(16).toFloat()
                setSize(ctx.dp(54), ctx.dp(32))
                color = ColorStateList(
                    arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
                    intArrayOf(ctx.cor(R.color.gm_primaria), ctx.cor(R.color.gm_desligado)),
                )
            }
            trackTintList = null
            thumbTintList = null
            background = null
            switchMinWidth = ctx.dp(54)
        }
        addView(chave, medida(WRAP, inicio = ctx.dp(12)))
        isClickable = true
        isFocusable = true
        contentDescription = "$t. $detalhe"
        accessibilityDelegate = object : View.AccessibilityDelegate() {
            override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
                super.onInitializeAccessibilityNodeInfo(host, info)
                info.className = "android.widget.Switch"
                info.isCheckable = true
                info.isChecked = chave.isChecked
            }
        }
        setOnClickListener {
            chave.isChecked = !chave.isChecked
            aoMudar(chave.isChecked)
        }
    }

    /** Muda a posição sem avisar quem escuta. */
    fun mostrar(ligado: Boolean) { chave.isChecked = ligado }
}

/** Duas ou três opções lado a lado, uma sempre escolhida. */
internal class Segmentos(ctx: Context, private val opcoes: List<String>, private var escolhida: Int, private val aoMudar: (Int) -> Unit) : LinearLayout(ctx) {
    init {
        orientation = HORIZONTAL
        background = ctx.fundo(R.color.gm_neutro, 16)
        setPadding(ctx.dp(4), ctx.dp(4), ctx.dp(4), ctx.dp(4))
        opcoes.forEachIndexed { i, nome ->
            addView(ctx.texto(nome, 14f, true).apply {
                gravity = Gravity.CENTER
                minHeight = ctx.dp(48)
                setPadding(ctx.dp(4), ctx.dp(4), ctx.dp(4), ctx.dp(4))
                layoutParams = medida(0, peso = 1f)
                papelDeBotao("android.widget.RadioButton")
                setOnClickListener {
                    if (escolhida != i) { escolhida = i; pintar(); aoMudar(i) }
                }
            })
        }
        pintar()
    }

    private fun pintar() {
        for (i in 0 until childCount) (getChildAt(i) as TextView).apply {
            isSelected = i == escolhida
            background = if (isSelected) context.fundo(R.color.gm_cartao, 13, R.color.gm_borda) else null
            setTextColor(context.cor(if (isSelected) R.color.gm_texto else R.color.gm_suave))
        }
    }
}

/** Marcação quadrada das listas (a do Android não segue as cores da página). */
internal class Marcacao(ctx: Context) : FrameLayout(ctx) {
    private val certo = ctx.icone(R.drawable.ic_certo, R.color.gm_sobre_primaria, 18)
    var marcada = false
        set(v) {
            field = v
            background = if (v) context.fundo(R.color.gm_primaria, 8) else context.fundo(R.color.gm_cartao, 8).apply { setStroke(context.dp(2), context.cor(R.color.gm_desligado)) }
            certo.visibility = if (v) View.VISIBLE else View.GONE
        }

    init {
        addView(certo, LayoutParams(ctx.dp(18), ctx.dp(18), Gravity.CENTER))
        layoutParams = medida(ctx.dp(28), ctx.dp(28), inicio = ctx.dp(12))
        marcada = false
    }
}

/** Código de 8 letras e números em casas separadas; por baixo é um campo comum (colar e leitor de tela funcionam). */
internal class CampoCodigo(ctx: Context) : AppCompatEditText(ctx) {
    private val caixa = Paint(Paint.ANTI_ALIAS_FLAG)
    private val letra = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER }
    var aoCompletar: (() -> Unit)? = null

    init {
        background = null
        isCursorVisible = false
        setTextColor(0)
        setHighlightColor(0)
        contentDescription = "Código de 8 letras e números"
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or
            InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        imeOptions = android.view.inputmethod.EditorInfo.IME_ACTION_DONE or android.view.inputmethod.EditorInfo.IME_FLAG_NO_EXTRACT_UI
        maxLines = 1
        filters = arrayOf(
            InputFilter { s, i, f, _, _, _ ->
                val digitado = s.subSequence(i, f).toString()
                digitado.filter { it.isLetterOrDigit() }.uppercase().takeIf { it != digitado }
            },
            InputFilter.LengthFilter(TAMANHO),
        )
        layoutParams = medida(altura = ctx.dp(60), topo = ctx.dp(8))
        val nome = ctx.texto("", 24f).apply { fonteDaMarca() }
        letra.typeface = nome.typeface
        letra.fontVariationSettings = "'wght' 600"
        letra.textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 24f, resources.displayMetrics).coerceAtMost(ctx.dp(32).toFloat())
    }

    override fun onTextChanged(t: CharSequence?, i: Int, antes: Int, depois: Int) {
        super.onTextChanged(t, i, antes, depois)
        invalidate()
        if (t?.length == TAMANHO && depois > antes) post { aoCompletar?.invoke() }
    }

    override fun onSelectionChanged(ini: Int, fim: Int) {
        super.onSelectionChanged(ini, fim)
        // Digitar sempre continua do fim: não há cursor à vista.
        val n = text?.length ?: 0
        if (ini != n || fim != n) setSelection(n)
    }

    override fun onDraw(c: Canvas) {
        val vao = context.dp(5).toFloat()
        val traco = context.dp(18).toFloat()
        val larg = (width - vao * 6 - traco) / TAMANHO
        val raio = context.dp(12).toFloat()
        val fio = context.dp(1).toFloat()
        val valor = text?.toString().orEmpty()
        val fm = letra.fontMetrics
        var x = 0f
        for (i in 0 until TAMANHO) {
            val ativa = isFocused && i == valor.length.coerceAtMost(TAMANHO - 1)
            val m = if (ativa) fio * 2 else fio
            caixa.style = Paint.Style.FILL
            caixa.color = context.cor(R.color.gm_cartao)
            c.drawRoundRect(x + m / 2, m / 2, x + larg - m / 2, height - m / 2, raio, raio, caixa)
            caixa.style = Paint.Style.STROKE
            caixa.strokeWidth = m
            caixa.color = context.cor(if (ativa) R.color.gm_primaria else R.color.gm_borda)
            c.drawRoundRect(x + m / 2, m / 2, x + larg - m / 2, height - m / 2, raio, raio, caixa)
            if (i < valor.length) {
                letra.color = context.cor(R.color.gm_texto)
                c.drawText(valor[i].toString(), x + larg / 2, height / 2f - (fm.ascent + fm.descent) / 2, letra)
            }
            x += larg
            if (i == 3) {
                caixa.strokeWidth = context.dp(2).toFloat()
                caixa.color = context.cor(R.color.gm_desligado)
                c.drawLine(x + traco * 0.25f, height / 2f, x + traco * 0.75f, height / 2f, caixa)
                x += traco
            } else x += vao
        }
    }

    companion object { const val TAMANHO = 8 }
}

/** Picote do comprovante: tracejado com dois recortes na borda do cartão. */
internal class Picote(ctx: Context) : View(ctx) {
    private val p = Paint(Paint.ANTI_ALIAS_FLAG)

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        layoutParams = medida(altura = ctx.dp(24), topo = ctx.dp(4)).apply { marginStart = -ctx.dp(16); marginEnd = -ctx.dp(16) }
    }

    override fun onDraw(c: Canvas) {
        val r = height / 2f
        val fio = context.dp(1).toFloat()
        p.pathEffect = null
        for (cx in listOf(0f, width.toFloat())) {
            p.style = Paint.Style.FILL
            p.color = context.cor(R.color.gm_fundo)
            c.drawCircle(cx, r, r - fio, p)
            p.style = Paint.Style.STROKE
            p.strokeWidth = fio
            p.color = context.cor(R.color.gm_borda)
            c.drawCircle(cx, r, r - fio, p)
        }
        p.strokeWidth = fio * 1.5f
        p.pathEffect = DashPathEffect(floatArrayOf(fio * 6, fio * 5), 0f)
        c.drawLine(r + fio * 4, r, width - r - fio * 4, r, p)
    }
}

/** "hoje, 17:02", "ontem, 09:10", "3 dez, 08:00". */
internal fun quandoFoi(ms: Long, agora: Long = System.currentTimeMillis()): String {
    val br = java.util.Locale("pt", "BR")
    fun f(p: String) = java.text.SimpleDateFormat(p, br).format(java.util.Date(ms)).replace(".", "")
    val dia = java.text.SimpleDateFormat("yyyyMMdd", br)
    val d = dia.format(java.util.Date(ms))
    return when {
        d == dia.format(java.util.Date(agora)) -> "hoje, ${f("HH:mm")}"
        d == dia.format(java.util.Date(agora - 24 * 3600_000L)) -> "ontem, ${f("HH:mm")}"
        d.take(4) == dia.format(java.util.Date(agora)).take(4) -> f("d MMM, HH:mm")
        else -> f("d MMM yyyy, HH:mm")
    }
}

/** "R$ 120,00" com a cifra menor, como na página. */
internal fun Context.valorGrande(centavos: Long, tamanho: Float = 44f): TextView {
    val t = SpannableString("R$ " + reais(centavos))
    t.setSpan(RelativeSizeSpan(0.52f), 0, 2, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
    t.setSpan(ForegroundColorSpan(cor(R.color.gm_suave)), 0, 2, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
    return texto(t, tamanho).apply { fonteDaMarca() }
}

internal fun reais(centavos: Long): String = String.format(java.util.Locale("pt", "BR"), "%,d,%02d", centavos / 100, centavos % 100)

internal fun negrito(t: String, vararg partes: String): CharSequence = SpannableString(t).apply {
    for (parte in partes) {
        val i = t.indexOf(parte)
        if (i >= 0) setSpan(StyleSpan(Typeface.BOLD), i, i + parte.length, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
}

/** Rola a tela e respeita barras do sistema e teclado (Android 15 desenha atrás deles). */
internal fun Activity.tela(conteudo: LinearLayout): ScrollView = ScrollView(this).apply {
    isFillViewport = true
    conteudo.setPadding(dp(18), dp(8), dp(18), dp(24))
    conteudo.clipToPadding = false
    addView(conteudo)
    respeitarBarras(this)
}

internal fun respeitarBarras(v: View) {
    val base = intArrayOf(v.paddingLeft, v.paddingTop, v.paddingRight, v.paddingBottom)
    ViewCompat.setOnApplyWindowInsetsListener(v) { view, insets ->
        val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
        view.setPadding(base[0] + b.left, base[1] + b.top, base[2] + b.right, base[3] + b.bottom)
        // Consumido: senão o WebView soma o mesmo recuo de novo e sobra uma faixa vazia sob o menu.
        WindowInsetsCompat.CONSUMED
    }
}

/** Campo de texto com rótulo acima. */
internal fun Context.campo(rotulo: String, valor: String, tipo: Int, max: Int): Pair<View, EditText> {
    val c = EditText(this).apply {
        setText(valor)
        inputType = tipo
        filters = arrayOf(InputFilter.LengthFilter(max))
        contentDescription = rotulo
        isSaveEnabled = false
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        textSize = 16f
        setTextColor(cor(R.color.gm_texto))
        background = fundo(R.color.gm_cartao, 16, R.color.gm_borda)
        setPadding(dp(14), dp(10), dp(14), dp(10))
        minHeight = dp(50)
        layoutParams = medida(topo = dp(6))
    }
    return coluna(texto(rotulo, 14f, true), c).apply { layoutParams = medida(topo = dp(14)) } to c
}
