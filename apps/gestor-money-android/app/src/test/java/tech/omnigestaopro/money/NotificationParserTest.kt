package tech.omnigestaopro.money

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import tech.omnigestaopro.money.NotificationParser.Tipo

/** Textos sintéticos no formato típico das notificações dos bancos brasileiros (nenhum dado real). */
class NotificationParserTest {
    private val t = 1734700000000L

    private fun p(texto: String, titulo: String? = null, pacote: String = "com.nu.production") =
        NotificationParser.interpretar(pacote, "App Banco", titulo, texto, t)

    @Test fun pacoteDesconhecidoUsaRotuloETextoSemAcento() {
        val m = NotificationParser.interpretar("com.android.shell", "Shell", "Pix recebido",
            "Voce recebeu um Pix de R\$ 350,00 de Maria Souza. Conta 12345678.", t)!!
        assertEquals(Tipo.PIX_RECEBIDO, m.tipo)
        assertEquals(35000L, m.valorCentavos)
        assertEquals("Shell", m.instituicao)
        assertEquals("Maria Souza", m.descricao)
    }

    @Test fun compraComTituloRepetido() {
        val m = NotificationParser.interpretar("com.android.shell", "Shell", "Compra aprovada",
            "Compra aprovada de R\$ 89,90 em MERCADO BOM PRECO no cartao final 4321.", t)!!
        assertEquals(Tipo.COMPRA_CARTAO, m.tipo)
        assertEquals(8990L, m.valorCentavos)
    }

    /** Android 15+ entrega a listeners de terceiros o conteúdo "parecido com OTP" já ocultado. */
    @Test fun conteudoOcultadoPeloSistemaEhDescartado() {
        assertNull(NotificationParser.interpretar("com.nu.production", "Nubank", "Nubank", "Sensitive notification content hidden", t))
    }

    @Test fun idAparelhoEhHashHexEstavelESemValorBruto() {
        val a = Api.idAparelhoDe("9774d56d682e549c")!!
        assertEquals(64, a.length)
        assertEquals(a, Api.idAparelhoDe("9774d56d682e549c"))
        assertEquals(false, a.contains("9774d56d682e549c"))
        assertNull(Api.idAparelhoDe(""))
        assertNull(Api.idAparelhoDe(null))
    }

    @Test fun pixRecebido() {
        val m = p("Você recebeu um Pix de R$ 350,00 de Maria Souza.", "Pix recebido")!!
        assertEquals(Tipo.PIX_RECEBIDO, m.tipo)
        assertEquals(35000L, m.valorCentavos)
        assertEquals("Nubank", m.instituicao)
        assertEquals("Maria Souza", m.descricao)
    }

    @Test fun pixEnviado() {
        val m = p("Pix enviado: R$ 1.234,56 para Padaria Pão Quente.")!!
        assertEquals(Tipo.PIX_ENVIADO, m.tipo)
        assertEquals(123456L, m.valorCentavos)
        assertEquals("Padaria Pão Quente", m.descricao)
    }

    @Test fun compraCartao() {
        val m = p("Compra aprovada de R$ 150,00 em SUPERMERCADO CENTRAL no cartão final 1234.", pacote = "br.com.intermedium")!!
        assertEquals(Tipo.COMPRA_CARTAO, m.tipo)
        assertEquals(15000L, m.valorCentavos)
        assertEquals("Inter", m.instituicao)
        assertNotNull(m.descricao)
        assertEquals(false, m.descricao!!.contains("1234"))
    }

    /** Maquininhas mandam a loja como "PAG*Nome"; o convite para abrir o app nunca vira nome de loja. */
    @Test fun lojaComAsteriscoEConviteDoApp() {
        val fim = "no cartão final 1234 em 23/12 às 10:15. Para mais informações, acesse seu app."
        assertEquals("PAG*Loja Exemplo", p("Compra APROVADA de R$ 45,90 em PAG*Loja Exemplo $fim", pacote = "br.com.uol.ps.myaccount")!!.descricao)
        assertNull(p("Compra APROVADA de R$ 45,90 $fim", pacote = "br.com.uol.ps.myaccount")!!.descricao)
    }

    /** Formato observado no app PagBank 5.60 (valores, loja e cartão fictícios). */
    @Test fun pagBankCompraAprovada() {
        val m = p(
            "Compra APROVADA de R$ 45,90 em LOJA EXEMPLO CENTRO SAO PAULO no cartão final 1234 em 23/12 às 10:15. Para mais detalhes, acesse seu app.",
            "✅ Compra APROVADA", "br.com.uol.ps.myaccount",
        )!!
        assertEquals(Tipo.COMPRA_CARTAO, m.tipo)
        assertEquals(4590L, m.valorCentavos)
        assertEquals("PagBank", m.instituicao)
        assertEquals("LOJA EXEMPLO CENTRO SAO PAULO", m.descricao)
    }

