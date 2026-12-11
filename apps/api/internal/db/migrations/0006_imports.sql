-- 0006_imports.sql — importación de CSV de saltos (coordenadas_todas.csv).
-- Solo tablas nuevas e idempotentes: no toca reports/cell_agg ni sus filas.
-- Alcance: toda Colombia (outside_count = filas fuera del rectángulo de Colombia).
-- Flujo: un usuario sube el CSV (queda 'pending'), un admin lo aprueba/rechaza
-- (reviewed_by/reviewed_at), y solo los lotes 'approved' alimentan la agregación.
-- Nunca se borran filas: un lote aprobado se revoca ('revoked').
CREATE TABLE IF NOT EXISTS import_batches (
    id             TEXT PRIMARY KEY,
    uploader_id    TEXT NOT NULL REFERENCES users(id),
    filename       TEXT NOT NULL,
    sha256         TEXT NOT NULL,
    row_count      INTEGER NOT NULL,           -- filas únicas guardadas
    duplicates     INTEGER NOT NULL DEFAULT 0, -- filas descartadas por dedupe en el archivo
    rejected_count INTEGER NOT NULL DEFAULT 0, -- filas inválidas (no guardadas)
    outside_count  INTEGER NOT NULL DEFAULT 0, -- filas fuera del área de Santander
    min_lat        REAL NOT NULL,
    max_lat        REAL NOT NULL,
    min_lon        REAL NOT NULL,
    max_lon        REAL NOT NULL,
    status         TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','approved','rejected','revoked')),
    reviewed_by    TEXT REFERENCES users(id),
    reviewed_at    TEXT,
    review_note    TEXT,
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- El mismo archivo no puede estar dos veces vivo; uno rechazado/revocado sí se puede reenviar.
CREATE UNIQUE INDEX IF NOT EXISTS idx_import_batches_live_sha
    ON import_batches(sha256) WHERE status IN ('pending','approved');
CREATE INDEX IF NOT EXISTS idx_import_batches_status ON import_batches(status);
CREATE INDEX IF NOT EXISTS idx_import_batches_uploader ON import_batches(uploader_id);

CREATE TABLE IF NOT EXISTS import_rows (
    batch_id   TEXT NOT NULL REFERENCES import_batches(id),
    remitente  TEXT NOT NULL,
    fecha_hora TEXT NOT NULL,
    lat        REAL NOT NULL,
    lon        REAL NOT NULL,
    saltos     INTEGER,                        -- NULL = sin dato
    h3_index   TEXT NOT NULL                   -- siempre calculado en el servidor
);
CREATE INDEX IF NOT EXISTS idx_import_rows_batch ON import_rows(batch_id);
