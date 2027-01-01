package tech.omnigestaopro.money

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Estado local do app. O token do aparelho é cifrado com AES-256-GCM por uma chave do Android
 * Keystore que nunca sai do hardware; backup em nuvem está desligado no manifesto.
 */
class Store(context: Context) {
    private val ctx = context.applicationContext
    private val prefs = ctx.getSharedPreferences("gm_estado", Context.MODE_PRIVATE)

    // ── Token ──────────────────────────────────────────────────────────────
    private fun chave(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    private fun ler(nome: String): String? {
        val enc = prefs.getString(nome, null) ?: return null
        return try {
            val raw = Base64.decode(enc, Base64.NO_WRAP)
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.DECRYPT_MODE, chave(), GCMParameterSpec(128, raw, 0, 12))
            String(c.doFinal(raw, 12, raw.size - 12))
        } catch (_: Exception) {
            null
        }
    }

    private fun gravar(nome: String, value: String?) {
        if (value == null) {
            prefs.edit().remove(nome).apply()
            return
        }
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, chave())
        val out = c.iv + c.doFinal(value.toByteArray())
        prefs.edit().putString(nome, Base64.encodeToString(out, Base64.NO_WRAP)).apply()
    }

    /** Decifra no Keystore: chamar fora da thread principal. */
    var token: String?
        get() = ler("token")
        set(value) = gravar("token", value)

    /**
     * Só no APK de staging: "usuário:senha" do basic auth do ambiente, digitado pelo usuário e cifrado
     * como o token. Fica no aparelho mesmo após desconectar (é acesso ao ambiente, não ao Gestor Money).
     */
    var acessoStaging: String?
        get() = if (BuildConfig.STAGING_BASIC) ler("acesso_staging") else null
        set(value) = gravar("acesso_staging", value)

    val temAcessoStaging: Boolean get() = prefs.contains("acesso_staging")

    /** Barato (sem Keystore): seguro para a thread principal. O token só é decifrado na hora de usar. */
    val conectado: Boolean get() = prefs.contains("token")

    // ── Preferências de captura (consentimento explícito) ──────────────────
    var capturaLigada: Boolean
        get() = prefs.getBoolean("captura", false)
        set(v) = prefs.edit().putBoolean("captura", v).apply()

    var appsMonitorados: Set<String>
        get() = prefs.getStringSet("apps", emptySet())!!.toSet()
        set(v) = prefs.edit().putStringSet("apps", v.toSet()).apply()

    var ultimaSincronizacao: Long
        get() = prefs.getLong("ultima_sync", 0L)
        set(v) = prefs.edit().putLong("ultima_sync", v).apply()

    var ultimoErro: String?
        get() = prefs.getString("ultimo_erro", null)
        set(v) = prefs.edit().putString("ultimo_erro", v).apply()

    /** O Android mostra a permissão de avisos uma vez só: o app também não insiste. */
    var pediuAvisos: Boolean
        get() = prefs.getBoolean("pediu_avisos", false)
        set(v) = prefs.edit().putBoolean("pediu_avisos", v).apply()

    /** Tema escolhido na página (true = claro): o app já abre com a cor certa. Nulo antes da primeira abertura. */
    var temaEscolhido: Boolean?
        get() = if (prefs.contains("tema_claro")) prefs.getBoolean("tema_claro", false) else null
        set(v) = prefs.edit().putBoolean("tema_claro", v == true).apply()

    // ── Segurança deste celular ────────────────────────────────────────────
    /** Ligada por padrão; só tem efeito se o celular tiver bloqueio de tela. */
    var pedirDigital: Boolean
        get() = prefs.getBoolean("pedir_digital", true)
        set(v) = prefs.edit().putBoolean("pedir_digital", v).apply()

    var trancarDepoisMs: Long
        get() = prefs.getLong("trancar_depois", 60_000L)
        set(v) = prefs.edit().putLong("trancar_depois", v).apply()

    var abrirEscondido: Boolean
        get() = prefs.getBoolean("abrir_escondido", false)
        set(v) = prefs.edit().putBoolean("abrir_escondido", v).apply()

    var esconderNosRecentes: Boolean
        get() = prefs.getBoolean("esconder_recentes", true)
        set(v) = prefs.edit().putBoolean("esconder_recentes", v).apply()

    /** Desconexão (pelo usuário ou porque o servidor revogou): apaga token, fila e desliga a captura. */
    fun desconectar(motivo: String?) {
        token = null
        capturaLigada = false
        fila.limpar()
        ultimoErro = motivo
    }

    val fila = Fila(File(ctx.filesDir, "fila_capturas.json"))

    companion object {
        private const val ALIAS = "gestor_money_token_v1"
    }
}

/**
 * Fila local de movimentações ainda não confirmadas pelo servidor (sobrevive a falta de rede e
 * reinício). Guarda só os campos mínimos já interpretados — nunca o texto da notificação.
 */
class Fila(private val arquivo: File) {
    private val lock = Any()

    private fun ler(): JSONArray = try {
        if (arquivo.exists()) JSONArray(arquivo.readText()) else JSONArray()
    } catch (_: Exception) {
        JSONArray()
    }

    private fun gravar(a: JSONArray) {
        val tmp = File(arquivo.parentFile, arquivo.name + ".tmp")
        tmp.writeText(a.toString())
        tmp.renameTo(arquivo)
    }

    fun adicionar(m: NotificationParser.Movimentacao): Boolean = synchronized(lock) {
        val a = ler()
        for (i in 0 until a.length()) if (a.getJSONObject(i).getString("chave") == m.chave) return false
        if (a.length() >= MAX) a.remove(0)
        a.put(Api.paraJson(m))
        gravar(a)
        true
    }

    fun lote(max: Int = 50): List<JSONObject> = synchronized(lock) {
        val a = ler()
        (0 until minOf(max, a.length())).map { a.getJSONObject(it) }
    }

    fun remover(chaves: Set<String>) = synchronized(lock) {
        val a = ler()
        val nova = JSONArray()
        for (i in 0 until a.length()) {
            val o = a.getJSONObject(i)
            if (o.getString("chave") !in chaves) nova.put(o)
        }
        gravar(nova)
    }

    fun tamanho(): Int = synchronized(lock) { ler().length() }

    fun limpar() = synchronized(lock) { arquivo.delete() }

    companion object {
        const val MAX = 500
    }
}