    @Test fun pagBankPixRecebidoDeMei() {
        val m = p(
            "Você recebeu um Pix de R$1,00 de 12.345.678 Maria Souza Lima, CNPJ 12.345.678/0001-99.",
            "💵Chegou dinheiro na sua conta", "br.com.uol.ps.myaccount",
        )!!
        assertEquals(Tipo.PIX_RECEBIDO, m.tipo)
        assertEquals(100L, m.valorCentavos)
        assertEquals("Maria Souza Lima", m.descricao)
    }

    @Test fun operacaoNaoConcluidaNaoEhMovimentacao() {
        assertNull(p("Compra NEGADA de R$ 45,90 em LOJA EXEMPLO no cartão final 1234 em 23/12 às 10:15. Verifique seu limite.", "❌ Compra NEGADA - Limite insuficiente", "br.com.uol.ps.myaccount"))
        assertNull(p("Compra não autorizada de R$ 45,90 no cartão final 1234"))
        assertNull(p("Compra de R$ 45,90 no cartão final 1234 foi cancelada"))
        assertNull(p("Estorno de compra de R$ 45,90 no cartão final 1234"))
        assertNull(p("Pix não realizado: R$ 20,00 para Maria Souza"))
        // Aviso comum no rodapé não derruba uma compra válida.
        assertNotNull(p("Compra aprovada de R$ 45,90 em LOJA EXEMPLO. Se não foi você, bloqueie o cartão."))
    }

    @Test fun pagamentoBoleto() {
        val m = p("Pagamento realizado: boleto de R$ 200,00 para Energia Elétrica SA")!!
        assertEquals(Tipo.PAGAMENTO, m.tipo)
        assertEquals(20000L, m.valorCentavos)
    }

    @Test fun transferencias() {
        assertEquals(Tipo.TRANSFERENCIA_RECEBIDA, p("TED recebida no valor de R$ 5.000,00")!!.tipo)
        assertEquals(Tipo.TRANSFERENCIA_ENVIADA, p("Transferência realizada de R$ 80,00")!!.tipo)
    }

    @Test fun recebimentoMaquininha() {
        val m = p("Venda aprovada R$ 49,90 no crédito", pacote = "com.infinitepay.app")!!
        assertEquals(Tipo.RECEBIMENTO, m.tipo)
        assertEquals(4990L, m.valorCentavos)
    }

    @Test fun ignoraCodigosESenhas() {
        assertNull(p("Seu código de verificação é 123456. Não compartilhe."))
        assertNull(p("Use o token 998877 para autorizar o Pix de R$ 50,00"))
        assertNull(p("Sua senha foi alterada"))
        assertNull(p("Novo dispositivo conectado à sua conta"))
    }

    @Test fun ignoraNaoFinanceiras() {
        assertNull(p("Confira as novidades do app!"))
        assertNull(p("Pix recebido")) // sem valor
        assertNull(p("Você tem R$ 50,00 de cashback disponível")) // sem verbo de movimentação
        assertNull(p("Fatura fechada: R$ 900,00 vence dia 10")) // aviso, não movimentação
    }

    @Test fun valoresInvalidos() {
        assertNull(p("Pix recebido de R$ 0,00"))
        assertEquals(15000L, p("Pix recebido R$150")!!.valorCentavos)
    }

    @Test fun descricaoSensivelSome() {
        assertNull(NotificationParser.limparDescricao("CPF 123.456.789-00"))
        assertNull(NotificationParser.limparDescricao("Agência 0001 conta 12345"))
        assertEquals("Loja Centro", NotificationParser.limparDescricao("Loja 12345678 Centro"))
    }

    /** Mesmo vetor do teste TypeScript (lib/gestor-money/dispositivos/captura.test.ts). */
    @Test fun chaveIgualAoServidor() {
        assertEquals(
            "1091baaf3fbe7ce84b8a6479b20ac910443d83df4d852a974d0086f989ebe265",
            NotificationParser.chave("com.nu.production", 1734700000000L, Tipo.PIX_ENVIADO, 15000L),
        )
    }

    @Test fun mesmaNotificacaoMesmaChave() {
        assertEquals(p("Pix recebido de R$ 10,00")!!.chave, p("Pix recebido de R$ 10,00")!!.chave)
    }
}
