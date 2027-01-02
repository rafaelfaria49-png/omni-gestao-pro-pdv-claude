import "server-only";

// ============================================================================
// Novo atendimento falado: o lado do servidor (só leitura).
// ----------------------------------------------------------------------------
// Lê a frase, procura o cliente no cadastro e o preço que a PRÓPRIA loja cadastrou. Nada é
// gravado aqui: salvar usa as mesmas ações do Orçamento e da Nova O.S. Preço nunca vem da IA.
// Quem chama já conferiu a sessão e a unidade.
// ============================================================================

import { chaveNomeCadastro } from "@/lib/cadastros/nome-cadastro";
import { consultarClientesSql, type ClienteListagemRow } from "@/lib/cadastros/clientes-listagem-sql";
import { acharModeloNoTexto } from "@/lib/cadastros/telas/modelo";
import { listarTelasPublicas } from "@/lib/cadastros/telas/servico";
import { loadCatalogoIndex } from "@/lib/catalogo-aparelhos/catalogo-loader";
import { buildLojaCatalogoIndex } from "@/lib/catalogo-aparelhos/loja-catalogo";
import { listLojaModelos } from "@/lib/catalogo-aparelhos/loja-catalogo-store";
import { hojeNaLojaV3 } from "@/lib/operacoes-v3/datas-operacionais-model";
import { prisma } from "@/lib/prisma";
import { nomesDoCatalogo, type AparelhoLido, type NomesDeAparelho } from "./aparelho";
import { completarPelaFala } from "./completar-fala";
import { completarDdd, lerFrase, periodoEmDias } from "./frase";
import type { ApoioAtendimento, ClienteAchado, LeituraAtendimento, PedidoApoio } from "./tipos";

let nomesGlobais: NomesDeAparelho | null = null;

/** Catálogo geral + os modelos que a loja cadastrou (estes valem mais). */
async function nomesDaLoja(storeId: string): Promise<NomesDeAparelho> {
  nomesGlobais ??= nomesDoCatalogo(loadCatalogoIndex());
  try {
    const proprios = await listLojaModelos(prisma, storeId);
    if (!proprios.length) return nomesGlobais;
    return new Map([...nomesGlobais, ...nomesDoCatalogo(buildLojaCatalogoIndex(proprios))]);
  } catch {
    return nomesGlobais;
  }
}

const numeros = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");
const achado = (c: ClienteListagemRow): ClienteAchado => ({ id: c.id, nome: c.name, telefone: c.phone ?? "" });
const primeiroNome = (v: string) => chaveNomeCadastro(v).split(" ")[0] ?? "";

async function procurarClientes(storeId: string, nome: string, telefone: string): Promise<Pick<ApoioAtendimento, "clientes" | "clienteCerto">> {
  const buscar = async (q: string, status = "Ativo") => {
    const r = await consultarClientesSql({ storeId, q, page: 1, pageSize: 10, filters: { status }, somenteConsulta: true });
    return r.ok ? r.rows : [];
  };
  const fone = numeros(telefone);
  const fim = fone.slice(-8);
  // Inclui inativos: o telefone deles também impede um cadastro novo.
  const doTelefone = fim.length === 8 ? (await buscar(fim, "Todos")).filter((c) => numeros(c.phone).endsWith(fim)) : [];
  // Mesmo telefone com outro nome ("o celular é da esposa") é escolha da pessoa, não do sistema.
  const mesmo = doTelefone.filter((c) => !nome || primeiroNome(c.name) === primeiroNome(nome));
  if (mesmo.length === 1) return { clientes: doTelefone.slice(0, 5).map(achado), clienteCerto: mesmo[0]!.id };

  const chave = chaveNomeCadastro(nome);
  const doNome = chave.length >= 3 ? await buscar(nome) : [];
  const todos = [...new Map([...doTelefone, ...doNome].map((c) => [c.id, c])).values()];
  const iguais = doNome.filter((c) => chaveNomeCadastro(c.name) === chave);
  // Sem telefone dito, nome completo igual a um único cadastro basta. "João" sozinho nunca basta.
  const certo = !fone && chave.includes(" ") && iguais.length === 1 ? iguais[0]!.id : null;
  return { clientes: todos.slice(0, 5).map(achado), clienteCerto: certo };
}

