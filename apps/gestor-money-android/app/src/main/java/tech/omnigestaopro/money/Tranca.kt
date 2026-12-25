package tech.omnigestaopro.money

import android.app.Activity
import android.app.Application
import android.app.KeyguardManager
import android.content.Context
import android.content.res.Configuration
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat

/**
 * Tranca do app: pede a digital (ou o PIN do celular) ao abrir e ao voltar depois do tempo escolhido.
 * Quem confere é o Android; o app só recebe "pode entrar". Sem bloqueio de tela no celular, não há tranca.
 */
object Tranca {
    /** O processo sempre nasce trancado. */
    private var trancado = true
    private var saiuEm: Long? = null
    private var visiveis = 0
    private var saidaPropriaAte = 0L

    /** Verdadeiro enquanto a janela do Android está pedindo a digital ou o PIN. */
    var pedindo = false

    fun disponivel(ctx: Context) = ctx.getSystemService(KeyguardManager::class.java).isDeviceSecure
    fun ligada(ctx: Context) = Store(ctx).run { conectado && pedirDigital } && disponivel(ctx)
    fun fechada(ctx: Context) = trancado && ligada(ctx)

    fun abrir() {
        trancado = false
        saiuEm = null
    }

    /** Câmera e escolha de arquivo abertas pelo próprio app não contam como sair dele, por alguns minutos. */
    fun saidaPropria() { saidaPropriaAte = SystemClock.elapsedRealtime() + 5 * 60_000L }

    fun acompanhar(app: Application) = app.registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
        override fun onActivityStarted(a: Activity) {
            if (a !is TelaTrancada || visiveis++ > 0) return
            val desde = saiuEm ?: return
            val agora = SystemClock.elapsedRealtime()
            if (agora > saidaPropriaAte && deveTrancar(agora - desde, Store(a).trancarDepoisMs)) trancado = true
            saiuEm = null
            saidaPropriaAte = 0L
        }
        override fun onActivityStopped(a: Activity) {
            if (a is TelaTrancada && --visiveis == 0 && !pedindo && !a.isChangingConfigurations) saiuEm = SystemClock.elapsedRealtime()
        }
        override fun onActivityCreated(a: Activity, b: Bundle?) = Unit
        override fun onActivityResumed(a: Activity) = Unit
        override fun onActivityPaused(a: Activity) = Unit
        override fun onActivitySaveInstanceState(a: Activity, b: Bundle) = Unit
        override fun onActivityDestroyed(a: Activity) = Unit
    })

    fun deveTrancar(foraMs: Long, limiteMs: Long) = foraMs >= limiteMs
}

class GestorMoneyApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        Tranca.acompanhar(this)
    }
}

/** Base das telas nativas: segue o tema escolhido na página e, antes da primeira escolha, o do celular. */
abstract class TelaBase : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        delegate.localNightMode = when (Store(this).temaEscolhido) {
            null -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
            true -> AppCompatDelegate.MODE_NIGHT_NO
            false -> AppCompatDelegate.MODE_NIGHT_YES
        }
        super.onCreate(savedInstanceState)
        barras(telaClara, cor(R.color.gm_fundo))
    }

    protected val telaClara get() = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK != Configuration.UI_MODE_NIGHT_YES

    internal fun barras(claras: Boolean, fundo: Int) {
        @Suppress("DEPRECATION") // Até o Android 14 as barras têm cor própria.
        window.apply { statusBarColor = fundo; navigationBarColor = fundo }
        WindowCompat.getInsetsController(window, window.decorView).run {
            isAppearanceLightStatusBars = claras
            isAppearanceLightNavigationBars = claras
        }
    }
}

/** Tela com dados da conta: some atrás da capa enquanto o app está trancado e não aparece nos apps recentes. */
abstract class TelaTrancada : TelaBase() {
    protected lateinit var capa: Capa
    private lateinit var conteudo: View
    private var cancelar: CancellationSignal? = null
    /** Uma recusa não reabre a janela sozinha: a pessoa toca em Destrancar. */
    private var recusou = false

