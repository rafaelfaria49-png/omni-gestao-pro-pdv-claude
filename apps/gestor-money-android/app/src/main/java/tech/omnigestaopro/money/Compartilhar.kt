package tech.omnigestaopro.money

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.BitmapFactory
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.core.content.IntentCompat
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.util.Calendar
import java.util.concurrent.TimeUnit
import tech.omnigestaopro.money.NotificationParser.Tipo

/** Lê imagem ou PDF dentro do aparelho (modelo embutido no app; funciona sem internet). */
object LeitorComprovante {
    private const val MAX_BYTES = 15 * 1024 * 1024
    private const val MAX_LADO = 2400
    private const val MAX_PAGINAS = 2

    class Lido(val linhas: List<String>, val hash: String)

    /** Lança IOException com mensagem para o usuário. Chamar fora da thread principal. */
    fun ler(ctx: Context, uri: Uri): Lido {
        // Só conteúdo cedido por outro app: file:// ou provedor próprio poderia expor arquivos internos.
        if (uri.scheme != ContentResolver.SCHEME_CONTENT || uri.authority.orEmpty().startsWith(ctx.packageName)) {
            throw IOException("Este arquivo não pode ser aberto.")
        }
        val bytes = try {
            ctx.contentResolver.openInputStream(uri)?.use { e ->
                val saida = java.io.ByteArrayOutputStream()
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = e.read(buf)
                    if (n < 0) break
                    saida.write(buf, 0, n)
                    if (saida.size() > MAX_BYTES) throw IOException("O arquivo é grande demais (máximo de 15 MB).")
                }
                saida.toByteArray()
            }
        } catch (_: SecurityException) {
            null
        } ?: throw IOException("Não foi possível abrir o arquivo compartilhado.")

        val pdf = bytes.size > 4 && String(bytes, 0, 4, Charsets.US_ASCII) == "%PDF"
        val paginas = try {
            if (pdf) paginasDoPdf(ctx, bytes) else listOf(imagem(bytes))
        } catch (_: Exception) {
            throw IOException(if (pdf) "Não foi possível abrir este PDF. Tente compartilhar como imagem." else "Este arquivo não é uma imagem ou PDF válido.")
        }
        val leitor = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        try {
            val linhas = paginas.flatMap { b ->
                val r = Tasks.await(leitor.process(InputImage.fromBitmap(b, 0)), 30, TimeUnit.SECONDS)
                b.recycle()
                ComprovanteParser.linhas(r.textBlocks.flatMap { it.lines }.mapNotNull { l ->
                    l.boundingBox?.let { ComprovanteParser.Trecho(l.text, it.left, it.top, it.bottom) }
                })
            }
            return Lido(linhas, ComprovanteParser.hex(bytes))
        } catch (_: Exception) {
            throw IOException("Não foi possível ler o comprovante. Tente de novo.")
        } finally {
            leitor.close()
        }
    }

    private fun imagem(bytes: ByteArray): Bitmap {
        if (Build.VERSION.SDK_INT >= 28) {
            return ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { d, info, _ ->
                d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                val maior = maxOf(info.size.width, info.size.height)
                if (maior > MAX_LADO) {
                    val f = MAX_LADO.toFloat() / maior
                    d.setTargetSize((info.size.width * f).toInt().coerceAtLeast(1), (info.size.height * f).toInt().coerceAtLeast(1))
                }
            }
        }
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o)
        var amostra = 1
        while (maxOf(o.outWidth, o.outHeight) / amostra > MAX_LADO) amostra *= 2
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = amostra })
            ?: throw IOException("imagem")
    }

    /** O PdfRenderer exige arquivo: usa um temporário privado, apagado logo em seguida. */
    private fun paginasDoPdf(ctx: Context, bytes: ByteArray): List<Bitmap> {
        val tmp = File.createTempFile("comprovante", ".pdf", ctx.cacheDir)
        try {
            tmp.writeBytes(bytes)
            ParcelFileDescriptor.open(tmp, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
                PdfRenderer(fd).use { pdf ->
                    return (0 until minOf(pdf.pageCount, MAX_PAGINAS)).map { i ->
                        pdf.openPage(i).use { p ->
                            val f = minOf(3f, MAX_LADO.toFloat() / maxOf(p.width, p.height))
                            Bitmap.createBitmap((p.width * f).toInt().coerceAtLeast(1), (p.height * f).toInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888).also {
                                it.eraseColor(Color.WHITE)
                                p.render(it, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                            }
                        }
                    }
                }
            }
        } finally {
            tmp.delete()
        }
    }
}

