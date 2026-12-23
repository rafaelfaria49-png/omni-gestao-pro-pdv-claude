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
import android.text.InputFilter
import android.text.InputType
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.IntentCompat
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.text.DateFormat
import java.util.Calendar
import java.util.Date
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
 * Destino de "Compartilhar → Gestor Money": lê o comprovante no aparelho, mostra os campos para conferência
 * e, só quando o usuário toca em enviar, manda os dados mínimos para "A revisar". Nada é lançado aqui.
 */
class ShareReceiptActivity : AppCompatActivity() {
    private lateinit var tela: LinearLayout
    private var tipo: Tipo? = null
    private var quando: Long = 0L

    override fun onCreate(savedInstanceState: Bundle?) {
        delegate.localNightMode = AppCompatDelegate.MODE_NIGHT_YES // o app é sempre escuro, inclusive nos diálogos
        super.onCreate(savedInstanceState)
        tela = coluna()
        setContentView(ScrollView(this).apply { addView(tela); respeitarBarras(this) })

        if (!Store(this).conectado) {
            aviso("Conecte este celular primeiro", "Abra o Gestor Money, conecte o celular e compartilhe o comprovante de novo.")
            tela.addView(botao("Abrir o Gestor Money") { abrirPainel(false) })
            return
        }
        val uri = if (intent.action == Intent.ACTION_SEND) IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java) else null
        if (uri == null) {
            aviso("Nenhum comprovante recebido", "Compartilhe o comprovante como imagem ou PDF.")
            tela.addView(botao("Fechar") { finish() })
            return
        }
        aviso("Lendo o comprovante…", "A leitura acontece neste celular. A imagem não é enviada nem guardada.")
        val origem = referrer?.takeIf { it.scheme == "android-app" }?.host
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
                    else -> conferir(rascunho, rascunho.idPix ?: lido.getOrThrow().hash)
                }
            }
        }
    }

    private fun aviso(titulo: String, detalhe: String) {
        tela.removeAllViews()
        tela.addView(texto(titulo, 22f, true))
        tela.addView(texto(detalhe, 15f, cor = R.color.gm_muted))
    }

    private fun falha(motivo: String) {
        aviso("Não deu para usar este arquivo", "$motivo\nNada foi enviado.")
        tela.addView(botao("Fechar") { finish() })
    }

    private fun abrirPainel(conexoes: Boolean) {
        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP).apply {
            if (conexoes) putExtra(MainActivity.EXTRA_SECAO, "conexoes")
        })
        finish()
    }

    private fun campo(rotulo: String, valor: String, tipoEntrada: Int, max: Int): EditText {
        tela.addView(texto(rotulo, 13f, cor = R.color.gm_muted))
        return EditText(this).apply {
            setText(valor)
            inputType = tipoEntrada
            filters = arrayOf(InputFilter.LengthFilter(max))
            contentDescription = rotulo
            isSaveEnabled = false
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        }.also(tela::addView)
    }

    private fun seletor(rotulo: String, valor: String, aoTocar: (TextView) -> Unit): TextView {
        tela.addView(texto(rotulo, 13f, cor = R.color.gm_muted))
        return texto("$valor  ▾", 18f, true).apply {
            minHeight = dp(48)
            gravity = android.view.Gravity.CENTER_VERTICAL
            isClickable = true
            isFocusable = true
            setOnClickListener { aoTocar(this) }
        }.also(tela::addView)
    }

    private fun formatar(ms: Long) = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(ms))

    private fun conferir(r: ComprovanteParser.Rascunho, identidade: String) {
        tipo = r.tipo
        quando = r.quandoMs ?: System.currentTimeMillis()
        aviso("Confira o comprovante", "Corrija o que for preciso. Nada é lançado agora: fica em \"A revisar\" até você confirmar.")
        if (r.naoConcluido) tela.addView(texto("⚠ Este comprovante parece agendado, cancelado ou não concluído. Só envie se o dinheiro já saiu ou entrou.", 15f, true, R.color.gm_alerta))
        if (r.outrosValores) tela.addView(texto("⚠ Há mais de um valor no comprovante. Confira o valor abaixo.", 15f, true, R.color.gm_alerta))

        seletor("Tipo", tipo?.let(ROTULOS::get) ?: "Escolha o tipo") { v ->
            val tipos = ROTULOS.keys.toList()
            AlertDialog.Builder(this).setTitle("Tipo")
                .setItems(tipos.map { ROTULOS[it] }.toTypedArray()) { _, i ->
                    tipo = tipos[i]
                    v.text = "${ROTULOS[tipos[i]]}  ▾"
                }.show()
        }
        val valor = campo("Valor (R$)", r.valorCentavos?.let { "%d,%02d".format(it / 100, it % 100) } ?: "", InputType.TYPE_CLASS_PHONE, 16)
        seletor(if (r.quandoMs == null) "Data (não encontrada no comprovante: confira)" else "Data", formatar(quando)) { v -> escolherData(v) }
        val nome = campo("Nome de quem recebeu ou pagou (opcional)", r.nome ?: "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS, 80)
        val banco = campo("Banco", r.instituicao ?: "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS, 40)

        val erro = texto("", 15f, true, R.color.gm_alerta).apply { visibility = View.GONE }
        tela.addView(erro)
        val enviar = botao("Enviar para revisão") {}
        enviar.setOnClickListener {
            val t = tipo
            val cents = ComprovanteParser.valorDigitado(valor.text.toString())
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
            if (problema != null || t == null || cents == null) return@setOnClickListener
            enviar.isEnabled = false
            enviar.text = "Enviando…"
            enviar(NotificationParser.Movimentacao(
                chave = ComprovanteParser.chave(identidade, t, cents),
                appPacote = packageName,
                instituicao = NotificationParser.limparDescricao(banco.text.toString())?.take(40) ?: "Banco",
                tipo = t,
                valorCentavos = cents,
                postTimeMs = quando,
                descricao = NotificationParser.limparDescricao(nome.text.toString()),
            ))
        }
        tela.addView(enviar)
        tela.addView(botao("Cancelar", perigo = true) { finish() })
    }

    private fun escolherData(v: TextView) {
        val c = Calendar.getInstance().apply { timeInMillis = quando }
        DatePickerDialog(this, { _, a, m, d ->
            c.set(a, m, d)
            TimePickerDialog(this, { _, h, min ->
                c.set(Calendar.HOUR_OF_DAY, h)
                c.set(Calendar.MINUTE, min)
                quando = c.timeInMillis
                v.text = "${formatar(quando)}  ▾"
            }, c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE), true).show()
        }, c.get(Calendar.YEAR), c.get(Calendar.MONTH), c.get(Calendar.DAY_OF_MONTH)).show()
    }

    /** Tenta enviar na hora para dizer o resultado real; sem rede, usa a mesma fila das notificações. */
    private fun enviar(m: NotificationParser.Movimentacao) {
        val app = applicationContext
        io.execute {
            val store = Store(app)
            val r = store.token?.let { Api.de(app).enviarCapturas(it, listOf(Api.paraJson(m))) } ?: Api.Resultado.Revogado
            val (titulo, detalhe) = when (r) {
                is Api.Resultado.Ok -> when (r.corpo.optJSONArray("resultados")?.optJSONObject(0)?.optString("estado")) {
                    "CRIADA" -> "Pronto! Está em \"A revisar\"" to "Nada foi lançado. Abra o Gestor Money para lançar ou descartar."
                    "JA_RECEBIDA" -> "Você já enviou este comprovante" to "Ele não foi duplicado. Confira em \"A revisar\" ou nos seus lançamentos."
                    else -> "O Gestor Money não aceitou" to "Confira os dados e compartilhe de novo. Nada foi lançado."
                }
                is Api.Resultado.Revogado -> {
                    Avisos.revogado(app, store)
                    "Este celular foi desconectado" to "Conecte de novo no Gestor Money e compartilhe o comprovante outra vez."
                }
                is Api.Resultado.SemRede, is Api.Resultado.Falha -> {
                    store.fila.adicionar(m)
                    Sincronizacao.agendarAgora(app)
                    "Guardado neste celular" to "Não consegui falar com o Gestor Money agora. Vou enviar para \"A revisar\" quando a conexão voltar."
                }
            }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                aviso(titulo, detalhe)
                tela.addView(botao("Abrir o Gestor Money") { abrirPainel(true) })
                tela.addView(botao("Fechar") { finish() })
            }
        }
    }

    private companion object {
        val ROTULOS = linkedMapOf(
            Tipo.PIX_ENVIADO to "Pix enviado",
            Tipo.PIX_RECEBIDO to "Pix recebido",
            Tipo.PAGAMENTO to "Pagamento",
            Tipo.COMPRA_CARTAO to "Compra no cartão",
            Tipo.TRANSFERENCIA_ENVIADA to "Transferência enviada",
            Tipo.TRANSFERENCIA_RECEBIDA to "Transferência recebida",
            Tipo.RECEBIMENTO to "Recebimento",
        )
    }
}
