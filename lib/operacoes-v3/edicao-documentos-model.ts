import type { OrdemServico } from "@/types/os";

export interface VersaoDocumentoOSV3 { versao: number; registradoEm: string; motivo: string; os: OrdemServico }
export function lerVersoesDocumentoOSV3(os: OrdemServico | null): VersaoDocumentoOSV3[] {
  const v = (os as unknown as { documentosOSVersoesV3?: unknown } | null)?.documentosOSVersoesV3;
  return Array.isArray(v) ? v as VersaoDocumentoOSV3[] : [];
}
function snapshot(os: OrdemServico): OrdemServico {
  const p = JSON.parse(JSON.stringify(os)) as Record<string, unknown>;
  for (const k of ["documentosOSVersoesV3", "edicoesCompletasV3", "aditivosEdicaoOSV3", "orcamentoVersoesV3", "orcamentoHistorico"]) delete p[k];
  // SEC-01: snapshots documentais históricos NUNCA armazenam senhas, PINs ou padrões 3×3 em texto claro.
  delete p.senhaEquipamento;
  if (p.equipamento && typeof p.equipamento === "object" && !Array.isArray(p.equipamento)) {
    delete (p.equipamento as Record<string, unknown>).senha;
  }
  if (p.aparelho && typeof p.aparelho === "object" && !Array.isArray(p.aparelho)) {
    delete (p.aparelho as Record<string, unknown>).senha;
  }
  if (p.provaEntradaV3 && typeof p.provaEntradaV3 === "object" && !Array.isArray(p.provaEntradaV3)) {
    const prova = p.provaEntradaV3 as Record<string, unknown>;
    if (prova.credenciais && typeof prova.credenciais === "object" && !Array.isArray(prova.credenciais)) {
      const cred = prova.credenciais as Record<string, unknown>;
      delete cred.pin;
      delete cred.senha;
      delete cred.contaGoogle;
      delete cred.contaApple;
    }
  }
  return p as unknown as OrdemServico;
}
/** Snapshots imutáveis para reimpressão; nenhuma versão anterior é substituída. */
export function versionarDocumentosEdicaoOSV3<T extends OrdemServico>(antes: T, depois: T, agora: string, motivo: string): T {
  const existentes = lerVersoesDocumentoOSV3(antes);
  const anteriores = existentes.length ? existentes : [{ versao: 1, registradoEm: agora, motivo: "Estado persistido antes da primeira correção autorizada", os: snapshot(antes) }];
  return { ...depois, documentosOSVersoesV3: [...anteriores, { versao: anteriores.length + 1, registradoEm: agora, motivo, os: snapshot(depois) }] };
}
