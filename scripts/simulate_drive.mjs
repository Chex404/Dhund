// Print every spoken warning along a route's replay:  node scripts/simulate_drive.mjs [route-id]
import { readFileSync } from 'node:fs';
import { routeFromGeoJSON } from '../web/src/geo.js';
import { placeHazards, HazardEngine } from '../web/src/hazards.js';
const dir = `routes/${process.argv[2] ?? 'delhi-agra'}/`;
const L = (p) => JSON.parse(readFileSync(new URL('../data/' + p, import.meta.url)));
const route = routeFromGeoJSON(L(dir + 'route.geojson'));
const hz = placeHazards(route, L(dir + 'pois.json'), L(dir + 'hazards_manual.json'));
const eng = new HazardEngine({ hazards: hz, profile: L(dir + 'fog_profile.json'), table: L('safe_speed.json') });
for (let km = 0; km <= route.totalKm; km += 0.25) for (const w of eng.tick(km)) console.log(km.toFixed(1).padStart(6), w.text);
