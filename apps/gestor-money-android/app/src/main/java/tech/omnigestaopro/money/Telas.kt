package tech.omnigestaopro.money

import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Rect
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.text.InputType
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.work.WorkManager
import java.io.File
import java.util.concurrent.Executors

internal val io = Executors.newSingleThreadExecutor()

/** Primeiro uso: código digitado ou recebido pelo QR Code (deep link). */
class PairingActivity : TelaBase() {
    private var usuarioStaging: EditText? = null
    private var senhaStaging: EditText? = null
    private lateinit var campo: CampoCodigo
    private lateinit var status: TextView
    private lateinit var btn: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val passos = "No computador, abra Gestor Money, entre em Conexões e toque em Conectar celular. Vai aparecer um código."
        val c = coluna(
            ImageView(this).apply {
                setImageResource(R.drawable.marca)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                layoutParams = medida(dp(64), dp(64), topo = dp(32))
            },
            titulo("Conecte este celular à sua conta", 28f).apply { layoutParams = medida(topo = dp(20)) },
            texto(negrito(passos, "Conexões", "Conectar celular"), 16f, cor = R.color.gm_suave).apply { layoutParams = medida(topo = dp(10)) },
        )
        if (BuildConfig.STAGING_BASIC) acessoDoAmbiente(c)
        c.addView(texto("Código", 15f, true).apply { layoutParams = medida(topo = dp(26)) })
        campo = CampoCodigo(this).apply {
            aoCompletar = ::esconderTeclado
            setOnEditorActionListener { _, acao, _ -> if (acao == EditorInfo.IME_ACTION_DONE) { conectar(); true } else false }
        }
        c.addView(campo)
        status = texto("", 15f, true, R.color.gm_perigo).apply {
            visibility = View.GONE
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            layoutParams = medida(topo = dp(12))
        }
        c.addView(status)
        btn = botao("Conectar", topo = 16) { conectar() }
        c.addView(btn)
        c.addView(botao("Ler o QR com a câmera", Estilo.CONTORNO, R.drawable.ic_qr) { abrirCameraDoCelular() })
        c.addView(View(this).apply { layoutParams = medida(altura = 0, peso = 1f) })
        c.addView(nota(R.drawable.ic_escudo, "O código vale 10 minutos e funciona uma vez só. O app nunca pede a senha do seu banco."))
        val rolagem = tela(c)
        // Com o teclado aberto, o botão Conectar continua à vista.
        rolagem.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
            if (campo.isFocused) btn.post { btn.requestRectangleOnScreen(Rect(0, 0, btn.width, btn.height + dp(12)), false) }
        }
        setContentView(rolagem)
        tratarLink(intent)
    }

    /** Só no APK de staging: usuário e senha do ambiente, pedidos uma vez. */
    private fun acessoDoAmbiente(c: LinearLayout) {
        val (linhaUsuario, usuario) = campo("Usuário do ambiente de teste", "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS, 80)
        val (linhaSenha, senha) = campo("Senha do ambiente de teste", "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD, 120)
        usuarioStaging = usuario
        senhaStaging = senha
        val campos = coluna(linhaUsuario, linhaSenha)
        c.addView(campos)
        if (Store(this).temAcessoStaging) {
            campos.visibility = View.GONE
            c.addView(botao("Trocar o acesso do ambiente de teste", Estilo.CONTORNO, topo = 16) {
                campos.visibility = if (campos.visibility == View.GONE) View.VISIBLE else View.GONE
            })
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        tratarLink(intent)
    }

    private fun esconderTeclado() {
        getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(campo.windowToken, 0)
    }

    private fun avisar(t: String?, problema: Boolean = true) {
        status.text = t
        status.setTextColor(cor(if (problema) R.color.gm_perigo else R.color.gm_suave))
        status.visibility = if (t == null) View.GONE else View.VISIBLE
    }

    /** A câmera do celular reconhece o QR e abre o app pelo link; não precisa de permissão. */
    private fun abrirCameraDoCelular() {
        try {
            startActivity(Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA))
            Toast.makeText(this, "Aponte para o QR que aparece no computador", Toast.LENGTH_LONG).show()
        } catch (_: Exception) {
            avisar("Não consegui abrir a câmera. Digite o código.")
        }
    }

    private fun tratarLink(i: Intent?) {
        val u: Uri = i?.data ?: return
        if (u.scheme != "omnimoney" || u.host != "parear") return
        if (!Api.servidorPermitido(u.getQueryParameter("servidor"))) {
            avisar("Este QR não é do servidor oficial do Gestor Money. Nada foi enviado.")
            return
        }
        campo.setText(u.getQueryParameter("codigo") ?: return)
        conectar()
    }

    private fun conectar() {
        val codigo = campo.text.toString()
        if (codigo.length != CampoCodigo.TAMANHO) return avisar("O código tem 8 letras e números.")
        val u = usuarioStaging?.text?.toString()?.trim().orEmpty()
        val p = senhaStaging?.text?.toString().orEmpty()
        if (BuildConfig.STAGING_BASIC && (u.isEmpty() || p.isEmpty()) && !Store(this).temAcessoStaging) {
            return avisar("Informe o usuário e a senha do ambiente de teste.")
        }
        esconderTeclado()
        btn.isEnabled = false
        btn.text = "Conectando…"
        avisar(null)
        io.execute {
            if (BuildConfig.STAGING_BASIC && u.isNotEmpty() && p.isNotEmpty()) Store(this).acessoStaging = "$u:$p"
            val r = Api.de(applicationContext).parear(codigo, Api.idAparelho(applicationContext))
            runOnUiThread {
                btn.isEnabled = true
                btn.text = "Conectar"
                when (r) {
                    is Api.Resultado.Ok -> {
                        val token = r.corpo.optString("token")
                        if (!token.startsWith("gmd_")) return@runOnUiThread avisar("Resposta inesperada do servidor.")
                        Store(this).apply { this.token = token; ultimoErro = null }
                        Tranca.abrir() // quem acabou de conectar já provou que é da conta
                        Sincronizacao.agendarPeriodica(this)
                        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP))
                        finish()
                    }
                    is Api.Resultado.Falha -> avisar(r.mensagem)
                    is Api.Resultado.SemRede -> avisar("Sem conexão com a internet. Tente de novo.")
                    is Api.Resultado.Revogado -> avisar("Código inválido.")
                }
            }
        }
    }
}

