package tech.omnigestaopro.money

import java.security.MessageDigest
import java.text.Normalizer

/**
 * Interpreta, NO PRÓPRIO CELULAR, a notificação de um app de banco selecionado pelo usuário.
 *
 * Regras de privacidade:
 * - Qualquer notificação com código, senha, token, verificação ou similar é ignorada inteira.
 * - Só sai daqui o mínimo: instituição, tipo, valor, horário e uma descrição curta já limpa.
 * - Texto bruto nunca é guardado nem enviado.
 * - Notificação sem valor em reais ou sem verbo financeiro reconhecido é ignorada.
 */
object NotificationParser {

    enum class Tipo { PIX_RECEBIDO, PIX_ENVIADO, COMPRA_CARTAO, PAGAMENTO, TRANSFERENCIA_ENVIADA, TRANSFERENCIA_RECEBIDA, RECEBIMENTO }

    data class Movimentacao(
        val chave: String,
        val appPacote: String,
        val instituicao: String,
        val tipo: Tipo,
        val valorCentavos: Long,
        val postTimeMs: Long,
        val descricao: String?,
    )

    /** Bancos e carteiras mais comuns no Brasil (pacote → nome exibido). Outros apps usam o rótulo do sistema. */
    val INSTITUICOES: Map<String, String> = mapOf(
        "com.nu.production" to "Nubank",
        "com.itau" to "Itaú",
        "com.itau.empresas" to "Itaú Empresas",
        "br.com.itau.personnalite" to "Itaú Personnalité",
        "com.bradesco" to "Bradesco",
        "br.com.bradesco.next" to "next",
        "br.com.bb.android" to "Banco do Brasil",
        "br.com.gabba.Caixa" to "Caixa",
        "br.gov.caixa.tem" to "Caixa Tem",
        "com.santander.app" to "Santander",
        "br.com.intermedium" to "Inter",
        "com.c6bank.app" to "C6 Bank",
        "com.picpay" to "PicPay",
        "com.mercadopago.wallet" to "Mercado Pago",
        "br.com.uol.ps.myaccount" to "PagBank",
        "com.sicoob.cooperado" to "Sicoob",
        "br.com.sicredi.app" to "Sicredi",
        "com.btg.pactual.banking" to "BTG",
        "br.com.original.bank" to "Original",
        "com.neon" to "Neon",
        "br.com.stone" to "Stone",
        "com.infinitepay.app" to "InfinitePay",
        "br.com.cielo.app" to "Cielo",
        "com.samsung.android.spay" to "Samsung Wallet",
        "com.google.android.apps.walletnfcrel" to "Google Wallet",
    )

    private val SENSIVEL = Regex(
        "(codigo|senha|token|otp|verificacao|autenticacao|nao compartilhe|seguranca|\\bpin\\b|chave de acesso|login|acesso ao app|dispositivo novo|novo dispositivo)",
    )
    /** Operação que não aconteceu ou foi desfeita ("Compra NEGADA", "Pix não realizado", "estornada"): nunca é movimentação. */
    private val NAO_CONCLUIDA = Regex(
        "\\b(negad[oa]|recusad[oa]|cancelad[oa]|estorn(o|ad[oa])|falhou|nao (foi )?(aprovad|autorizad|realizad|efetuad|concluid|processad)[oa])\\b",
    )
    /** "Para mais informações, abra o app" não é nome de loja. */
    private val CONVITE = Regex("^(mais (informac|detalhe)|saber |ver |conferir |consultar |acessar )")
    private val VALOR = Regex("r\\$\\s*(-?)\\s*((?:\\d{1,3}(?:\\.\\d{3})+|\\d+)(?:,\\d{2})?)")

    fun semAcento(s: String): String =
        Normalizer.normalize(s, Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "")

    /** Centavos a partir de "1.234,56" / "150" / "150,5" (ignora o último formato: exige 2 casas). */
    fun centavos(numero: String): Long? {
        val partes = numero.replace(".", "").split(",")
        val reais = partes[0].toLongOrNull() ?: return null
        val cents = if (partes.size == 2) partes[1].toLongOrNull() ?: return null else 0L
        val total = reais * 100 + cents
        return if (total in 1..100_000_000_000L) total else null
    }