    private val confirmarPin = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        Tranca.pedindo = false
        if (r.resultCode == RESULT_OK) destrancou() else { recusou = true; atualizarCapa() }
    }

    /** Coloca a capa por cima do conteúdo da tela. */
    protected fun mostrarConteudo(conteudo: View) {
        this.conteudo = conteudo
        capa = Capa(this) { recusou = false; pedirDigital() }
        setContentView(FrameLayout(this).apply {
            addView(conteudo, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            addView(capa, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        })
        atualizarCapa()
    }

    protected open fun aoTrancar() = Unit
    /** A tela principal também usa a capa como abertura, enquanto a página carrega. */
    protected open fun abrindo() = false

    protected fun atualizarCapa() {
        if (!this::capa.isInitialized) return
        val fechada = Tranca.fechada(this)
        if (fechada && !capa.trancada) aoTrancar()
        // Só cobrir não basta: leitor de tela e teclado físico alcançariam o que está atrás da capa.
        conteudo.visibility = if (fechada) View.INVISIBLE else View.VISIBLE
        capa.mostrar(fechada, abrindo())
        if (!fechada && !abrindo()) aoDescobrir()
    }

    /** A capa saiu: as barras do sistema voltam às cores da tela. */
    protected open fun aoDescobrir() = barras(telaClara, cor(R.color.gm_fundo))

    override fun onStart() {
        super.onStart()
        recusou = false
        atualizarCapa()
    }

    override fun onResume() {
        super.onResume()
        esconderDosRecentes(false)
        atualizarCapa()
        if (Tranca.fechada(this) && !Tranca.pedindo && !recusou) pedirDigital()
    }

    override fun onPause() {
        esconderDosRecentes(true)
        super.onPause()
    }

    override fun onDestroy() {
        // A tela que nascer no lugar (celular girado) pede de novo.
        cancelar?.let { cancelar = null; it.cancel(); Tranca.pedindo = false }
        super.onDestroy()
    }

    protected fun esconderDosRecentes(saindo: Boolean) {
        val esconder = Store(this).esconderNosRecentes
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(!esconder)
        // Antes do Android 13 só dá para esconder bloqueando a captura; vale apenas enquanto a tela sai de cena.
        else if (esconder && saindo) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }

    private fun destrancou() {
        Tranca.abrir()
        atualizarCapa()
    }

    private fun pedirDigital() {
        if (Tranca.pedindo) return
        if (!Tranca.fechada(this)) return atualizarCapa()
        Tranca.pedindo = true
        if (Build.VERSION.SDK_INT < 29) {
            @Suppress("DEPRECATION")
            val i = getSystemService(KeyguardManager::class.java).createConfirmDeviceCredentialIntent("Entrar no Gestor Money", null)
            if (i == null) { Tranca.pedindo = false; destrancou() } else confirmarPin.launch(i)
            return
        }
        val janela = BiometricPrompt.Builder(this).setTitle("Entrar no Gestor Money").setConfirmationRequired(false).apply {
            // Com o PIN do celular permitido, o Android põe sozinho a opção "Usar PIN".
            if (Build.VERSION.SDK_INT >= 30) setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL)
            else @Suppress("DEPRECATION") setDeviceCredentialAllowed(true)
        }.build()
        val sinal = CancellationSignal().also { cancelar = it }
        janela.authenticate(sinal, ContextCompat.getMainExecutor(this), object : BiometricPrompt.AuthenticationCallback() {
            /** Falso se a resposta for de uma janela já abandonada. */
            private fun respondeu(): Boolean {
                if (cancelar !== sinal) return false
                cancelar = null
                Tranca.pedindo = false
                return true
            }
            override fun onAuthenticationSucceeded(r: BiometricPrompt.AuthenticationResult?) {
                if (!respondeu()) return
                destrancou()
            }
            override fun onAuthenticationError(codigo: Int, motivo: CharSequence?) {
                if (!respondeu()) return
                recusou = true
                atualizarCapa()
            }
        })
    }
}

/** Fundo da marca: abertura do app e, trancada, o convite para destrancar. */
class Capa(ctx: Context, aoDestrancar: () -> Unit) : FrameLayout(ctx) {
    var trancada = false
        private set
    private val marca = ImageView(ctx).apply { setImageResource(R.drawable.marca) }
    private val nome = ImageView(ctx).apply { setImageResource(R.drawable.marca_nome) }
    private val aviso: LinearLayout = ctx.coluna(
        ctx.titulo("Gestor Money", 28f, R.color.gm_marca_texto).apply { gravity = Gravity.CENTER },
        ctx.texto("Trancado para proteger seus valores", 16f, cor = R.color.gm_marca_suave).apply { gravity = Gravity.CENTER; layoutParams = medida(topo = ctx.dp(8)) },
    )
    private val botao: TextView = ctx.botao("Destrancar") { aoDestrancar() }.apply {
        background = ctx.comToque(ctx.fundo(R.color.gm_marca_icone, 16), 16)
        setTextColor(ctx.cor(R.color.gm_marca_texto))
        comIcone(R.drawable.ic_digital, R.color.gm_marca_texto)
    }

