package tech.omnigestaopro.money

import tech.omnigestaopro.money.NotificationParser.Tipo
import tech.omnigestaopro.money.NotificationParser.limparDescricao
import tech.omnigestaopro.money.NotificationParser.semAcento
import java.security.MessageDigest
import java.util.Calendar
import java.util.TimeZone
import kotlin.math.abs

/**
 * Interpreta, NO PRÓPRIO CELULAR, o texto lido de um comprovante que o usuário compartilhou.
 * O resultado é só um rascunho: a pessoa confere e corrige antes de enviar para revisão.
 * Imagem, PDF e texto lido nunca são guardados nem enviados.
 */
object ComprovanteParser {

    /** Trecho lido e sua posição na página. */
    data class Trecho(val texto: String, val esquerda: Int, val topo: Int, val base: Int)

    data class Rascunho(
        /** null quando o comprovante não deixa claro: o usuário escolhe. */
        val tipo: Tipo?,
        val valorCentavos: Long?,
        val outrosValores: Boolean,
        val quandoMs: Long?,
        val instituicao: String?,
        val nome: String?,
        /** Agendado, recusado, cancelado ou estornado: o usuário é avisado antes de enviar. */
        val naoConcluido: Boolean,
        /** O próprio comprovante diz que deu certo; sem isso, a situação não é afirmada. */
        val concluido: Boolean,
        /** Identificador oficial do Pix (E…), só para reconhecer o mesmo comprovante; não é enviado. */
        val idPix: String?,
    )

    private val FUSO: TimeZone = TimeZone.getTimeZone("America/Sao_Paulo")
    private val VALOR = Regex("\\br\\s?[\$s]\\s*((?:\\d{1,3}(?:\\.\\d{3})+|\\d+),\\d{2})(?!\\d)")
    private val LINHA_ACESSORIA = Regex("saldo|limite|tarifa|taxa|juros|multa|desconto|cashback|encargo|iof")
    private val NAO_CONCLUIDO = Regex(
        "agendad[oa]|agendamento|\\bnegad[oa]|recusad[oa]|cancelad[oa]|estornad[oa]|\\bdevolvid[oa]|em processamento|em analise|nao (foi )?(aprovad|autorizad|realizad|efetuad|concluid|processad)[oa]",
    )
    private val CONCLUIDO = Regex("\\b(concluid|realizad|efetuad|efetivad|aprovad)[oa]\\b|com sucesso")
    private val ASSUNTO = Regex("comprovante|\\bpix\\b|transferencia|transferid|pagamento|recibo|\\bcompra\\b|\\bted\\b|boleto|recebimento")
    private val MESES = listOf("jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez")

    private val DESTINO = Regex("^(para|destino|destinatario|recebedor|favorecido|beneficiario|quem recebeu|quem recebe|dados do recebedor|dados do destinatario|dados de quem recebeu|estabelecimento|loja)\\b[ :]*")
    private val ORIGEM = Regex("^(de|origem|pagador|remetente|quem pagou|quem enviou|quem transferiu|dados do pagador|dados de quem pagou|dados de quem enviou)\\b[ :]*")
    private val ROTULO_NOME = Regex("^(nome completo|nome fantasia|razao social|nome)\\b[ :]*")
    private val NAO_NOME = Regex(
        "\\b(cpf|cnpj|instituicao|banco|bank|agencia|conta|chave|tipo|pix|valor|data|hora|horario|comprovante|id|codigo|autenticacao|transacao|transferencia|pagamento|dados|quem|pagador|recebedor|origem|destino|descricao|mensagem|nome|s\\.?a\\.?|ltda ip|e-?mail|telefone|celular)\\b",
    )

    /** Marcas como aparecem impressas nos comprovantes (sem acento, minúsculas). */
    private val MARCAS: List<Pair<Regex, String>> = listOf(
        "pagbank|pagseguro" to "PagBank", "nubank|nu pagamentos" to "Nubank", "mercado pago" to "Mercado Pago", "picpay" to "PicPay",
        "itau" to "Itaú", "bradesco" to "Bradesco", "banco do brasil" to "Banco do Brasil", "caixa economica" to "Caixa",
        "santander" to "Santander", "banco inter" to "Inter", "c6 bank" to "C6 Bank", "sicoob" to "Sicoob", "sicredi" to "Sicredi",
        "btg pactual" to "BTG", "infinitepay" to "InfinitePay",
    ).map { Regex("\\b(${it.first})\\b") to it.second }