const mesmoAparelho = (a: AparelhoLido | null, marca: string, modelo: string) =>
  !!a && chaveNomeCadastro(`${a.marca} ${a.modelo}`) === chaveNomeCadastro(`${marca} ${modelo}`);

/** O preço que a loja já cadastrou para este serviço neste aparelho. Sem cadastro certo, não há preço. */
async function procurarPreco(storeId: string, p: PedidoApoio, nomes: NomesDeAparelho): Promise<ApoioAtendimento["precos"]> {
  if (!p.servico || !p.modelo) return null;
  try {
    if (/^troca de tela$/i.test(p.servico)) {
      const telas = acharModeloNoTexto(`${p.marca} ${p.modelo}`, await listarTelasPublicas(prisma, storeId));
      if (telas.tipo === "exato") {
        return { origem: "telas", opcoes: telas.modelo.opcoes.map((o) => ({ rotulo: o.nome, centavos: o.precoCentavos, garantiaDias: periodoEmDias(o.garantia) })) };
      }
    }
    const servicos = await prisma.servico.findMany({
      where: { storeId, active: true, status: { not: "Inativo" }, price: { gt: 0 } },
      select: { name: true, price: true, warrantyDays: true },
      orderBy: { updatedAt: "desc" },
      take: 2000,
    });
    const hoje = hojeNaLojaV3();
    const pedido = chaveNomeCadastro(p.servico);
    const doTipo = servicos
      .map((s) => ({ s, lido: lerFrase(s.name, { hoje, nomes }) }))
      .filter(({ s, lido }) => chaveNomeCadastro(s.name) === pedido || (lido.servicos.length === 1 && chaveNomeCadastro(lido.servicos[0]!.nome) === pedido));
    const doModelo = doTipo.filter(({ lido }) => mesmoAparelho(lido.aparelho, p.marca, p.modelo));
    // Serviço sem aparelho no nome só serve quando é um só ("Formatação"): é o preço único da loja.
    const gerais = doTipo.filter(({ lido }) => !lido.aparelho);
    const usar = doModelo.length ? doModelo : gerais.length === 1 && doTipo.length === 1 ? gerais : [];
    return usar.length
      ? { origem: "servicos", opcoes: usar.slice(0, 4).map(({ s }) => ({ rotulo: s.name, centavos: Math.round(s.price * 100), garantiaDias: s.warrantyDays > 0 ? s.warrantyDays : null })) }
      : null;
  } catch (e) {
    console.error("[atendimento-falado] preço da loja indisponível", (e as { code?: string } | null)?.code ?? "erro");
    return null;
  }
}

export async function apoiarAtendimento(storeId: string, p: PedidoApoio): Promise<ApoioAtendimento> {
  const [clientes, precos] = await Promise.all([
    procurarClientes(storeId, p.nome, p.telefone),
    nomesDaLoja(storeId).then((nomes) => procurarPreco(storeId, p, nomes)),
  ]);
  return { ...clientes, precos };
}

/** `porVoz`: só a frase falada pode pedir ajuda à IA, e só para o que a leitura não achou. */
export async function lerAtendimento(storeId: string, texto: string, porVoz: boolean): Promise<LeituraAtendimento> {
  const [nomes, loja] = await Promise.all([
    nomesDaLoja(storeId),
    prisma.store.findUnique({ where: { id: storeId }, select: { phone: true, settings: { select: { contactWhatsapp: true } } } }),
  ]);
  const hoje = hojeNaLojaV3();
  const lida = lerFrase(texto, { hoje, nomes });
  const completa = porVoz ? await completarPelaFala(texto, lida, nomes) : lida;
  const frase = { ...completa, telefone: completarDdd(completa.telefone, loja?.settings?.contactWhatsapp || loja?.phone) };
  const apoio = await apoiarAtendimento(storeId, {
    nome: frase.nome,
    telefone: frase.telefone,
    marca: frase.aparelho?.marca ?? "",
    modelo: frase.aparelho?.modelo ?? "",
    servico: frase.servicos[0]?.nome ?? "",
  });
  return { ...apoio, frase };
}
