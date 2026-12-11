// node --experimental-strip-types src/lib/coordsCheck.mjs
import assert from 'node:assert/strict';
import { parseLatLon, checkLatLon, fieldError } from './coords.ts';
const ok = (s, la, lo) => { const r = parseLatLon(s); assert.ok(r.ok, `${s}: ${r.error}`); assert.deepEqual([r.lat, r.lon], [la, lo], s); };
const bad = (s, re) => { const r = parseLatLon(s); assert.ok(!r.ok, `${s} debía fallar`); assert.match(r.error, re, s); };
ok('7.12,-73.13', 7.12, -73.13); ok(' 7.12 , -73.13 ', 7.12, -73.13); ok('7.12, -73.13', 7.12, -73.13);
ok('7.12 -73.13', 7.12, -73.13); ok('(7.12, -73.13)', 7.12, -73.13); ok('7.12°, -73.13°', 7.12, -73.13);
ok('7,12; -73,13', 7.12, -73.13); ok('7,12 -73,13', 7.12, -73.13); ok('7, -73', 7, -73);
bad('6.7689832,732842049.0', /punto decimal/);      // el caso real
bad('6.7689832, 732842049', /punto decimal/);
bad('-73.13, 7.12', /invertiste/);
bad('40.4, -3.7', /Fuera de Colombia/); bad('0,0', /Fuera de Colombia/);
bad('abc', /Formato/); bad('7.12', /Formato/); bad('7.12,-73.13,5', /Formato/); bad('7.12abc,-73', /Formato/); bad('', /Escribí/);
bad('1e9,-73', /Formato/); bad('NaN,-73', /Formato/);
assert.ok(!checkLatLon(NaN, -73).ok && !checkLatLon(7, Infinity).ok);
assert.equal(fieldError('lon', '-73.2'), ''); assert.equal(fieldError('lon', ''), '');
assert.match(fieldError('lon', '732842049'), /punto decimal/); assert.match(fieldError('lat', '40'), /Fuera/);
console.log('coordsCheck OK');