    /** Junta trechos da mesma altura numa linha só: "Valor" à esquerda e "R$ 1,00" à direita viram "Valor  R$ 1,00". */
    fun linhas(trechos: List<Trecho>): List<String> {
        val grupos = mutableListOf<MutableList<Trecho>>()
        for (t in trechos.filter { it.texto.isNotBlank() }.sortedBy { it.topo + it.base }) {
            val meio = (t.topo + t.base) / 2
            val g = grupos.lastOrNull()?.takeIf { l ->
                val p = l.first()
                abs((p.topo + p.base) / 2 - meio) <= minOf(p.base - p.topo, t.base - t.topo) / 2
            }
            if (g != null) g += t else grupos += mutableListOf(t)
        }
        return grupos.map { g -> g.sortedBy { it.esquerda }.joinToString("  ") { it.texto.trim() } }
    }

    /** null = não parece comprovante (nada é aproveitado). [appOrigem] é o app que compartilhou, quando o Android informa. */
    fun interpretar(linhas: List<String>, appOrigem: String? = null): Rascunho? {
        val limpas = linhas.map { it.trim() }.filter { it.isNotEmpty() }.take(150)
        val norm = limpas.map { semAcento(it).lowercase() }
        val tudo = norm.joinToString("\n")
        if (!ASSUNTO.containsMatchIn(tudo)) return null
        val (valor, outros) = valor(norm)
        if (valor == null && !tudo.contains("comprovante")) return null
        val idPix = Regex("E\\d{20}[A-Za-z0-9]{11}").find(limpas.joinToString("").replace(" ", ""))?.value
        val tipo = tipo(tudo)
        return Rascunho(
            tipo = tipo,
            valorCentavos = valor,
            outrosValores = outros,
            quandoMs = dataHora(tudo) ?: idPix?.let(::dataDoIdPix),
            instituicao = NotificationParser.INSTITUICOES[appOrigem] ?: MARCAS
                .mapNotNull { (re, nome) -> re.find(tudo)?.let { it.range.first to nome } }.minByOrNull { it.first }?.second,
            nome = nome(limpas, norm, if (tipo != null && entrada(tipo)) ORIGEM else DESTINO),
            naoConcluido = NAO_CONCLUIDO.containsMatchIn(tudo),
            concluido = !NAO_CONCLUIDO.containsMatchIn(tudo) && CONCLUIDO.containsMatchIn(tudo),
            idPix = idPix,
        )
    }

    fun entrada(t: Tipo) = t == Tipo.PIX_RECEBIDO || t == Tipo.TRANSFERENCIA_RECEBIDA || t == Tipo.RECEBIMENTO

    private fun tipo(t: String): Tipo? {
        val pix = Regex("\\bpix\\b").containsMatchIn(t)
        return when {
            Regex("(pix|ted|doc|transferencia) (foi )?recebid[oa]|voce recebeu|comprovante de recebimento").containsMatchIn(t) ->
                if (pix) Tipo.PIX_RECEBIDO else Tipo.TRANSFERENCIA_RECEBIDA
            Regex("codigo de barras|linha digitavel|(pagamento|comprovante) (de|do) (boleto|conta|fatura)|boleto pago").containsMatchIn(t) -> Tipo.PAGAMENTO
            pix -> Tipo.PIX_ENVIADO
            Regex("\\bcompra\\b").containsMatchIn(t) -> Tipo.COMPRA_CARTAO
            Regex("\\bted\\b|\\bdoc\\b|transferencia|voce transferiu").containsMatchIn(t) -> Tipo.TRANSFERENCIA_ENVIADA
            Regex("pagamento|voce pagou").containsMatchIn(t) -> Tipo.PAGAMENTO
            else -> null
        }
    }

    /** Prefere o valor ao lado (ou logo abaixo) de "valor"; ignora saldo, tarifa, juros etc. O segundo item avisa que havia outros. */
    private fun valor(norm: List<String>): Pair<Long?, Boolean> {
        data class Achado(val cents: Long, val peso: Int)
        val achados = norm.flatMapIndexed { i, l ->
            val anterior = norm.getOrNull(i - 1).orEmpty()
            val rotulada = l.contains("valor") || (anterior.contains("valor") && !VALOR.containsMatchIn(anterior))
            val acessoria = LINHA_ACESSORIA.containsMatchIn(l) || (LINHA_ACESSORIA.containsMatchIn(anterior) && !VALOR.containsMatchIn(anterior))
            if (acessoria) emptyList()
            else VALOR.findAll(l).mapNotNull { m -> NotificationParser.centavos(m.groupValues[1])?.let { Achado(it, if (rotulada) 1 else 0) } }.toList()
        }
        val melhor = achados.maxByOrNull { it.peso } ?: return null to false
        return melhor.cents to achados.any { it.cents != melhor.cents }
    }

