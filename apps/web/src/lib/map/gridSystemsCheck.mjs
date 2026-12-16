// Chequeo: node --experimental-strip-types apps/web/src/lib/map/gridSystemsCheck.mjs
import assert from "node:assert";
import { encodeZone, parseZone, zoneCenter } from "./gridSystems.ts";

const near = (a, b, eps) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

// Vectores conocidos
assert.equal(encodeZone("geohash", 42.6, -5.6, 5).code, "ezs42");
assert.equal(encodeZone("olc", 37.4, -122.0, 10).code.length, 11); // 10 díg + '+'
assert.equal(encodeZone("maidenhead", 41.714, -72.727, 6).code, "FN31pr");
assert.equal(encodeZone("maidenhead", 48.14, 11.61, 6).code, "JN58td");

// Tamaños por defecto sobre Bucaramanga (7.12, -73.13)
const [lat, lon] = [7.12, -73.13];
const mh = encodeZone("maidenhead", lat, lon);
assert.equal(mh.code.length, 8);
near(mh.bounds.east - mh.bounds.west, 1 / 120, 1e-9); // 30"
near(mh.bounds.north - mh.bounds.south, 1 / 240, 1e-9); // 15"
const o = encodeZone("olc", lat, lon);
near(o.bounds.north - o.bounds.south, 0.0025, 1e-9);
const g = encodeZone("geohash", lat, lon);
assert.equal(g.code.length, 6);
// la celda contiene el punto
for (const z of [mh, o, g]) {
  assert.ok(lat >= z.bounds.south && lat <= z.bounds.north && lon >= z.bounds.west && lon <= z.bounds.east, z.type);
}

// Ida y vuelta por parseZone
assert.equal(parseZone(o.code).type, "olc");
assert.equal(parseZone(g.code).type, "geohash");
assert.equal(parseZone(mh.code).type, "maidenhead");
assert.equal(parseZone(mh.code.toUpperCase()).code, mh.code); // mayúsculas aceptadas
near(zoneCenter(parseZone(g.code).bounds)[0], lat, 0.005);

// Ambiguo en forma pero fuera de Colombia → ninguno; en Colombia gana el correcto
assert.equal(parseZone("jn58td"), null);
// Basura / fuera de Colombia / Plus Code corto
assert.equal(parseZone("hola mundo"), null);
assert.equal(parseZone("849VCWC8+R9"), null); // California
assert.equal(parseZone("WC8+R9"), null); // código corto: sin referencia
assert.equal(parseZone(""), null);
console.log("ok");
