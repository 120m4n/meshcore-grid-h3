// Chequeo: node --experimental-strip-types apps/web/src/lib/map/repeatersCheck.mjs
import { parseRepeaters } from "./repeatersParse.ts";
import assert from "node:assert";

const ok = { latitude: 6.8, longitude: -73.2, name: "WTJ 3 ", hashPrefix: "9a" };
const r = parseRepeaters([ok, { ...ok, latitude: 91 }, { ...ok, name: " " }, { ...ok, hashPrefix: 5 }, null]);
assert.equal(r.fc.features.length, 1);
assert.equal(r.skipped, 4);
assert.deepEqual(r.fc.features[0].geometry.coordinates, [-73.2, 6.8]);
assert.deepEqual(r.fc.features[0].properties, { name: "WTJ 3", hashPrefix: "9A" });
assert.equal(parseRepeaters({}), null);
assert.equal(parseRepeaters([]).fc.features.length, 0);
// 0,0 = sin coordenadas aún: no va al mapa pero se conserva para el dock flotante (no se descarta);
// invertidas o fuera de Colombia sí se descartan; con coordenadas reales se ubica sola.
const sinPos = parseRepeaters([
  { ...ok, latitude: 0, longitude: 0, name: "PAYMA", hashPrefix: "08bb" },
  { ...ok, latitude: 40.7, longitude: -74.0 },
  { ...ok, latitude: -73.2, longitude: 6.8 }, // invertida
  { ...ok, latitude: 4.7, longitude: -74.1 }, // válida
]);
assert.equal(sinPos.fc.features.length, 1);
assert.deepEqual(sinPos.unplaced, [{ name: "PAYMA", hashPrefix: "08BB" }]);
assert.equal(sinPos.skipped, 2);
assert.equal(parseRepeaters([{ ...ok, latitude: 0, longitude: -73 }]).fc.features.length, 1); // lat 0 sola (Amazonas) es válida: no es 0,0
console.log("ok");
