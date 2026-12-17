import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { routeFromGeoJSON } from '../src/geo.js';
import { placeHazards, HazardEngine } from '../src/hazards.js';
import { makeRules } from '../src/rules.js';
import { setLang } from '../src/i18n.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../../data/${p}`, import.meta.url)));
const route = routeFromGeoJSON(read('routes/delhi-agra/route.geojson'));
const profile = read('routes/delhi-agra/fog_profile.json'), table = read('safe_speed.json');
const hazards = placeHazards(route, read('routes/delhi-agra/pois.json'), read('routes/delhi-agra/hazards_manual.json'));
const answer = makeRules({ route, hazards, profile, table, places: JSON.parse(readFileSync(new URL('../../data/routes.json', import.meta.url))).routes[0].places });

test('Hindi warnings', () => {
  setLang('hi');
  const eng = new HazardEngine({ hazards, profile, table });
  const out = [];
  for (let km = 0; km <= 213; km += 0.5) out.push(...eng.tick(km).map((w) => w.text));
  setLang('en');
  assert.match(out.join(' | '), /आगे Mathura के पास घना कोहरा है, विज़िबिलिटी करीब 60 मीटर। स्पीड 30 कर लीजिए।/);
  assert.match(out.join(' | '), /Milestone 127 के पास कोहरा और घना है/);
  assert.match(out.join(' | '), /3 किलोमीटर में Agra toll plaza। 60 पर रहिए।/);
});

test('Hindi and Hinglish questions', () => {
  assert.match(answer('सबसे पास ढाबा कहाँ है?', 100, 'hi').answer, /^सबसे पास ढाबा/);
  assert.match(answer('आगरा के पास कोहरा कैसा है?', 120, 'hi').answer, /^Agra में मौसम साफ़ है, पर उससे पहले/);
  assert.match(answer('agra kitni door hai', 120, 'hi').answer, /^आगरा 93 किलोमीटर दूर है।$/);
  assert.match(answer('petrol pump kahan hai', 20, 'hi').answer, /पेट्रोल पंप/);
  assert.match(answer('मथुरा में कोहरा?', 120, 'hi').answer, /^Mathura के पास/);
  assert.match(answer('Nearest dhaba?', 100, 'en').answer, /^The nearest dhaba/);
});