    private fun montar(ano: Int, mes: Int, dia: Int, hora: Int, minuto: Int, fuso: TimeZone = FUSO): Long? = try {
        Calendar.getInstance(fuso).apply {
            isLenient = false
            clear()
            set(ano, mes - 1, dia, hora, minuto, 0)
        }.timeInMillis
    } catch (_: IllegalArgumentException) {
        null
    }

    /** Prefere a data ao lado (ou logo abaixo) de "data", "pago em", "realizado em"; ignora vencimento e emissão. A hora vale se vier perto dela. Sem hora: meio-dia, para não trocar o dia. */
    private fun dataHora(t: String): Long? {
        val numerica = Regex("\\b(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{4}|\\d{2})\\b")
        val extenso = Regex("\\b(\\d{1,2})\\s*(?:de\\s+|/|-)?\\s*(${MESES.joinToString("|")})[a-z]*\\.?\\s*(?:de\\s+|/|-|,)?\\s*(\\d{4})\\b")
        val m = (numerica.findAll(t) + extenso.findAll(t)).toList().map { achado ->
            // Linha da data e a anterior, só até a data: é onde fica o rótulo dela.
            val contexto = t.substring(0, achado.range.first).lines().takeLast(2).joinToString(" ")
            val peso = when {
                Regex("vencimento|vence|emissao|emitid").containsMatchIn(contexto) -> -1
                Regex("\\bdata\\b|\\b(pag[oa]|realizad[oa]|efetuad[oa]|enviad[oa]|recebid[oa]|concluid[oa]|feit[oa]|transferid[oa]) em\\b").containsMatchIn(contexto) -> 1
                else -> 0
            }
            achado to peso
        }.filter { it.second >= 0 }.sortedWith(compareBy({ -it.second }, { it.first.range.first })).firstOrNull()?.first ?: return null
        val (d, me, a) = m.destructured
        val mes = me.toIntOrNull() ?: (MESES.indexOf(me) + 1)
        val ano = a.toInt().let { if (it < 100) 2000 + it else it }
        val perto = t.substring(m.range.last + 1, minOf(t.length, m.range.last + 41))
        val h = Regex("\\b([01]?\\d|2[0-3])\\s?[:h]\\s?([0-5]\\d)(?!\\d)").find(perto)
        return montar(ano, mes, d.toInt(), h?.groupValues?.get(1)?.toInt() ?: 12, h?.groupValues?.get(2)?.toInt() ?: 0)
    }

    /** O identificador do Pix traz a data e a hora em UTC: E + 8 dígitos do banco + AAAAMMDDHHMM. */
    private fun dataDoIdPix(id: String): Long? = montar(
        id.substring(9, 13).toInt(), id.substring(13, 15).toInt(), id.substring(15, 17).toInt(),
        id.substring(17, 19).toInt(), id.substring(19, 21).toInt(), TimeZone.getTimeZone("UTC"),
    )

    private fun nome(linhas: List<String>, norm: List<String>, secao: Regex): String? {
        for (i in norm.indices) {
            val m = secao.find(norm[i]) ?: continue
            nomeValido(linhas[i].drop(m.value.length))?.let { return it }
            for (j in i + 1..minOf(i + 3, norm.lastIndex)) {
                val r = ROTULO_NOME.find(norm[j])
                nomeValido(if (r != null) linhas[j].drop(r.value.length) else linhas[j])?.let { return it }
            }
        }
        return null
    }

    private fun nomeValido(bruto: String): String? {
        val s = bruto.trim().replace(Regex("^\\d{2}\\.\\d{3}\\.\\d{3}\\s+"), "").split("  ").first().trim()
        val n = semAcento(s).lowercase()
        if (s.length !in 3..60 || NAO_NOME.containsMatchIn(n) || n.contains("r$")) return null
        if (Regex("\\d{3}|[*•@]").containsMatchIn(s) || s.count { it.isLetter() } < 3) return null
        return limparDescricao(s)
    }

    /** O mesmo comprovante com os mesmos dados gera a mesma chave; o servidor ignora a repetição. */
    fun chave(identidade: String, tipo: Tipo, valorCentavos: Long): String =
        hex("comprovante|$identidade|${tipo.name}|$valorCentavos".toByteArray())

    fun hex(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    /** "1.234,56", "1234,5" ou "150" digitado pelo usuário. */
    fun valorDigitado(s: String): Long? {
        val m = Regex("^((?:\\d{1,3}(?:\\.\\d{3})+)|\\d{1,9})(?:,(\\d{1,2}))?$").find(s.replace("R$", "").trim()) ?: return null
        val cents = m.groupValues[2].padEnd(2, '0')
        return NotificationParser.centavos("${m.groupValues[1]},$cents")
    }
}
