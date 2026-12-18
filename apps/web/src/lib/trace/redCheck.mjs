// Chequeo: node --experimental-strip-types apps/web/src/lib/trace/redCheck.mjs
// Usa una copia FIJA de red.ejemplo.json (contrato en meshcore_telegram/docs/RED_JSON.md).
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { parseRed, resolveHash, searchByName, rankOptions, composeChain } from "./redData.ts";

const raw = JSON.parse(readFileSync(new URL("./fixtures/red.ejemplo.json", import.meta.url), "utf8"));
const p = parseRed(raw);
assert.ok(p.ok, "fixture válido");
const red = p.red;
assert.equal(red.reps.size, 28);

// version != 1 → error, no se interpreta el resto
assert.equal(parseRed({ ...raw, version: 2 }).ok, false);
assert.equal(parseRed(null).ok, false);
assert.equal(parseRed({ version: 1 }).ok, false);

// Casos del contrato
const leg = (o, d) => composeChain(red, [o, d]);
let r = leg("bb4a", "f536");
assert.deepEqual([r.ok, r.nivel, r.snrMin, r.saltos.join(",")], [true, "A", -4.25, "bb4a,9a8a,fd5b,f536"]);
assert.equal(r.trace, "bb4a,9a8a,fd5b,f536,fd5b,9a8a,bb4a");
r = leg("08bb", "22d4");
assert.deepEqual([r.nivel, r.saltos.length - 1], ["A", 3]);
r = leg("08bb", "524e");
assert.deepEqual([r.nivel, r.saltos.length - 1], ["B", 4]);
// red.json solo SUGIERE: un tramo C o sin datos igual genera trace (con aviso en la UI)
r = leg("08bb", "5134");
assert.equal(r.nivel, "C");
assert.equal(r.trace, r.saltos.concat(r.saltos.slice(0, -1).reverse()).join(","));
r = leg("08bb", "0a06"); // sin ruta conocida → tramo directo «sin datos»
assert.deepEqual([r.ok, r.nivel, r.saltos.join(","), r.trace], [true, "S", "08bb,0a06", "08bb,0a06,08bb"]);
assert.equal(r.tramos[0].snrMin, null);
r = composeChain(red, ["bb4a", "abcd"]); // hash que ni siquiera está en red.json
assert.deepEqual([r.ok, r.nivel, r.trace], [true, "S", "bb4a,abcd,bb4a"]);
assert.equal(red.reps.get("08bb").lat, null); // sin posición

// Para TODA ruta A/B de un tramo, la composición propia (ida + vuelta) iguala el trace del archivo
let n = 0;
for (const [o, m] of Object.entries(raw.rutas)) {
  for (const [d, v] of Object.entries(m)) {
    if (v.trace == null) continue;
    assert.equal(leg(o, d).trace, v.trace, `${o}->${d}`);
    const s = v.saltos;
    assert.equal(s.concat(s.slice(0, -1).reverse()).join(","), v.trace, `compose ${o}->${d}`);
    n++;
  }
}
assert.equal(n, 132); // 56 A + 76 B

// Cadena de tramos: bb4a→9a8a (A) + 9a8a→08bb (A) sin duplicar el punto de unión
r = composeChain(red, ["bb4a", "9a8a", "08bb"]);
assert.equal(r.saltos.join(","), "bb4a,9a8a,fd5b,08bb");
assert.equal(r.trace, "bb4a,9a8a,fd5b,08bb,fd5b,9a8a,bb4a");
assert.equal(r.nivel, "A");
// peor nivel de la cadena; con un tramo C no hay trace
r = composeChain(red, ["08bb", "524e", "08bb"]);
assert.ok(r.ok);
r = composeChain(red, ["08bb", "524e", "5134"]); // B + C → el peor nivel (C); trace igual
assert.equal(r.nivel, "C");
assert.ok(r.trace.length > 0);
r = composeChain(red, ["bb4a", "9a8a", "08bb", "0a06"]); // tramo sin datos al final
assert.deepEqual([r.nivel, r.tramos.map((t) => t.nivel).join("")], ["S", "AAS"]);
assert.equal(composeChain(red, ["bb4a", "bb4a"]).ok, false); // dos iguales seguidas
// Anillo: la vuelta ya está incluida → por defecto no se añade espejo; se puede forzar
r = composeChain(red, ["bb4a", "9a8a", "fd5b", "bb4a"]);
assert.ok(r.anillo);
assert.equal(r.trace.split(",")[0], r.trace.split(",").slice(-1)[0]);
const conEspejo = composeChain(red, ["bb4a", "9a8a", "fd5b", "bb4a"], true).trace.split(",").length;
assert.equal(conEspejo, 2 * r.trace.split(",").length - 1);
assert.equal(composeChain(red, ["bb4a", "9a8a", "fd5b", "bb4a"], false).trace, r.trace);
assert.equal(composeChain(red, ["bb4a", "9a8a"]).anillo, false);
assert.equal(composeChain(red, ["bb4a"]).ok, false); // una sola repetidora: nada que componer

