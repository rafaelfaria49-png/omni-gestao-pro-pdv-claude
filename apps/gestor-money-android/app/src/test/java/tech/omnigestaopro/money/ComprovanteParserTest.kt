package tech.omnigestaopro.money

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import tech.omnigestaopro.money.ComprovanteParser.Trecho
import tech.omnigestaopro.money.NotificationParser.Tipo
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

/** Comprovantes fictícios em formatos comuns (nenhum dado real). */
class ComprovanteParserTest {
    private fun r(texto: String, app: String? = null) = ComprovanteParser.interpretar(texto.trimIndent().lines(), app)
    private fun br(ms: Long?) = SimpleDateFormat("dd/MM/yyyy HH:mm", Locale.US)
        .apply { timeZone = TimeZone.getTimeZone("America/Sao_Paulo") }.format(ms!!)

    @Test fun pixEnviadoEmBlocos() {
        val c = r("""
            PagBank
            Comprovante de Pix
            Valor
            R$ 1,00
            23/12/2026 às 14:25
            Para
            Maria Souza Lima
            CPF ***.456.789-**
            Instituição  Nu Pagamentos S.A.
            De
            José Exemplo
            ID da transação
            E08561701202612231725abcDEF12345
        """)!!
        assertEquals(Tipo.PIX_ENVIADO, c.tipo)
        assertEquals(100L, c.valorCentavos)
        assertFalse(c.outrosValores)
        assertEquals("23/12/2026 14:25", br(c.quandoMs))
        assertEquals("PagBank", c.instituicao)
        assertEquals("Maria Souza Lima", c.nome)
        assertEquals("E08561701202612231725abcDEF12345", c.idPix)
        assertFalse(c.naoConcluido)
    }

    @Test fun pixEnviadoEmColunasComNomeRotulado() {
        val c = r("""
            Pix enviado
            R$ 1.234,56
            Data e hora  23 dez 2026 - 09h05
            Quem recebeu
            Nome  Padaria Pão Quente
            CNPJ  12.345.678/0001-99
            Quem pagou
            Nome  José Exemplo
        """, "com.nu.production")!!
        assertEquals(Tipo.PIX_ENVIADO, c.tipo)
        assertEquals(123456L, c.valorCentavos)
        assertEquals("23/12/2026 09:05", br(c.quandoMs))
        assertEquals("Nubank", c.instituicao)
        assertEquals("Padaria Pão Quente", c.nome)
    }

    @Test fun pixRecebidoUsaQuemPagou() {
        val c = r("""
            Você recebeu um Pix
            R$ 50,00
            De: 12.345.678 Maria Souza
            Para: José Exemplo
            1 de março de 2026, 08:07
        """)!!
        assertEquals(Tipo.PIX_RECEBIDO, c.tipo)
        assertEquals("Maria Souza", c.nome)
        assertEquals("01/03/2026 08:07", br(c.quandoMs))
    }

    @Test fun boletoIgnoraJurosESaldo() {
        val c = r("""
            Comprovante de pagamento
            Boleto pago
            Juros  R$ 2,00
            Valor pago  R$ 202,00
            Saldo após  R$ 9.000,00
            Beneficiário  Energia Exemplo
            22/12/2026
        """)!!
        assertEquals(Tipo.PAGAMENTO, c.tipo)
        assertEquals(20200L, c.valorCentavos)
        assertFalse(c.outrosValores)
        assertEquals("Energia Exemplo", c.nome)
        assertEquals("22/12/2026 12:00", br(c.quandoMs))
    }

    @Test fun avisaQuandoNaoConcluidoOuComVariosValores() {
        assertTrue(r("Pix agendado\nValor R$ 10,00\n24/12/2026")!!.naoConcluido)
        assertTrue(r("Pix não realizado\nValor R$ 10,00")!!.naoConcluido)
        assertTrue(r("Comprovante de compra\nR$ 10,00\nR$ 12,00")!!.outrosValores)
    }

    @Test fun dataVemDoIdPixQuandoNaoHaOutra() {
        assertEquals("23/12/2026 14:25", br(r("Comprovante Pix\nR$ 5,00\nE08561701202612231725abcDEF12345")!!.quandoMs))
        assertNull(r("Comprovante Pix\nR$ 5,00")!!.quandoMs)
        assertNull(r("Comprovante Pix\nR$ 5,00\n45/13/2026")!!.quandoMs)
    }

    @Test fun dataRotuladaVenceDataDeImpressaoEVencimento() {
        val c = r("""
            23/12/2026, 14:41
            Comprovante de pagamento
            Vencimento  20/12/2026
            Valor pago  R$ 10,00
            Pago em  22 de dezembro de 2026, 18h30
        """)!!
        assertEquals("22/12/2026 18:30", br(c.quandoMs))
        assertNull(r("Comprovante de pagamento\nR$ 10,00\nVencimento 20/12/2026")!!.quandoMs)
    }

    @Test fun oQueNaoEhComprovanteEhIgnorado() {
        assertNull(r("Foto da praia\nFérias 2026"))
        assertNull(r("Promoção! Pagamento facilitado"))
        assertNull(r(""))
    }

    @Test fun nomeNuncaLevaDocumentoOuConta() {
        assertNull(r("Comprovante Pix\nR$ 5,00\nPara\nCPF 123.456.789-00\nChave 14999990000\nBanco Exemplo")!!.nome)
    }

    @Test fun leituraEmTrechosJuntaRotuloEValor() {
        val l = ComprovanteParser.linhas(listOf(
            Trecho("R$ 7,00", 600, 102, 140), Trecho("Comprovante Pix", 10, 10, 50), Trecho("Valor", 10, 100, 138), Trecho("Para", 10, 200, 238),
        ))
        assertEquals(listOf("Comprovante Pix", "Valor  R$ 7,00", "Para"), l)
    }

    @Test fun chaveEstavelPorComprovante() {
        val a = ComprovanteParser.chave("x", Tipo.PIX_ENVIADO, 100)
        assertEquals(64, a.length)
        assertEquals(a, ComprovanteParser.chave("x", Tipo.PIX_ENVIADO, 100))
        assertNotEquals(a, ComprovanteParser.chave("y", Tipo.PIX_ENVIADO, 100))
        assertNotEquals(a, ComprovanteParser.chave("x", Tipo.PIX_ENVIADO, 101))
    }

    @Test fun valorDigitado() {
        assertEquals(123456L, ComprovanteParser.valorDigitado("1.234,56"))
        assertEquals(150L, ComprovanteParser.valorDigitado("1,5"))
        assertEquals(15000L, ComprovanteParser.valorDigitado("R$ 150"))
        assertNull(ComprovanteParser.valorDigitado("0"))
        assertNull(ComprovanteParser.valorDigitado("1.50"))
        assertNull(ComprovanteParser.valorDigitado("abc"))
    }
}
