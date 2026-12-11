-- Tokens de servicio: credencial de larga duración para sistemas externos que solo pueden
-- enviar reportes (POST /reports). Se guarda únicamente el hash SHA-256; el token en claro se
-- muestra una vez al crearlo. Cada token tiene su propio usuario "bot" para distinguir sus reportes.
-- Aditiva e idempotente.
CREATE TABLE IF NOT EXISTS service_tokens (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    token_hash   TEXT NOT NULL UNIQUE,
    user_id      TEXT NOT NULL REFERENCES users(id),
    created_by   TEXT NOT NULL REFERENCES users(id),
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    last_used_at TEXT,
    revoked_at   TEXT
);
