// ============================================================================
// Novo atendimento falado: a ficha que a pessoa confere antes de salvar.
// ----------------------------------------------------------------------------
// Módulo PURO. Monta a entrada das ações que já existem (Orçamento e Nova O.S.), com as mesmas
// regras delas: garantia legal, datas da loja e validação. Não grava nada nem cria regra nova.
// ============================================================================

import { montarDataOperacionalOpcionalV3 } from "@/lib/operacoes-v3/datas-operacionais-model";
import { padraoGarantiaServicoV3, pisoLegalNaturezaV3 } from "@/lib/operacoes-v3/garantia-padrao-model";
import { novaOSDraftVazioV3, type NovaOSDraftV3 } from "@/lib/operacoes-v3/nova-os-model";
import {
  formToOrcamentoDiretoInputV3, novaOpcaoServicoDiretoV3, novoServicoBlocoDiretoV3, orcamentoDiretoFormVazioV3, uidOrcamentoV3, validarOrcamentoDiretoFormV3,
  type OrcamentoDiretoInputV3,
} from "@/lib/operacoes-v3/orcamento-direto-model";
import { isValidPhoneBr } from "@/lib/phone-br";
import { normalizeClientPhoneDigits } from "@/lib/cadastros/client-identity/phone";
import type { ApoioAtendimento, ClienteAchado, LeituraAtendimento, PrecoDaLoja } from "./tipos";

export interface OpcaoRascunho {
  id: string;
  rotulo: string;
  valor: number;
  garantiaDias: number | null;
}

export interface ServicoRascunho {
  id: string;
  nome: string;
  valor: number | null;
  /** `null` = o prazo padrão daquele serviço. */
  garantiaDias: number | null;
  /** Duas ou mais: o cliente escolhe. Com a escolha feita, vira preço único. */
  opcoes: OpcaoRascunho[];
  /** O preço veio do cadastro da loja, não da fala. */
  daLoja: boolean;
}

export interface AtendimentoRascunho {
  clienteId: string | null;
  nome: string;
  telefone: string;
  marca: string;
  modelo: string;
  defeito: string;
  servicos: ServicoRascunho[];
  prazoTexto: string;
  previsaoDia: string;
  previsaoHora: string;
}

export type DestinoAtendimento = "orcamento" | "os";

export const novoServicoRascunho = (parte: Partial<ServicoRascunho> = {}): ServicoRascunho => ({
  id: uidOrcamentoV3("srv"), nome: "", valor: null, garantiaDias: null, opcoes: [], daLoja: false, ...parte,
});

export const novaOpcaoRascunho = (rotulo: string, valor: number, garantiaDias: number | null = null): OpcaoRascunho => ({
  id: uidOrcamentoV3("opc"), rotulo, valor, garantiaDias,
});

export const atendimentoVazio = (): AtendimentoRascunho => ({
  clienteId: null, nome: "", telefone: "", marca: "", modelo: "", defeito: "", servicos: [novoServicoRascunho()], prazoTexto: "", previsaoDia: "", previsaoHora: "",
});

// ── Garantia ────────────────────────────────────────────────────────────────
const SEM_PECA = /desbloque|software|format|atualiza|limpeza|oxida|backup|transfer|diagn/i;

/** Modelo, natureza e prazo mínimo de um serviço. Sem classificação conhecida, vale o prazo maior da lei. */
export function garantiaDoServico(nome: string) {
  const padrao = padraoGarantiaServicoV3({ descricao: nome, natureza: SEM_PECA.test(nome) ? "nao_duravel" : "duravel" });
  const natureza = padrao.naturezaReparo ?? "duravel";
  return { modeloId: padrao.modeloId, natureza, minimo: pisoLegalNaturezaV3(natureza) as number };
}

/** O prazo que vale: o escolhido, nunca abaixo do mínimo da lei. */
export const diasDeGarantia = (nome: string, escolhido: number | null) => Math.max(garantiaDoServico(nome).minimo, escolhido ?? 0);

