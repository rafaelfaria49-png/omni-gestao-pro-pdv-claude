package tech.omnigestaopro.money

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.widget.SwitchCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import java.text.DateFormat
import java.util.Date
import java.util.concurrent.Executors

internal val io = Executors.newSingleThreadExecutor()

/** Pequenos construtores de tela (sem XML) com as cores do tema. */
internal fun Activity.dp(v: Int) = (v * resources.displayMetrics.density).toInt()

internal fun Activity.coluna(): LinearLayout = LinearLayout(this).apply {
    orientation = LinearLayout.VERTICAL
    setPadding(dp(20), dp(24), dp(20), dp(24))
}

internal fun Activity.texto(t: String, tamanho: Float = 15f, negrito: Boolean = false, cor: Int = R.color.gm_on_surface) =
    TextView(this).apply {
        text = t
        textSize = tamanho
        setTextColor(ContextCompat.getColor(this@texto, cor))
        if (negrito) setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(6), 0, dp(6))
    }

internal fun Activity.botao(t: String, perigo: Boolean = false, onClick: () -> Unit) = Button(this).apply {
    text = t
    isAllCaps = false
    setTextColor(ContextCompat.getColor(this@botao, android.R.color.white))
    background = GradientDrawable().apply {
        cornerRadius = dp(12).toFloat()
        setColor(ContextCompat.getColor(this@botao, if (perigo) R.color.gm_danger else R.color.gm_primary))
    }
    layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52)).apply { topMargin = dp(12) }
    setOnClickListener { onClick() }
}

/** Android 15 desenha atrás das barras do sistema: respeita status bar, navegação e teclado. */
internal fun respeitarBarras(v: View) {
    val base = intArrayOf(v.paddingLeft, v.paddingTop, v.paddingRight, v.paddingBottom)
    ViewCompat.setOnApplyWindowInsetsListener(v) { view, insets ->
        val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
        view.setPadding(base[0] + b.left, base[1] + b.top, base[2] + b.right, base[3] + b.bottom)
        // Consumido: senão o WebView soma o mesmo recuo de novo e sobra uma faixa vazia sob o menu.
        WindowInsetsCompat.CONSUMED
    }
}

/** Tela de pareamento: código digitado ou recebido pelo QR Code (deep link). */
class PairingActivity : AppCompatActivity() {
    private var usuarioStaging: EditText? = null
    private var senhaStaging: EditText? = null
    private lateinit var campo: EditText
    private lateinit var status: TextView
    private lateinit var btn: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val c = coluna()
        c.addView(texto("Conectar ao Gestor Money", 24f, true))
        c.addView(texto(
            "1. No computador ou no navegador, entre no OmniGestão Pro › Gestor Money › Conexões.\n" +
                "2. Toque em Gerar código.\n3. Digite o código abaixo ou aponte a câmera do celular para o QR Code.",
            15f, cor = R.color.gm_muted,
        ))
        if (BuildConfig.STAGING_BASIC) {
            c.addView(texto("Ambiente de HOMOLOGAÇÃO (staging). Informe o acesso do ambiente" +
                (if (Store(this).temAcessoStaging) " (já salvo; preencha só para trocar)." else "."), 13f, cor = R.color.gm_muted))
            usuarioStaging = EditText(this).apply {
                hint = "Usuário do staging"
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                setTextColor(ContextCompat.getColor(this@PairingActivity, R.color.gm_on_surface))
                setHintTextColor(ContextCompat.getColor(this@PairingActivity, R.color.gm_muted))
            }.also { c.addView(it) }
            senhaStaging = EditText(this).apply {
                hint = "Senha do staging"
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                setTextColor(ContextCompat.getColor(this@PairingActivity, R.color.gm_on_surface))
                setHintTextColor(ContextCompat.getColor(this@PairingActivity, R.color.gm_muted))
            }.also { c.addView(it) }
        }
        campo = EditText(this).apply {
            hint = "Código (ex.: K7QM-3XPA)"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            filters = arrayOf(InputFilter.LengthFilter(9), InputFilter.AllCaps())
            textSize = 26f
            gravity = Gravity.CENTER
            typeface = Typeface.MONOSPACE
            setTextColor(ContextCompat.getColor(this@PairingActivity, R.color.gm_on_surface))
            setHintTextColor(ContextCompat.getColor(this@PairingActivity, R.color.gm_muted))
        }
        c.addView(campo)
        btn = botao("Conectar este celular") { conectar(campo.text.toString()) }
        c.addView(btn)
        status = texto("", 14f, cor = R.color.gm_muted)
        c.addView(status)
        c.addView(texto(
            "O código vale 10 minutos e só funciona uma vez. Você pode desconectar este celular a qualquer momento, aqui ou no painel.",
            13f, cor = R.color.gm_muted,
        ))
        setContentView(ScrollView(this).apply { addView(c); respeitarBarras(this) })
        tratarLink(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        tratarLink(intent)
    }