/**
 * Tela principal: o painel do Gestor Money (mesmo backend e login do OmniGestão Pro) em WebView
 * restrita ao servidor oficial. Áudio e fotos de comprovantes usam as permissões do Android.
 */
class MainActivity : TelaTrancada() {
    private lateinit var web: WebView
    private lateinit var raiz: LinearLayout
    @Volatile private var acessoStaging: String? = null
    private var tentativasAcesso = 0
    private var arquivos: ValueCallback<Array<Uri>>? = null
    private var pedidoMidia: PermissionRequest? = null
    private var carregando = true
    private var claro = true
    private var planilha: ByteArray? = null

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
            Tranca.saidaPropria()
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

    /** O dono escolhe onde guardar a planilha; o app não precisa de acesso aos arquivos do celular. */
    private val salvarPlanilha = registerForActivityResult(ActivityResultContracts.CreateDocument("text/csv")) { uri ->
        val dados = planilha
        planilha = null
        if (uri == null || dados == null) return@registerForActivityResult
        io.execute {
            val ok = try {
                contentResolver.openOutputStream(uri, "wt")!!.use { it.write(dados) }
                true
            } catch (_: Exception) {
                false
            }
            runOnUiThread { Toast.makeText(this, if (ok) "Planilha salva" else "Não consegui salvar a planilha. Tente de novo.", Toast.LENGTH_LONG).show() }
        }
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
        pintar(store.temaEscolhido ?: telaClara)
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
                abrirFora(u)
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
                    view.loadDataWithBaseURL(null, paginaSemConexao(), "text/html", "utf-8", null)
                }
            }

            override fun onPageCommitVisible(view: WebView, url: String?) = mostrarPagina()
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
                    Tranca.saidaPropria()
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
        web.setDownloadListener { url, _, _, _, _ ->
            if (url.startsWith("data:")) guardarPlanilha(url) else if (url.startsWith("https:")) abrirFora(Uri.parse(url))
        }
        raiz.addView(web)
        respeitarBarras(raiz)
        mostrarConteudo(raiz)
        // Rede lenta: a abertura não prende a tela para sempre.
        raiz.postDelayed(::mostrarPagina, 12_000L)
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
                if (capa.trancada) return finish()
                // Menu ou janela aberta na página: Voltar só fecha, como em qualquer app.
                web.evaluateJavascript(FECHAR_SOBREPOSTO) { fechou ->
                    if (fechou != "true") { if (web.canGoBack()) web.goBack() else finish() }
                }
            }
        })
    }

    private fun mostrarPagina() {
        if (!carregando || isDestroyed) return
        carregando = false
        if (Store(this).abrirEscondido) esconderValores()
        atualizarCapa()
        pedirAvisos()
    }

    private val permitirAvisos = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

    /** Sem esta permissão o Android 13+ não mostra o lembrete das contas. Perguntada uma vez, com o painel já aberto. */
    private fun pedirAvisos() {
        val store = Store(this)
        if (Build.VERSION.SDK_INT < 33 || store.pediuAvisos || Avisos.podeNotificar(this)) return
        store.pediuAvisos = true
        permitirAvisos.launch(android.Manifest.permission.POST_NOTIFICATIONS)
    }

    override fun abrindo() = carregando
    override fun aoDescobrir() = pintar(claro)
    override fun aoTrancar() { if (Store(this).abrirEscondido) esconderValores() }

    private fun esconderValores() = web.evaluateJavascript(ESCONDER_VALORES, null)

    private fun abrirFora(u: Uri) {
        try { startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (_: Exception) {}
    }

    /** A página entrega a planilha pronta em "data:text/csv;name=…;base64,…". */
    private fun guardarPlanilha(url: String) {
        val cabeca = url.substringBefore(',', "")
        val dados = try { Base64.decode(url.substringAfter(',', ""), Base64.DEFAULT) } catch (_: IllegalArgumentException) { null }
        if (!cabeca.startsWith("data:text/csv") || !cabeca.endsWith(";base64") || dados == null || dados.isEmpty()) return
        val nome = Uri.decode(cabeca.substringAfter(";name=", "").substringBefore(';')).filter { it.isLetterOrDigit() || it in "-_. " }.take(80)
        planilha = dados
        try {
            Tranca.saidaPropria()
            salvarPlanilha.launch(nome.ifBlank { "gestor-money.csv" })
        } catch (_: Exception) {
            planilha = null
            Toast.makeText(this, "Este celular não tem onde salvar arquivos.", Toast.LENGTH_LONG).show()
        }
    }

    /** Pedidos da própria página (o WebView só abre o servidor oficial). */
    private fun comandoDaPagina(u: Uri) {
        when (u.host) {
            "captura" -> startActivity(Intent(this, CaptureSettingsActivity::class.java))
            "seguranca" -> startActivity(Intent(this, SegurancaActivity::class.java))
            "recarregar" -> web.loadUrl(urlPainel(null))
            "tema" -> {
                val claro = u.lastPathSegment == "claro"
                Store(this).temaEscolhido = claro
                pintar(claro)
            }
        }
    }

    /** Fundo e barras na cor da página; com a capa na frente, as barras seguem a capa. */
    private fun pintar(claro: Boolean) {
        this.claro = claro
        val fundo = cor(if (claro) R.color.gm_fundo_claro else R.color.gm_fundo_escuro)
        raiz.setBackgroundColor(fundo)
        web.setBackgroundColor(fundo)
        if (!carregando && !Tranca.fechada(this)) barras(claro, fundo)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // Tocar no ícone só traz o app de volta; recarregar é para quem veio de um aviso ou comprovante.
        if (this::web.isInitialized && intent.hasExtra(EXTRA_SECAO)) web.loadUrl(urlPainel(intent))
    }

    override fun onResume() {
        super.onResume()
        if (!Store(this).conectado) {
            startActivity(Intent(this, PairingActivity::class.java))
            finish()
        }
    }

    private fun urlPainel(i: Intent?): String {
        val secao = i?.getStringExtra(EXTRA_SECAO)?.takeIf { it == "conexoes" || it == "dividas" }
        return BuildConfig.SERVER_URL + "/dashboard/gestor-money" + (secao?.let { "?secao=$it" } ?: "")
    }

    private fun paginaSemConexao(): String {
        val c = createConfigurationContext(Configuration(resources.configuration).apply {
            uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or (if (claro) Configuration.UI_MODE_NIGHT_NO else Configuration.UI_MODE_NIGHT_YES)
        })
        fun hex(id: Int) = "#%06X".format(c.cor(id) and 0xFFFFFF)
        return """
            <html><meta name="viewport" content="width=device-width">
            <body style="margin:0;min-height:100vh;box-sizing:border-box;padding:24px;display:flex;flex-direction:column;justify-content:center;background:${hex(R.color.gm_fundo)};color:${hex(R.color.gm_texto)};font:16px/1.5 sans-serif">
            <h1 style="font-size:26px;line-height:1.2;margin:0">Sem conexão</h1>
            <p style="color:${hex(R.color.gm_suave)};margin:12px 0 28px">O Gestor Money precisa de internet. O que o app já leu do banco fica guardado neste celular e vai sozinho quando a conexão voltar.</p>
            <a style="background:${hex(R.color.gm_primaria)};color:${hex(R.color.gm_sobre_primaria)};text-decoration:none;font-weight:500;text-align:center;padding:16px;border-radius:16px" href="gestormoney://recarregar">Tentar de novo</a>
            <a style="color:${hex(R.color.gm_texto)};text-decoration:none;font-weight:500;text-align:center;padding:16px;margin-top:8px" href="gestormoney://captura">Avisos do banco</a>
            </body></html>"""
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
        /** O mesmo olho do Início: a página ouve a mudança e esconde na hora. */
        private const val ESCONDER_VALORES = """
            try {
              localStorage.setItem('gm-ocultar-valores', '1');
              window.dispatchEvent(new StorageEvent('storage', { key: 'gm-ocultar-valores' }));
            } catch (e) {}"""
    }
}

