# CLAUDE.md — apps/web

Guía específica del frontend (Astro). Ver también el `CLAUDE.md` raíz
del repo para contexto general y la política de preservación de datos.

## Commands

```bash
cd apps/web
npm install
npm run dev       # :4321, usa PUBLIC_API_URL de apps/web/.env
npm run build      # build estático a dist/
npm run preview
```

Sin linter/formatter ni tests configurados en `package.json`.

## Architecture

### Sin build de componentes, JS vanilla por página

Cada `.astro` en `src/pages/` es una página standalone con su propio
`<script type="module">` inline que manipula el DOM directamente (sin
React/Vue/frameworks de UI). `src/lib/api.ts` es el único cliente HTTP
compartido — centraliza `fetch`, agrega el JWT desde `localStorage`
(`token`/`role`) y lanza en cualquier respuesta no-2xx. Auth state vive
solo en `localStorage`, chequeado ad-hoc al inicio del script de cada
página (`reportar.astro` y `admin/index.astro` redirigen si falta
token/role). `PUBLIC_API_URL` se inyecta en build time (Astro
`import.meta.env`), fijado por Docker build arg en producción.

### Geolocalización en vivo, no lecturas puntuales

`src/lib/geoWatch.ts` envuelve `navigator.geolocation.watchPosition`
con un filtro anti-drift (descarta lecturas con `accuracy` peor que
`MAX_ACCURACY_M` o que caen dentro del círculo de incertidumbre de la
última posición aceptada) y expone `getLastKnownPosition()`. Tanto el
mapa (`map/geolocation.ts`, modo prueba) como `/reportar` (botón "Usar mi
ubicación") lo consumen — ninguno de los dos vuelve a usar
`getCurrentPosition` puntual para validar dónde está parado el usuario;
en el mapa, los clicks de `testCells.ts`/`realCells.ts` leen la última
posición del watch en vez de pedir un fix GPS nuevo por click. En el
mapa el watch queda corriendo indefinidamente una vez arrancado (nunca
lo detiene el toggle); en `/reportar` sí se detiene al cambiar de
método, al enviar el reporte, o si el usuario edita lat/lon a mano.

### Punto de ubicación con botón 📍 y Kalman

El botón 📍 del toolbar (`toggleUserLocation` en `map/geolocation.ts`) es
el único que pide la ubicación — nunca al cargar la página —, sin
depender del modo prueba (que, al activarse, también la enciende). Dibuja el punto + círculo de error (`accuracy` filtrado, en metros) con
`lib/kalman.ts`. Va por su propio `watchPosition` (sin el tope de 50 m de
`geoWatch.ts`); el watch de `geoWatch.ts` sigue siendo el único que valida
presencia para reportar. El punto es imán (`snapToMeasureTarget`) de ruler
y compass, junto con las repetidoras. Chequeo: `node
--experimental-strip-types src/lib/kalmanCheck.mjs`.

### Punto temporal compartido (`map/tempPoint.ts`)

`tempPointsLayer` guarda un único punto, alimentado por «Ir a coordenadas»,
pulsación larga (500 ms, touch events propios) y shift+click; se ajusta a
una repetidora cercana. Los polígonos de celdas detienen la propagación del
click, por eso llaman a `handleShiftClick` ellos mismos.

### "Activar modo prueba" es un toggle que no toca el GPS

El botón (no-admin) alterna únicamente si el click sobre el mapa
crea/copia una celda de prueba (`isTestModeEnabled()` en
`map/state.ts`) — no prende ni apaga el watch de geolocalización ni el
punto dibujado, que quedan activos de forma permanente desde la primera
activación. `map/testCells.ts` separa el registro del listener
`map.on('click', ...)` (una sola vez, `initTestMode`) del toggle en sí
(`toggleTestMode`) para evitar registrar el listener más de una vez.
Admin no usa este botón: su modo prueba sigue siempre activo, sin GPS,
igual que antes de esta feature.

### Actualización del mapa es manual, no reactiva

`index.astro` carga celdas una vez al entrar y de nuevo solo al pulsar
"Actualizar mapa" (`btn-refresh`) — deliberadamente sin WebSocket ni
polling.

### Alcance geográfico: toda Colombia

`lib/mapBounds.ts` es la única fuente del encuadre (mapa público, selector
de `/reportar` y `/informacion`): vista inicial `CENTER=[4.57,-74.30]` con
`INITIAL_ZOOM=6`, `MIN_ZOOM=5`, `MAX_ZOOM=17` y **sin `maxBounds`** — se
puede panear libremente (la red nació en Santander pero ya no se limita
a él). Al cargar, `loadCells()` hace `fitBounds` a las celdas aceptadas; sin
celdas se queda en la vista de Colombia. `COLOMBIA_BOUNDS` es un rectángulo
holgado usado solo para validar coordenadas escritas a mano
(`map/coordSearch.ts`) y para que `fitBounds` ignore celdas con coordenadas
corruptas (`inColombia`; en la base real hay reportes con lon sin punto decimal,
p.ej. `732842049.0`, que H3 envuelve a otro océano). No limita el paneo.

### Coordenadas: validar en tres capas

`lib/coords.ts` (`parseLatLon`, `checkLatLon`, `fieldError`) es la única puerta para
coordenadas escritas o pegadas (buscador del mapa y `/reportar`, incluido el paste en
lat y lon): acepta coma decimal, paréntesis, `°`, `;`, y rechaza fuera de Colombia, lon sin
punto decimal y lat/lon invertidos. El backend revalida (`h3util.ResolveLatLon` → `InColombia`)
y la migración `0008` pone triggers `BEFORE INSERT` (±90/±180) en `reports` e `import_rows`.
Chequeo: `node --experimental-strip-types src/lib/coordsCheck.mjs`.

### Referencia visual: `image_mock_base.png`

`image_mock_base.png` (raíz del repo) es un mockup de **orientación**
de cómo se ve la app con un mapa base tipo satélite (hexágonos H3
coloreados por señal sobre imagería satelital, leyenda de cobertura,
branding MeshCore). Es guía de estilo/composición, no el objetivo
pixel-perfect a replicar — no implica que el mapa base actual (tiles
OSM estándar) deba cambiar a satélite salvo que se pida explícitamente.

### `/decoder`: decoder público de `tv` (sin login)

`src/pages/decoder.astro` + `src/lib/tvPage.ts` decodifican en el
navegador la salida del comando `tv 0` / `tv <since>` de un repeater
MeshCore (vectores v3 base64url; v1 se acepta con aviso de deprecado): una pestaña por línea válida (máx. 6),
pestaña «Todas» que junta las del mismo sensor, tabla, gráficas SVG con
promedio y mín/máx, y copia de CSV / siguiente consulta. Es pública:
no importa `api.ts`, no lee `token` ni llama a la API, y su enlace
«Decoder TV» en la topbar de `index.astro` queda fuera de la lógica de
auth de `mapPage.ts`. Las preferencias (gráficas on/off, hora local) se
guardan en `localStorage` bajo `meshcore-web.tv-decoder.prefs`.

`src/lib/tv/` (`decoder.ts`, `tabs.ts`, `chart.ts`) es una **copia** de
`tools/tv_decoder/tv_decoder.ts` y `tools/tv_edge_ext/` del repo MeshCore
(120m4n/MeshCore-HJ7RMN); cada archivo indica en su cabecera el commit de
origen y las diferencias. No se editan aquí: para actualizarlos, copiar de
MeshCore y reaplicar esas diferencias. `node src/lib/tv/check.mjs` valida la
copia (decoder, tabs, chart). El alfabeto del vector está pensado para pegarse en
Telegram/WhatsApp: `~` (tachado) ya no lo emite el firmware y aquí solo se
acepta para vectores viejos. **Riesgo menor abierto:** `_` (de base64url) es
cursiva en WhatsApp (`_texto_`); dentro de una palabra normalmente no se
activa, por eso se dejó. Si aparecen cursivas, cambiarlo exige una nueva
`FORMAT_VERSION` en MeshCore y actualizar esta copia. Los estilos de la página viven en un
`<style is:global>` de `decoder.astro` bajo `.tv-page`, porque el SVG de las
gráficas se crea dinámicamente y los estilos con scope de Astro no le
aplican; ahí se revierten reglas globales (`label` en columna, `input` de
44px, `table`/`td` con borde).


### Herramienta «Zona» (`map/zoneTool.ts`, `map/gridSystems.ts`)

Solo para nombrar zonas (luego, repetidoras); no toca reportes ni celdas H3 y
no persiste nada. Switch «Zona» en la topbar: al encenderlo pide la ubicación
(reusa el punto 📍/Kalman vía `onUserLocationUpdate`) y dibuja la huella
(`L.rectangle`, panel `zone`, no interactivo) de la celda Plus Code 8 díg /
Geohash 6 / Maidenhead 8 según el selector; solo redibuja al cambiar de celda.
El buscador (`coordSearch.ts`) acepta lat,lon, Plus Code (`+`), Maidenhead y
geohash; si un texto vale como geohash y Maidenhead gana el que cae en Colombia.
Con el switch apagado el buscador solo vuela al punto. Chequeo: `node
--experimental-strip-types src/lib/map/gridSystemsCheck.mjs`.

### Herramienta «Trace» (`map/traceTool.ts`, `lib/trace/redData.ts`)

Arma un trace de varios tramos para pegar en MeshCore One (hashes de 4 hex separados
por coma, ida y vuelta). Lee `/data/red.json` (contrato v1: `meshcore_telegram/docs/RED_JSON.md`;
prod: `infra/web-data/red.json`, dev: `apps/web/public/data/`; no se commitea, está en
`.gitignore`). El frontend **solo lee**: `redData.ts` (puro) valida, resuelve hashes por prefijo
de `clave`, ordena **sugerencias** (nivel A<B<C, menos saltos, mayor SNR mín.) y une tramos. `red.json`
solo sugiere: el usuario puede encadenar cualquier repetidora (anillos, tramos sin ruta conocida e incluso un
hash que no está en el archivo) y nunca se bloquea. Un tramo sin ruta conocida es «S · Sin datos» (salto
directo, línea naranja punteada); C y S se avisan como «Sin comprobar» pero el trace se genera igual. El trace
es la ruta unida (sin repetir la unión) + vuelta en espejo; en un anillo (empieza y termina en la misma) la
vuelta ya está incluida, así que no se añade por defecto (checkbox «Añadir vuelta»). Nivel de la cadena = el
peor tramo. Cada clic en una repetidora (o búsqueda por nombre/hash) añade un tramo; Deshacer/Limpiar. Los nombres son texto no confiable
(`textContent`, tooltips con elemento). Es una fuente **aparte** de la capa «Repetidoras»
(`MeshAzimuth-repetidores.json`, otras posiciones): mientras Trace está abierto esa capa se oculta. Cada
repetidora de `red.json` se dibuja como antena pequeña con su hash visible, en el panel `trace` (z 640,
sobre `markerPane`) para que los clusters de celdas no la tapen; con Trace abierto `.leaflet-marker-pane`
se atenúa y no recibe clics, y al abrir el mapa se encuadra a todas las repetidoras con posición.
La cadena se muestra en UNA sola lista (`seq()` en `traceTool.ts`): lo elegido más los intermedios que sugiere
`red.json` (chip punteado «vía red.json», sin botón propio). Esa misma secuencia numera las antenas del mapa y el
dock; «Deshacer» quita lo último elegido con sus intermedios. No hay un bloque «Ruta completa» aparte.
Con el 📍 encendido, el tooltip de cada antena y las sugerencias de búsqueda muestran la distancia a tu
ubicación («a 3,2 km», `latlng.distanceTo`) y las sugerencias salen de la más cercana a la más lejana (sin 📍 no
hay distancia). Es a propósito la versión mínima: no hay auto-plan ni puntaje de «entrada óptima» (YAGNI hasta tener
pruebas de campo); el usuario elige la entrada con ese dato y el resto del flujo ya existe.
Chequeo con copia fija del ejemplo: `node --experimental-strip-types src/lib/trace/redCheck.mjs`.

### Capa de repetidoras (`map/repeaters.ts`)

Lee `/data/MeshAzimuth-repetidores.json` (array de `{name, hashPrefix,
latitude, longitude, ...}`) una vez al cargar el mapa, lo valida
(`map/repeatersParse.ts`: ítems inválidos o fuera de Colombia se descartan con `console.warn`; las que traen
`0,0` —registradas pero sin coordenadas aún— NO se descartan ni se dibujan en el mapa (caerían en el Golfo de
Guinea): `unplaced` las manda al **dock flotante** `map/floatingDock.ts`, DOM fijo sobre `#map` (izquierda, a media
altura, no sigue al paneo) que se oculta con el overlay «Repetidoras»; en cuanto el archivo traiga coordenadas
reales en Colombia salen del dock y se ubican solas en el mapa; Trace usa el mismo dock para las repetidoras de
`red.json` sin posición y ahí se pueden elegir con clic),
lo convierte a GeoJSON `Point` y lo dibuja en un `featureGroup` **sin
clustering** (`repeatersLayer` en `setup.ts`; featureGroup y no layerGroup
porque `measureTools.ts` escucha `click` en la capa; sin límites de zoom, overlay
«Repetidoras» en el control de capas). Si el archivo o la carpeta no
existen, no pasa nada. En Docker, `infra/web-data/` se monta read-only en
`/usr/share/nginx/html/data` (no usar `infra/data/`: ahí vive
`meshcore.db`); en dev, `apps/web/public/data/`. Chequeo:
`node --experimental-strip-types src/lib/map/repeatersCheck.mjs`.

### `/informacion`: CSV de saltos, con revisión de admin

Usuarios logueados (redirige a `/login` sin token). El CSV es otra vía,
diferida, de alimentar las **mismas celdas** de calidad de señal (no una capa
aparte). Se previsualiza en un Web Worker (`lib/info/csvWorker.ts` →
`aggregate.ts`, contrato en `docs/import-contract.md`); esa vista **no se
publica**. «Enviar a revisión» sube el archivo a `POST /imports`
(`uploadImport` en `api.ts`, multipart: no usa `apiFetch`, que fuerza JSON) y el
backend revalida y recalcula H3. Todo lo no aprobado (vista previa y «Mis
envíos» pendientes, `GET /imports/mine/cells`) se dibuja con **contorno punteado**
(`cellMap.draw(cells, pending=true)`); al aprobarse, sus registros pasan a
`cell_agg` y se ven en el mapa principal, cuyo popup añade «Por saltos (CSV)».
La revisión (aprobar/rechazar/revocar con nota) está en `/admin`
(`lib/admin/imports.ts`). `lib/info/cellMap.ts` es el mapa compartido; sin
`maxBounds` a propósito. Una celda H3 res. 8 (~460 m) no se ve a zoom 6, así
que `lib/map/cellPoi.ts` agrega un **punto (POI) por celda**, en cluster, visible
hasta zoom 12 (el mapa principal lo usa igual para `cell_agg`); clic = acercar. Chequeo: `node --experimental-strip-types
src/lib/info/aggregateCheck.mjs`. `aggregate.ts` y el parser Go
(`import_handler.go`) implementan el mismo contrato: cambiar uno exige el otro.

### Simulación LOS 360°: solo admin y solo escritorio

El panel `#radar-panel` (index.astro) lo revela `mapPage.ts` solo si `role === 'admin'`, y
`global.css` lo oculta con `@media (max-width: 900px), (pointer: coarse)`: en móvil/tablet
ocupaba media pantalla y confundía. Es CSS, no JS, así que también aplica al redimensionar.
