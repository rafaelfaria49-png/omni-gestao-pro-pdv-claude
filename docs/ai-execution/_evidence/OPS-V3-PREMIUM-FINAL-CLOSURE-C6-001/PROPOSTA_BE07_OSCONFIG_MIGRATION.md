# Proposta isolada — BE-07 · `StoreSettings.osConfig` (NÃO APLICADA)

**Status:** proposta para aprovação. Nenhuma alteração em `prisma/schema.prisma`, nenhuma migration
criada ou aplicada nesta entrega. Gate humano obrigatório (CLAUDE.md: schema só com autorização).

## Situação atual
- `components/configuracoes-v3/features/settings/sections/OrdensServicoSection.tsx` lê os catálogos
  reais (marcas, cores, serviços, biblioteca de garantias), mas **não grava** preferências de OS por
  loja: não existe onde persistir. A seção é somente leitura (sem mock, sem localStorage).

## Proposta
1. Coluna aditiva e anulável em `store_settings`:
   ```prisma
   /// Preferências de OS por unidade (BE-07). Nulo = padrões do produto.
   osConfig Json? @map("osConfig") @db.JsonB
   ```
   Migration SQL (aditiva, sem default, sem backfill, sem lock longo):
   ```sql
   ALTER TABLE "store_settings" ADD COLUMN "osConfig" JSONB;
   ```
2. Contrato versionado, validado com Zod no servidor (`lib/operacoes-v3/os-config-model.ts`):
   `{ versao: 1, garantiaPadraoModelo?: string, prazoInternoPadraoDias?: number (1–60),
      exigirFotoEntrada?: boolean, exigirChecklistEntrega?: boolean }` — chaves desconhecidas recusadas.
3. Writer `salvarOsConfigV3(storeId, cfg)`: `requireEnterpriseWith(p.admin.configuracoes)`,
   escopo por `storeId`, auditoria (antes/depois), revalidate. Leitura com fallback aos padrões.
4. Ordem: código que LÊ tolera coluna ausente (try/catch → padrões) **antes** da migration;
   migration aplicada com `prisma migrate deploy` em janela; writer liberado depois.

## Rollback
`ALTER TABLE "store_settings" DROP COLUMN "osConfig";` — sem dependência de outras tabelas.

## BE-08
Não há definição de BE-08 em nenhum artefato versionado (repo, histórico git, evidências C1–C5).
O handoff do GOAL 005 que o define não está no repositório. Sem definição, não há o que
implementar com segurança: **pendente de definição de produto**.
