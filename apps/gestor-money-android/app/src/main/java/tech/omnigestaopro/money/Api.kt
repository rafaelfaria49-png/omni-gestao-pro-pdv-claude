package tech.omnigestaopro.money

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.provider.Settings
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** Cliente HTTP mínimo das rotas do aparelho (rotas /api/gestor-money/dispositivo/...). Só HTTPS em release. */
class Api(private val servidor: String = BuildConfig.SERVER_URL, private val acessoAmbiente: String? = null) {

    sealed class Resultado {
        data class Ok(val corpo: JSONObject) : Resultado()
        /** 401: token inexistente ou revogado no servidor. O app deve se desconectar. */
        object Revogado : Resultado()
        data class Falha(val status: Int, val mensagem: String) : Resultado()
        /** Sem rede / timeout: tentar de novo depois (a fila guarda tudo). */
        object SemRede : Resultado()
    }

    private fun chamar(metodo: String, caminho: String, token: String?, corpo: JSONObject? = null): Resultado {
        val con = try {
            URL(servidor.trimEnd('/') + caminho).openConnection() as HttpURLConnection
        } catch (_: IOException) {
            return Resultado.SemRede
        }
        return try {
            con.requestMethod = metodo
            con.connectTimeout = 15_000
            con.readTimeout = 20_000
            con.instanceFollowRedirects = false
            con.setRequestProperty("Accept", "application/json")
            con.setRequestProperty("User-Agent", "GestorMoneyAndroid/${BuildConfig.VERSION_NAME}")
            // Token em cabeçalho próprio: o Authorization fica para o basic auth do staging.
            token?.let { con.setRequestProperty("X-Gm-Dispositivo", it) }
            acessoAmbiente?.let {
                con.setRequestProperty("Authorization", "Basic " + android.util.Base64.encodeToString(it.toByteArray(), android.util.Base64.NO_WRAP))
            }
            if (corpo != null) {
                con.doOutput = true
                con.setRequestProperty("Content-Type", "application/json")
                con.outputStream.use { it.write(corpo.toString().toByteArray()) }
            }
            val status = con.responseCode
            val txt = (if (status in 200..299) con.inputStream else con.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            val json = try { JSONObject(txt) } catch (_: Exception) { JSONObject() }
            when {
                status in 200..299 -> Resultado.Ok(json)
                // Só o servidor do Gestor Money revoga; 401 de proxy (ex.: senha do staging errada) não apaga nada.
                status == 401 && token != null && json.optString("code") == "dispositivo_revogado" -> Resultado.Revogado
                status == 401 && json.optString("code").isEmpty() -> Resultado.Falha(401, "Acesso ao servidor recusado. Confira o usuário e a senha de acesso.")
                else -> Resultado.Falha(status, json.optString("error", "Erro $status"))
            }
        } catch (_: IOException) {
            Resultado.SemRede
        } finally {
            con.disconnect()
        }
    }

    fun parear(codigo: String, idAparelho: String?): Resultado = chamar("POST", "/api/gestor-money/dispositivo/parear", null, JSONObject().apply {
        put("codigo", codigo)
        if (idAparelho != null) put("idAparelho", idAparelho)
        put("nome", nomeAparelho())
        put("plataforma", "ANDROID")
        put("modelo", Build.MODEL)
        put("appVersao", BuildConfig.VERSION_NAME)
    })

    fun sessao(token: String) = chamar("GET", "/api/gestor-money/dispositivo/sessao", token)

    fun lembretes(token: String) = chamar("GET", "/api/gestor-money/dispositivo/lembretes", token)

    fun sair(token: String) = chamar("DELETE", "/api/gestor-money/dispositivo/sessao", token)

    fun permissoes(token: String, ligada: Boolean, apps: Set<String>) =
        chamar("PUT", "/api/gestor-money/dispositivo/permissoes", token, JSONObject().apply {
            put("notificacoes", ligada)
            put("apps", JSONArray(apps.sorted().take(40)))
        })

    fun enviarCapturas(token: String, itens: List<JSONObject>) =
        chamar("POST", "/api/gestor-money/dispositivo/capturas", token, JSONObject().put("itens", JSONArray(itens)))

    companion object {
        /** Cliente do servidor deste APK; no staging inclui o acesso do ambiente. Decifra no Keystore: fora da thread principal. */
        fun de(ctx: Context): Api = Api(acessoAmbiente = Store(ctx).acessoStaging)

        /**
         * Identificador da instalação para o servidor substituir o registro antigo quando o app é reinstalado.
         * ANDROID_ID (Android 8+) é próprio deste app assinado neste celular e sobrevive à reinstalação;
         * só o hash sai do aparelho. Sem valor = pareia normalmente, sem substituição.
         */
        @SuppressLint("HardwareIds")
        fun idAparelho(ctx: Context): String? {
            val bruto = try {
                Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ANDROID_ID)
            } catch (_: Exception) {
                null
            }
            return idAparelhoDe(bruto)
        }

        fun idAparelhoDe(bruto: String?): String? {
            if (bruto.isNullOrBlank()) return null
            val d = java.security.MessageDigest.getInstance("SHA-256").digest("gm-aparelho:v1:$bruto".toByteArray())
            return d.joinToString("") { "%02x".format(it) }
        }

        fun nomeAparelho(): String {
            val fab = Build.MANUFACTURER.replaceFirstChar { it.uppercase() }
            return if (Build.MODEL.startsWith(Build.MANUFACTURER, ignoreCase = true)) Build.MODEL else "$fab ${Build.MODEL}"
        }

        private fun iso(ms: Long): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US)
            .apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(ms))

        /** Formato exato aceito por `capturaEntradaSchema` no servidor (campos extras são recusados lá). */
        fun paraJson(m: NotificationParser.Movimentacao): JSONObject = JSONObject().apply {
            put("chave", m.chave)
            put("appPacote", m.appPacote)
            put("instituicao", m.instituicao)
            put("tipo", m.tipo.name)
            put("valorCentavos", m.valorCentavos)
            put("ocorridoEm", iso(m.postTimeMs))
            m.descricao?.let { put("descricao", it) }
        }

        /** Só aceita servidor HTTPS da lista fixa do build (proteção contra QR Code adulterado). */
        fun servidorPermitido(url: String?): Boolean {
            if (url == null) return false
            return try {
                val u = URL(url)
                val hosts = BuildConfig.ALLOWED_HOSTS.split(",").map { it.trim() }
                u.host in hosts && (u.protocol == "https" || (BuildConfig.DEBUG && u.host == "10.0.2.2"))
            } catch (_: Exception) {
                false
            }
        }
    }
}
