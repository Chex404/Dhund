import { routeFromGeoJSON, positionAt } from './geo.js';
import { placeHazards, HazardEngine, visibilityAt, safeSpeed } from './hazards.js';
import { speak, listen, ask } from './voice.js';
import { makeRules } from './rules.js';
import { startCheckIn, alertFamily } from './checkin.js';

// Data sits in ../data when served from the repo root, ./data once deployed.
const DATA = location.pathname.includes('/web/') ? '../data/' : './data/';
const load = (p) => fetch(DATA + p).then((r) => { if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); });

const CRUISE_KMH = 80;           // normal speed on the expressway in the replay
const TICK_MS = 200;

const $ = (id) => document.getElementById(id);
const state = { km: 0, playing: false, rate: 60, timer: null };

const [routeGJ, pois, manual, profile, table] = await Promise.all([
  load('scenario/route.geojson'), load('scenario/pois.json'), load('scenario/hazards_manual.json'),
  load('scenario/fog_profile.json'), load('safe_speed.json'),
]);
const route = routeFromGeoJSON(routeGJ);
const hazards = placeHazards(route, pois, manual);
const engine = new HazardEngine({ hazards, profile, table });
const localAnswer = makeRules({ route, hazards, profile, table });
$('seek').max = Math.floor(route.totalKm);

// ---- Map -------------------------------------------------------------------
const ll = ([lon, lat]) => [lat, lon];
const map = L.map('map', { zoomControl: true }).fitBounds(route.coords.map(ll), { padding: [40, 40] });
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 18, attribution: '&copy; OpenStreetMap contributors',
}).addTo(map);
L.polyline(route.coords.map(ll), { color: '#3b82f6', weight: 5, opacity: .9 }).addTo(map);

// Fog zones drawn over the route, darker for thicker fog.
const sliceRoute = (a, b) => {
  const pts = [positionAt(route, a)];
  route.cum.forEach((c, i) => { if (c > a && c < b) pts.push(route.coords[i]); });
  pts.push(positionAt(route, b));
  return pts.map(ll);
};
for (const z of profile.zones) {
  const op = z.visibility_m <= 100 ? .75 : z.visibility_m <= 250 ? .55 : .35;
  L.polyline(sliceRoute(z.from_km, z.to_km), { color: '#cbd5e1', weight: 26, opacity: op, lineCap: 'butt' })
    .bindTooltip(`Fog near ${z.place}: ~${z.visibility_m} m`).addTo(map);
}

const ICON = { toll_plaza: '🚧', interchange: '🔀', food: '🍲', fuel: '⛽' };
const pin = (emoji) => L.divIcon({ className: 'pin', html: emoji, iconSize: [22, 22], iconAnchor: [11, 11] });
for (const h of hazards) {
  if (!ICON[h.type]) continue;
  L.marker([h.lat, h.lon], { icon: pin(ICON[h.type]), opacity: h.type === 'food' || h.type === 'fuel' ? .7 : 1 })
    .bindTooltip(`${h.name || h.type.replace('_', ' ')} · km ${Math.round(h.km)}`).addTo(map);
}

const car = L.marker(ll(route.coords[0]), {
  icon: L.divIcon({ className: 'car', html: '🚗', iconSize: [28, 28], iconAnchor: [14, 14] }), zIndexOffset: 1000,
}).addTo(map);
let answerPin = null;

// ---- Log -------------------------------------------------------------------
function log(kind, text) {
  const li = document.createElement('li');
  li.className = kind;
  li.innerHTML = `<small>km ${Math.round(state.km)}</small>`;
  li.append(text);
  $('log').prepend(li);
}

// ---- Replay ----------------------------------------------------------------
function render() {
  const vis = visibilityAt(state.km, profile);
  const row = safeSpeed(vis, table);
  $('speed').textContent = row.speed_kmh;
  $('vis').textContent = vis >= 2000 ? '2 km+' : `${vis} m`;
  $('km').textContent = `${state.km.toFixed(1)} km`;
  $('left').textContent = `${(route.totalKm - state.km).toFixed(0)} km`;
  $('level').textContent = row.label;
  $('level').dataset.level = row.level;
  $('seek').value = state.km;
  const p = ll(positionAt(route, state.km));
  car.setLatLng(p);
  if (state.playing && !map.getBounds().pad(-0.2).contains(p)) map.panTo(p);
}

