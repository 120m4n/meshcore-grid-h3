import { aggregate, parseCsv } from "./aggregate.ts";
import assert from "node:assert";
import { readFileSync, existsSync } from "node:fs";

const H = "fecha_hora,remitente,canal,lat,lon,etiqueta,snr,rssi,texto,saltos,ruta,ts_nodo\n";
const row = (f, r, lat, lon, texto, s) => `${f},${r},0,${lat},${lon},,,,"${texto}",${s},,\n`;
const csv = H
  + row("d1", "A", 8.298389, -73.623987, "8.29, -73.62", "")   // nodo fijo repetido
  + row("d1", "A", 8.298389, -73.623987, "8.29, -73.62", "")   // duplicado exacto
  + row("d2", "A", 8.298389, -73.623987, "x", 3)               // mismo remitente y punto, otra hora: duplicado
  + row("d2", "F", 8.298389, -73.623987, "x", 3)               // otro remitente, misma celda
  + row("d3", "B", 6.8262526, -73.0833929, "6,8262526, -73,0833929", "")  // coma decimal en texto: se ignora
  + row("d4", "C", 5.7, -73.79, "a,b\nc", 2)                   // única con saltos; texto con coma y \n
  + row("d5", "D", 95, 0, "", 1)                               // lat fuera de rango
  + row("d6", "E", 5.7, -73.79, "", "x");                      // saltos inválido

const r = aggregate(csv, 8);
assert.equal(r.stats.duplicates, 2);
assert.equal(r.rejected.length, 2);
assert.deepEqual(r.rejected.map((x) => x.reason), ["lat inválida", "saltos inválido"]);
assert.equal(r.cells.length, 3);
const buena = r.cells.find((c) => c.clase === "buena");
assert.equal(buena.registros, 2); assert.equal(buena.saltos, 3); // A (sin dato) + F (3)
const sinDato = r.cells.find((c) => c.registros === 1 && c.saltosUnico === null);
assert.ok(sinDato); // WTJ-8: válida pese al texto raro
assert.equal(r.cells.find((c) => c.saltosUnico === 2).saltos, 2);
assert.equal(parseCsv('a,b\n"x,""y""",z\r\n').length, 2);
assert.throws(() => aggregate("lat,lon\n1,2\n", 8), /faltan/);

const real = "/Users/120m4n/GitHub/meshcore_telegram/data/exportacion/coordenadas_todas.csv";
if (existsSync(real)) {
  const a = aggregate(readFileSync(real, "utf8"), 8);
  console.log("real:", JSON.stringify(a.stats), "celdas", a.cells.length, "buenas", a.cells.filter((c) => c.clase === "buena").length, "rechazadas", a.rejected.length);
}
console.log("ok");
