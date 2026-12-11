# Contrato de importación: coordenadas_todas.csv

CSV UTF-8 con cabecera. El navegador (Web Worker) lo previsualiza; al «Enviar a revisión» el
servidor lo **revalida con estas mismas reglas** (parser Go, `import_handler.go`) y lo guarda como
lote `pending` hasta que un admin lo apruebe. Un lote aprobado alimenta las mismas celdas que los
reportes (ver «De registro a calidad»).

## Columnas

| Columna | Uso | Regla |
|---|---|---|
| `lat` | obligatoria | número, -90..90 |
| `lon` | obligatoria | número, -180..180 |
| `fecha_hora` | obligatoria | solo se exige en la cabecera; no interviene en el cálculo |
| `remitente` | obligatoria | texto, solo para deduplicar; nunca se muestra |
| `saltos` | opcional | entero ≥ 0; vacío = sin dato (cuenta como registro, aporta 0 saltos) |

Todas las demás (`canal`, `etiqueta`, `snr`, `rssi`, `ruta`, `ts_nodo`) se ignoran.
**`texto` es el mensaje original sin normalizar** (puede ser `lat, lon`, `lon|nombre|poi`,
enlaces de Maps, coma decimal…): no se parsea ni se valida. Las coordenadas salen solo de `lat`/`lon`.

El CSV sigue RFC 4180: campos entre comillas pueden contener comas, saltos de línea y `""`.

## Filas rechazadas (se listan con su número de línea, no abortan el lote)

`lat`/`lon` ausentes, no numéricos o fuera de rango; `saltos` presente pero no entero ≥ 0;
fila con menos columnas que la cabecera. Falta de una columna obligatoria en la cabecera
rechaza el archivo completo.

## Agrupado

1. Se deduplica por `(remitente, lat, lon)` (un nodo fijo que repite no infla la celda).
2. Cada fila única se asigna a su celda H3 (`latLngToCell`, resolución del mapa).
3. Por celda: `registros` = filas únicas; `saltos` = suma (vacíos = 0).
4. Clasificación: `registros > 1` → **buena** señal; `registros == 1` → **única**
   (se muestra su `saltos`, o «sin dato» si venía vacío).

## De registro a calidad (al aprobar un lote)

Cada registro único cuenta como un reporte virtual en el promedio de su celda
(`score_pct`, escala 0..3 de `signal_quality`, mismo promedio que los reportes):

| `saltos` | Calidad |
|---|---|
| 0 | excelente |
| 1 | buena |
| 2 o más | débil |
| vacío | buena |

La dedupe también rige entre lotes aprobados (gana el peor `saltos`). La clasificación
«buena/única» de arriba es solo la vista previa; en el mapa cuenta el score combinado.
`outside_area` (informativo para el admin) cuenta filas fuera del rectángulo de Colombia
(≈ lat -5..14, lon -82..-66). Revocar un lote retira sus registros; nunca se borran filas.
