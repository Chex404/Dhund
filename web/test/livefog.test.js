import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { routeFromGeoJSON } from '../src/geo.js';
import { samplePoints, profileFromSamples, liveProfile } from '../src/livefog.js';
import { HazardEngine } from '../src/hazards.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../../data/${p}`, import.meta.url)));
const route = routeFromGeoJSON(read('routes/delhi-agra/route.geojson'));
const table = read('safe_speed.json');
const places = read('routes.json').routes[0].places;

test('foggy samples become merged, named zones', () => {
  const pts = samplePoints(route, 10);
  // Fog of 150 m at the samples near km 150 and 160, 400 m at km 40, clear elsewhere.
  const vis = pts.map((p) => (p.km === 150 || p.km === 160 ? 150 : p.km === 40 ? 400 : 24000));
  const prof = profileFromSamples(pts, vis, { route, places, table });
  assert.equal(prof.live, true);
  assert.deepEqual(prof.zones.map((z) => [z.from_km, z.to_km, z.visibility_m]), [[35, 45, 400], [145, 165, 150]]);
  assert.equal(prof.zones[1].place, 'Mathura');
  const eng = new HazardEngine({ hazards: [], profile: prof, table });
  const said = [];
  for (let km = 0; km <= route.totalKm; km += 0.5) said.push(...eng.tick(km).map((w) => w.text));
  assert.match(said.join(' | '), /Thick fog ahead near Mathura, visibility about 150 metres. Slow to 40./);
});

test('liveProfile calls Open-Meteo once for every point', async () => {
  let url;
  const fetchFn = async (u) => { url = u; const n = new URL(u).searchParams.get('latitude').split(',').length;
    return { ok: true, json: async () => Array.from({ length: n }, (_, i) => ({ current: { visibility: i === 3 ? 80 : 30000 } })) }; };
  const prof = await liveProfile({ route, places, hazards: [], table, fetchFn });
  assert.match(url, /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?/);
  assert.equal(prof.zones.length, 1);
  assert.equal(prof.zones[0].visibility_m, 80);
});

test('liveProfile fails loudly on a bad answer', async () => {
  const fetchFn = async () => ({ ok: false, status: 429 });
  await assert.rejects(liveProfile({ route, places, hazards: [], table, fetchFn }), /429/);
});

test('Agra to Lucknow: route names in the lines and answers', async () => {
  const { setRoute, line, setLang } = await import('../src/i18n.js');
  const { makeRules } = await import('../src/rules.js');
  const { placeHazards } = await import('../src/hazards.js');
  const meta = read('routes.json').routes.find((r) => r.id === 'agra-lucknow');
  const r = routeFromGeoJSON(read('routes/agra-lucknow/route.geojson'));
  const hz = placeHazards(r, read('routes/agra-lucknow/pois.json'), read('routes/agra-lucknow/hazards_manual.json'));
  const answer = makeRules({ route: r, hazards: hz, profile: read('routes/agra-lucknow/fog_profile.json'), table, places: meta.places });
  setRoute(meta);
  try {
    assert.equal(line('arrived'), 'You have reached Lucknow. Drive safe.');
    assert.match(answer('how far is it', 300, 'en').answer, /to Lucknow\.$/);
    assert.match(answer('लखनऊ कितनी दूर है', 300, 'hi').answer, /^लखनऊ 30 किलोमीटर दूर है।$/);
    assert.match(answer('how is the fog near kannauj', 150, 'en').answer, /Kannauj/);
    assert.match(answer('nearest dhaba', 200, 'en').answer, /^The nearest dhaba/);
  } finally { setRoute(read('routes.json').routes[0]); setLang('en'); }
});
