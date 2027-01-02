"use server";

// Novo atendimento falado: ler a frase, procurar cliente e preço e salvar o que foi conferido.
// Quem grava são as ações do Orçamento e da Nova O.S.; aqui só entra a trava contra repetição.

import type { OrdemServico } from "@/types/os";
import { CLIENT_WRITE_MESSAGES } from "@/lib/cadastros/client-write-contract";
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise";
import { apoiarAtendimento, lerAtendimento } from "./atendimento-falado/servidor";
import { FRASE_MAX } from "./atendimento-falado/frase";
import { TELEFONE_JA_USADO, type ApoioAtendimento, type LeituraAtendimento, type PedidoApoio } from "./atendimento-falado/tipos";
import { criarUmaVez } from "./atendimento-falado/uma-vez";
import type { NovaOSDraftV3 } from "./nova-os-model";
import { criarOSComRecebimentoInicialV3 } from "./nova-os-upfront-actions";
import { criarOrcamentoDiretoV3 } from "./orcamento-direto-actions";
import type { OrcamentoDiretoInputV3 } from "./orcamento-direto-model";
import { comResultadoV3, type ResultadoAcaoV3 } from "./resultado-acao";

export type AtendimentoParaSalvar = { destino: "orcamento"; input: OrcamentoDiretoInputV3 } | { destino: "os"; draft: NovaOSDraftV3 };

const salvarUmaVez = criarUmaVez<{ os: OrdemServico }>();

async function conferirAcesso(storeId: string) {
  const sid = typeof storeId === "string" ? storeId.trim() : "";
  const acesso = await requireEnterpriseWith(sid, (p) => p.operacoes.criarOs, "Sem permissão para abrir atendimento nesta unidade.");
  if (!acesso.ok) throw new Error(acesso.error);
  return { sid, temIa: acesso.permissions.modules?.ai === true };
}

const curto = (v: unknown, max = 120) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function lerAtendimentoFaladoV3(storeId: string, texto: string, porVoz: boolean): Promise<ResultadoAcaoV3<LeituraAtendimento>> {
  return comResultadoV3(
    async () => {
      const { sid, temIa } = await conferirAcesso(storeId);
      const frase = curto(texto, FRASE_MAX);
      if (!frase) throw new Error("Fale ou escreva o atendimento.");
      return lerAtendimento(sid, frase, porVoz === true && temIa);
    },
    "Não foi possível ler o atendimento agora. Tente de novo.",
    "lerAtendimentoFalado",
  );
}

export async function apoiarAtendimentoFaladoV3(storeId: string, pedido: PedidoApoio): Promise<ResultadoAcaoV3<ApoioAtendimento>> {
  return comResultadoV3(
    async () => {
      const { sid } = await conferirAcesso(storeId);
      return apoiarAtendimento(sid, {
        nome: curto(pedido?.nome), telefone: curto(pedido?.telefone, 30), marca: curto(pedido?.marca), modelo: curto(pedido?.modelo), servico: curto(pedido?.servico),
      });
    },
    "Não foi possível procurar no cadastro agora.",
    "apoiarAtendimentoFalado",
  );
}

/** `tentativa`: o mesmo número, com a resposta perdida no caminho, devolve o que já foi salvo. */
export async function salvarAtendimentoFaladoV3(storeId: string, pedido: AtendimentoParaSalvar, tentativa: string): Promise<ResultadoAcaoV3<{ os: OrdemServico }>> {
  return comResultadoV3(
    async () => {
      const { sid } = await conferirAcesso(storeId);
      const id = curto(tentativa, 64);
      if (!id) throw new Error("Não foi possível salvar. Feche e abra o atendimento de novo.");
      return salvarUmaVez(`${sid}:${id}`, async () => ({
        os: pedido.destino === "orcamento"
          ? (await criarOrcamentoDiretoV3(sid, pedido.input)).os
          : (await criarOSComRecebimentoInicialV3(sid, pedido.draft, { modo: "posterior", splits: [], operacaoId: id })).os,
      })).catch((e: unknown) => {
        throw e instanceof Error && e.message === CLIENT_WRITE_MESSAGES.review ? new Error(TELEFONE_JA_USADO) : e;
      });
    },
    "Não foi possível salvar agora. Tente de novo.",
    "salvarAtendimentoFalado",
  );
}