    private fun tratarLink(i: Intent?) {
        val u: Uri = i?.data ?: return
        if (u.scheme != "omnimoney" || u.host != "parear") return
        if (!Api.servidorPermitido(u.getQueryParameter("servidor"))) {
            status.text = "Este QR Code não é do servidor oficial do Gestor Money. Nada foi enviado."
            return
        }
        val codigo = u.getQueryParameter("codigo") ?: return
        campo.setText(codigo)
        conectar(codigo)
    }

    private fun conectar(digitado: String) {
        val codigo = digitado.uppercase().replace("-", "").replace(" ", "")
        if (codigo.length != 8) {
            status.text = "O código tem 8 caracteres."
            return
        }
        val u = usuarioStaging?.text?.toString()?.trim().orEmpty()
        val p = senhaStaging?.text?.toString().orEmpty()
        if (BuildConfig.STAGING_BASIC && (u.isEmpty() || p.isEmpty()) && !Store(this).temAcessoStaging) {
            status.text = "Informe o usuário e a senha de acesso do staging."
            return
        }
        btn.isEnabled = false
        status.text = "Conectando…"
        io.execute {
            if (BuildConfig.STAGING_BASIC && u.isNotEmpty() && p.isNotEmpty()) Store(this).acessoStaging = "$u:$p"
            val r = Api.de(applicationContext).parear(codigo, Api.idAparelho(applicationContext))
            runOnUiThread {
                btn.isEnabled = true
                when (r) {
                    is Api.Resultado.Ok -> {
                        val token = r.corpo.optString("token")
                        if (!token.startsWith("gmd_")) {
                            status.text = "Resposta inesperada do servidor."
                            return@runOnUiThread
                        }
                        Store(this).apply { this.token = token; ultimoErro = null }
                        Sincronizacao.agendarPeriodica(this)
                        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP))
                        finish()
                    }
                    is Api.Resultado.Falha -> status.text = r.mensagem
                    is Api.Resultado.SemRede -> status.text = "Sem conexão com a internet. Tente de novo."
                    is Api.Resultado.Revogado -> status.text = "Código inválido."
                }
            }
        }
    }
}

/**
 * Tela principal: o painel do Gestor Money (mesmo backend e login do OmniGestão Pro) em WebView
 * restrita ao servidor oficial. Áudio e fotos de comprovantes usam as permissões do Android.
 */
class MainActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private lateinit var raiz: LinearLayout
    @Volatile private var acessoStaging: String? = null
    private var tentativasAcesso = 0
    private var arquivos: ValueCallback<Array<Uri>>? = null
    private var pedidoMidia: PermissionRequest? = null

    private val escolherArquivo = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        arquivos?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(r.resultCode, r.data))
        arquivos = null
    }

    private var fotoUri: Uri? = null

    /** Câmera do próprio aparelho: a captura dentro do WebView falha em modelos Samsung com várias lentes. */
    private val tirarFoto = registerForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        arquivos?.onReceiveValue(fotoUri?.takeIf { ok }?.let { arrayOf(it) })
        arquivos = null
        fotoUri = null
    }

    private val pedirCamera = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) abrirCamera() else cancelarFoto("Permita a câmera nas configurações do celular ou use Arquivo.")
    }

    private fun pastaFotos() = File(cacheDir, "fotos")

    private fun abrirCamera() {
        try {
            pastaFotos().deleteRecursively()
            pastaFotos().mkdirs()
            val uri = FileProvider.getUriForFile(this, "$packageName.fotos", File(pastaFotos(), "${System.currentTimeMillis()}.jpg"))
            fotoUri = uri
            tirarFoto.launch(uri)
        } catch (_: Exception) {
            cancelarFoto("Não foi possível abrir a câmera. Use Arquivo para escolher uma foto.")
        }
    }

    private fun cancelarFoto(aviso: String) {
        arquivos?.onReceiveValue(null)
        arquivos = null
        fotoUri = null
        Toast.makeText(this, aviso, Toast.LENGTH_LONG).show()
    }

    private val pedirPermissoes = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { res ->
        val p = pedidoMidia ?: return@registerForActivityResult
        pedidoMidia = null
        val ok = p.resources.filter {
            (it == PermissionRequest.RESOURCE_AUDIO_CAPTURE && res[android.Manifest.permission.RECORD_AUDIO] == true) ||
                (it == PermissionRequest.RESOURCE_VIDEO_CAPTURE && res[android.Manifest.permission.CAMERA] == true)
        }
        if (ok.isEmpty()) p.deny() else p.grant(ok.toTypedArray())
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val store = Store(this)
        if (!store.conectado) {
            startActivity(Intent(this, PairingActivity::class.java))
            finish()
            return
        }
        Sincronizacao.agendarPeriodica(this)
        Sincronizacao.agendarAgora(this)

        raiz = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }

        pastaFotos().deleteRecursively()
        web = WebView(this)
        aplicarTema(store.temaClaro)
        web.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        CookieManager.getInstance().setAcceptCookie(true)
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mediaPlaybackRequiresUserGesture = true
            userAgentString = "$userAgentString GestorMoneyAndroid/${BuildConfig.VERSION_NAME}"
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                val u = req.url
                if (u.scheme == "gestormoney") {
                    comandoDaPagina(u)
                    return true
                }
                if (Api.servidorPermitido("${u.scheme}://${u.host}")) return false
                // Fora do servidor oficial: abre no navegador do sistema, nunca dentro do app.
                try { startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (_: Exception) {}
                return true
            }

            /** Só no APK de staging e só para o host do próprio staging; 2 tentativas no máximo (sem laço). */
            override fun onReceivedHttpAuthRequest(view: WebView, handler: android.webkit.HttpAuthHandler, host: String, realm: String) {
                val a = acessoStaging
                val i = a?.indexOf(':') ?: -1
                if (BuildConfig.STAGING_BASIC && a != null && i > 0 && Api.servidorPermitido("https://$host") && tentativasAcesso++ < 2) {
                    handler.proceed(a.substring(0, i), a.substring(i + 1))
                } else {
                    handler.cancel()
                }
            }

            override fun onReceivedError(view: WebView, req: WebResourceRequest, err: WebResourceError) {
                if (req.isForMainFrame) {
                    view.loadDataWithBaseURL(null, PAGINA_OFFLINE, "text/html", "utf-8", null)
                }
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(w: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                arquivos?.onReceiveValue(null)
                arquivos = cb
                if (p.isCaptureEnabled && p.acceptTypes.any { it.startsWith("image/") }) {
                    val permitida = ContextCompat.checkSelfPermission(this@MainActivity, android.Manifest.permission.CAMERA) ==
                        PackageManager.PERMISSION_GRANTED
                    if (permitida) abrirCamera() else pedirCamera.launch(android.Manifest.permission.CAMERA)
                    return true
                }
                return try {
                    escolherArquivo.launch(p.createIntent())
                    true
                } catch (_: Exception) {
                    arquivos = null
                    false
                }
            }

            override fun onPermissionRequest(request: PermissionRequest) {
                if (!Api.servidorPermitido(request.origin.toString())) {
                    request.deny()
                    return
                }
                val perms = request.resources.mapNotNull {
                    when (it) {
                        PermissionRequest.RESOURCE_AUDIO_CAPTURE -> android.Manifest.permission.RECORD_AUDIO
                        PermissionRequest.RESOURCE_VIDEO_CAPTURE -> android.Manifest.permission.CAMERA
                        else -> null
                    }
                }
                if (perms.isEmpty()) {
                    request.deny()
                    return
                }
                runOnUiThread {
                    pedidoMidia = request
                    pedirPermissoes.launch(perms.toTypedArray())
                }
            }
        }
        raiz.addView(web)
        respeitarBarras(raiz)
        setContentView(raiz)
        if (BuildConfig.STAGING_BASIC) {
            // Decifra o acesso do ambiente fora da thread principal e só então abre o painel.
            io.execute {
                acessoStaging = Store(this).acessoStaging
                runOnUiThread { web.loadUrl(urlPainel(intent)) }
            }
        } else {
            web.loadUrl(urlPainel(intent))
        }

        onBackPressedDispatcher.addCallback(this, object : androidx.activity.OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // Menu ou janela aberta na página: Voltar só fecha, como em qualquer app.
                web.evaluateJavascript(FECHAR_SOBREPOSTO) { fechou ->
                    if (fechou != "true") { if (web.canGoBack()) web.goBack() else finish() }
                }
            }
        })
    }

    /** Pedidos da própria página (o WebView só abre o servidor oficial): tela de captura e cor das barras. */
    private fun comandoDaPagina(u: Uri) {
        when (u.host) {
            "captura" -> startActivity(Intent(this, CaptureSettingsActivity::class.java))
            "tema" -> aplicarTema(u.lastPathSegment == "claro")
        }
    }

    private fun aplicarTema(claro: Boolean) {
        Store(this).temaClaro = claro
        val fundo = ContextCompat.getColor(this, if (claro) R.color.gm_fundo_claro else R.color.gm_fundo_escuro)
        raiz.setBackgroundColor(fundo)
        if (this::web.isInitialized) web.setBackgroundColor(fundo)
        @Suppress("DEPRECATION") // Até o Android 14 as barras têm cor própria.
        window.apply { statusBarColor = fundo; navigationBarColor = fundo }
        WindowCompat.getInsetsController(window, raiz).apply {
            isAppearanceLightStatusBars = claro
            isAppearanceLightNavigationBars = claro
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (this::web.isInitialized) web.loadUrl(urlPainel(intent))
    }

    override fun onResume() {
        super.onResume()
        if (!Store(this).conectado) {
            startActivity(Intent(this, PairingActivity::class.java))
            finish()
        }
    }

    private fun urlPainel(i: Intent?): String {
        val secao = if (i?.getStringExtra(EXTRA_SECAO) == "conexoes") "?secao=conexoes" else ""
        return BuildConfig.SERVER_URL + "/dashboard/gestor-money" + secao
    }

    companion object {
        const val EXTRA_SECAO = "secao"
        /** Fecha o que estiver aberto por cima da tela (menus e janelas atendem Esc) e diz se havia algo. */
        private const val FECHAR_SOBREPOSTO = """
            (function () {
              if (!document.querySelector('[data-state=open]:is([role=menu],[role=dialog],[role=alertdialog],[role=listbox])')) return false;
              (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
              return true;
            })()"""
        private const val PAGINA_OFFLINE = """
            <html><body style="background:#0B1220;color:#E5E7EB;font-family:sans-serif;padding:32px">
            <h2>Sem conexão</h2><p>O painel precisa de internet. As notificações capturadas ficam guardadas
            neste celular e são enviadas automaticamente quando a conexão voltar.</p>
            <p><a style="color:#10B981" href="javascript:history.back()">Tentar de novo</a></p>
            <p><a style="color:#10B981" href="gestormoney://captura">Avisos do banco</a></p></body></html>"""
    }
}