    fun tipoDe(t: String): Tipo? = when {
        Regex("pix (foi )?recebid|recebeu (um )?pix|pix de .* recebid|voce recebeu .*pix|pix entrou").containsMatchIn(t) -> Tipo.PIX_RECEBIDO
        Regex("pix (foi )?(enviad|realizad|feito|efetuad|transferid)|enviou (um )?pix|voce fez (um )?pix|pagamento (via|com) pix|pix (para|pra) ").containsMatchIn(t) -> Tipo.PIX_ENVIADO
        Regex("(ted|doc|transferencia) (foi )?recebid|recebeu (uma )?transferencia").containsMatchIn(t) -> Tipo.TRANSFERENCIA_RECEBIDA
        Regex("(ted|doc|transferencia) (foi )?(enviad|realizad|efetuad|feita)|voce transferiu").containsMatchIn(t) -> Tipo.TRANSFERENCIA_ENVIADA
        Regex("compra (aprovada|realizada|efetuada|no credito|no debito|de r\\$|com seu cartao|em )|cartao .*(compra|aprovad)|compra .*cartao").containsMatchIn(t) -> Tipo.COMPRA_CARTAO
        Regex("(pagamento|boleto|conta|fatura) (foi )?(realizad|efetuad|aprovad|pag[oa]\\b|confirmad|concluid)|voce pagou").containsMatchIn(t) -> Tipo.PAGAMENTO
        Regex("deposito (foi )?recebid|credito em conta|voce recebeu|recebimento de|dinheiro recebido|venda (aprovada|recebida)").containsMatchIn(t) -> Tipo.RECEBIMENTO
        else -> null
    }

    /** Mesma limpeza do servidor (lib/gestor-money/dispositivos/captura.ts › sanitizarDescricao). */
    fun limparDescricao(raw: String?): String? {
        if (raw == null) return null
        val norm = semAcento(raw).lowercase()
        if (SENSIVEL.containsMatchIn(norm)) return null
        if (Regex("cpf|cnpj|agencia|conta\\s*\\d|final\\s*\\d{4}|cartao final|chave").containsMatchIn(norm)) return null
        val s = raw
            .replace(Regex("[\\u0000-\\u001f\\u007f]"), " ")
            .replace(Regex("\\S+@\\S+"), " ")
            .replace(Regex("\\d[\\d./\\- ]{2,}\\d"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
            .take(80)
            .trim()
            .trimEnd('.', ',', ';', ':', '-')
            .trim()
        return if (s.length >= 2) s else null
    }

    /** Contraparte/estabelecimento: trecho depois de " em ", " para " ou " de " (o que vier depois do valor). */
    fun contraparte(original: String): String? {
        val m = Regex("(?i)\\b(?:em|para|pra|de|no|na)\\s+(?:\\d{2}\\.\\d{3}\\.\\d{3}\\s+)?([\\p{L}][\\p{L}0-9&'.* \\-]{1,60}?)(?=\\s*(?:[.,;!]|$|\\sfoi\\s|\\scom\\s|\\sno\\s|\\sna\\s|\\svia\\s|\\sno valor|\\sem\\s\\d|\\sàs\\s|\\sas\\s\\d|\\(|\\n))")
        val candidatos = m.findAll(original).map { it.groupValues[1].trim() }
            .filterNot { c ->
                val n = semAcento(c).lowercase()
                n.startsWith("r$") || n in setOf("sua conta", "seu cartao", "credito", "debito", "conta", "pix", "voce") ||
                    n.startsWith("sua ") || n.startsWith("seu ") || n.startsWith("credito") || n.startsWith("debito") ||
                    CONVITE.containsMatchIn(n)
            }
            .toList()
        return candidatos.firstNotNullOfOrNull { limparDescricao(it) }
    }

    fun chave(appPacote: String, postTimeMs: Long, tipo: Tipo, valorCentavos: Long): String {
        val bytes = MessageDigest.getInstance("SHA-256").digest("$appPacote|$postTimeMs|${tipo.name}|$valorCentavos".toByteArray())
        return bytes.joinToString("") { "%02x".format(it) }
    }

    fun interpretar(appPacote: String, rotuloApp: String?, titulo: String?, texto: String?, postTimeMs: Long): Movimentacao? {
        val bruto = listOfNotNull(titulo, texto).joinToString(". ").take(500)
        if (bruto.isBlank()) return null
        val norm = semAcento(bruto).lowercase()
        if (SENSIVEL.containsMatchIn(norm)) return null
        if (NAO_CONCLUIDA.containsMatchIn(norm)) return null
        val tipo = tipoDe(norm) ?: return null
        val valor = VALOR.find(norm) ?: return null
        if (valor.groupValues[1] == "-" && tipo in setOf(Tipo.PIX_RECEBIDO, Tipo.TRANSFERENCIA_RECEBIDA, Tipo.RECEBIMENTO)) return null
        val cents = centavos(valor.groupValues[2]) ?: return null
        val inst = INSTITUICOES[appPacote] ?: limparDescricao(rotuloApp)?.take(40) ?: "Banco"
        return Movimentacao(
            chave = chave(appPacote, postTimeMs, tipo, cents),
            appPacote = appPacote,
            instituicao = inst,
            tipo = tipo,
            valorCentavos = cents,
            postTimeMs = postTimeMs,
            descricao = texto?.let { contraparte(it) } ?: titulo?.let { contraparte(it) },
        )
    }
}
