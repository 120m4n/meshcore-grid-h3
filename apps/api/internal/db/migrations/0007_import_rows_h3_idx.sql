-- 0007: recomputeCellAggregate consulta import_rows por celda al aprobar/revocar un lote.
-- Solo un índice (aditivo, idempotente); no toca datos.
CREATE INDEX IF NOT EXISTS idx_import_rows_h3 ON import_rows(h3_index);
