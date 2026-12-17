// Route geometry helpers. Coordinates are [lon, lat], distances in km.

const R = 6371.0088;
const rad = (d) => (d * Math.PI) / 180;

export function haversineKm(a, b) {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Build a route with cumulative km at each vertex.
export function buildRoute(coords) {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + haversineKm(coords[i - 1], coords[i]));
  return { coords, cum, totalKm: cum[cum.length - 1] };
}

// Route from an ORS GeoJSON FeatureCollection.
export function routeFromGeoJSON(gj) {
  return buildRoute(gj.features[0].geometry.coordinates);
}

// Point at a given km along the route (linear interpolation).
export function positionAt(route, km) {
  const { coords, cum, totalKm } = route;
  if (km <= 0) return coords[0];
  if (km >= totalKm) return coords[coords.length - 1];
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= km) lo = mid; else hi = mid;
  }
  const seg = cum[hi] - cum[lo] || 1e-9;
  const t = (km - cum[lo]) / seg;
  const [a, b] = [coords[lo], coords[hi]];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// Nearest point on the route: { km along route, offsetKm from the route }.
export function projectToRoute(route, p) {
  const { coords, cum } = route;
  const kx = R * rad(1) * Math.cos(rad(p[1]));
  const ky = R * rad(1);
  let best = { km: 0, offsetKm: Infinity };
  for (let i = 1; i < coords.length; i++) {
    const ax = (coords[i - 1][0] - p[0]) * kx, ay = (coords[i - 1][1] - p[1]) * ky;
    const bx = (coords[i][0] - p[0]) * kx, by = (coords[i][1] - p[1]) * ky;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best.offsetKm) best = { km: cum[i - 1] + t * (cum[i] - cum[i - 1]), offsetKm: d };
  }
  return best;
}
