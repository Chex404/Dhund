import { routeFromGeoJSON, positionAt, projectToRoute, haversineKm } from './geo.js';
import { placeHazards, HazardEngine, visibilityAt, safeSpeed } from './hazards.js';
import { speak, listen, ask, isSpeaking, warmUp } from './voice.js';
import { makeRules } from './rules.js';
import { startCheckIn, alertFamily, cancelCheckIn } from './checkin.js';
import { getLang, setLang, setRoute, applyUI, ui, line, levelLabel, dist } from './i18n.js';
import { liveProfile } from './livefog.js';
import { reportStop, clearStop, listStopped } from './stopped.js';

// Data sits in ../data when served from the repo root, ./data once deployed.
const DATA = location.pathname.includes('/web/') ? '../data/' : './data/';
const load = (p) => fetch(DATA + p).then((r) => { if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); });


const CRUISE_KMH = 80;           // normal speed on the expressway in the replay
const TICK_MS = 200;

const $ = (id) => document.getElementById(id);
const state = { km: 0, playing: false, rate: 60, timer: null, simSec: 0,
  speedKmh: 0,        // how fast the car is going: the replay's choice, or GPS
  driver: 'obey',     // replay: 'obey' Dhund's advice, or a fixed km/h
  gps: null };        // { watch, lat, lon, offKm, at } while Use my GPS is on

