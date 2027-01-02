// Internet ruim no celular: o navegador reenvia o pedido, ou a pessoa toca de novo porque a
// resposta se perdeu. O mesmo número de tentativa devolve o que já foi feito, sem repetir.
// Guarda na memória deste servidor por alguns minutos; quem falhou pode tentar outra vez.

const GUARDAR_MS = 10 * 60_000;

export function criarUmaVez<T>(agora: () => number = Date.now) {
  const feitos = new Map<string, { quando: number; resultado: Promise<T> }>();
  return (chave: string, fazer: () => Promise<T>): Promise<T> => {
    for (const [k, v] of feitos) if (agora() - v.quando > GUARDAR_MS) feitos.delete(k);
    const antes = feitos.get(chave);
    if (antes) return antes.resultado;
    const resultado = fazer();
    feitos.set(chave, { quando: agora(), resultado });
    resultado.catch(() => feitos.delete(chave));
    return resultado;
  };
}