// Where the car is, for a family alert.
function whereNow() {
  const [lon, lat] = positionAt(route, state.km);
  const z = profile.zones.find((z) => state.km >= z.from_km - 5 && state.km <= z.to_km + 5);
  return { car_km: +state.km.toFixed(1), lat, lon, visibility_m: visibilityAt(state.km, profile), place: z?.place ?? '' };
}

// Check in once per zone of very thick fog (<= 100 m), a few km after entering it.
const CHECKIN_AFTER_KM = 4;
const checkedZones = new Set();
function maybeCheckIn() {
  const i = profile.zones.findIndex((z) => z.visibility_m <= 100 && state.km >= z.from_km + CHECKIN_AFTER_KM && state.km < z.to_km);
  if (i < 0 || checkedZones.has(i)) return;
  checkedZones.add(i);
  runCheckIn();
}
function runCheckIn() {
  startCheckIn({ seconds: window.DHUND_CONFIG?.CHECKIN_SECONDS ?? 30, ctx: whereNow, log });
}

function step() {
  const vis = visibilityAt(state.km, profile);
  const kmh = Math.min(CRUISE_KMH, safeSpeed(vis, table).speed_kmh);   // the car obeys Dhund
  state.km = Math.min(route.totalKm, state.km + (kmh / 3600) * state.rate * (TICK_MS / 1000));
  for (const w of engine.tick(state.km)) { log('warn', w.text); speak(w.text, { urgent: true }); }
  maybeCheckIn();
  render();
  if (state.km >= route.totalKm) {
    stop();
    log('dhund', 'You have reached Agra. Drive safe.');
    speak('You have reached Agra. Drive safe.');
  }
}

function play() {
  if (state.km >= route.totalKm) { state.km = 0; engine.reset(); checkedZones.clear(); }
  state.playing = true;
  $('play').textContent = '❚❚ Pause';
  state.timer = setInterval(step, TICK_MS);
}
function stop() {
  state.playing = false;
  $('play').textContent = '▶ Resume drive';
  clearInterval(state.timer);
}

$('play').onclick = () => (state.playing ? stop() : play());
$('rate').onchange = (e) => { state.rate = +e.target.value; };
$('seek').oninput = (e) => {
  state.km = +e.target.value;
  engine.reset();
  checkedZones.clear();
  // Don't replay warnings for road already driven.
  for (let k = 0; k < state.km; k += 0.5) engine.tick(k);
  render();
};

// ---- Questions -------------------------------------------------------------
async function handleQuestion(q) {
  if (!q) return;
  log('you', q);
  $('talk').classList.add('thinking');
  $('talk').textContent = '… thinking';
  try {
    const { answer, pins = [] } = await ask(q, state.km, localAnswer);
    log('dhund', answer);
    speak(answer);
    if (answerPin) answerPin.remove();
    if (pins[0]) {
      const p = pins[0];
      answerPin = L.marker([p.lat, p.lon], { icon: pin('📍'), zIndexOffset: 900 })
        .bindTooltip(`${p.name} · ${p.in_km} km ahead`, { permanent: true }).addTo(map);
    }
  } catch (e) {
    log('dhund', `Sorry, I could not answer: ${e.message}`);
  } finally {
    $('talk').classList.remove('thinking');
    $('talk').textContent = '🎙 Ask Dhund';
  }
}

async function talk() {
  const btn = $('talk');
  if (btn.classList.contains('listening')) return;
  btn.classList.add('listening');
  btn.textContent = '● Listening…';
  try {
    const said = await listen();
    btn.classList.remove('listening');
    btn.textContent = '🎙 Ask Dhund';
    if (said) await handleQuestion(said);
  } catch (e) {
    btn.classList.remove('listening');
    btn.textContent = '🎙 Ask Dhund';
    log('dhund', e.message);
  }
}

$('talk').onclick = talk;
$('sos').onclick = () => alertFamily('sos', whereNow(), log);
$('test-checkin').onclick = runCheckIn;
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && e.target === document.body) { e.preventDefault(); talk(); }
});
$('typed').onsubmit = (e) => {
  e.preventDefault();
  const q = $('q').value.trim();
  $('q').value = '';
  handleQuestion(q);
};

render();
log('dhund', 'Ready. Press Start drive, then tap Ask Dhund or press Space to talk.');
