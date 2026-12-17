// Live fog: today's visibility along the route from the Open-Meteo forecast
// (free, no key), turned into the same fog profile the replay uses, so the
// warning engine, the advice and the questions work unchanged.
import { positionAt, projectToRoute } from './geo.js';

const API = 'https://api.open-meteo.com/v1/forecast';
const CLEAR = 2000;      // what the replay calls clear
const FOG_BELOW = 1000;  // below this a stretch becomes a fog zone (mist: 80 km/h)

// Points every everyKm along the route, with their km.
export function samplePoints(route, everyKm = 10) {
  const pts = [];
  for (let km = 0; km < route.totalKm; km += everyKm) pts.push({ km, at: positionAt(route, km) });
  pts.push({ km: route.totalKm, at: positionAt(route, route.totalKm) });
  return pts;
}

// One Open-Meteo call for all points: current visibility, else the first hourly value.
export async function fetchVisibility(pts, { fetchFn = fetch, timeoutMs = 10000 } = {}) {
  const q = new URLSearchParams({
    latitude: pts.map((p) => p.at[1].toFixed(3)).join(','),
    longitude: pts.map((p) => p.at[0].toFixed(3)).join(','),
    current: 'visibility', hourly: 'visibility', forecast_hours: '2', timezone: 'auto',
  });
  const ctl = typeof AbortController === 'undefined' ? null : new AbortController();
  const timer = ctl && setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchFn(`${API}?${q}`, ctl ? { signal: ctl.signal } : undefined);
    if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
    const body = await r.json();
    const list = Array.isArray(body) ? body : [body];
    if (list.length !== pts.length) throw new Error('Open-Meteo returned the wrong number of points');
    return list.map((x) => {
      const v = x.current?.visibility ?? x.hourly?.visibility?.find((v) => v != null);
      if (v == null) throw new Error('Open-Meteo returned no visibility');
      return v;
    });
  } finally { if (timer) clearTimeout(timer); }
}

// Name for a stretch: the nearest known place within 20 km of it on the route,
// else the nearest named toll plaza or interchange within 10 km, else "km N".
function nameFor(km, route, places, hazards) {
  const near = (list, maxKm) => list.map((p) => ({ name: p.name, d: Math.abs(p.km - km) }))
    .filter((p) => p.d <= maxKm).sort((a, b) => a.d - b.d)[0]?.name;
  const onRoute = places.map((p) => ({ name: p.name, ...projectToRoute(route, [p.lon, p.lat]) }))
    .filter((p) => p.offsetKm < 15);
  return near(onRoute, 20) ?? near(hazards.filter((h) => h.name && h.type !== 'food' && h.type !== 'fuel'), 10)
    ?? `km ${Math.round(km)}`;
}

// Fog zones from sampled visibility. Each foggy sample covers half the gap to its
// neighbours; neighbouring samples that call for the same speed are merged.
export function profileFromSamples(pts, vis, { route, places = [], hazards = [], table, everyKm = 10, fetchedAt = new Date() }) {
  const band = (v) => table.rows.findIndex((r) => v <= r.max_visibility_m);
  const zones = [];
  pts.forEach((p, i) => {
    const v = Math.min(CLEAR, Math.round(vis[i] / 10) * 10);
    if (v >= FOG_BELOW) return;
    const from = Math.max(0, p.km - everyKm / 2), to = Math.min(route.totalKm, p.km + everyKm / 2);
    const last = zones[zones.length - 1];
    if (last && last.to_km >= from - 0.01 && band(last.visibility_m) === band(v)) {
      last.to_km = +to.toFixed(1); last.visibility_m = Math.min(last.visibility_m, v);
    } else zones.push({ from_km: +from.toFixed(1), to_km: +to.toFixed(1), visibility_m: v });
  });
  for (const z of zones) {
    z.place = nameFor((z.from_km + z.to_km) / 2, route, places, hazards);
    z.name = `Live: ${z.place}`;
  }
  return { live: true, fetched_at: fetchedAt.toISOString(), clear_visibility_m: CLEAR, ramp_km: 2, zones };
}

export async function liveProfile({ route, places, hazards, table, everyKm = 10, fetchFn }) {
  const pts = samplePoints(route, everyKm);
  const vis = await fetchVisibility(pts, { fetchFn });
  return profileFromSamples(pts, vis, { route, places, hazards, table, everyKm });
}