/** Avisos do banco: liga e desliga a leitura, escolhe os bancos, mostra o que falta enviar e desconecta. */
class CaptureSettingsActivity : TelaTrancada() {
    private class App(val pacote: String, val nome: String, val icone: Drawable)

    private lateinit var interruptor: LinhaInterruptor
    private lateinit var falta: TextView
    private lateinit var listaBancos: LinearLayout
    private lateinit var listaOutros: LinearLayout
    private lateinit var verOutros: TextView
    private lateinit var situacao: TextView
    private lateinit var ultima: TextView

    private val pedirNotificacoes = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        interruptor = LinhaInterruptor(this, "Ler os avisos do banco", "Pix, compras e pagamentos vão para a lista de conferir", Store(this).capturaLigada, ::alternar)
        falta = texto("Marque pelo menos um banco.", 15f, true, R.color.gm_perigo).apply { layoutParams = medida(topo = dp(10)); visibility = View.GONE }
        listaBancos = cartao(texto("Procurando seus bancos…", 15f, cor = R.color.gm_suave).apply { setPadding(0, dp(14), 0, dp(14)) }).apply { layoutParams = medida(topo = dp(10)) }
        listaOutros = cartao().apply { layoutParams = medida(topo = dp(6)); visibility = View.GONE }
        verOutros = botao("Ver outros aplicativos", Estilo.TEXTO, topo = 4) {
            val abrir = listaOutros.visibility == View.GONE
            listaOutros.visibility = if (abrir) View.VISIBLE else View.GONE
            verOutros.text = if (abrir) "Esconder outros aplicativos" else "Ver outros aplicativos"
        }.apply { visibility = View.GONE }
        situacao = texto("", 16f, true)
        ultima = texto("", 14f, cor = R.color.gm_suave).apply { layoutParams = medida(topo = dp(3)) }
        val enviar = botao("Enviar agora", Estilo.CONTORNO, topo = 0) {
            situacao.text = "Enviando…"
            Sincronizacao.agendarAgora(this)
        }.apply { textSize = 15f; layoutParams = medida(ViewGroup.LayoutParams.WRAP_CONTENT, inicio = dp(12)) }
        val c = coluna(
            cabecalho("Avisos do banco", "Só neste celular"),
            cartao(interruptor),
            texto("De quais bancos?", 16f, true).apply { layoutParams = medida(topo = dp(22)) },
            falta, listaBancos, verOutros, listaOutros,
            cartao(linha(coluna(situacao, ultima).apply { layoutParams = medida(0, peso = 1f) }, enviar).apply { setPadding(0, dp(10), 0, dp(10)) })
                .apply { layoutParams = medida(topo = dp(12)) },
            nota(R.drawable.ic_escudo, "Só valor, tipo, hora, banco e nome saem do celular. Senhas e códigos são ignorados, e nada é lançado sem você confirmar."),
            botao("Desconectar este celular", Estilo.PERIGO, topo = 18) { confirmarSaida() },
        )
        mostrarConteudo(tela(c))
        carregarApps()
        // A situação muda sozinha quando o envio termina.
        WorkManager.getInstance(this).getWorkInfosForUniqueWorkLiveData("gm-sync").observe(this) { atualizarResumo() }
    }

    override fun onResume() {
        super.onResume()
        val store = Store(this)
        if (!store.conectado) {
            finish()
            return
        }
        // Se o usuário retirou o acesso nas configurações do Android, a leitura fica desligada.
        val acesso = NotificationCaptureService.acessoConcedido(this)
        if (store.capturaLigada && !acesso) {
            store.capturaLigada = false
            interruptor.mostrar(false)
        } else if (aguardandoAcesso && acesso) {
            interruptor.mostrar(true)
            alternar(true)
        }
        aguardandoAcesso = false
        informarServidor()
        atualizarResumo()
    }

    /** Foi às configurações do Android para ligar a leitura: ao voltar com o acesso dado, ela liga. */
    private var aguardandoAcesso = false

    private fun alternar(ligado: Boolean) {
        val store = Store(this)
        if (ligado && !NotificationCaptureService.acessoConcedido(this)) {
            AlertDialog.Builder(this)
                .setTitle("Permitir ler os avisos")
                .setMessage("O Android vai abrir uma lista. Ligue o Gestor Money e volte.\n\nO app lê só os avisos dos bancos que você marcar aqui.")
                .setPositiveButton("Abrir a lista") { _, _ ->
                    aguardandoAcesso = true
                    Tranca.saidaPropria()
                    NotificationCaptureService.abrirConfiguracaoDoSistema(this)
                }
                .setNegativeButton("Cancelar", null)
                .show()
            interruptor.mostrar(false)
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

    /** Nomes e ícones vêm do Android e demoram alguns instantes: fora da thread principal. */
    private fun carregarApps() = io.execute {
        val pm = packageManager
        val marcados = Store(this).appsMonitorados
        val apps = pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
            .distinctBy { it.activityInfo.packageName }
            .filter { it.activityInfo.packageName != packageName }
            .map { App(it.activityInfo.packageName, it.loadLabel(pm).toString(), it.loadIcon(pm)) }
            .sortedBy { it.nome.lowercase() }
        val (bancos, outros) = apps.partition { it.pacote in NotificationParser.INSTITUICOES || it.pacote in marcados }
        runOnUiThread {
            if (isDestroyed) return@runOnUiThread
            montar(listaBancos, bancos)
            if (bancos.isEmpty()) listaBancos.addView(texto("Não encontrei aplicativo de banco neste celular.", 15f, cor = R.color.gm_suave).apply { setPadding(0, dp(14), 0, dp(14)) })
            montar(listaOutros, outros)
            verOutros.visibility = if (outros.isEmpty()) View.GONE else View.VISIBLE
        }
    }

    private fun montar(lista: LinearLayout, apps: List<App>) {
        val store = Store(this)
        lista.removeAllViews()
        apps.forEachIndexed { i, app ->
            if (i > 0) lista.addView(divisoria())
            val marca = Marcacao(this).apply { marcada = app.pacote in store.appsMonitorados }
            lista.addView(linha(
                ImageView(this).apply {
                    setImageDrawable(app.icone)
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                    layoutParams = medida(dp(40), dp(40))
                },
                texto(app.nome, 16f, true).apply { layoutParams = medida(0, peso = 1f, inicio = dp(14)) },
                marca,
            ).apply {
                minimumHeight = dp(64)
                gravity = Gravity.CENTER_VERTICAL
                contentDescription = app.nome
                isClickable = true
                isFocusable = true
                accessibilityDelegate = object : View.AccessibilityDelegate() {
                    override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
                        super.onInitializeAccessibilityNodeInfo(host, info)
                        info.className = "android.widget.CheckBox"
                        info.isCheckable = true
                        info.isChecked = marca.marcada
                    }
                }
                setOnClickListener {
                    val atual = store.appsMonitorados.toMutableSet()
                    if (marca.marcada) atual -= app.pacote else atual += app.pacote
                    if (atual.size > 40) {
                        Toast.makeText(this@CaptureSettingsActivity, "Máximo de 40 aplicativos", Toast.LENGTH_SHORT).show()
                        return@setOnClickListener
                    }
                    marca.marcada = !marca.marcada
                    store.appsMonitorados = atual
                    informarServidor()
                    atualizarResumo()
                }
            })
        }
    }

    private fun atualizarResumo() {
        val s = Store(this)
        val n = s.fila.tamanho()
        falta.visibility = if (s.capturaLigada && s.appsMonitorados.isEmpty()) View.VISIBLE else View.GONE
        situacao.text = when (n) {
            0 -> "Tudo enviado"
            1 -> "1 aviso para enviar"
            else -> "$n avisos para enviar"
        }
        ultima.text = s.ultimoErro ?: if (s.ultimaSincronizacao > 0) "Última vez ${quandoFoi(s.ultimaSincronizacao)}" else "Nada enviado ainda"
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
            .setMessage("O app para de ler os avisos do banco e o que ainda não foi enviado é apagado. Seus lançamentos continuam na conta.")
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
