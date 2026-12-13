BEGIN;
SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "stock_physical_ledger_lines" ADD COLUMN     "atomicCommandId" TEXT,
ALTER COLUMN "movementId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "stock_position_holds" ADD COLUMN     "paymentCleared" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "stock_atomic_cohorts" (
    "storeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_atomic_cohorts_pkey" PRIMARY KEY ("productId","storeId")
);

-- CreateTable
CREATE TABLE "stock_atomic_balances" (
    "positionId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "openingBase" BIGINT NOT NULL,
    "physicalBase" BIGINT NOT NULL,
    "marginBase" BIGINT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "stock_atomic_balances_pkey" PRIMARY KEY ("positionId")
);

-- CreateTable
CREATE TABLE "stock_atomic_commands" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "intentDigest" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "txTag" TEXT NOT NULL,
    "warehouseId" TEXT,
    "legacyDelta" INTEGER,
    "legacyOrigin" TEXT,
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_atomic_commands_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_atomic_balance_scope_key" ON "stock_atomic_balances"("storeId", "productId", "positionId");

-- CreateIndex
CREATE INDEX "stock_atomic_pending_idx" ON "stock_atomic_commands"("storeId", "productId", "txTag");

-- CreateIndex
CREATE UNIQUE INDEX "stock_atomic_commands_storeId_key_key" ON "stock_atomic_commands"("storeId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "stock_atomic_command_scope_key" ON "stock_atomic_commands"("id", "storeId", "productId");

-- CreateIndex
DROP INDEX "stock_ledger_movement_position_key";
CREATE UNIQUE INDEX "stock_ledger_movement_position_key" ON "stock_physical_ledger_lines"("storeId", "movementId", "positionId")
  WHERE "atomicCommandId" IS NULL;
CREATE UNIQUE INDEX "stock_atomic_line_position_key" ON "stock_physical_ledger_lines"("atomicCommandId", "positionId")
  WHERE "atomicCommandId" IS NOT NULL AND "originalId" IS NULL;
CREATE UNIQUE INDEX "stock_atomic_line_original_key" ON "stock_physical_ledger_lines"("atomicCommandId", "positionId", "originalId");

-- AddForeignKey
ALTER TABLE "stock_physical_ledger_lines" ADD CONSTRAINT "stock_physical_ledger_lines_atomicCommandId_storeId_produc_fkey" FOREIGN KEY ("atomicCommandId", "storeId", "productId") REFERENCES "stock_atomic_commands"("id", "storeId", "productId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_atomic_cohorts" ADD CONSTRAINT "stock_atomic_cohorts_productId_storeId_fkey" FOREIGN KEY ("productId", "storeId") REFERENCES "stock_position_products"("productId", "storeId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_atomic_balances" ADD CONSTRAINT "stock_atomic_balances_storeId_productId_positionId_fkey" FOREIGN KEY ("storeId", "productId", "positionId") REFERENCES "stock_positions"("storeId", "productId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_atomic_balances" ADD CONSTRAINT "stock_atomic_balances_storeId_productId_fkey" FOREIGN KEY ("storeId", "productId") REFERENCES "stock_atomic_cohorts"("storeId", "productId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_atomic_commands" ADD CONSTRAINT "stock_atomic_commands_storeId_productId_fkey" FOREIGN KEY ("storeId", "productId") REFERENCES "stock_atomic_cohorts"("storeId", "productId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- A ativação fica restrita a um banco de fixture e à autorização local da transação.
CREATE FUNCTION stock_atomic_lab() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT current_database() ~ '^omni_stock_position(_[a-z0-9]{1,24})?$'
    AND coalesce(current_setting('omni.stock_position_fixture', true), '') ~ '^[a-f0-9]{32}$'
$$;

CREATE FUNCTION stock_atomic_authorized() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT stock_atomic_lab() AND coalesce(current_setting('omni.stock_atomic_auth', true), '')
    = current_setting('omni.stock_position_fixture', true)
$$;

CREATE FUNCTION stock_atomic_has_cohort(sid text, pid text) RETURNS boolean LANGUAGE sql VOLATILE AS $$
  SELECT EXISTS (SELECT 1 FROM stock_atomic_cohorts WHERE "storeId" = sid AND "productId" = pid)
$$;

CREATE FUNCTION stock_atomic_pending(sid text, pid text, mode text DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT stock_atomic_authorized() AND EXISTS (
    SELECT 1 FROM stock_atomic_commands
    WHERE "storeId" = sid AND "productId" = pid AND "txTag" = pg_current_xact_id_if_assigned()::text
      AND "result" IS NULL AND (mode IS NULL OR "kind" = mode)
  )
$$;

ALTER TABLE stock_atomic_balances ADD CONSTRAINT stock_atomic_balance_ck CHECK (
  "openingBase" >= 0 AND "physicalBase" >= 0 AND "marginBase" >= 0 AND "revision" > 0
);
ALTER TABLE stock_atomic_commands ADD CONSTRAINT stock_atomic_command_ck CHECK (
  "intentDigest" ~ '^[0-9a-f]{64}$' AND length(btrim("key")) > 0
  AND (("warehouseId" IS NULL AND "legacyDelta" IS NULL AND "legacyOrigin" IS NULL)
    OR ("warehouseId" IS NOT NULL AND "legacyDelta" <> 0 AND "legacyOrigin" IS NOT NULL))
);

ALTER TABLE stock_position_holds DROP CONSTRAINT stock_hold_foundation_disabled_ck;
ALTER TABLE stock_position_holds ADD CONSTRAINT stock_atomic_hold_amounts_ck CHECK (
  "quantityBase" > 0 AND "consumedBase" >= 0 AND "releasedBase" >= 0 AND "revision" > 0
  AND "consumedBase"::numeric + "releasedBase"::numeric <= "quantityBase"
  AND CASE "state"
    WHEN 'PROPOSED' THEN "consumedBase" = 0 AND "releasedBase" = 0
    WHEN 'ACTIVE' THEN "consumedBase"::numeric + "releasedBase"::numeric < "quantityBase"
    WHEN 'CONSUMED' THEN "consumedBase" = "quantityBase" AND "releasedBase" = 0
    WHEN 'RELEASED' THEN "consumedBase"::numeric + "releasedBase"::numeric = "quantityBase" AND "releasedBase" > 0
  END
);

ALTER TABLE stock_physical_ledger_lines DROP CONSTRAINT stock_physical_movement_ck;
ALTER TABLE stock_physical_ledger_lines ADD CONSTRAINT stock_atomic_ledger_ck CHECK (
  "deltaBase" <> 0 AND "originalId" IS DISTINCT FROM "id"
  AND "evidenceDigest" ~ '^[a-f0-9]{64}$' AND "inputDigest" ~ '^[a-f0-9]{64}$'
  AND length(btrim("origin")) > 0 AND length(btrim("evidenceRef")) > 0 AND length(btrim("attributedBy")) > 0
  AND ("origin" NOT IN ('cancelamento_pdv', 'devolucao') OR ("originalId" IS NOT NULL AND "deltaBase" > 0))
  AND ("atomicCommandId" IS NULL OR "origin" <> 'troca_entrada' OR ("originalId" IS NOT NULL AND "deltaBase" > 0))
  AND ("origin" <> 'correcao_pdv' OR "deltaBase" < 0 OR "originalId" IS NOT NULL)
  AND (("atomicCommandId" IS NULL AND "movementId" IS NOT NULL AND "sourceMeasure" = 'UN')
    OR ("atomicCommandId" IS NOT NULL AND (("sourceMeasure" = 'UN' AND "movementId" IS NOT NULL)
      OR ("sourceMeasure" IN ('KG','G') AND "movementId" IS NULL))))
);

CREATE FUNCTION stock_atomic_guard_legacy() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  before_row jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  after_row jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  sid text := coalesce(after_row->>'storeId', before_row->>'storeId');
  pid text;
  old_pid text;
  warehouse text;
  delta_value numeric;
  row_origin text;
  scope_changed boolean;
BEGIN
  IF TG_TABLE_NAME = 'estoque_produtos' THEN
    pid := after_row->>'id';
    old_pid := before_row->>'id';
    IF TG_OP = 'UPDATE' AND (after_row - ARRAY['stock','active','metadata','storeId','id']) IS NOT NULL
      AND (after_row->'stock', after_row->'active', after_row->'metadata', after_row->'storeId', after_row->'id')
       IS NOT DISTINCT FROM (before_row->'stock', before_row->'active', before_row->'metadata', before_row->'storeId', before_row->'id')
    THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' AND (after_row->'active', after_row->'metadata') IS DISTINCT FROM (before_row->'active', before_row->'metadata')
      AND stock_atomic_has_cohort(before_row->>'storeId', old_pid) THEN RAISE EXCEPTION 'stock_atomic_catalog_fence'; END IF;
    delta_value := (after_row->>'stock')::numeric - (before_row->>'stock')::numeric;
  ELSIF TG_TABLE_NAME = 'produto_depositos' THEN
    pid := after_row->>'produtoId';
    old_pid := before_row->>'produtoId';
    warehouse := after_row->>'depositoId';
    delta_value := (after_row->>'quantidade')::numeric - coalesce((before_row->>'quantidade')::numeric, 0);
  ELSE
    pid := after_row->>'produtoId';
    old_pid := before_row->>'produtoId';
    delta_value := (after_row->>'quantidade')::numeric;
    row_origin := after_row->>'origem';
  END IF;

  scope_changed := TG_OP = 'UPDATE' AND ((after_row->>'storeId', pid) IS DISTINCT FROM (before_row->>'storeId', old_pid)
    OR (TG_TABLE_NAME = 'produto_depositos' AND warehouse IS DISTINCT FROM before_row->>'depositoId'));
  IF scope_changed AND stock_atomic_has_cohort(before_row->>'storeId', old_pid) THEN RAISE EXCEPTION 'stock_atomic_legacy_scope'; END IF;

  -- Escritor antigo concorrente com matrícula: falha imediatamente em vez de esperar segurando uma linha.
  IF stock_atomic_lab() AND sid IS NOT NULL AND NOT pg_try_advisory_xact_lock(hashtextextended('stock-position:' || sid, 0)) THEN
    RAISE EXCEPTION 'stock_atomic_legacy_concurrent' USING ERRCODE = '40001';
  END IF;
  IF NOT stock_atomic_has_cohort(sid, coalesce(pid, old_pid)) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' OR scope_changed OR (TG_TABLE_NAME = 'movimentacoes_estoque' AND TG_OP <> 'INSERT') THEN
    RAISE EXCEPTION 'stock_atomic_legacy_fence';
  END IF;
  IF TG_TABLE_NAME = 'produto_depositos' AND TG_OP = 'UPDATE' AND delta_value = 0 THEN RETURN NEW; END IF;
  IF NOT stock_atomic_authorized() OR NOT EXISTS (
    SELECT 1 FROM stock_atomic_commands c
    WHERE c."storeId" = sid AND c."productId" = pid AND c."result" IS NULL
      AND c."txTag" = pg_current_xact_id_if_assigned()::text AND c."legacyDelta" = delta_value
      AND (TG_TABLE_NAME <> 'produto_depositos' OR c."warehouseId" = warehouse)
      AND (TG_TABLE_NAME <> 'movimentacoes_estoque' OR (c."legacyOrigin" = row_origin AND c."key" = after_row->>'idempotencyKey'))
  ) THEN RAISE EXCEPTION 'stock_atomic_legacy_fence'; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER stock_atomic_product_fence BEFORE INSERT OR UPDATE OR DELETE ON estoque_produtos
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_guard_legacy();
CREATE TRIGGER stock_atomic_depot_balance_fence BEFORE INSERT OR UPDATE OR DELETE ON produto_depositos
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_guard_legacy();
CREATE TRIGGER stock_atomic_legacy_ledger_fence BEFORE INSERT OR UPDATE OR DELETE ON movimentacoes_estoque
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_guard_legacy();

CREATE FUNCTION stock_atomic_guard_core() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  j jsonb := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  sid text := j->>'storeId';
  pid text := j->>'productId';
BEGIN
  IF TG_TABLE_NAME = 'stock_positions' THEN
    IF stock_atomic_has_cohort(sid, pid) OR (TG_OP = 'UPDATE' AND stock_atomic_has_cohort(OLD."storeId", OLD."productId")) THEN
      RAISE EXCEPTION 'stock_atomic_position_fence';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_TABLE_NAME = 'stock_position_holds' THEN
    IF NOT stock_atomic_has_cohort(sid, pid) AND (TG_OP <> 'UPDATE' OR NOT stock_atomic_has_cohort(OLD."storeId", OLD."productId")) THEN
      IF (j->>'state') IN ('ACTIVE','CONSUMED') OR (j->>'consumedBase')::bigint <> 0 THEN
        RAISE EXCEPTION 'stock_hold_foundation_disabled_ck';
      END IF;
      IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
    END IF;
    IF TG_OP = 'DELETE' OR NOT stock_atomic_pending(sid, pid) OR NOT EXISTS (
      SELECT 1 FROM stock_atomic_balances b WHERE b."storeId" = sid AND b."productId" = pid AND b."positionId" = j->>'positionId'
    ) THEN RAISE EXCEPTION 'stock_atomic_hold_fence'; END IF;
    IF TG_OP = 'UPDATE' AND (
      (to_jsonb(NEW) - ARRAY['consumedBase','releasedBase','state','revision','updatedAt','paymentCleared'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['consumedBase','releasedBase','state','revision','updatedAt','paymentCleared'])
      OR (NEW."paymentCleared" IS DISTINCT FROM OLD."paymentCleared"
        AND NOT stock_atomic_pending(sid, pid, 'RECONCILE_PAYMENT'))
    ) THEN
      RAISE EXCEPTION 'stock_atomic_hold_identity';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'stock_physical_ledger_lines' THEN
    IF j->>'atomicCommandId' IS NULL THEN
      IF stock_atomic_has_cohort(sid, pid) THEN RAISE EXCEPTION 'stock_atomic_position_fence'; END IF;
      RETURN NEW;
    END IF;
    IF NOT stock_atomic_authorized() OR NOT EXISTS (
      SELECT 1 FROM stock_atomic_commands c JOIN stock_atomic_balances b
      ON b."storeId" = c."storeId" AND b."productId" = c."productId"
      JOIN stock_positions p ON p."id" = b."positionId"
      WHERE c."id" = j->>'atomicCommandId' AND c."storeId" = sid AND c."productId" = pid
        AND c."txTag" = pg_current_xact_id_if_assigned()::text AND c."result" IS NULL
        AND b."positionId" = j->>'positionId'
        AND (p."unit" = 'UNIT') = (j->>'sourceMeasure' = 'UN')
    ) THEN RAISE EXCEPTION 'stock_atomic_physical_ledger_fence'; END IF;
    RETURN NEW;
  END IF;
  IF NOT stock_atomic_authorized() OR TG_OP = 'DELETE' THEN RAISE EXCEPTION 'stock_atomic_laboratory_only'; END IF;
  IF TG_TABLE_NAME = 'stock_atomic_cohorts' AND TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'stock_atomic_cohort_immutable'; END IF;
  IF TG_TABLE_NAME = 'stock_atomic_balances' AND TG_OP = 'UPDATE' THEN
    IF NOT stock_atomic_pending(sid, pid) OR (to_jsonb(NEW) - ARRAY['physicalBase','revision']) IS DISTINCT FROM
      (to_jsonb(OLD) - ARRAY['physicalBase','revision']) OR NEW."revision" <> OLD."revision" + 1 THEN
      RAISE EXCEPTION 'stock_atomic_balance_fence';
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'stock_atomic_commands' THEN
    IF j->>'txTag' IS DISTINCT FROM pg_current_xact_id_if_assigned()::text OR
      (TG_OP = 'INSERT' AND j->>'result' IS NOT NULL) OR
      (TG_OP = 'UPDATE' AND (OLD."result" IS NOT NULL OR NEW."result" IS NULL
        OR (to_jsonb(NEW) - 'result') IS DISTINCT FROM (to_jsonb(OLD) - 'result'))) THEN
      RAISE EXCEPTION 'stock_atomic_command_immutable';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER stock_atomic_cohort_guard BEFORE INSERT OR UPDATE OR DELETE ON stock_atomic_cohorts
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_guard_core();
CREATE TRIGGER stock_atomic_balance_guard BEFORE INSERT OR UPDATE OR DELETE ON stock_atomic_balances
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_guard_core();
CREATE TRIGGER stock_atomic_command_guard BEFORE INSERT OR UPDATE OR DELETE ON stock_atomic_commands
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_guard_core();
CREATE TRIGGER stock_atomic_position_guard BEFORE INSERT OR UPDATE OR DELETE ON stock_positions
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_guard_core();
CREATE TRIGGER stock_atomic_hold_guard BEFORE INSERT OR UPDATE OR DELETE ON stock_position_holds
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_guard_core();
CREATE TRIGGER stock_atomic_physical_guard BEFORE INSERT ON stock_physical_ledger_lines
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_guard_core();

-- Um erro na atualização das projeções ou uma exceção engolida não pode deixar comando pendente.
CREATE FUNCTION stock_atomic_complete_command() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM stock_atomic_commands WHERE "id" = NEW."id" AND "result" IS NULL) THEN
    RAISE EXCEPTION 'stock_atomic_unfinished_command';
  END IF;

  IF EXISTS (
    SELECT 1 FROM stock_atomic_balances b
    WHERE b."storeId" = NEW."storeId" AND b."productId" = NEW."productId"
      AND (b."physicalBase" < coalesce((
        SELECT sum(h."quantityBase" - h."consumedBase" - h."releasedBase") FROM stock_position_holds h
        WHERE h."positionId" = b."positionId" AND h."state" = 'ACTIVE'
      ), 0) OR b."physicalBase" <> b."openingBase" + coalesce((
        SELECT sum(l."deltaBase") FROM stock_physical_ledger_lines l
        WHERE l."positionId" = b."positionId" AND l."atomicCommandId" IS NOT NULL
      ), 0))
  ) THEN RAISE EXCEPTION 'stock_atomic_balance_reconciliation'; END IF;

  IF EXISTS (
    SELECT 1 FROM stock_atomic_balances b JOIN stock_positions p ON p."id" = b."positionId"
    WHERE b."storeId" = NEW."storeId" AND b."productId" = NEW."productId" AND p."apparatusId" IS NOT NULL
    GROUP BY p."apparatusId" HAVING sum(b."physicalBase") > 1
  ) THEN RAISE EXCEPTION 'stock_atomic_serial_projection'; END IF;

  IF EXISTS (SELECT 1 FROM stock_position_products WHERE "storeId" = NEW."storeId"
    AND "productId" = NEW."productId" AND "unit" = 'UNIT') THEN
    IF EXISTS (
      SELECT 1 FROM estoque_produtos p WHERE p."id" = NEW."productId" AND p."storeId" = NEW."storeId"
      AND p."stock" <> (SELECT coalesce(sum(b."physicalBase"), 0) FROM stock_atomic_balances b
        WHERE b."storeId" = NEW."storeId" AND b."productId" = NEW."productId")
    ) OR EXISTS (
      SELECT 1 FROM (
        SELECT p."warehouseId" AS wh, sum(b."physicalBase") AS qty
        FROM stock_atomic_balances b JOIN stock_positions p ON p."id" = b."positionId"
        WHERE b."storeId" = NEW."storeId" AND b."productId" = NEW."productId" GROUP BY p."warehouseId"
      ) physical FULL JOIN (
        SELECT d."depositoId" AS wh, d."quantidade" AS qty FROM produto_depositos d
        WHERE d."storeId" = NEW."storeId" AND d."produtoId" = NEW."productId"
      ) legacy USING (wh) WHERE coalesce(physical.qty, 0) <> coalesce(legacy.qty, 0)
    ) THEN RAISE EXCEPTION 'stock_atomic_legacy_projection'; END IF;
  END IF;

  IF NEW."legacyDelta" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM stock_physical_ledger_lines l
    JOIN movimentacoes_estoque m ON m."id" = l."movementId"
    WHERE l."atomicCommandId" = NEW."id" AND m."idempotencyKey" = NEW."key" AND m."quantidade" = NEW."legacyDelta"
    GROUP BY m."id" HAVING sum(l."deltaBase") = NEW."legacyDelta"
  ) THEN RAISE EXCEPTION 'stock_atomic_ledger_projection'; END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER stock_atomic_completed_guard AFTER INSERT ON stock_atomic_commands
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION stock_atomic_complete_command();

CREATE FUNCTION stock_atomic_catalog_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  o jsonb := to_jsonb(OLD);
  n jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(NEW) END;
  sid text := o->>'storeId';
  item_id text := o->>'id';
BEGIN
  IF TG_TABLE_NAME = 'depositos' THEN
    IF TG_OP = 'UPDATE' AND (n - ARRAY['ativo','storeId','id','principal']) IS NOT NULL
      AND (n->'ativo', n->'storeId', n->'id', n->'principal') IS NOT DISTINCT FROM (o->'ativo', o->'storeId', o->'id', o->'principal')
    THEN RETURN NEW; END IF;
    IF EXISTS (SELECT 1 FROM stock_positions p JOIN stock_atomic_balances b ON b."positionId" = p."id"
      WHERE p."storeId" = sid AND p."warehouseId" = item_id) THEN RAISE EXCEPTION 'stock_atomic_warehouse_fence'; END IF;
  ELSIF TG_TABLE_NAME = 'vestuario_variantes' THEN
    IF EXISTS (SELECT 1 FROM stock_positions p JOIN stock_atomic_balances b ON b."positionId" = p."id"
      WHERE p."storeId" = sid AND p."variantId" = item_id) THEN RAISE EXCEPTION 'stock_atomic_variant_fence'; END IF;
  ELSIF TG_TABLE_NAME IN ('vestuario_grades','vestuario_grade_tamanhos','vestuario_cores','vestuario_produtos_grade') THEN
    IF EXISTS (
      SELECT 1 FROM stock_positions p JOIN stock_atomic_balances b ON b."positionId" = p."id"
      JOIN vestuario_variantes v ON v."id" = p."variantId" AND v."storeId" = p."storeId"
      WHERE p."storeId" = sid AND (
        (TG_TABLE_NAME = 'vestuario_grades' AND v."gradeId" = item_id)
        OR (TG_TABLE_NAME = 'vestuario_grade_tamanhos' AND v."tamanhoId" = item_id)
        OR (TG_TABLE_NAME = 'vestuario_cores' AND v."corId" = item_id)
        OR (TG_TABLE_NAME = 'vestuario_produtos_grade' AND v."produtoId" = o->>'produtoId')
      )
    ) THEN RAISE EXCEPTION 'stock_atomic_variant_axes_fence'; END IF;
  ELSIF TG_TABLE_NAME = 'aparelhos_identificadores' THEN
    IF EXISTS (SELECT 1 FROM stock_positions p JOIN stock_atomic_balances b ON b."positionId" = p."id"
      WHERE p."storeId" = sid AND p."apparatusId" = o->>'aparelhoId') THEN RAISE EXCEPTION 'stock_atomic_imei_fence'; END IF;
  ELSIF stock_atomic_has_cohort(sid, o->>'produtoId') THEN
    IF TG_OP <> 'UPDATE' OR (n->'storeId', n->'produtoId', n->'id', n->'propriedade') IS DISTINCT FROM
      (o->'storeId', o->'produtoId', o->'id', o->'propriedade') THEN RAISE EXCEPTION 'stock_atomic_device_fence'; END IF;
    IF n->>'status' IS DISTINCT FROM o->>'status' AND NOT (
      stock_atomic_authorized() AND (
        EXISTS (
          SELECT 1 FROM stock_atomic_commands c JOIN stock_physical_ledger_lines l ON l."atomicCommandId" = c."id"
          JOIN stock_positions p ON p."id" = l."positionId"
          WHERE c."storeId" = sid AND c."txTag" = pg_current_xact_id_if_assigned()::text AND p."apparatusId" = item_id
            AND ((o->>'status' IN ('disponivel','reservado') AND n->>'status' NOT IN ('disponivel','reservado') AND l."deltaBase" = -1)
              OR (o->>'status' NOT IN ('disponivel','reservado') AND n->>'status' = 'disponivel' AND l."deltaBase" = 1))
        )
        OR (o->>'status' = 'vendido' AND n->>'status' IN ('em_revisao','devolvido') AND EXISTS (
          SELECT 1 FROM aparelhos_vendas v WHERE v."storeId" = sid AND v."aparelhoId" = item_id
            AND v."status" = CASE WHEN n->>'status' = 'em_revisao' THEN 'cancelada' ELSE 'devolvida' END
            AND v.xmin = pg_current_xact_id_if_assigned()::text::xid
        ))
      )
    ) THEN RAISE EXCEPTION 'stock_atomic_device_fence'; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;

CREATE TRIGGER stock_atomic_warehouse_guard BEFORE UPDATE OR DELETE ON depositos
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_catalog_guard();
CREATE TRIGGER stock_atomic_variant_guard BEFORE UPDATE OR DELETE ON vestuario_variantes
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_catalog_guard();
CREATE TRIGGER stock_atomic_device_guard BEFORE UPDATE OR DELETE ON aparelhos_fisicos
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_catalog_guard();
CREATE TRIGGER stock_atomic_grade_guard BEFORE UPDATE OR DELETE ON vestuario_grades
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_catalog_guard();
CREATE TRIGGER stock_atomic_size_guard BEFORE UPDATE OR DELETE ON vestuario_grade_tamanhos
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_catalog_guard();
CREATE TRIGGER stock_atomic_color_guard BEFORE UPDATE OR DELETE ON vestuario_cores
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_catalog_guard();
CREATE TRIGGER stock_atomic_grade_link_guard BEFORE UPDATE OR DELETE ON vestuario_produtos_grade
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_catalog_guard();
CREATE TRIGGER stock_atomic_imei_guard BEFORE UPDATE OR DELETE ON aparelhos_identificadores
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_catalog_guard();

-- O downgrade também não pode concluir uma venda omitindo por completo o ledger.
CREATE FUNCTION stock_atomic_guard_sale() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM stock_atomic_cohorts WHERE "storeId" = NEW."storeId") THEN RETURN NULL; END IF;
  IF EXISTS (
    SELECT 1 FROM venda_itens i
    WHERE i."vendaId" = NEW."id" AND i."quantidade" > 0
      AND coalesce(btrim(i."inventoryId"), '') <> ''
      AND i."inventoryId" !~ '^__(os_servico|os_pecas|avulso|servico)__'
      AND NOT EXISTS (SELECT 1 FROM estoque_produtos p WHERE p."storeId" = NEW."storeId" AND p."id" = i."inventoryId")
  ) THEN RAISE EXCEPTION 'stock_atomic_sale_identity_fence'; END IF;

  IF EXISTS (
    SELECT 1 FROM venda_itens i JOIN stock_atomic_cohorts c
      ON c."storeId" = NEW."storeId" AND c."productId" = i."inventoryId"
    WHERE i."vendaId" = NEW."id"
    GROUP BY c."productId"
    HAVING sum(i."quantidade") <> coalesce((
      SELECT sum(-l."deltaBase") FROM stock_physical_ledger_lines l
      JOIN stock_atomic_commands cmd ON cmd."id" = l."atomicCommandId"
      JOIN movimentacoes_estoque m ON m."id" = l."movementId"
      WHERE l."storeId" = NEW."storeId" AND l."productId" = c."productId"
        AND cmd."txTag" = pg_current_xact_id_if_assigned()::text
        AND m."origem" = 'pdv' AND m."documento" = NEW."pedidoId"
    ), 0) OR NOT EXISTS (
      SELECT 1 FROM stock_atomic_commands cmd WHERE cmd."storeId" = NEW."storeId"
        AND cmd."txTag" = pg_current_xact_id_if_assigned()::text AND cmd."kind" = 'SALE_RECEIPT'
        AND cmd."result"->'venda'->>'id' = NEW."id"
    )
  ) THEN RAISE EXCEPTION 'stock_atomic_sale_proof_fence'; END IF;
  RETURN NULL;
END $$;

-- A trava no INSERT também serializa a venda que começou antes da matrícula.
CREATE FUNCTION stock_atomic_sale_admission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF stock_atomic_lab() AND NEW."storeId" IS NOT NULL
    AND NOT pg_try_advisory_xact_lock(hashtextextended('stock-position:' || NEW."storeId", 0)) THEN
    RAISE EXCEPTION 'stock_atomic_legacy_concurrent' USING ERRCODE = '40001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION stock_atomic_enrolled_store(sid text) RETURNS boolean LANGUAGE sql VOLATILE AS $$
  SELECT EXISTS (SELECT 1 FROM stock_atomic_cohorts WHERE "storeId" = sid)
$$;

CREATE TRIGGER stock_atomic_sale_admission_guard BEFORE INSERT ON vendas
  FOR EACH ROW EXECUTE FUNCTION stock_atomic_sale_admission();
CREATE CONSTRAINT TRIGGER stock_atomic_sale_fence AFTER INSERT ON vendas
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (stock_atomic_enrolled_store(NEW."storeId"))
  EXECUTE FUNCTION stock_atomic_guard_sale();

COMMIT;
