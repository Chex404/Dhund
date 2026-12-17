import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildRoute, positionAt, projectToRoute, haversineKm } from '../src/geo.js';
import { safeSpeed, visibilityAt, placeHazards, HazardEngine } from '../src/hazards.js';

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const table = load('../../data/safe_speed.json');
const profile = load('../../data/routes/delhi-agra/fog_profile.json');

// Straight synthetic route due south, ~240 km, vertex every ~1 km.
const coords = Array.from({ length: 241 }, (_, i) => [77.6, 28.6 - i * 0.009]);
const route = buildRoute(coords);

test('route length and interpolation', () => {
  assert.ok(Math.abs(route.totalKm - 240) < 1);
  const p = positionAt(route, 100);
  assert.ok(Math.abs(haversineKm(coords[0], p) - 100) < 0.5);
});

test('projection finds km and offset', () => {
  const r = projectToRoute(route, [77.61, 28.6 - 50.5 * 0.009]);
  assert.ok(Math.abs(r.km - 50.5) < 0.2, `km ${r.km}`);
  assert.ok(Math.abs(r.offsetKm - 0.98) < 0.1, `offset ${r.offsetKm}`);
});

test('safe speed table', () => {
  assert.equal(safeSpeed(40, table).speed_kmh, 20);
  assert.equal(safeSpeed(50, table).speed_kmh, 20);
  assert.equal(safeSpeed(150, table).speed_kmh, 40);
  assert.equal(safeSpeed(5000, table).level, 'clear');
});

test('fog profile visibility with ramps', () => {
  assert.equal(visibilityAt(10, profile), 2000);
  assert.equal(visibilityAt(140, profile), 60);
  const mid = visibilityAt(126.5, profile);
  assert.ok(mid > 60 && mid < 2000, `ramp ${mid}`);
});

test('placeHazards merges booths, drops far ones, keeps food wider', () => {
  const at = (km, off = 0) => ({ lat: 28.6 - km * 0.009, lon: 77.6 + off });
  const overpass = { elements: [
    { type: 'node', id: 1, ...at(160), tags: { barrier: 'toll_booth', name: 'Mant Toll' } },
    { type: 'node', id: 2, ...at(160.1), tags: { barrier: 'toll_booth' } },
    { type: 'node', id: 3, ...at(120, 0.05), tags: { barrier: 'toll_booth' } },   // ~5 km off route
    { type: 'node', id: 4, ...at(170, 0.01), tags: { amenity: 'restaurant', name: 'Dhaba' } },
    { type: 'way', id: 5, center: at(175), tags: { highway: 'motorway', bridge: 'yes' } },
  ] };
  const hz = placeHazards(route, overpass, { hazards: [] });
  assert.deepEqual(hz.map((h) => h.type), ['toll_plaza', 'food', 'bridge']);
  assert.equal(hz[0].name, 'Mant Toll');
});

test('engine: fog zone warned once, toll in fog warned with speed', () => {
  const hazards = [
    { id: "t1", type: "toll_plaza", km: 140 },
    { id: 't2', type: 'toll_plaza', km: 20 },   // clear, no warning
  ];
  const eng = new HazardEngine({ hazards, profile, table });
  const out = [];
  for (let km = 0; km <= 240; km += 0.5) out.push(...eng.tick(km));
  const text = out.map((w) => w.text).join(' | ');
  assert.match(text, /near Mathura, visibility about 60 metres\. Slow to 30\./);
  assert.match(text, /Toll plaza in \d kilometres?\. Keep to 30\./);
  assert.equal((text.match(/Mathura/g) || []).length, 1);
  assert.match(text, /^Fog ahead near Greater Noida/);
  console.log(text);
});

test('rules answer common questions on the real route', async () => {
  const { routeFromGeoJSON } = await import('../src/geo.js');
  const { makeRules } = await import('../src/rules.js');
  const route = routeFromGeoJSON(load('../../data/routes/delhi-agra/route.geojson'));
  const hazards = placeHazards(route, load('../../data/routes/delhi-agra/pois.json'), load('../../data/routes/delhi-agra/hazards_manual.json'));
  const answer = makeRules({ route, hazards, profile, table, places: JSON.parse(readFileSync(new URL('../../data/routes.json', import.meta.url))).routes[0].places });
  assert.match(answer('How bad is the fog ahead?', 120).answer, /near Mathura/);
  const d = answer('Nearest dhaba?', 120);
  assert.match(d.answer, /Magic Foodzone/);
  assert.equal(d.pins.length, 1);
  assert.match(answer('next toll?', 120).answer, /Mant toll plaza/);
  assert.equal(answer('How bad is it near Agra?', 120).answer, "Agra itself is clear, but there's fog of about 250 metres on the 15 kilometres before it, starting 65 kilometres ahead. Slow to 60 there.");
});

test('crash site: Milestone 127 has its own warning, once', () => {
  const eng = new HazardEngine({ hazards: [], profile, table });
  const out = [];
  for (let km = 0; km <= 213; km += 0.5) out.push(...eng.tick(km));
  const hits = out.filter((w) => /Milestone 127/.test(w.text));
  assert.equal(hits.length, 1);
  assert.match(hits[0].text, /killed 13 people\. Stay at 20/);
  assert.equal(visibilityAt(166, profile), 30);
});