// Resolver lo que escribe el usuario
assert.deepEqual(resolveHash(red, " BB4A "), { kind: "ok", id: "bb4a" });
assert.deepEqual(resolveHash(red, "bb4a46ea"), { kind: "ok", id: "bb4a" }); // prefijo de la clave
assert.equal(resolveHash(red, "zz").kind, "invalid");
assert.equal(resolveHash(red, "b").kind, "invalid"); // mínimo 2 hex
assert.equal(resolveHash(red, "ee").kind, "none");
const many = resolveHash(red, "f");
assert.equal(many.kind, "invalid"); // 1 carácter no vale
const m2 = resolveHash(red, "9a");
assert.ok(m2.kind === "ok" || m2.kind === "many");

// Opciones: A antes que B antes que C; C solo si se pide; mismo nivel → menos saltos
const optsAB = rankOptions(red, "08bb", false);
assert.ok(optsAB.length > 0 && optsAB.every((o) => o.ruta.nivel !== "C"));
const optsAll = rankOptions(red, "08bb", true);
assert.ok(optsAll.length > optsAB.length);
const rank = { A: 0, B: 1, C: 2 };
for (let i = 1; i < optsAll.length; i++) {
  const a = optsAll[i - 1].ruta, b = optsAll[i].ruta;
  assert.ok(rank[a.nivel] < rank[b.nivel] || (rank[a.nivel] === rank[b.nivel] && a.saltos.length <= b.saltos.length));
}
assert.deepEqual(rankOptions(red, "5134", true), []); // sin rutas desde ahí

// Búsqueda por nombre: sin tildes, sin mayúsculas, máx. 8
assert.ok(searchByName(red, "pelican").some((x) => x.id === "524e"));
assert.ok(searchByName(red, "rpt").length <= 8);
assert.deepEqual(searchByName(red, ""), []);

// Nombres no confiables: se conservan como texto (la UI usa textContent), sin tocar el HTML
const evil = structuredClone(raw);
evil.repetidoras["bb4a"].nombre = "<img src=x onerror=alert(1)>";
assert.equal(parseRed(evil).red.reps.get("bb4a").nombre, "<img src=x onerror=alert(1)>");

// Datos corruptos: ruta con repetidora desconocida o nivel inválido se descarta, no rompe
const bad = structuredClone(raw);
bad.rutas["bb4a"]["f536"].saltos = ["bb4a", "zzzz"];
bad.rutas["bb4a"]["fd5b"].nivel = "Z";
const pb = parseRed(bad);
assert.ok(pb.ok && pb.skipped >= 2);
const dropped = composeChain(pb.red, ["bb4a", "f536"]); // ruta descartada → tramo «sin datos», no rompe
assert.deepEqual([dropped.ok, dropped.nivel, dropped.saltos.join(",")], [true, "S", "bb4a,f536"]);
// lat/lon fuera de Colombia → se trata como sin posición
const far = structuredClone(raw);
far.repetidoras["bb4a"].lat = 40;
assert.equal(parseRed(far).red.reps.get("bb4a").lat, null);

console.log("ok");
