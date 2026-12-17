import { routeFromGeoJSON, positionAt } from './geo.js';
import { placeHazards, HazardEngine, visibilityAt, safeSpeed } from './hazards.js';
import { speak, listen, ask, isSpeaking } from './voice.js';
import { makeRules } from './rules.js';
import { startCheckIn, alertFamily } from './checkin.js';
import { getLang, setLang, applyUI, ui, line, levelLabel, dist } from './i18n.js';
import { reportStop, clearStop, listStopped } from './stopped.js';

// Data sits in ../data when served from the repo root, ./data once deployed.
const DATA = location.pathname.includes('/web/') ? '../data/' : './data/';
const load = (p) => fetch(DATA + p).then((r) => { if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); });

// The replay starts at 1:20 am so the car reaches Milestone 127 at about 4:30 am,
// the hour of the 16 December 2025 pile-up there.
const START_MIN = 80;
const CRUISE_KMH = 80;           // normal speed on the expressway in the replay
const TICK_MS = 200;

const $ = (id) => document.getElementById(id);
const state = { km: 0, playing: false, rate: 60, timer: null, simSec: 0 };

const [routeGJ, pois, manual, profile, table] = await Promise.all([
  load('scenario/route.geojson'), load('scenario/pois.json'), load('scenario/hazards_manual.json'),
  load('scenario/fog_profile.json'), load('safe_speed.json'),
]);
const route = routeFromGeoJSON(routeGJ);
const hazards = placeHazards(route, pois, manual);
const engine = new HazardEngine({ hazards, profile, table });
const localAnswer = makeRules({ route, hazards, profile, table });
$('seek').max = Math.floor(route.totalKm);
const kmhAt = (km) => Math.min(CRUISE_KMH, safeSpeed(visibilityAt(km, profile), table).speed_kmh);
// Drive time from Delhi to a km, at the speeds Dhund advises (used when you jump).
function secondsTo(km) { let s = 0; for (let k = 0; k < km; k += 0.1) s += Math.min(0.1, km - k) / kmhAt(k) * 3600; return s; }
function clock() {
  const m = Math.floor(START_MIN + state.simSec / 60) % 1440;
  const h = Math.floor(m / 60), h12 = h % 12 || 12;
  return `${h12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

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
  const fogRow = safeSpeed(vis, table);
  // A stopped car just ahead caps the speed too.
  const row = stopCap() < fogRow.speed_kmh ? { ...fogRow, speed_kmh: stopCap(), level: 'severe' } : fogRow;
  $('speed').textContent = row.speed_kmh;
  $('vis').textContent = vis >= 2000 ? '2 km+' : `${vis} m`;
  $('km').textContent = `${state.km.toFixed(1)} km`;
  $('clock').textContent = clock();
  renderDrive(vis, row);
  $('left').textContent = `${(route.totalKm - state.km).toFixed(0)} km`;
  $('level').textContent = levelLabel(row.label);
  $('level').dataset.level = row.level;
  $('seek').value = state.km;
  const p = ll(positionAt(route, state.km));
  car.setLatLng(p);
  if (driveView()) map.setView(p, Math.max(map.getZoom(), 12), { animate: false });
  else if (state.playing && !map.getBounds().pad(-0.2).contains(p)) map.panTo(p);
}

// ---- Driver's screen --------------------------------------------------------
const driveView = () => document.body.classList.contains('drive');
const SPOKEN = new Set(['toll_plaza', 'interchange']);
let sayTimer = null;
function showSay(text) {
  $('d-say').textContent = text;
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => { $('d-say').textContent = ''; }, 20000);
}
function renderDrive(vis, row) {
  $('d-speed').textContent = row.speed_kmh;
  $('d-level').textContent = levelLabel(row.label);
  $('d-level').dataset.level = row.level;
  $('d-vis').textContent = vis >= 2000 ? '2 km+' : `${vis} m`;
  // Log scale: 20 m is an empty bar, 2 km a full one.
  const frac = Math.min(1, Math.max(0.03, (Math.log10(vis) - Math.log10(20)) / 2));
  $('d-fill').style.width = `${(frac * 100).toFixed(1)}%`;
  $('d-fill').style.background = `var(--${row.level === 'clear' ? 'clear' : row.level})`;
  document.querySelector('.d-sign').style.borderColor = row.level === 'clear' ? '#c9d2db' : `var(--${row.level})`;
  const h = hazards.find((h) => SPOKEN.has(h.type) && h.km > state.km);
  $('d-next').textContent = h ? `${ui('next')}: ${h.name || line(h.type)} · ${(h.km - state.km).toFixed(h.km - state.km < 10 ? 1 : 0)} km` : '';
  $('d-clock').textContent = clock();
  $('d-left').textContent = `${(route.totalKm - state.km).toFixed(0)} km ${ui('toAgra')}`;
}
function setView(drive) {
  document.body.classList.toggle('drive', drive);
  localStorage.setItem('dhund-view', drive ? 'drive' : 'map');
  $('view').textContent = ui(drive ? 'mapView' : 'driveView');
  map.invalidateSize();
  if (!drive) map.fitBounds(route.coords.map(ll), { padding: [40, 40] });
  render();
}
$('view').onclick = () => setView(!driveView());

// Where the car is, for a family alert.
function whereNow() {
  const [lon, lat] = positionAt(route, state.km);
  const z = profile.zones.find((z) => state.km >= z.from_km - 5 && state.km <= z.to_km + 5);
  return { car_km: +state.km.toFixed(1), lat, lon, visibility_m: visibilityAt(state.km, profile), place: z?.place ?? '' };
}

// Check in once per zone of very dense fog (<= 100 m), after the driver has been
// in it for CHECKIN_AFTER_MIN minutes of drive time, and only when Dhund is quiet,
// so it never lands on top of another warning.
const CHECKIN_AFTER_MIN = 15;
const QUIET_MS = 4000;
const checkedZones = new Set();
let fogSeconds = 0;
let lastSpokeAt = 0;
const recent = new Map();   // warning text -> when it was last spoken
function maybeCheckIn(simSeconds) {
  const i = profile.zones.findIndex((z) => z.visibility_m <= 100 && state.km >= z.from_km && state.km < z.to_km);
  if (i < 0) { fogSeconds = 0; return; }
  fogSeconds += simSeconds;
  if (checkedZones.has(i) || fogSeconds < CHECKIN_AFTER_MIN * 60) return;
  if (isSpeaking() || Date.now() - lastSpokeAt < QUIET_MS) return;
  checkedZones.add(i);
  runCheckIn(line('checkLead', { min: Math.round(fogSeconds / 60) }));
}
function runCheckIn(lead = '') {
  startCheckIn({ seconds: window.DHUND_CONFIG?.CHECKIN_SECONDS ?? 30, ctx: whereNow, log, lead });
}

function step() {
  const vis = visibilityAt(state.km, profile);
  const kmh = Math.min(CRUISE_KMH, safeSpeed(vis, table).speed_kmh, stopCap());   // the car obeys Dhund
  state.km = Math.min(route.totalKm, state.km + (kmh / 3600) * state.rate * (TICK_MS / 1000));
  state.simSec += state.rate * (TICK_MS / 1000);
  for (const w of engine.tick(state.km)) {
    // Dragging the slider re-arms warnings; never say the same line twice within 30 s.
    if (Date.now() - (recent.get(w.text) ?? -Infinity) < 30000) continue;
    recent.set(w.text, Date.now());
    log('warn', w.text); showSay(w.text);
    speak(w.text, { priority: 'warning', stale: () => state.km >= w.untilKm }); lastSpokeAt = Date.now();
  }
  if (isSpeaking()) lastSpokeAt = Date.now();
  maybeCheckIn(state.rate * (TICK_MS / 1000));
  render();
  if (state.km >= route.totalKm) {
    stop();
    log('dhund', line('arrived'));
    speak(line('arrived'));
  }
}

function play() {
  if (state.km >= route.totalKm) { state.km = 0; state.simSec = 0; engine.reset(); checkedZones.clear(); fogSeconds = 0; }
  state.playing = true;
  $('play').textContent = ui('pause');
  state.timer = setInterval(step, TICK_MS);
}
function stop() {
  state.playing = false;
  $('play').textContent = ui('resume');
  clearInterval(state.timer);
}

$('play').onclick = () => (state.playing ? stop() : play());
$('rate').onchange = (e) => { state.rate = +e.target.value; };
$('seek').oninput = (e) => {
  state.km = +e.target.value;
  state.simSec = secondsTo(state.km);
  engine.reset();
  checkedZones.clear();
  fogSeconds = 0;
  // Don't replay warnings for road already driven.
  for (let k = 0; k < state.km; k += 0.5) engine.tick(k);
  render();
};

// ---- Questions -------------------------------------------------------------
async function handleQuestion(q) {
  if (!q) return;
  log('you', q);
  $('talk').classList.add('thinking');
  $('talk').textContent = ui('thinking');
  try {
    const { answer, pins = [] } = await ask(q, state.km, localAnswer);
    log('dhund', answer); showSay(answer);
    speak(answer);
    if (answerPin) answerPin.remove();
    if (pins[0]) {
      const p = pins[0];
      answerPin = L.marker([p.lat, p.lon], { icon: pin('📍'), zIndexOffset: 900 })
        .bindTooltip(`${p.name} · ${p.in_km} km ahead`, { permanent: true }).addTo(map);
    }
  } catch (e) {
    log('dhund', line('sorry', { msg: e.message }));
  } finally {
    $('talk').classList.remove('thinking');
    $('talk').textContent = ui('ask');
  }
}

async function talk() {
  const btn = $('talk');
  if (btn.classList.contains('listening')) return;
  btn.classList.add('listening');
  btn.textContent = ui('listening');
  try {
    const said = await listen();
    btn.classList.remove('listening');
    btn.textContent = ui('ask');
    if (said) await handleQuestion(said);
  } catch (e) {
    btn.classList.remove('listening');
    btn.textContent = ui('ask');
    log('dhund', e.message);
  }
}

$('talk').onclick = talk;
$('sos').onclick = () => alertFamily('sos', whereNow(), log);

// ---- Stopped vehicles ahead (shared through DynamoDB) -------------------------
const STOP_WARN_KM = 2, STOP_CAP_KM = 1, STOP_KMH = 20;
let others = [];                 // other cars' stops, from the last poll
const stopPins = new Map();
const warnedStops = new Set();
let iStopped = false;
function stopCap() {
  return others.some((o) => o.car_km - state.km > -0.05 && o.car_km - state.km <= STOP_CAP_KM) ? STOP_KMH : Infinity;
}
async function pollStopped() {
  try { others = await listStopped(); } catch (e) { console.warn('stopped list failed', e); return; }
  const ids = new Set(others.map((o) => o.id));
  for (const [id, m] of stopPins) if (!ids.has(id)) { m.remove(); stopPins.delete(id); warnedStops.delete(id); }
  for (const o of others) {
    if (!stopPins.has(o.id)) {
      stopPins.set(o.id, L.marker([o.lat, o.lon], { icon: pin('⚠️'), zIndexOffset: 950 })
        .bindTooltip(`Stopped vehicle · km ${Math.round(o.car_km)}`).addTo(map));
    }
    const d = o.car_km - state.km;
    if (d > 0 && d <= STOP_WARN_KM && !warnedStops.has(o.id)) {
      warnedStops.add(o.id);
      const text = line('stoppedAhead', { d: dist(d), speed: STOP_KMH });
      log('warn', text); showSay(text);
      speak(text, { priority: 'critical', stale: () => state.km >= o.car_km }); lastSpokeAt = Date.now();
    }
  }
  render();
}
setInterval(pollStopped, 3000);
pollStopped();

$('stop').onclick = async () => {
  try {
    if (!iStopped) {
      if (state.playing) stop();
      const w = whereNow();
      await reportStop({ car_km: w.car_km, lat: w.lat, lon: w.lon });
      iStopped = true;
      log('dhund', line('stopReported')); speak(line('stopReported'));
    } else {
      await clearStop();
      iStopped = false;
      log('dhund', line('stopCleared'));
    }
  } catch (e) { log('dhund', line('sorry', { msg: e.message })); }
  $('stop').textContent = ui(iStopped ? 'moving' : 'stopped');
  $('stop').classList.toggle('on', iStopped);
};
addEventListener('pagehide', () => { if (iStopped) clearStop(); });
$('test-checkin').onclick = () => runCheckIn();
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
// ---- Language ----------------------------------------------------------------
function showLang() {
  applyUI();
  $('lang').textContent = getLang() === 'hi' ? 'EN' : 'हिंदी';
  $('lang').title = getLang() === 'hi' ? 'Switch to English' : 'हिंदी में बदलें';
  $('play').textContent = ui(state.playing ? 'pause' : state.km > 0 ? 'resume' : 'start');
  $('view').textContent = ui(driveView() ? 'mapView' : 'driveView');
  $('stop').textContent = ui(iStopped ? 'moving' : 'stopped');
}
$('lang').onclick = () => { setLang(getLang() === 'hi' ? 'en' : 'hi'); showLang(); render(); log('dhund', line('ready')); };
showLang();
{ const v = localStorage.getItem('dhund-view'); if (v === 'drive' || (!v && innerWidth < 700)) setView(true); }   // phones start in Drive view
log('dhund', line('ready'));
