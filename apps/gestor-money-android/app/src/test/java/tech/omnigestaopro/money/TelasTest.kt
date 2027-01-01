package tech.omnigestaopro.money

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import tech.omnigestaopro.money.NotificationParser.Tipo
import java.util.Calendar

class TelasTest {
    @Test
    fun trancaRespeitaOTempoEscolhido() {
        assertTrue(Tranca.deveTrancar(foraMs = 0, limiteMs = 0)) // "Na hora"
        assertFalse(Tranca.deveTrancar(foraMs = 59_999, limiteMs = 60_000))
        assertTrue(Tranca.deveTrancar(foraMs = 60_000, limiteMs = 60_000))
        assertFalse(Tranca.deveTrancar(foraMs = 60_000, limiteMs = 300_000))
    }

    @Test
    fun lembreteDasContasSaiDeManha() {
        fun em(d: Int, h: Int, min: Int) = Calendar.getInstance().apply { clear(); set(2027, Calendar.JANUARY, d, h, min) }
        val hora = 3_600_000L
        assertEquals(2 * hora, Lembretes.esperaMs(em(2, 7, 0)))
        assertEquals(24 * hora, Lembretes.esperaMs(em(2, 9, 0))) // em ponto: só amanhã
        assertEquals(10 * hora + hora / 2, Lembretes.esperaMs(em(2, 22, 30)))
        assertTrue(Lembretes.horaBoa(9))
        assertFalse(Lembretes.horaBoa(3))
        assertFalse(Lembretes.horaBoa(22))
    }

    @Test
    fun dataPorExtenso() {
        fun ms(a: Int, m: Int, d: Int, h: Int, min: Int) = Calendar.getInstance().apply { clear(); set(a, m, d, h, min) }.timeInMillis
        val agora = ms(2026, Calendar.JANUARY, 2, 9, 0)
        assertEquals("hoje, 08:05", quandoFoi(ms(2026, Calendar.JANUARY, 2, 8, 5), agora))
        assertEquals("ontem, 23:59", quandoFoi(ms(2026, Calendar.JANUARY, 1, 23, 59), agora))
        assertEquals("31 dez 2025, 17:02", quandoFoi(ms(2025, Calendar.DECEMBER, 31, 17, 2), agora))
        assertEquals("3 mar, 07:00", quandoFoi(ms(2026, Calendar.MARCH, 3, 7, 0), ms(2026, Calendar.MARCH, 9, 7, 0)))
    }

    @Test
    fun valorNoFormatoBrasileiro() {
        assertEquals("0,05", reais(5))
        assertEquals("1.234,56", reais(123_456))
    }

    @Test
    fun fraseDoComprovante() {
        fun f(t: Tipo, n: String?) = ShareReceiptActivity.frase(t, n)
        assertEquals("Pix enviado para Posto Modelo", f(Tipo.PIX_ENVIADO, "Posto Modelo"))
        assertEquals("Pix recebido de Ana Teste", f(Tipo.PIX_RECEBIDO, "Ana Teste"))
        assertEquals("Compra no cartão em Mercado", f(Tipo.COMPRA_CARTAO, "Mercado"))
        assertEquals("Pagamento", f(Tipo.PAGAMENTO, "  "))
    }

    @Test
    fun soAfirmaConcluidoQuandoOComprovanteDiz() {
        fun r(vararg l: String) = ComprovanteParser.interpretar(listOf("Comprovante de Pix enviado", "R$ 10,00", *l), null)!!
        assertTrue(r("Situação: concluída").concluido)
        assertTrue(r("Pix enviado com sucesso").concluido)
        assertFalse(r().concluido)
        assertFalse(r("Pagamento agendado", "Será efetuado em 30/12").concluido)
        assertFalse(r("Pix não realizado").concluido)
    }
}