// ── Da leitura para a ficha ─────────────────────────────────────────────────
const opcoesDaLoja = (opcoes: PrecoDaLoja[], garantiaDias: number | null) =>
  opcoes.slice(0, 4).map((o) => novaOpcaoRascunho(o.rotulo, o.centavos / 100, garantiaDias ?? o.garantiaDias));

/** Preço do cadastro entra só onde ninguém disse preço. */
export function aplicarPrecoDaLoja(s: ServicoRascunho, precos: ApoioAtendimento["precos"], garantiaDita: number | null = null): ServicoRascunho {
  if (!precos?.opcoes.length || s.valor || s.opcoes.length) return s;
  const primeira = precos.opcoes[0]!;
  return precos.opcoes.length === 1
    ? { ...s, valor: primeira.centavos / 100, garantiaDias: garantiaDita ?? s.garantiaDias ?? primeira.garantiaDias, daLoja: true }
    : { ...s, opcoes: opcoesDaLoja(precos.opcoes, garantiaDita), daLoja: true };
}

export function rascunhoDaLeitura(l: LeituraAtendimento): AtendimentoRascunho {
  const f = l.frase;
  const cliente = l.clientes.find((c) => c.id === l.clienteCerto);
  const servicos = f.servicos.map((s) =>
    novoServicoRascunho({
      nome: s.nome,
      valor: s.centavos === null ? null : s.centavos / 100,
      garantiaDias: f.garantiaDias,
      opcoes: (s.opcoes ?? []).map((o) => novaOpcaoRascunho(o.rotulo, o.centavos / 100, f.garantiaDias)),
    }),
  );
  if (servicos[0]) servicos[0] = aplicarPrecoDaLoja(servicos[0], l.precos, f.garantiaDias);
  return {
    clienteId: cliente?.id ?? null,
    nome: cliente?.nome || f.nome,
    telefone: f.telefone || cliente?.telefone || "",
    marca: f.aparelho?.marca ?? "",
    modelo: f.aparelho?.modelo ?? "",
    defeito: f.defeito,
    servicos: servicos.length ? servicos : [novoServicoRascunho()],
    prazoTexto: f.prazoTexto,
    previsaoDia: f.previsao?.dia ?? "",
    previsaoHora: f.previsao?.hora ?? "",
  };
}

/** Escolher uma opção deixa o serviço com preço único e o nome da opção escolhida. */
export function escolherOpcao(s: ServicoRascunho, opcaoId: string): ServicoRascunho {
  const o = s.opcoes.find((x) => x.id === opcaoId);
  if (!o) return s;
  const nome = !o.rotulo || o.rotulo.toLowerCase().includes(s.nome.toLowerCase()) ? o.rotulo || s.nome : `${s.nome} (${o.rotulo})`;
  return { ...s, nome, valor: o.valor, garantiaDias: o.garantiaDias ?? s.garantiaDias, opcoes: [] };
}

export const totalDoAtendimento = (r: AtendimentoRascunho): number =>
  Math.round(r.servicos.reduce((t, s) => t + (s.opcoes.length ? 0 : s.valor ?? 0), 0) * 100) / 100;

const preenchidos = (r: AtendimentoRascunho) => r.servicos.filter((s) => s.nome.trim() || s.valor || s.opcoes.length);

// ── O que falta ─────────────────────────────────────────────────────────────
export type CampoAtendimento = "cliente" | "telefone" | "aparelho" | "servico" | "valor";

/** Primeiro campo que impede salvar, com a frase para a pessoa. `null` = pode salvar. */
/** Número dito sem DDD, numa loja que também não tem telefone no cadastro para completar. */
export const semDdd = (telefone: string) => /^\d{8,9}$/.test(telefone);

/** Cliente "novo" com telefone que já é de alguém: o cadastro vai recusar, então avisa antes. */
export const donoDoTelefone = (r: AtendimentoRascunho, clientes: ClienteAchado[]): ClienteAchado | undefined => {
  const fone = normalizeClientPhoneDigits(r.telefone);
  return r.clienteId || fone.length < 10 ? undefined : clientes.find((c) => normalizeClientPhoneDigits(c.telefone) === fone);
};