/**
 * Destino de "Compartilhar → Gestor Money": lê o comprovante no aparelho, mostra o que entendeu
 * e, só quando o usuário toca em enviar, manda os dados mínimos para "Para conferir". Nada é lançado aqui.
 */
class ShareReceiptActivity : TelaBase() {
    private lateinit var tela: LinearLayout
    private lateinit var lido: ComprovanteParser.Rascunho
    private lateinit var identidade: String
    private var tipo: Tipo? = null
    private var centavos: Long? = null
    private var quando: Long = 0L
    private var nome: String? = null
    private var banco: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val origem = referrer?.takeIf { it.scheme == "android-app" }?.host
        val app = NotificationParser.INSTITUICOES[origem]
        tela = coluna().apply { layoutParams = medida(altura = 0, peso = 1f) }
        val tudo = coluna(cabecalho("Comprovante", if (app == null) "Compartilhado com o Gestor Money" else "Compartilhado pelo $app"), tela)
        setContentView(tela(tudo))

        if (!Store(this).conectado) {
            aviso(R.drawable.ic_alerta, "Conecte este celular primeiro", "Abra o Gestor Money, conecte o celular e compartilhe o comprovante de novo.")
            tela.addView(botao("Abrir o Gestor Money", topo = 24) { abrirPainel(false) })
            return
        }
        val uri = if (intent.action == Intent.ACTION_SEND) IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java) else null
        if (uri == null) {
            aviso(R.drawable.ic_alerta, "Nenhum comprovante recebido", "Compartilhe o comprovante como imagem ou PDF.")
            tela.addView(botao("Fechar", topo = 24) { finish() })
            return
        }
        aviso(R.drawable.ic_recibo, "Lendo o comprovante…", "A leitura acontece neste celular. A imagem não é enviada nem guardada.")
        io.execute {
            val lido = try {
                Result.success(LeitorComprovante.ler(this, uri))
            } catch (e: IOException) {
                Result.failure(e)
            } catch (_: OutOfMemoryError) {
                Result.failure(IOException("O arquivo é grande demais para este celular."))
            }
            val rascunho = lido.getOrNull()?.let { ComprovanteParser.interpretar(it.linhas, origem) }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                when {
                    lido.isFailure -> falha(lido.exceptionOrNull()?.message ?: "Não foi possível ler o comprovante.")
                    rascunho == null -> falha("Não encontrei um comprovante de Pix, pagamento, compra ou transferência neste arquivo.")
                    else -> receber(rascunho, rascunho.idPix ?: lido.getOrThrow().hash)
                }
            }
        }
    }

    private fun aviso(icone: Int, titulo: String, detalhe: String) {
        tela.removeAllViews()
        tela.addView(ladrilho(icone, 56).apply { (layoutParams as LinearLayout.LayoutParams).topMargin = dp(40) })
        tela.addView(titulo(titulo, 24f).apply {
            layoutParams = medida(topo = dp(20))
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        })
        tela.addView(texto(detalhe, 16f, cor = R.color.gm_suave).apply { layoutParams = medida(topo = dp(8)) })
    }

    private fun ladrilho(id: Int, tamanho: Int) = icone(id, R.color.gm_primaria, tamanho).apply {
        val folga = dp(tamanho * 28 / 100)
        setPadding(folga, folga, folga, folga)
        background = fundo(R.color.gm_neutro, tamanho * 3 / 10)
    }

    private fun falha(motivo: String) {
        aviso(R.drawable.ic_alerta, "Não deu para usar este arquivo", "$motivo\nNada foi enviado.")
        tela.addView(botao("Fechar", topo = 24) { finish() })
    }

    private fun abrirPainel(conexoes: Boolean) {
        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP).apply {
            if (conexoes) putExtra(MainActivity.EXTRA_SECAO, "conexoes")
        })
        finish()
    }

    private fun receber(r: ComprovanteParser.Rascunho, id: String) {
        lido = r
        identidade = id
        tipo = r.tipo
        centavos = r.valorCentavos
        quando = r.quandoMs ?: System.currentTimeMillis()
        nome = r.nome
        banco = r.instituicao
        // Sem tipo, valor ou data, a pessoa completa antes de enviar.
        if (r.tipo == null || r.valorCentavos == null || r.quandoMs == null) corrigir("Complete o que faltou") else resumo()
    }

    private fun alertas() {
        if (lido.naoConcluido) tela.addView(faixaDeAviso("Este comprovante parece agendado, cancelado ou não concluído. Só envie se o dinheiro já saiu ou entrou."))
        if (lido.outrosValores) tela.addView(faixaDeAviso("Há mais de um valor no comprovante. Confira se é este."))
    }

    /** O que foi lido, em forma de cupom. */
    private fun resumo() {
        val t = tipo ?: return corrigir("Complete o que faltou")
        val valor = centavos ?: return corrigir("Complete o que faltou")
        tela.removeAllViews()
        val cupom = cartao(
            linha(
                ladrilho(R.drawable.ic_recibo, 40),
                texto("Li este comprovante", 16f, true, R.color.gm_suave).apply { layoutParams = medida(0, peso = 1f, inicio = dp(12)) },
            ).apply { layoutParams = medida(topo = dp(12)) },
            valorGrande(valor).apply { layoutParams = medida(topo = dp(18)) },
            texto(frase(t, nome), 17f, true).apply { layoutParams = medida(topo = dp(6)) },
            Picote(this),
            dado("Quando", quandoFoi(quando)),
            divisoria(),
            dado("Banco", banco ?: "Não informado"),
        ).apply { layoutParams = medida(topo = dp(10)); clipToPadding = false }
        if (lido.concluido) {
            cupom.addView(divisoria())
            cupom.addView(dado("Situação", "Concluído"))
        }
        tela.addView(cupom)
        alertas()
        tela.addView(botao("Corrigir", Estilo.CONTORNO, R.drawable.ic_lapis, topo = 12) { corrigir("Corrija o que for preciso") })
        tela.addView(View(this).apply { layoutParams = medida(altura = 0, peso = 1f) })
        val erro = erro()
        tela.addView(erro)
        tela.addView(botaoEnviar(erro))
        tela.addView(botao("Cancelar", Estilo.TEXTO, topo = 4) { finish() })
        tela.addView(nota(R.drawable.ic_escudo, "A leitura foi feita neste celular. A imagem do comprovante não é enviada."))
    }

    private fun dado(rotulo: String, valor: String) = linha(
        texto(rotulo, 15f, cor = R.color.gm_suave).apply { layoutParams = medida(0, peso = 2f) },
        texto(valor, 15f, true).apply { gravity = Gravity.END; layoutParams = medida(0, peso = 3f, inicio = dp(12)) },
    ).apply {
        minimumHeight = dp(48)
        setPadding(0, dp(8), 0, dp(8))
    }

    private fun erro() = texto("", 15f, true, R.color.gm_perigo).apply {
        visibility = View.GONE
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        layoutParams = medida(topo = dp(14))
    }

    private fun corrigir(titulo: String) {
        tela.removeAllViews()
        tela.addView(titulo(titulo, 22f).apply { layoutParams = medida(topo = dp(10)) })
        tela.addView(texto("Nada é lançado agora: fica em Para conferir até você confirmar.", 15f, cor = R.color.gm_suave).apply { layoutParams = medida(topo = dp(6)) })
        alertas()
        seletor("Tipo", tipo?.let(ROTULOS::get) ?: "Escolha o tipo") { v ->
            val tipos = ROTULOS.keys.toList()
            AlertDialog.Builder(this).setTitle("Tipo")
                .setItems(tipos.map { ROTULOS[it] }.toTypedArray()) { _, i ->
                    tipo = tipos[i]
                    v.text = ROTULOS[tipos[i]]
                }.show()
        }
        val valor = campoNaTela("Valor (R$)", centavos?.let(::reais) ?: "", InputType.TYPE_CLASS_PHONE, 16)
        seletor(if (lido.quandoMs == null) "Quando (não achei a data: confira)" else "Quando", quandoFoi(quando), ::escolherData)
        val quem = campoNaTela("Quem recebeu ou pagou (opcional)", nome ?: "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS, 80)
        val inst = campoNaTela("Banco", banco ?: "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS, 40)
        val erro = erro()
        tela.addView(erro)
        tela.addView(botaoEnviar(erro) {
            centavos = ComprovanteParser.valorDigitado(valor.text.toString())
            nome = quem.text.toString()
            banco = inst.text.toString()
        }.apply { (layoutParams as LinearLayout.LayoutParams).topMargin = dp(20) })
        tela.addView(botao("Cancelar", Estilo.TEXTO, topo = 4) { finish() })
    }

    private fun campoNaTela(rotulo: String, valor: String, tipoEntrada: Int, max: Int): EditText {
        val (linha, c) = campo(rotulo, valor, tipoEntrada, max)
        tela.addView(linha)
        return c
    }

    private fun seletor(rotulo: String, valor: String, aoTocar: (TextView) -> Unit) {
        val escolha = texto(valor, 16f).apply { layoutParams = medida(0, peso = 1f) }
        val seta = icone(R.drawable.ic_seta, R.color.gm_suave, 20).apply { rotation = 90f }
        tela.addView(texto(rotulo, 14f, true).apply { layoutParams = medida(topo = dp(14)) })
        tela.addView(linha(escolha, seta).apply {
            background = comToque(fundo(R.color.gm_cartao, 16, R.color.gm_borda), 16)
            minimumHeight = dp(50)
            setPadding(dp(14), dp(10), dp(14), dp(10))
            layoutParams = medida(topo = dp(6))
            papelDeBotao()
            setOnClickListener { aoTocar(escolha) }
        })
    }

    private fun botaoEnviar(erro: TextView, juntar: () -> Unit = {}): TextView {
        lateinit var b: TextView
        b = botao("Enviar para conferir", icone = R.drawable.ic_enviar, topo = 14) {
            juntar()
            val t = tipo
            val cents = centavos
            val agora = System.currentTimeMillis()
            val problema = when {
                t == null -> "Escolha o tipo da movimentação."
                cents == null -> "Confira o valor. Exemplo: 1.234,56"
                quando > agora + 5 * 60_000L -> "A data está no futuro. Só envie depois que o dinheiro sair ou entrar."
                // Margem de um dia sobre a janela de 30 dias do servidor.
                quando < agora - 29 * 24 * 3600_000L -> "Este comprovante tem mais de 29 dias. Lance pelo botão + do Gestor Money."
                else -> null
            }
            erro.text = problema
            erro.visibility = if (problema == null) View.GONE else View.VISIBLE
            if (problema == null && t != null && cents != null) {
                b.isEnabled = false
                b.text = "Enviando…"
                enviar(NotificationParser.Movimentacao(
                    chave = ComprovanteParser.chave(identidade, t, cents),
                    appPacote = packageName,
                    instituicao = NotificationParser.limparDescricao(banco.orEmpty())?.take(40) ?: "Banco",
                    tipo = t,
                    valorCentavos = cents,
                    postTimeMs = quando,
                    descricao = NotificationParser.limparDescricao(nome.orEmpty()),
                ))
            }
        }
        return b
    }

    private fun escolherData(v: TextView) {
        val c = Calendar.getInstance().apply { timeInMillis = quando }
        DatePickerDialog(this, { _, a, m, d ->
            c.set(a, m, d)
            TimePickerDialog(this, { _, h, min ->
                c.set(Calendar.HOUR_OF_DAY, h)
                c.set(Calendar.MINUTE, min)
                quando = c.timeInMillis
                v.text = quandoFoi(quando)
            }, c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE), true).show()
        }, c.get(Calendar.YEAR), c.get(Calendar.MONTH), c.get(Calendar.DAY_OF_MONTH)).show()
    }

    /** Tenta enviar na hora para dizer o resultado real; sem rede, usa a mesma fila das notificações. */
    private fun enviar(m: NotificationParser.Movimentacao) {
        val app = applicationContext
        io.execute {
            val store = Store(app)
            val r = store.token?.let { Api.de(app).enviarCapturas(it, listOf(Api.paraJson(m))) } ?: Api.Resultado.Revogado
            var icone = R.drawable.ic_certo
            val (titulo, detalhe) = when (r) {
                is Api.Resultado.Ok -> when (r.corpo.optJSONArray("resultados")?.optJSONObject(0)?.optString("estado")) {
                    "CRIADA" -> "Enviado para conferir" to "Nada foi lançado ainda. Abra o Gestor Money para lançar ou descartar."
                    "JA_RECEBIDA" -> "Você já enviou este comprovante" to "Ele não foi duplicado. Veja em Para conferir ou nos seus lançamentos."
                    else -> {
                        icone = R.drawable.ic_alerta
                        "O Gestor Money não aceitou" to "Confira os dados e compartilhe de novo. Nada foi lançado."
                    }
                }
                is Api.Resultado.Revogado -> {
                    icone = R.drawable.ic_alerta
                    Avisos.revogado(app, store)
                    "Este celular foi desconectado" to "Conecte de novo no Gestor Money e compartilhe o comprovante outra vez."
                }
                is Api.Resultado.SemRede, is Api.Resultado.Falha -> {
                    icone = R.drawable.ic_atualizar
                    store.fila.adicionar(m)
                    Sincronizacao.agendarAgora(app)
                    "Guardado neste celular" to "Não consegui falar com o Gestor Money agora. Vai para Para conferir quando a conexão voltar."
                }
            }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                aviso(icone, titulo, detalhe)
                tela.addView(botao("Abrir o Gestor Money", topo = 24) { abrirPainel(true) })
                tela.addView(botao("Fechar", Estilo.CONTORNO) { finish() })
            }
        }
    }

    internal companion object {
        val ROTULOS = linkedMapOf(
            Tipo.PIX_ENVIADO to "Pix enviado",
            Tipo.PIX_RECEBIDO to "Pix recebido",
            Tipo.PAGAMENTO to "Pagamento",
            Tipo.COMPRA_CARTAO to "Compra no cartão",
            Tipo.TRANSFERENCIA_ENVIADA to "Transferência enviada",
            Tipo.TRANSFERENCIA_RECEBIDA to "Transferência recebida",
            Tipo.RECEBIMENTO to "Recebimento",
        )

        /** "Pix enviado para Posto Modelo", "Compra no cartão em Mercado". */
        fun frase(t: Tipo, nome: String?): String {
            val quem = nome?.trim()?.takeIf { it.isNotEmpty() } ?: return ROTULOS.getValue(t)
            val ligacao = if (ComprovanteParser.entrada(t)) "de" else if (t == Tipo.COMPRA_CARTAO) "em" else "para"
            return "${ROTULOS[t]} $ligacao $quem"
        }
    }
}
