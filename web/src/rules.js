// Browser copy of agent/router.py: answers common questions from route data
// with no server. Used when API_URL is empty or the API is unreachable.
import { projectToRoute } from './geo.js';
import { visibilityAt, safeSpeed } from './hazards.js';

const PLACES = {
  delhi: [77.2090, 28.6139], noida: [77.3910, 28.5355], 'greater noida': [77.4977, 28.4744],
  jewar: [77.5560, 28.1250], tappal: [77.5870, 27.9850], mathura: [77.6737, 27.4924],
  vrindavan: [77.7006, 27.5650], agra: [78.0081, 27.1767], aligarh: [78.0880, 27.8974],
};
const KM = (d) => (d < 1 ? 'less than a kilometre' : `${Math.round(d)} kilometre${Math.round(d) === 1 ? '' : 's'}`);
const title = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());

export function makeRules({ route, hazards, profile, table }) {
  const speed = (v) => safeSpeed(v, table).speed_kmh;

  function fogAhead(car) {
    const now = visibilityAt(car, profile);
    const zones = profile.zones.filter((z) => z.to_km > car && z.from_km < car + 40);
    if (now <= 500) {
      const z = zones.find((z) => z.from_km <= car);
      return `You are in fog${z ? ` near ${z.place}` : ''} now, visibility about ${now} metres. Keep to ${speed(now)}.`;
    }
    if (zones.length) {
      const z = zones[0];
      return `Fog ahead near ${z.place} in ${KM(z.from_km - car)}, visibility about ${z.visibility_m} metres. Slow to ${speed(z.visibility_m)} there.`;
    }
    return 'The next 40 kilometres look clear. Normal speed, but stay alert.';
  }

  function placeVis(car, name) {
    const { km, offsetKm } = projectToRoute(route, PLACES[name]);
    if (offsetKm > 15) return fogAhead(car);
    const d = km - car;
    const place = title(name);
    if (d < -1) return `You have already passed ${place}.`;
    const vis = visibilityAt(km, profile);
    const z = profile.zones.find((z) => z.place.toLowerCase() === name && z.to_km > car);
    if (vis < 1000) return `Near ${place}, ${KM(d)} ahead, visibility is about ${vis} metres. Slow to ${speed(vis)} there.`;
    if (z && car >= z.from_km) {
      return `${place} itself is clear. You're in its approach fog now, about ${z.visibility_m} metres, `
        + `for another ${KM(z.to_km - car)}. Keep to ${speed(z.visibility_m)}.`;
    }
    if (z) {
      return `${place} itself is clear, but there's fog of about ${z.visibility_m} metres on the ${KM(z.to_km - z.from_km)} before it, `
        + `starting ${KM(z.from_km - car)} ahead. Slow to ${speed(z.visibility_m)} there.`;
    }
    return `It's clear near ${place}, ${KM(d)} ahead.`;
  }

  function nearby(car, type, label, pins) {
    const h = hazards.find((h) => h.type === type && h.km > car);
    if (!h) return `I can't find a ${label} ahead on this route.`;
    pins.push({ name: h.name || label, in_km: +(h.km - car).toFixed(1), lat: h.lat, lon: h.lon });
    return `The nearest ${label}${h.name ? `, ${h.name},` : ''} is ${KM(h.km - car)} ahead.`;
  }

  function nextHazard(car, type, label) {
    const h = hazards.find((h) => h.type === type && h.km > car);
    if (!h) return `No more ${label}s before Agra.`;
    const vis = visibilityAt(h.km, profile);
    const tail = vis <= 500 ? ` Visibility there is about ${vis} metres, so keep to ${speed(vis)}.` : '';
    return `${h.name || `The next ${label}`} is ${KM(h.km - car)} ahead.${tail}`;
  }

  function speedNow(car) {
    const vis = visibilityAt(car, profile);
    return vis >= 1000 ? `It's clear here. Up to ${speed(vis)} is fine, within the posted limit.`
      : `Visibility is about ${vis} metres here, so keep to ${speed(vis)}.`;
  }

  return function answer(question, car) {
    const q = question.toLowerCase();
    const pins = [];
    const say = (text) => ({ answer: text, pins, source: 'rules' });
    if (/\b(dhaba|food|eat|hungry|restaurant|cafe|chai|tea|coffee|khana)\b/.test(q)) return say(nearby(car, 'food', 'dhaba', pins));
    if (/\b(fuel|petrol|diesel|cng|gas station|pump)\b/.test(q)) return say(nearby(car, 'fuel', 'fuel station', pins));
    if (/\btoll\b/.test(q)) return say(nextHazard(car, 'toll_plaza', 'toll plaza'));
    if (/\b(exit|interchange|junction|turn ?off)\b/.test(q)) return say(nextHazard(car, 'interchange', 'interchange'));
    if (/\b(how (far|long)|distance|reach|arrive|left to)\b/.test(q)) return say(`${KM(route.totalKm - car)} to Agra.`);
    if (/\b(speed|how fast|slow down)\b/.test(q)) return say(speedNow(car));
    const place = Object.keys(PLACES).sort((a, b) => b.length - a.length).find((p) => q.includes(p));
    if (place) return say(placeVis(car, place));
    if (/\b(fog|visib|see|ahead|road|bad|weather|clear|mist|dhund)\b/.test(q)) return say(fogAhead(car));
    return say('I can tell you about fog ahead, visibility near a town, the next toll plaza, the nearest dhaba or fuel, and your safe speed.');
  };
}