export interface FaltaAtendimento {
  campo: CampoAtendimento;
  mensagem: string;
  /** Qual serviço abrir quando o campo é do serviço. */
  servicoId: string | null;
}

export function oQueFalta(r: AtendimentoRascunho, destino: DestinoAtendimento): FaltaAtendimento | null {
  const falta = (campo: CampoAtendimento, mensagem: string, servicoId = r.servicos[0]?.id ?? null): FaltaAtendimento => ({ campo, mensagem, servicoId });
  const servicos = preenchidos(r);
  if (!r.nome.trim()) return falta("cliente", "Falta o nome do cliente.");
  const fone = r.telefone.trim();
  if (semDdd(fone)) return falta("telefone", "Falta o DDD do telefone.");
  if (fone && !isValidPhoneBr(fone)) return falta("telefone", "Confira o telefone: use o DDD e o número.");
  if (!fone && destino === "orcamento" && !r.clienteId) return falta("telefone", "Falta o WhatsApp do cliente, para mandar o orçamento.");
  if (!r.modelo.trim()) return falta("aparelho", "Falta o aparelho.");
  if (!r.marca.trim()) return falta("aparelho", "Falta a marca do aparelho.");
  const semNome = servicos.find((s) => !s.nome.trim());
  if (semNome) return falta("servico", "Falta dizer qual é o serviço.", semNome.id);
  if (destino === "orcamento") {
    if (!servicos.length) return falta("servico", "Falta o serviço.");
    const semPreco = servicos.find((s) => !s.opcoes.length && !s.valor);
    if (semPreco) return falta("valor", `Falta o valor de “${semPreco.nome.trim()}”.`, semPreco.id);
  } else {
    if (!servicos.length && !r.defeito.trim()) return falta("servico", "Falta o serviço ou o defeito.");
    const aEscolher = servicos.find((s) => s.opcoes.length);
    if (aEscolher) return falta("valor", `Toque na opção de “${aEscolher.nome.trim()}” que vai ser feita.`, aEscolher.id);
  }
  return null;
}

// ── Orçamento ───────────────────────────────────────────────────────────────
export function paraOrcamento(r: AtendimentoRascunho, hoje?: string, validadeDias?: number): { ok: true; input: OrcamentoDiretoInputV3 } | { ok: false; mensagem: string } {
  const falta = oQueFalta(r, "orcamento");
  if (falta) return { ok: false, mensagem: falta.mensagem };
  const prazoTexto = r.prazoTexto.trim();
  const form = {
    ...orcamentoDiretoFormVazioV3(hoje, validadeDias),
    clienteModo: r.clienteId ? ("existente" as const) : ("novo" as const),
    clienteExistente: r.clienteId ? { id: r.clienteId, nome: r.nome.trim(), telefone: r.telefone.trim() || undefined } : null,
    clienteNovoNome: r.nome,
    clienteNovoTelefone: r.telefone,
    aparelhoMarca: r.marca,
    aparelhoModelo: r.modelo,
    defeitoRelatado: r.defeito,
    blocos: preenchidos(r).map((s) => {
      const g = garantiaDoServico(s.nome);
      const opcao = (rotulo: string, valor: number, dias: number | null) =>
        novaOpcaoServicoDiretoV3({ rotulo, valor, prazoTexto, garantiaDias: diasDeGarantia(s.nome, dias) });
      return novoServicoBlocoDiretoV3({
        nome: s.nome.trim(),
        modo: s.opcoes.length > 1 ? "alternativas" : "unico",
        garantiaModeloId: g.modeloId,
        garantiaNaturezaV3: g.natureza,
        opcoes: s.opcoes.length ? s.opcoes.map((o) => opcao(o.rotulo, o.valor, o.garantiaDias)) : [opcao("", s.valor ?? 0, s.garantiaDias)],
      });
    }),
  };
  const erro = validarOrcamentoDiretoFormV3(form);
  return erro ? { ok: false, mensagem: erro } : { ok: true, input: formToOrcamentoDiretoInputV3(form) };
}

