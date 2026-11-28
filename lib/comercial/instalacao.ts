/**
 * Detecção das migrations comerciais:
 *   - 20261129120000_comercial_custos_preparacao (tabelas novas);
 *   - 20261130120000_comercial_custos_os (VC-08: alvo OS em `comercial_custos_lancamentos`).
 * O código pode ser publicado ANTES do apply: escritores que tocam fluxos existentes
 * (liberação de aparelho, venda) consultam isto e seguem o caminho antigo; as rotas comerciais
 * respondem 503 COMERCIAL_NAO_INSTALADO. `to_regclass` / `information_schema` não abortam a
 * transação quando a tabela ou a coluna falta.
 *
 * As DUAS migrations formam um contrato só: o client Prisma desta versão já lê a coluna
 * `ordemServicoId`, então só a primeira aplicada (sem a segunda) também conta como "não instalado" —
 * nenhuma leitura Prisma de lançamento quebra e a OS segue intacta (sem tocar nestas tabelas).
 */
type RawQuery = { $queryRaw: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T> }

let instalado = false

/** Só memoriza o positivo: depois do apply passa a valer sem reiniciar. */
export async function comercialInstalado(db: RawQuery): Promise<boolean> {
  if (instalado) return true
  const r = await db.$queryRaw<Array<{ t: string | null; os: boolean }>>`SELECT
    to_regclass('public.comercial_custos_lancamentos')::text AS t,
    EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'comercial_custos_lancamentos' AND column_name = 'ordemServicoId') AS os`
  instalado = !!r[0]?.t && r[0]?.os === true
  return instalado
}

/** Testes: reinicia a memória do positivo. */
export function __resetComercialInstaladoParaTestes(): void {
  instalado = false
}
