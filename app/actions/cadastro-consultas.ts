"use server"
import { requireModuleAction } from "@/lib/auth/module-access"

/**
 * Preenchimento pelas bases públicas (CEP e CNPJ) nas fichas do Cadastros HUB. Consulta a
 * pedido da pessoa, com só o número consultado, e devolve sugestão: nada é gravado aqui.
 */
import { requireCadastrosActionAccess } from "@/lib/cadastros/cadastros-action-access"
import { consultarCep, consultarCnpj, type ConsultaCep, type ConsultaCnpj } from "@/lib/cadastros/consulta-publica"

export async function buscarEnderecoPorCep(storeId: string, cep: string): Promise<ConsultaCep> {
  await requireModuleAction(storeId, "catalog")

  await requireCadastrosActionAccess(storeId, "hub")
  return consultarCep(cep)
}

export async function buscarEmpresaPorCnpj(storeId: string, cnpj: string): Promise<ConsultaCnpj> {
  await requireModuleAction(storeId, "catalog")

  await requireCadastrosActionAccess(storeId, "hub")
  return consultarCnpj(cnpj)
}
