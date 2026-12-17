// Rule-based hazard engine. Runs in the browser on every scenario tick, so
// proactive warnings never wait on the model.
import { projectToRoute } from './geo.js';

export function safeSpeed(visibilityM, table) {
  for (const row of table.rows) if (visibilityM <= row.max_visibility_m) return row;
  return table.rows[table.rows.length - 1];
}

// Visibility (m) at a km along the route from the scripted fog profile.
// Zones ramp linearly from clear to their visibility over ramp_km.
export function visibilityAt(km, profile) {
  const clear = profile.clear_visibility_m;
  const ramp = profile.ramp_km ?? 0;
  let vis = clear;
  for (const z of profile.zones) {
    let v;
    if (km >= z.from_km && km <= z.to_km) v = z.visibility_m;
    else if (ramp > 0 && km > z.from_km - ramp && km < z.from_km) v = lerp(clear, z.visibility_m, (km - (z.from_km - ramp)) / ramp);
    else if (ramp > 0 && km > z.to_km && km < z.to_km + ramp) v = lerp(z.visibility_m, clear, (km - z.to_km) / ramp);
    if (v !== undefined) vis = Math.min(vis, v);
  }
  return Math.round(vis);
}
const lerp = (a, b, t) => a + (b - a) * t;

const LABEL = { toll_plaza: 'Toll plaza', interchange: 'Interchange', bridge: 'Flyover', food: 'Dhaba', fuel: 'Fuel station' };
export const ROAD_HAZARDS = new Set(['toll_plaza', 'interchange', 'bridge']);

function classify(tags) {
  if (tags.barrier === 'toll_booth') return 'toll_plaza';
  if (tags.highway === 'motorway_junction') return 'interchange';
  if (tags.bridge === 'yes') return 'bridge';
  if (tags.amenity === 'fuel') return 'fuel';
  if (['restaurant', 'fast_food', 'cafe'].includes(tags.amenity)) return 'food';
  return null;
}

// Turn Overpass output plus hand-added hazards into a sorted list placed on the route.
// Features further than maxOffsetKm from the route are dropped; road hazards of the
// same type closer than mergeKm are merged (a toll plaza is many booth nodes).
export function placeHazards(route, overpass, manual, { maxOffsetKm = 0.5, foodOffsetKm = 2, mergeKm = { toll_plaza: 1, interchange: 2, bridge: 0.3 } } = {}) {
  const raw = [];
  for (const e of overpass?.elements ?? []) {
    const tags = e.tags ?? {};
    const type = classify(tags);
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    if (!type || lat == null) continue;
    raw.push({ id: `${e.type}/${e.id}`, osmType: e.type, type, name: tags.name || tags['name:en'] || tags.ref || null, lat, lon });
  }
  const labels = [];
  for (const [i, h] of (manual?.hazards ?? []).entries()) (h.label_only ? labels : raw).push({ id: `manual/${i}`, ...h });

  // Keep only names that read well when spoken: "Jewar Toll Plaza", "Jewar interchange".
  for (const h of raw) {
    if (!h.name) continue;
    if (h.type === 'toll_plaza' && !/toll/i.test(h.name)) h.name = null;
    else if (h.type === 'interchange' && !/interchange|junction/i.test(h.name)) h.name = `${h.name} interchange`;
  }

  const placed = [];
  for (const h of raw) {
    const { km, offsetKm } = projectToRoute(route, [h.lon, h.lat]);
    const limit = ROAD_HAZARDS.has(h.type) ? maxOffsetKm : foodOffsetKm;
    // A toll plaza across the expressway is mapped as a way or sits on the road line;
    // lone booth nodes a few dozen metres off are exit-ramp tolls the driver never meets.
    const mainline = h.type !== 'toll_plaza' || h.osmType === 'way' || offsetKm < 0.015 || String(h.id).startsWith('manual/');
    if (offsetKm <= limit) placed.push({ ...h, mainline, km: +km.toFixed(2), offsetKm: +offsetKm.toFixed(2) });
  }
  placed.sort((a, b) => a.km - b.km);

  const out = [];
  for (const h of placed) {
    const prev = out.findLast((o) => o.type === h.type);
    if (ROAD_HAZARDS.has(h.type) && prev && h.km - prev.km < (mergeKm[h.type] ?? 0.5)) {
      if (!prev.name && h.name) prev.name = h.name;
      prev.mainline ||= h.mainline;
      continue;
    }
    out.push(h);
  }
  const kept = out.filter((h) => h.mainline);
  out.length = 0; out.push(...kept);
  for (const l of labels) {
    const { km } = projectToRoute(route, [l.lon, l.lat]);
    const near = out.filter((o) => o.type === l.type && Math.abs(o.km - km) < 1.5)
      .sort((a, b) => Math.abs(a.km - km) - Math.abs(b.km - km))[0];
    if (near) near.name = l.name;
  }
  return out;
}