// ── Ordem de serviço ────────────────────────────────────────────────────────
/** Serviço sem preço não vira cobrança: fica escrito no defeito, e o valor é combinado depois. */
export function paraOS(r: AtendimentoRascunho, agora = new Date()): { ok: true; draft: NovaOSDraftV3 } | { ok: false; mensagem: string } {
  const falta = oQueFalta(r, "os");
  if (falta) return { ok: false, mensagem: falta.mensagem };
  const servicos = preenchidos(r);
  const comPreco = servicos.filter((s) => s.valor);
  const semPreco = servicos.filter((s) => !s.valor).map((s) => s.nome.trim());
  const previsao = montarDataOperacionalOpcionalV3({ dia: r.previsaoDia, hora: r.previsaoHora });
  if (previsao && !previsao.ok) return { ok: false, mensagem: previsao.mensagem };
  const base = novaOSDraftVazioV3(agora);
  const defeito = [r.defeito.trim(), ...semPreco].filter(Boolean).join(". ") || comPreco.map((s) => s.nome.trim()).join(" e ");
  return {
    ok: true,
    draft: {
      ...base,
      cliente: { ...(r.clienteId ? { id: r.clienteId } : {}), nome: r.nome.trim(), telefone: r.telefone.trim() || undefined, tipo: "PF" },
      equipamento: { ...base.equipamento, tipo: tipoDoAparelho(r.modelo), marca: r.marca.trim(), modelo: r.modelo.trim() },
      recepcao: { ...base.recepcao, ...(previsao?.ok ? { previsaoEntrega: previsao.valor.iso, previsaoEntregaMeta: previsao.valor.meta } : {}) },
      problema: { defeitoRelatado: defeito },
      itens: comPreco.map((s) => {
        const g = garantiaDoServico(s.nome);
        return {
          id: s.id, categoria: "servico" as const, descricao: s.nome.trim(), quantidade: 1, custoUnitario: 0, valorUnitario: s.valor ?? 0, kind: "cobrado" as const, baixaEstoque: false,
          garantiaDias: diasDeGarantia(s.nome, s.garantiaDias), garantiaModeloId: g.modeloId, garantiaNatureza: g.natureza,
          ...(r.prazoTexto.trim() ? { prazoTexto: r.prazoTexto.trim() } : {}),
        };
      }),
    },
  };
}

function tipoDoAparelho(modelo: string): string {
  if (/\b(tablet|ipad|tab)\b/i.test(modelo)) return "Tablet";
  if (/\b(notebook|laptop|macbook)\b/i.test(modelo)) return "Notebook";
  if (/\b(ps[345]|playstation|xbox|switch|console|video ?game)\b/i.test(modelo)) return "Console";
  if (/\bimpressora\b/i.test(modelo)) return "Impressora";
  return "Smartphone";
}

const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\s/g, " ");

/** Aviso ao cliente de que o aparelho ficou na loja. Só repete o que foi conferido na tela. */
export function mensagemDaOS(r: AtendimentoRascunho, loja: string, codigo: string): string {
  const servicos = preenchidos(r);
  const total = totalDoAtendimento(r);
  return [
    `Olá, ${r.nome.trim().split(/\s+/)[0]}! Aqui é da *${loja}* 👋`,
    `Recebemos o seu aparelho. Ordem de serviço *${codigo}*.`,
    "",
    `📱 ${`${r.marca} ${r.modelo}`.trim()}`,
    ...(servicos.length ? servicos.map((s) => `🔧 ${s.nome.trim()}${s.valor ? `: ${reais(s.valor)}` : ""}`) : [`🔧 ${r.defeito.trim()}`]),
    ...(servicos.length > 1 && total > 0 ? [`*Total: ${reais(total)}*`] : []),
    ...(r.prazoTexto.trim() ? [`⏱️ Previsão: ${r.prazoTexto.trim()}`] : []),
    "",
    "Avisamos por aqui quando ficar pronto.",
  ].join("\n");
}