/** Consentimento e controle da captura: liga/desliga, escolhe os apps, mostra a fila e desconecta. */
class CaptureSettingsActivity : AppCompatActivity() {
    private lateinit var resumo: TextView
    private lateinit var interruptor: SwitchCompat
    private lateinit var listaApps: LinearLayout

    private val pedirNotificacoes = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val store = Store(this)
        val c = coluna()
        c.addView(texto("Captura de notificações bancárias", 22f, true))
        c.addView(texto(
            "Com sua autorização, o app lê apenas as notificações dos apps de banco que você marcar abaixo " +
                "e identifica Pix, compras, pagamentos e transferências. A leitura acontece neste celular; " +
                "só valor, tipo, horário, instituição e o nome do estabelecimento/contraparte são enviados. " +
                "Códigos, senhas e tokens são ignorados. Nada é lançado sem você confirmar no Gestor Money. " +
                "O app nunca abre seu banco, nunca pede senha bancária e não faz pagamentos.",
            14f, cor = R.color.gm_muted,
        ))
        interruptor = SwitchCompat(this).apply {
            text = "Capturar notificações dos apps selecionados"
            setTextColor(ContextCompat.getColor(this@CaptureSettingsActivity, R.color.gm_on_surface))
            isChecked = store.capturaLigada
            setPadding(0, dp(12), 0, dp(12))
            setOnCheckedChangeListener { _, ligado -> alternar(ligado) }
        }
        c.addView(interruptor)
        resumo = texto("", 13f, cor = R.color.gm_muted)
        c.addView(resumo)
        c.addView(texto("Apps monitorados", 17f, true))
        listaApps = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        c.addView(listaApps)
        c.addView(botao("Sincronizar agora") {
            Sincronizacao.agendarAgora(this)
            Toast.makeText(this, "Sincronização agendada", Toast.LENGTH_SHORT).show()
        })
        c.addView(botao("Desconectar este celular", perigo = true) { confirmarSaida() })
        setContentView(ScrollView(this).apply { addView(c); respeitarBarras(this) })
        montarApps()
    }

    override fun onResume() {
        super.onResume()
        val store = Store(this)
        if (!store.conectado) {
            finish()
            return
        }
        // Se o usuário retirou o acesso nas configurações do Android, a captura fica desligada.
        if (store.capturaLigada && !NotificationCaptureService.acessoConcedido(this)) {
            store.capturaLigada = false
            interruptor.isChecked = false
        }
        informarServidor()
        atualizarResumo()
    }

    private fun alternar(ligado: Boolean) {
        val store = Store(this)
        if (ligado && !NotificationCaptureService.acessoConcedido(this)) {
            AlertDialog.Builder(this)
                .setTitle("Permitir acesso às notificações")
                .setMessage("O Android vai abrir a lista de acesso a notificações. Ative \"Gestor Money\" e volte para este app.")
                .setPositiveButton("Abrir configurações") { _, _ -> NotificationCaptureService.abrirConfiguracaoDoSistema(this) }
                .setNegativeButton("Cancelar", null)
                .show()
            interruptor.isChecked = false
            return
        }
        if (ligado && Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) pedirNotificacoes.launch(android.Manifest.permission.POST_NOTIFICATIONS)
        store.capturaLigada = ligado
        if (!ligado) store.fila.limpar()
        informarServidor()
        atualizarResumo()
    }

    private fun montarApps() {
        val store = Store(this)
        val pm = packageManager
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val apps = pm.queryIntentActivities(launcher, 0)
            .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
            .distinctBy { it.first }
            .filter { it.first != packageName }
            .sortedWith(compareBy({ it.first !in NotificationParser.INSTITUICOES }, { it.second.lowercase() }))
        listaApps.removeAllViews()
        for ((pacote, rotulo) in apps) {
            val banco = pacote in NotificationParser.INSTITUICOES
            listaApps.addView(CheckBox(this).apply {
                text = if (banco) "$rotulo  · banco reconhecido" else rotulo
                setTextColor(ContextCompat.getColor(this@CaptureSettingsActivity, R.color.gm_on_surface))
                isChecked = pacote in store.appsMonitorados
                setOnCheckedChangeListener { _, marcado ->
                    val atual = store.appsMonitorados.toMutableSet()
                    if (marcado) atual += pacote else atual -= pacote
                    if (atual.size > 40) {
                        isChecked = false
                        Toast.makeText(this@CaptureSettingsActivity, "Máximo de 40 apps", Toast.LENGTH_SHORT).show()
                        return@setOnCheckedChangeListener
                    }
                    store.appsMonitorados = atual
                    informarServidor()
                    atualizarResumo()
                }
            })
        }
    }

    private fun atualizarResumo() {
        val s = Store(this)
        val ultima = if (s.ultimaSincronizacao > 0) DateFormat.getDateTimeInstance().format(Date(s.ultimaSincronizacao)) else "nunca"
        resumo.text = buildString {
            append(if (s.capturaLigada) "Captura ligada em ${s.appsMonitorados.size} app(s)." else "Captura desligada.")
            append("\nNa fila deste celular: ${s.fila.tamanho()} · última sincronização: $ultima")
            s.ultimoErro?.let { append("\nÚltimo aviso: $it") }
        }
    }

    private fun informarServidor() {
        val s = Store(this)
        if (!s.conectado) return
        val ligada = s.capturaLigada
        val apps = s.appsMonitorados
        io.execute {
            val token = s.token ?: return@execute
            if (Api.de(applicationContext).permissoes(token, ligada, apps) is Api.Resultado.Revogado) {
                runOnUiThread { Avisos.revogado(this, s); finish() }
            }
        }
    }

    private fun confirmarSaida() {
        AlertDialog.Builder(this)
            .setTitle("Desconectar este celular?")
            .setMessage("A captura é desligada, a fila local é apagada e o acesso deste celular é revogado no servidor.")
            .setPositiveButton("Desconectar") { _, _ ->
                val s = Store(this)
                io.execute {
                    s.token?.let { Api.de(applicationContext).sair(it) }
                    runOnUiThread {
                        s.desconectar(null)
                        Sincronizacao.cancelarTudo(this)
                        CookieManager.getInstance().removeAllCookies(null)
                        startActivity(Intent(this, PairingActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
                        finish()
                    }
                }
            }
            .setNegativeButton("Cancelar", null)
            .show()
    }
}