// Which road, and which fog: ?route=<id>&fog=live|replay, else the default.
const routes = await load('routes.json');
const params = new URLSearchParams(location.search);
// Only the address remembers the choice: the plain address always opens Delhi to Agra, replay night.
const pick = (k, ok, dflt) => [params.get(k)].find(ok) ?? dflt;
const routeId = pick('route', (v) => routes.routes.some((r) => r.id === v), routes.default);
const meta = routes.routes.find((r) => r.id === routeId);
let fogMode = pick('fog', (v) => v === 'live' || v === 'replay', 'replay');
const dir = `routes/${routeId}/`;
const [routeGJ, pois, manual, replayProfile, table] = await Promise.all([
  load(dir + 'route.geojson'), load(dir + 'pois.json'), load(dir + 'hazards_manual.json'),
  load(dir + 'fog_profile.json'), load('safe_speed.json'),
]);
const route = routeFromGeoJSON(routeGJ);
const hazards = placeHazards(route, pois, manual);
let profile = replayProfile, liveNote = null;
if (fogMode === 'live') {
  try { profile = await liveProfile({ route, places: meta.places, hazards, table }); }
  catch (e) { console.warn('live fog failed', e); fogMode = 'replay'; liveNote = 'liveFail'; }
}
setRoute(meta, { liveFog: fogMode === 'live' });
// The replay clock starts at the route's start_min (Delhi to Agra: 1:20 am, so the car
// reaches Milestone 127 at about 4:30 am, the hour of the 16 December 2025 pile-up).
// Live fog runs on the real clock.
const nowMin = () => new Date().getHours() * 60 + new Date().getMinutes();
const START_MIN = fogMode === 'live' ? nowMin() : meta.start_min ?? 0;
let engine = new HazardEngine({ hazards, profile, table });
let localAnswer = makeRules({ route, hazards, profile, table, places: meta.places });
const askCtx = () => ({ route: routeId, ...(profile.live ? { fog: profile.zones } : {}) });
$('seek').max = Math.floor(route.totalKm);
const kmhAt = (km) => Math.min(CRUISE_KMH, safeSpeed(visibilityAt(km, profile), table).speed_kmh);
// Drive time from Delhi to a km, at the speeds Dhund advises (used when you jump).
function secondsTo(km) { let s = 0; for (let k = 0; k < km; k += 0.1) s += Math.min(0.1, km - k) / kmhAt(k) * 3600; return s; }
function clock() {
  const m = ((Math.floor(START_MIN + state.simSec / 60) % 1440) + 1440) % 1440;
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
// Leaflet tooltips are HTML: names from map data or the API are escaped first.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fogLayer = L.layerGroup().addTo(map);
function drawFog() {
  fogLayer.clearLayers();
  for (const z of profile.zones) {
    const op = z.visibility_m <= 100 ? .75 : z.visibility_m <= 250 ? .55 : .35;
    L.polyline(sliceRoute(z.from_km, z.to_km), { color: '#cbd5e1', weight: 26, opacity: op, lineCap: 'butt' })
      .bindTooltip(`Fog near ${esc(z.place)}: ~${z.visibility_m} m`).addTo(fogLayer);
  }
}
drawFog();

const ICON = { toll_plaza: '🚧', interchange: '🔀', food: '🍲', fuel: '⛽' };
const pin = (emoji) => L.divIcon({ className: 'pin', html: emoji, iconSize: [22, 22], iconAnchor: [11, 11] });
for (const h of hazards) {
  if (!ICON[h.type]) continue;
  L.marker([h.lat, h.lon], { icon: pin(ICON[h.type]), opacity: h.type === 'food' || h.type === 'fuel' ? .7 : 1 })
    .bindTooltip(`${esc(h.name || h.type.replace('_', ' '))} · km ${Math.round(h.km)}`).addTo(map);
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
  const isOver = state.speedKmh > row.speed_kmh + OVER_KMH;
  for (const id of ['you', 'd-you']) {
    $(id).textContent = state.speedKmh > 0 ? `${Math.round(state.speedKmh)} km/h` : '--';
    $(id).classList.toggle('over', isOver);
  }
  $('vis').textContent = vis >= 2000 ? '2 km+' : `${vis} m`;
  const offRoute = state.gps && !(state.gps.offKm <= OFF_ROUTE_KM);
  $('km').textContent = offRoute ? '--' : `${state.km.toFixed(1)} km`;
  $('clock').textContent = clock();
  renderDrive(vis, row);
  $('left').textContent = offRoute ? '--' : `${(route.totalKm - state.km).toFixed(0)} km`;
  $('level').textContent = levelLabel(row.label);
  $('level').dataset.level = row.level;
  $('seek').value = state.km;
  const p = state.gps?.lat != null ? [state.gps.lat, state.gps.lon] : ll(positionAt(route, state.km));
  car.setLatLng(p);
  if (driveView()) map.setView(p, Math.max(map.getZoom(), 12), { animate: false });
  else if ((state.playing || state.gps) && !map.getBounds().pad(-0.2).contains(p)) map.panTo(p);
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
  $('d-left').textContent = `${(route.totalKm - state.km).toFixed(0)} km ${ui('toDest')}`;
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
  const [lon, lat] = state.gps?.lat != null ? [state.gps.lon, state.gps.lat] : positionAt(route, state.km);
  const z = profile.zones.find((z) => state.km >= z.from_km - 5 && state.km <= z.to_km + 5);
  return { car_km: +state.km.toFixed(1), lat, lon, visibility_m: visibilityAt(state.km, profile), place: z?.place ?? '',
           route: routeId, from: meta.from.en, road: meta.road.en };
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

const advisedKmh = () => Math.min(safeSpeed(visibilityAt(state.km, profile), table).speed_kmh, stopCap());

// Replay: move the car one tick, at Dhund's advice or at the speed the driver picked.
function step() {
  const kmh = state.driver === 'obey' ? Math.min(CRUISE_KMH, advisedKmh()) : +state.driver;
  state.speedKmh = kmh;
  state.km = Math.min(route.totalKm, state.km + (kmh / 3600) * state.rate * (TICK_MS / 1000));
  state.simSec += state.rate * (TICK_MS / 1000);
  if (state.driver === 'obey') state.speedKmh = Math.min(CRUISE_KMH, advisedKmh());   // already slowing for the new spot
  onMoved(state.rate * (TICK_MS / 1000));
}

// "You're at 70. Slow to 30." when the car is well over the advised speed.
// Said when the car first goes over, or when the advice drops further, once the
// advice has held for SETTLE_MS (so a fog ramp of 80, 60, 40 gives one line, not three).
// While still over, it repeats only every REPEAT_MS. Only the latest advice is ever spoken.
const OVER_KMH = 5, SETTLE_MS = 800, REPEAT_MS = 45000;
const over = { saidAt: -Infinity, saidAdv: Infinity, validToKm: -Infinity, adv: null, since: 0 };
// The advice last spoken holds until the car leaves the stretch it was about; after that, start fresh.
function overFresh() { if (state.km > over.validToKm + (profile.ramp_km ?? 0)) {   // past the fog's fade-out too
   over.saidAdv = Infinity; over.saidAt = -Infinity; } }
const stretchEnd = () => profile.zones.filter((z) => state.km >= z.from_km - (profile.ramp_km ?? 0) && state.km <= z.to_km)
  .reduce((m, z) => Math.max(m, z.to_km), state.km + 1);
function checkOverspeed() {
  const adv = advisedKmh();
  overFresh();
  if (state.speedKmh <= adv + OVER_KMH) { over.adv = null; return; }
  if (adv !== over.adv) { over.adv = adv; over.since = Date.now(); }     // advice changed: let it settle
  if (Date.now() - over.since < SETTLE_MS) return;
  const dropped = adv < over.saidAdv;
  if (!dropped && Date.now() - over.saidAt < REPEAT_MS) return;
  over.saidAt = Date.now(); over.saidAdv = adv; over.validToKm = stretchEnd();
  const text = line('overspeed', { you: Math.round(state.speedKmh), speed: adv });
  log('warn', text); showSay(text);
  speak(text, { priority: 'warning', key: 'overspeed', maxAgeMs: 8000,
                stale: () => advisedKmh() !== adv || state.speedKmh <= adv + OVER_KMH });
  lastSpokeAt = Date.now();
}

// After the car moves (replay tick or GPS fix): warnings, check-in, screen.
function onMoved(simSeconds) {
  for (const w of engine.tick(state.km)) {
    // Dragging the slider re-arms warnings; never say the same line twice within 30 s.
    if (Date.now() - (recent.get(w.text) ?? -Infinity) < 30000) continue;
    recent.set(w.text, Date.now());
    let text = w.text;
    // Too fast for this advice? Say so in the same line, and count it as the overspeed warning.
    // (A replay driver who obeys Dhund is about to slow down, so not for them.)
    overFresh();
    if (w.speedKmh != null && (state.gps || state.driver !== 'obey') && state.speedKmh > w.speedKmh + OVER_KMH
        && (w.speedKmh < over.saidAdv || Date.now() - over.saidAt > REPEAT_MS)) {
      text += ` ${line('youAre', { you: Math.round(state.speedKmh) })}`;
      over.saidAt = Date.now(); over.saidAdv = w.speedKmh; over.validToKm = w.untilKm;
    }
    log('warn', text); showSay(text);
    // Dropped if the car is already well past it by the time its turn comes.
    speak(text, { priority: 'warning', stale: () => state.km >= w.untilKm + 1 }); lastSpokeAt = Date.now();
  }
  checkOverspeed();
  if (isSpeaking()) lastSpokeAt = Date.now();
  maybeCheckIn(simSeconds);
  render();
  if (!state.gps && state.km >= route.totalKm) {
    stop();
    log('dhund', line('arrived'));
    speak(line('arrived'));
  }
}

function play() {
  if (state.gps) return;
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
$('driver').onchange = (e) => {
  state.driver = e.target.value;
  over.saidAt = -Infinity; over.saidAdv = Infinity; over.validToKm = -Infinity;
  if (state.driver !== 'obey') state.speedKmh = +state.driver;
  render();
};

// ---- Use my GPS: a real drive instead of the replay ---------------------------
// The phone's position is snapped onto the route to get km from Delhi; its speed
// is what the overspeed warning compares. Off the route, Dhund stays quiet.
const OFF_ROUTE_KM = 1.5;
function onFix(pos) {
  const { latitude: lat, longitude: lon, speed } = pos.coords;
  const now = pos.timestamp || Date.now();
  const g = state.gps;
  const { km, offsetKm } = projectToRoute(route, [lon, lat]);
  const dt = g.at ? (now - g.at) / 1000 : 0;
  // Speed from the fix if the device gives one, else from the distance moved.
  let kmh = speed != null && speed >= 0 ? speed * 3.6
    : dt > 0.5 && g.lat != null ? haversineKm([g.lon, g.lat], [lon, lat]) / dt * 3600 : state.speedKmh;
  if (!(kmh >= 0 && kmh < 250)) kmh = state.speedKmh;       // a GPS jump, not a real speed
  const wasOff = g.offKm == null || g.offKm > OFF_ROUTE_KM;
  Object.assign(g, { lat, lon, offKm: offsetKm, at: now });
  state.speedKmh = kmh;
  state.simSec = (nowMin() - START_MIN) * 60;
  if (offsetKm > OFF_ROUTE_KM) {
    state.km = km;
    if (!wasOff) log('dhund', line('gpsOff', { d: dist(offsetKm) }));
    else if (g.first) { log('dhund', line('gpsOff', { d: dist(offsetKm) })); g.first = false; }
    state.km = km;
    render();
    return;
  }
  state.km = km;
  if (wasOff) {
    // Joining the route: road already behind you is not announced.
    engine.reset();
    for (let k = 0; k < km; k += 0.5) engine.tick(k);
    log('dhund', line('gpsOn', { km: Math.round(km) }));
    g.first = false;
  }
  onMoved(dt);
}
function toggleGps() {
  if (state.gps) {
    navigator.geolocation.clearWatch(state.gps.watch);
    state.gps = null;
    state.speedKmh = 0;
    document.body.classList.remove('gps');
    $('gps').textContent = ui('gps');
    render();
    return;
  }
  if (!('geolocation' in navigator)) { log('dhund', line('gpsNone')); return; }
  if (state.playing) stop();
  state.gps = { first: true };
  state.speedKmh = 0;
  document.body.classList.add('gps');
  $('gps').textContent = ui('gpsStop');
  log('dhund', line('gpsWait'));
  state.gps.watch = navigator.geolocation.watchPosition(onFix, (e) => {
    if (e.code === 3) return;           // no new fix yet; keep waiting
    if (e.code !== 1 && Date.now() - (state.gps?.errAt ?? 0) < 60000) return;   // one note a minute
    if (state.gps) state.gps.errAt = Date.now();
    log('dhund', line('gpsError', { msg: e.message || ui('gpsLost') }));
    if (e.code === 1) toggleGps();      // permission denied
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 });
}
$('gps').onclick = toggleGps;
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
    const { answer, pins = [] } = await ask(q, state.km, localAnswer, askCtx());
    log('dhund', answer); showSay(answer);
    speak(answer);
    if (answerPin) answerPin.remove();
    if (pins[0]) {
      const p = pins[0];
      answerPin = L.marker([p.lat, p.lon], { icon: pin('📍'), zIndexOffset: 900 })
        .bindTooltip(`${esc(p.name)} · ${esc(p.in_km)} km ahead`, { permanent: true }).addTo(map);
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
$('sos').onclick = async () => {
  cancelCheckIn();                         // the SOS replaces an open check-in
  $('sos').disabled = true;
  try { await alertFamily('sos', whereNow(), log); } finally { $('sos').disabled = false; }
};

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
  try { others = await listStopped(routeId); } catch (e) { console.warn('stopped list failed', e); return; }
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
      await reportStop({ route: routeId, car_km: w.car_km, lat: w.lat, lon: w.lon });
      iStopped = true;
      log('dhund', line('stopReported')); speak(line('stopReported'));
    } else {
      await clearStop();
      iStopped = false;
      log('dhund', line('stopCleared'));
    }
  } catch (e) { log('dhund', line('sorry', { msg: e.message })); }
  $('stop').textContent = ui(iStopped ? 'moving' : 'stopped');
  $('gps').textContent = ui(state.gps ? 'gpsStop' : 'gps');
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
warmUp();
// ---- Language ----------------------------------------------------------------
function showLang() {
  applyUI();
  $('lang').textContent = getLang() === 'hi' ? 'EN' : 'हिंदी';
  $('lang').title = getLang() === 'hi' ? 'Switch to English' : 'हिंदी में बदलें';
  $('play').textContent = ui(state.playing ? 'pause' : state.km > 0 ? 'resume' : 'start');
  $('view').textContent = ui(driveView() ? 'mapView' : 'driveView');
  $('stop').textContent = ui(iStopped ? 'moving' : 'stopped');
  for (const o of $('route').options) { const r = routes.routes.find((r) => r.id === o.value); o.text = r.name[getLang()] ?? r.name.en; }
}
// ---- Route and fog pickers: reload with the choice, so everything starts clean ----
for (const r of routes.routes) $('route').add(new Option(r.name[getLang()] ?? r.name.en, r.id, false, r.id === routeId));
$('fog').value = fogMode;
const reloadWith = (k, v) => { params.set(k, v); location.search = params.toString(); };
$('route').onchange = (e) => reloadWith('route', e.target.value);
$('fog').onchange = (e) => reloadWith('fog', e.target.value);

// Live fog: fetch again every 20 minutes. Road already driven is not announced again;
// fog that has newly formed ahead is.
const LIVE_REFRESH_MS = 20 * 60 * 1000;
function refreshLive() {
  liveProfile({ route, places: meta.places, hazards, table }).then((p) => {
    profile = p;
    engine = new HazardEngine({ hazards, profile, table });
    for (let k = 0; k < state.km; k += 0.5) engine.tick(k);
    localAnswer = makeRules({ route, hazards, profile, table, places: meta.places });
    checkedZones.clear();
    drawFog(); render();
  }).catch((e) => console.warn('live fog refresh failed', e));
}
if (profile.live) setInterval(refreshLive, LIVE_REFRESH_MS);

$('lang').onclick = () => { setLang(getLang() === 'hi' ? 'en' : 'hi'); showLang(); render(); log('dhund', line('ready')); };
showLang();
{ const v = localStorage.getItem('dhund-view'); if (v === 'drive' || (!v && innerWidth < 700)) setView(true); }   // phones start in Drive view
log('dhund', line('ready'));
if (liveNote) log('warn', line(liveNote));
if (profile.live && !profile.zones.length) log('dhund', line('liveNone', { km: Math.round(route.totalKm) }));