const roundKm = (d) => (d < 1 ? `${Math.round(d * 10) * 100} metres` : `${Math.round(d)} kilometre${Math.round(d) === 1 ? '' : 's'}`);

// Stateful engine: call tick(carKm) on every scenario step; it returns new
// warnings once each, as { id, text, speedKmh, level }.
// Only toll plazas and interchanges are spoken (the expressway has a bridge
// every few hundred metres). Road-hazard warnings keep minGapKm apart so the
// driver is not talked at constantly; fog-zone warnings always go through.
export class HazardEngine {
  constructor({ hazards, profile, table, lookaheadKm = 3, fogLeadKm = 5, warnBelowM = 500,
                minGapKm = 2, spokenTypes = ['toll_plaza', 'interchange'], interchangeBelowM = 200 }) {
    Object.assign(this, { hazards, profile, table, lookaheadKm, fogLeadKm, warnBelowM, minGapKm, interchangeBelowM });
    this.spoken = new Set(spokenTypes);
    this.reset();
  }

  reset() { this.warned = new Set(); this.lastKm = -Infinity; }

  tick(carKm) {
    const parts = [];
    let speed = null, level = 'clear';
    const note = (row) => {
      if (speed === null || row.speed_kmh < speed) { speed = row.speed_kmh; level = row.level; }
    };

    for (const [i, z] of this.profile.zones.entries()) {
      const id = `fog/${i}`;
      if (this.warned.has(id) || z.visibility_m > this.warnBelowM) continue;
      if (carKm >= z.from_km - this.fogLeadKm && carKm < z.to_km) {
        this.warned.add(id);
        const row = safeSpeed(z.visibility_m, this.table);
        note(row);
        const where = carKm >= z.from_km ? 'here' : 'ahead';
        parts.push(z.warning ? z.warning.replace('{in}', roundKm(Math.max(0, z.from_km - carKm)))
          : `${cap(row.label)} ${where} near ${z.place}, visibility about ${z.visibility_m} metres. Slow to ${row.speed_kmh}.`);
      }
    }

    const fogSpoken = parts.length > 0;
    for (const h of this.hazards) {
      if (!this.spoken.has(h.type) || this.warned.has(h.id)) continue;
      if (!fogSpoken && carKm - this.lastKm < this.minGapKm) break;
      const d = h.km - carKm;
      if (d <= 0 || d > this.lookaheadKm) continue;
      const vis = visibilityAt(h.km, this.profile);
      if (vis > this.warnBelowM) continue;
      if (h.type === 'interchange' && vis > this.interchangeBelowM) continue;   // only worth a word in thick fog
      this.warned.add(h.id);
      const row = safeSpeed(vis, this.table);
      note(row);
      const name = h.name && h.type !== 'bridge' ? h.name.replace(/^./, (c) => c.toUpperCase()) : LABEL[h.type];
      // Inside a fog zone already announced, the driver knows the visibility: keep it short.
      const sameFog = Math.abs(visibilityAt(carKm, this.profile) - vis) < 20;
      parts.push(sameFog ? `${name} in ${roundKm(d)}. Keep to ${row.speed_kmh}.`
        : `${name} in ${roundKm(d)}, visibility ${vis} metres. Keep to ${row.speed_kmh}.`);
      break; // one road hazard per warning
    }

    if (!parts.length) return [];
    this.lastKm = carKm;
    return [{ id: `w/${carKm.toFixed(1)}`, text: parts.join(' '), speedKmh: speed, level }];
  }
}
const cap = (s) => s[0].toUpperCase() + s.slice(1);