    init {
        setBackgroundColor(ctx.cor(R.color.gm_marca))
        isClickable = true // nada atrás da capa recebe toque
        addView(marca, LayoutParams(ctx.dp(112), ctx.dp(112), Gravity.CENTER))
        addView(nome, LayoutParams(ctx.dp(200), ctx.dp(80), Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply { bottomMargin = ctx.dp(60) })
        addView(aviso, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.TOP))
        addView(botao, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM).apply { setMargins(ctx.dp(24), 0, ctx.dp(24), ctx.dp(72)) })
        visibility = View.GONE
    }

    fun mostrar(trancada: Boolean, abrindo: Boolean) {
        this.trancada = trancada
        val visivel = trancada || abrindo
        for (v in listOf(aviso, botao)) v.visibility = if (trancada) View.VISIBLE else View.GONE
        nome.visibility = if (trancada) View.GONE else View.VISIBLE
        (marca.layoutParams as LayoutParams).apply {
            gravity = if (trancada) Gravity.TOP or Gravity.CENTER_HORIZONTAL else Gravity.CENTER
            topMargin = if (trancada) context.dp(140) else 0
        }
        (aviso.layoutParams as LayoutParams).topMargin = context.dp(284)
        requestLayout()
        if (visivel) {
            animate().cancel()
            alpha = 1f
            visibility = View.VISIBLE
            (context as? TelaBase)?.barras(false, context.cor(R.color.gm_marca))
        } else if (visibility == View.VISIBLE && alpha == 1f) {
            animate().alpha(0f).setDuration(220).withEndAction { visibility = View.GONE }.start()
        }
    }
}

/** Segurança deste celular. */
class SegurancaActivity : TelaTrancada() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val s = Store(this)
        val c = coluna(cabecalho("Segurança", "Vale só para este celular"))
        val espera = coluna(
            divisoria(),
            texto("Trancar de novo depois de", 16f, true).apply { layoutParams = medida(topo = dp(14)) },
            Segmentos(this, listOf("Na hora", "1 minuto", "5 minutos"), ESPERAS.indexOf(s.trancarDepoisMs).coerceAtLeast(0)) { s.trancarDepoisMs = ESPERAS[it] }.apply {
                layoutParams = medida(topo = dp(10)).apply { bottomMargin = dp(14) }
            },
        )
        if (Tranca.disponivel(this)) {
            espera.visibility = if (s.pedirDigital) View.VISIBLE else View.GONE
            c.addView(cartao(
                LinhaInterruptor(this, "Pedir digital ao abrir", "Se a digital falhar, vale o PIN do celular", s.pedirDigital) {
                    s.pedirDigital = it
                    espera.visibility = if (it) View.VISIBLE else View.GONE
                },
                espera,
            ))
        } else {
            c.addView(cartao(
                texto("Este celular não tem bloqueio de tela", 16f, true).apply { layoutParams = medida(topo = dp(12)) },
                texto("Crie um PIN ou cadastre a digital nas configurações do Android para trancar o Gestor Money.", 14f, cor = R.color.gm_suave).apply { layoutParams = medida(topo = dp(6)).apply { bottomMargin = dp(14) } },
            ))
        }
        c.addView(cartao(
            LinhaInterruptor(this, "Abrir com os valores escondidos", "O olho do Início mostra de novo", s.abrirEscondido) { s.abrirEscondido = it },
            divisoria(),
            LinhaInterruptor(this, "Esconder a tela nos apps recentes", "Quem pegar o celular não vê seus saldos", s.esconderNosRecentes) {
                s.esconderNosRecentes = it
                esconderDosRecentes(false)
            },
        ).apply { layoutParams = medida(topo = dp(12)) })
        c.addView(nota(R.drawable.ic_digital, "Sua digital fica guardada no Android. O Gestor Money só recebe a resposta “pode entrar”."))
        mostrarConteudo(tela(c))
    }

    private companion object { val ESPERAS = listOf(0L, 60_000L, 300_000L) }
}
