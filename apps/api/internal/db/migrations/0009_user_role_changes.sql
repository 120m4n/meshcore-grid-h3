-- 0009: auditoría de cambios de rol (quién promovió/degradó a quién). Aditiva e idempotente;
-- no toca `users`. Las filas nunca se borran.
CREATE TABLE IF NOT EXISTS user_role_changes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL REFERENCES users(id),
    old_role   TEXT NOT NULL,
    new_role   TEXT NOT NULL,
    changed_by TEXT NOT NULL REFERENCES users(id),
    changed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_user_role_changes_user ON user_role_changes(user_id);
