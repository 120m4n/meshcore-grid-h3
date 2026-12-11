# CLAUDE.md — apps/api

Guía específica del backend (Go). Ver también el `CLAUDE.md` raíz del
repo para contexto general y la política de preservación de datos.

## Commands

```bash
cd apps/api
go mod tidy                        # requiere acceso a proxy.golang.org
DB_PATH=./meshcore.db go run ./cmd/api   # sirve en :8080 por defecto
go build -o /out/api ./cmd/api
go vet ./...
```

Requiere `CGO_ENABLED=1` (mattn/go-sqlite3 compila SQLite vía cgo; solo
necesita un compilador C, sin dependencias del sistema).

No hay suite de tests todavía (`go test ./...` no encontrará nada útil).

## Architecture

### Capas estándar Gin, sin framework de inyección de dependencias

`cmd/api/main.go` conecta la DB, corre migraciones y construye el router.
`internal/router/router.go` es el único lugar donde se cablean rutas —
inyecta `*sql.DB` y `config.Config` directo en cada handler (sin interfaces
de repositorio ni capa de servicio separada). Los handlers hacen SQL
inline con `database/sql`. Grupos de rutas en `/api/v1`:

- Públicas: `POST /auth/register`, `POST /auth/login`,
  `POST /auth/invite-codes/validate`, `GET /cells`.
- Autenticadas (`middleware.RequireAuth`, JWT en header `Authorization: Bearer`):
  `GET /me`, `POST /reports`.
- Admin (además `middleware.RequireAdmin`, chequea claim `role` del JWT):
  `GET /admin/reports`, `PATCH /admin/reports/:id`, `GET /admin/export.csv`,
  `POST /admin/invite-codes`, `GET /admin/invite-codes`,
  `PATCH /admin/cells/:h3_index/score`, `DELETE /admin/cells/:h3_index/score`.

### Registro por invitación, no abierto

`POST /auth/register` exige un `invite_code` válido (8 chars, un solo
uso, TTL 72h) — no existe registro walk-in. `InviteHandler.Generate`
(admin-only) crea códigos; `InviteHandler.Validate` (público) los
pre-valida sin consumirlos, para que el form de `/register` muestre los
campos de cuenta solo después de un código bueno. El consumo real pasa
dentro de la misma transacción que el `INSERT INTO users` en
`AuthHandler.Register` (`UPDATE ... WHERE used_at IS NULL`) — evita que
dos registros concurrentes gasten el mismo código dos veces. Además hay
un honeypot (`website`, campo oculto fuera de pantalla en el form real)
y rate limiting por IP en memoria (`middleware.RateLimit`, sin Redis —
pensado para un solo contenedor) sobre `/auth/*` y de forma más laxa
sobre toda `/api/v1`. `WEB_ORIGIN` (env) reemplaza el viejo
`AllowAllOrigins: true` de CORS; `WEB_ORIGIN=*` es el escape hatch
explícito para dev local.

### Override manual de `score_pct` por un admin — "fijado", no una escritura de una sola vez

`PATCH /admin/cells/:h3_index/score` (`AdminHandler.UpdateCellScore`)
deja que un admin corrija a mano la intensidad de señal mostrada de una
celda (0-100%). No es un simple `UPDATE` puntual: la fila se guarda en
`cell_overrides` (tabla nueva, no una columna en `cell_agg` — ver
`0004_cell_overrides.sql`) y `recomputeCellAggregate` la respeta en
cada recálculo posterior — aprobar/rechazar otro reporte de esa celda
YA NO pisa el valor fijado, aunque sí sigue actualizando
`report_count`/`last_report_at` con datos reales (son informativos, no
lo que se está corrigiendo). `DELETE /admin/cells/:h3_index/score`
borra el override y fuerza un recálculo inmediato — puede hacer
desaparecer la celda del mapa si no le quedan reportes aprobados
reales, mismo comportamiento que si nunca hubiera tenido override.

### `plus_code` en `cell_agg`: calculado al servir, no una columna

Cada fila de `GET /cells` incluye `plus_code` — el plus code (nivel 10)
del **centro geográfico de la celda H3**, no el de ningún reporte en
particular (una celda puede tener reportes aprobados en varias
ubicaciones/plus codes distintos, ver `GET /cells/:h3/origins`, así que
no hay un origen "canónico" entre ellos). Se calcula al vuelo en
`CellHandler.List` vía `h3util.CellPlusCode` (puro, determinístico a
partir del h3_index) — no vive en la tabla `cell_agg`. Es más fácil de
recordar/tipear que un h3_index, así que la tabla "Celdas activas" de
`/admin` lo usa como campo de filtro.

### El dato clave: `reports` (historial) vs `cell_agg` (materializada, lo que ve el público)

Cada envío de reporte queda como fila permanente en `reports` con estado
`pending`. Solo cuando un admin hace `PATCH /admin/reports/:id` con
`approved`/`rejected` (`AdminHandler.ReviewReport` en `admin_handler.go`),
el backend recalcula `cell_agg` para esa celda H3 en
`recomputeCellAggregate` — promedia `signal_quality` de los reportes
aprobados de esa celda a un `score_pct` 0-100, o borra la fila si ya no
queda ninguno aprobado. `GET /cells` (consumido por el mapa) lee
únicamente `cell_agg`, nunca agrega en caliente sobre `reports`. Si tocas
la lógica de scoring o agregación, este es el único punto de recálculo —
no hay triggers de SQLite ni cron.

