// "Stopped vehicle ahead": a car that stops reports its spot through the
// /stopped Lambda (DynamoDB), and every other car polls the list.
// Without an API (local runs) tabs share reports over a BroadcastChannel instead.

const API = () => (window.DHUND_CONFIG?.API_URL || '').replace(/\/$/, '');

// One id per tab, so two windows of the same browser count as two cars.
export const myId = sessionStorage.getItem('dhund-car')
  || (sessionStorage.setItem('dhund-car', `car-${Math.random().toString(36).slice(2, 10)}`), sessionStorage.getItem('dhund-car'));

const local = new Map();
let mine = null;
const chan = 'BroadcastChannel' in window ? new BroadcastChannel('dhund-stopped') : null;
chan?.addEventListener('message', ({ data }) => {
  if (data.type === 'stop') local.set(data.item.id, data.item);
  if (data.type === 'clear') local.delete(data.id);
  if (data.type === 'hello' && mine) chan.postMessage({ type: 'stop', item: mine });
});
chan?.postMessage({ type: 'hello' });

// Best effort: if the API is down, other tabs on this computer still hear about it.
async function post(body) {
  try {
    const r = await fetch(`${API()}/stopped`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!r.ok) console.warn('stopped report failed', r.status);
  } catch (e) { console.warn('stopped report failed', e); }
}

// where: { route, car_km, lat, lon }
export async function reportStop(where) {
  mine = { id: myId, route: where.route, car_km: where.car_km, lat: where.lat, lon: where.lon, since: Math.floor(Date.now() / 1000) };
  chan?.postMessage({ type: 'stop', item: mine });
  if (API()) await post({ id: myId, ...where });
}

export async function clearStop() {
  mine = null;
  chan?.postMessage({ type: 'clear', id: myId });
  if (API()) await post({ id: myId, cleared: true });
}

// Other cars' stops on this route, nearest km first.
export async function listStopped(route = 'delhi-agra') {
  let items = [...local.values()].filter((i) => (i.route ?? 'delhi-agra') === route);
  if (API()) {
    try {
      const r = await fetch(`${API()}/stopped?route=${encodeURIComponent(route)}`);
      if (r.ok) {
        const shared = (await r.json()).stopped.filter((i) => (i.route ?? 'delhi-agra') === route);
        items = [...shared, ...items.filter((i) => !shared.some((j) => j.id === i.id))];
      }
    } catch { /* keep the local list */ }
  }
  return items.filter((i) => i.id !== myId).sort((a, b) => a.car_km - b.car_km);
}
