// ============================================================================
// A2-001 · F12 — Projeção de LISTAGEM da OS (sem dados sensíveis)
// ----------------------------------------------------------------------------
// A listagem (`listOrdens`/`listOS`) alimenta Kanban, Lista, Bancada, PDV de Serviço,
// rails da V4 e o store do HUB legado — telas que nunca precisam de credencial do
// aparelho nem de imagem embarcada. Esta projeção remove:
//   • senha do aparelho (`senhaEquipamento`, `equipamento.senha` e o legado `aparelho.senha`)
//     e as credenciais da
//     prova de entrada (`pin`, `senha`, `contaGoogle`, `contaApple`) — fica só o TIPO;
//   • toda imagem embarcada (`data:`…) — fotos/assinaturas de entrada e de retirada.
// Exceção deliberada: `anexos` (o HUB legado relê a lista e regrava `anexos` inteiro pelo
// patch genérico; esvaziar aqui apagaria os arquivos na próxima gravação).
// O detalhe autorizado (`getOrdem`) continua devolvendo a OS completa. Nada é apagado do
// banco: é só a forma da resposta.
// ============================================================================

/** Marca a OS devolvida pela listagem (o detalhe completo vem de `getOrdem`). */
export const MARCA_LISTAGEM_SEM_SENSIVEIS = "listagemSemDadosSensiveis" as const;

const CREDENCIAIS_OMITIDAS = ["pin", "senha", "contaGoogle", "contaApple"] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Data URL de verdade (`data:<tipo>/<subtipo>[;…],`) — nunca texto livre como "Data: amanhã". */
const DATA_URL = /^\s*data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[^,]*)?,/i;

/** Cópia profunda que troca toda data URL por "" (imagem/arquivo embarcado). */
function semImagensEmbarcadas(v: unknown): unknown {
  if (typeof v === "string") return DATA_URL.test(v) ? "" : v;
  if (Array.isArray(v)) return v.map(semImagensEmbarcadas);
  if (isRecord(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) out[k] = semImagensEmbarcadas(val);
    return out;
  }
  return v;
}

/**
 * Projeta a OS para listagem. Não muta a entrada. Campos fora da lista acima seguem
 * idênticos (status, cliente, equipamento, orçamento, financeiro, timeline, datas…).
 */
export function projetarOSListagem<T>(os: T): T {
  if (!isRecord(os)) return os;
  const { anexos, ...resto } = os as Record<string, unknown>;
  const out = semImagensEmbarcadas(resto) as Record<string, unknown>;
  if (anexos !== undefined) out.anexos = anexos;

  delete out.senhaEquipamento;
  if (isRecord(out.equipamento)) {
    const equipamento = { ...out.equipamento };
    delete equipamento.senha;
    out.equipamento = equipamento;
  }
  // A3 · P-2: OS antigas do painel legado (/dashboard/os) gravavam `aparelho.senha`.
  if (isRecord(out.aparelho)) {
    const aparelho = { ...out.aparelho };
    delete aparelho.senha;
    out.aparelho = aparelho;
  }
  const prova = out.provaEntradaV3;
  if (isRecord(prova) && isRecord(prova.credenciais)) {
    const credenciais = { ...prova.credenciais };
    for (const k of CREDENCIAIS_OMITIDAS) delete credenciais[k];
    out.provaEntradaV3 = { ...prova, credenciais };
  }
  out[MARCA_LISTAGEM_SEM_SENSIVEIS] = true;
  return out as T;
}

/**
 * Detalhe legado (HUB V2) montado a partir da linha da LISTA (sempre atualizada pelo store)
 * + os campos sensíveis do detalhe autorizado (`getOrdem`). Os campos sensíveis só mudam por
 * actions dedicadas que recarregam o detalhe; o resto vem da lista mais recente.
 */
export function comDadosSensiveisDoDetalhe<T>(daLista: T, detalhe: T | null | undefined): T {
  if (!isRecord(daLista) || !isRecord(detalhe)) return daLista;
  if (daLista.id !== detalhe.id) return daLista;
  const out: Record<string, unknown> = { ...daLista };
  for (const k of ["senhaEquipamento", "senhaEquipamentoTipo", "provaEntradaV3", "entregaV3"]) {
    if (k in detalhe) out[k] = detalhe[k];
  }
  if (isRecord(detalhe.equipamento) && "senha" in detalhe.equipamento) {
    out.equipamento = { ...(isRecord(daLista.equipamento) ? daLista.equipamento : {}), senha: detalhe.equipamento.senha };
  }
  if (isRecord(detalhe.aparelho) && "senha" in detalhe.aparelho) {
    out.aparelho = { ...(isRecord(daLista.aparelho) ? daLista.aparelho : {}), senha: detalhe.aparelho.senha };
  }
  delete out[MARCA_LISTAGEM_SEM_SENSIVEIS];
  return out as T;
}
