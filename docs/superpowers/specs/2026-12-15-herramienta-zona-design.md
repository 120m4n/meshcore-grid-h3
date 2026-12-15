# Herramienta «Zona» (Plus Code / Geohash / Maidenhead) — diseño corto

## Intención
Herramienta para determinar el nombre de una zona (después se usará para
ajustar el nombre de las repetidoras). No interfiere, sustituye ni modifica
el reporte de celdas H3, y no persiste nada (sin API, sin DB, sin migraciones).

## Objetivos / no-objetivos
- Sí: switch de control; huella (polígono) de la celda donde está el usuario
  según el tipo elegido; buscador que acepta lat,lon / geohash / Plus Code /
  Maidenhead.
- No: rejillas sobre todo el viewport, guardar zonas, renombrar repetidoras,
  parsear códigos en `/reportar`, selector de precisión.

## Enfoque elegido (A: tamaño fijo por tipo)
- Plus Code 8 dígitos (~275 m) · Geohash 6 (~1,2×0,6 km) · Maidenhead 8 car
  (~925×463 m). Un código buscado conserva su propia longitud.
- Algoritmos: geohash y Maidenhead propios (~20 líneas c/u, sin dependencia);
  Plus Code con `open-location-code` (ya instalado).
- Descartado: B (selector de nivel) por añadir un control a una pantalla móvil
  ya llena.

## Flujo
1. Switch «Zona» en la topbar de `index.astro`. Apagado = no calcula ni dibuja;
   la geolocalización se pide solo al encenderlo (nunca al cargar).
2. Selector de tipo en el panel del buscador (`#coord-panel`).
3. Encendido + permiso + tipo → `L.rectangle` (no interactivo, panel propio bajo
   `cellLayer`) con la celda de la posición viva (punto 📍 con Kalman existente).
   Solo se recalcula al cambiar de celda. El panel muestra el código con botón
   de copiar.
4. Buscador (`map/coordSearch.ts`): detecta formato; `lat,lon` usa `parseLatLon`
   (huella con el tipo elegido); los códigos vuelan al centro y dibujan su propia
   huella. Con el switch apagado solo vuela al punto, como hoy.
5. Ambigüedad geohash/Maidenhead: se decodifican ambos candidatos y gana el que
   cae en Colombia (`inColombia`); en Colombia geohash empieza por `d`/`6` y
   Maidenhead por `E|F` + `I|J|K`. Ninguno en Colombia → error claro habitual.

## Archivos
- Nuevo `lib/map/gridSystems.ts`: encode/bounds/parse de los 3 sistemas.
- Nuevo `lib/map/gridSystemsCheck.mjs`: vectores `ezs42`↔(42,6;−5,6),
  `849VCWC8+R9`, `JN58td`, `FN31pr`, y el caso ambiguo. Patrón `*Check.mjs`.
- Nuevo `lib/map/zoneTool.ts`: switch, huella, panel de código.
- Cambios: `coordSearch.ts`, `index.astro`, `setup.ts` (panel/capa), docs en
  `apps/web/CLAUDE.md`.

## Restricciones
Validación `inColombia` en toda entrada; datos existentes intactos (nada toca
`infra/data/meshcore.db`).

## Para el implementador
Decidir el estilo exacto de la huella (color/relleno) y el texto del panel;
reutilizar el watch de `map/geolocation.ts` en vez de abrir otro.