### H3 siempre se recalcula en el servidor

`internal/h3util/h3.go` es la única fuente de verdad para resolver
lat/lon → índice H3. `ReportHandler.Create` nunca confía en un
`h3_index` que pudiera mandar el cliente: siempre llama
`h3util.CellFromLatLon` con la resolución de `Config.H3Resolution`
(env `H3_RESOLUTION`, default 8). Entrada acepta coords O plus code
(`open-location-code`), nunca ambos — `ResolveLatLon` decide cuál usar.

### Sin extensión espacial en SQLite — geometría como texto plano

`cell_agg.geom_wkt` es un `TEXT` con un `POLYGON((lon lat, ...))`
calculado en Go desde el boundary del hexágono H3
(`h3util.CellBoundaryWKT`), no una columna espacial de SQLite. Solo se
usa para `GET /admin/export.csv` (para quien necesite abrir las celdas en
QGIS vía "Añadir capa de texto delimitado"). El mapa Leaflet en el
frontend recalcula el boundary del hexágono client-side con `h3-js`
(`h3.cellToBoundary`), no consume `geom_wkt`.

### Validación de coordenadas

`h3util.ResolveLatLon` rechaza (400) coords o plus codes fuera de Colombia (`InColombia`:
finito, lat -5..14, lon -82..-66; igual a `COLOMBIA_BOUNDS` del frontend). Red de
seguridad en la base: migración `0008` (triggers `BEFORE INSERT` en `reports` e
`import_rows`, ±90/±180) para scripts o SQL directo que se saltan la API.

### Tokens de servicio (sistemas externos)

`POST/GET /admin/service-tokens` y `DELETE /admin/service-tokens/:id` (migración `0010`,
tabla `service_tokens`). Token `mcs_…` de larga duración que solo se guarda como SHA-256; se
muestra una vez al crearlo. Cada token tiene su usuario bot (`bot-xxxx@service.invalid`, sin
contraseña utilizable). `middleware.RequireUserOrService` lo acepta **solo** en `POST /reports`
(rol fijo `user`, no llega a `/admin` ni `/me`); revocar surte efecto al instante. Los reportes
siguen `pending`. Guía para integradores: `docs/INTEGRACION_REPORTES_AUTOMATICOS.md`.

### Gestión de usuarios (admin)

`GET /admin/users` (sin `password_hash`; `mine` marca al propio admin) y
`PATCH /admin/users/:id/role` (`user|admin`). Un admin no cambia su propio rol, así que
siempre queda al menos uno. Cada cambio se audita en `user_role_changes` (migración `0009`,
aditiva). El rol viaja en el JWT: el afectado debe volver a iniciar sesión (un admin degradado
conserva el acceso hasta que su token expire). UI: sección «Usuarios» de `/admin`
(`lib/admin/users.ts`).

`POST /admin/users/:id/password` genera una contraseña temporal de 12 caracteres, la guarda
con bcrypt y la devuelve una sola vez en la respuesta (no se registra en ningún lado). No se
puede resetear la propia. Las sesiones abiertas del afectado siguen vigentes hasta que expire su JWT.

### Migraciones

`internal/db/migrations/*.sql` se embeben con `//go:embed` y se aplican
en orden alfabético en cada arranque (`db.Migrate`), sin tabla de versión
ni framework de migraciones — cada archivo debe ser idempotente
(`CREATE TABLE IF NOT EXISTS`). Nueva migración = nuevo archivo numerado
`000N_*.sql`.

### Importación de CSV de saltos: otra vía (diferida) de alimentar `cell_agg`

El CSV no es una capa aparte: sus registros terminan en las mismas celdas
que los reportes (ambos miden calidad de señal, por métodos distintos).
`POST /imports` (autenticado, multipart `file`, 5 MB) guarda un lote en
`import_batches` + `import_rows` (migraciones `0006`/`0007`, aditivas) con
estado `pending`; el servidor revalida el CSV (`parseImportCSV`, contrato en
`apps/web/docs/import-contract.md`), ignora `texto`, deduplica por
`(remitente, lat, lon)` y calcula H3 él mismo. `PATCH /admin/imports/:id`
(`pending→approved|rejected`, `approved→revoked`) deja
`reviewed_by/reviewed_at/review_note`; nadie aprueba su propio lote y nunca se
borran filas.

Al aprobar/revocar, en la **misma transacción** que el cambio de estado, se
llama `recomputeCellAggregate` para cada celda del lote. Esa función suma,
junto a los reportes aprobados, un **reporte virtual por registro único**
(`approvedUniqueImportRows`, dedupe entre lotes, gana el peor `saltos`) con
la calidad de `importQualitySQL`: 0 saltos=excelente, 1=buena, 2+=débil,
sin dato=buena. Un solo `score_pct` por celda (respeta `cell_overrides`);
`report_count` cuenta solo reportes reales y `GET /cells` agrega
`import_records`/`import_saltos` calculados al servir. `DeleteCell` solo
revoca reportes: los datos CSV se quitan revocando el lote.
`GET /imports/mine`, `GET /imports/mine/cells` (mis lotes pendientes, para
verlos con estilo «no aprobado») y `GET /admin/imports[/:id/cells]` son de
solo lectura. `outside_area` cuenta filas fuera del rectángulo de Colombia.
Tests: `import_handler_test.go`.
