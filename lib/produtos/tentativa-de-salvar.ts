/**
 * Número único de cada tentativa de cadastrar um produto. O navegador pode repetir sozinho o mesmo
 * pedido quando a conexão cai antes da resposta: com o número, o servidor devolve o produto já
 * gravado em vez de criar outro. `randomUUID` só existe em página segura (https).
 */
export const novaTentativa = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
