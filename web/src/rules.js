// Browser copy of agent/router.py: answers common questions from route data
// with no server. Used when API_URL is empty or the API is unreachable, and for
// Hindi. Understands English, Hindi (Devanagari) and Hinglish (Hindi in Latin letters).
import { projectToRoute } from './geo.js';
import { visibilityAt, safeSpeed } from './hazards.js';
import { dist, getLang } from './i18n.js';

const PLACES = {
  delhi: [77.2090, 28.6139], noida: [77.3910, 28.5355], 'greater noida': [77.4977, 28.4744],
  jewar: [77.5560, 28.1250], tappal: [77.5870, 27.9850], mathura: [77.6737, 27.4924],
  vrindavan: [77.7006, 27.5650], agra: [78.0081, 27.1767], aligarh: [78.0880, 27.8974],
};
// How the places come back from Hindi speech recognition.
const PLACE_HI = {
  'ग्रेटर नोएडा': 'greater noida', 'दिल्ली': 'delhi', 'नोएडा': 'noida', 'जेवर': 'jewar', 'टप्पल': 'tappal',
  'मथुरा': 'mathura', 'वृंदावन': 'vrindavan', 'वृन्दावन': 'vrindavan', 'आगरा': 'agra', 'अलीगढ़': 'aligarh', 'अलीगढ': 'aligarh',
};
const title = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());

// Intents. Latin patterns use word boundaries; Devanagari ones can't (\b is ASCII only).
const INTENTS = [
  ['food', /\b(dhaba|food|eat|hungry|restaurant|cafe|chai|tea|coffee|khana|khaana|bhook|bhookh)\b|ढाबा|खाना|भूख|चाय|होटल|रेस्टोरेंट/],
  ['fuel', /\b(fuel|petrol|diesel|cng|gas station|pump)\b|पेट्रोल|डीज़ल|डीजल|पंप|सीएनजी|तेल/],
  ['toll', /\btoll\b|टोल/],
  ['exit', /\b(exit|interchange|junction|turn ?off)\b|एग्ज़िट|एग्जिट|इंटरचेंज|निकास/],
  ['distance', /\b(how (far|long)|distance|reach|arrive|left to|kitni door|kitna door|kitni dur|kab tak|kab pahunch\w*)\b|कितनी दूर|कितना दूर|दूरी|कब तक|कब पहुँच|कब पहुंच/],
  ['speed', /\b(speed|how fast|slow down|raftaar|raftar|kitni tez)\b|स्पीड|रफ़्तार|रफ्तार|कितनी तेज़|कितनी तेज/],
];
const FOG = /\b(fog|visib\w*|see|ahead|road|bad|weather|clear|mist|dhund|kohra|kohre|aage|mausam|rasta)\b|कोहरा|कोहरे|धुंध|दिख|आगे|मौसम|रास्ता|सड़क/;

const T = {
  en: {
    inFog: (place, vis, s) => `You are in fog${place ? ` near ${place}` : ''} now, visibility about ${vis} metres. Keep to ${s}.`,
    fogAhead: (place, d, vis, s) => `Fog ahead near ${place} in ${d}, visibility about ${vis} metres. Slow to ${s} there.`,
    clear40: 'The next 40 kilometres look clear. Normal speed, but stay alert.',
    passed: (p) => `You have already passed ${p}.`,
    nearVis: (p, d, vis, s) => `Near ${p}, ${d} ahead, visibility is about ${vis} metres. Slow to ${s} there.`,
    approachIn: (p, vis, d, s) => `${p} itself is clear. You're in its approach fog now, about ${vis} metres, for another ${d}. Keep to ${s}.`,
    approachAhead: (p, vis, len, d, s) => `${p} itself is clear, but there's fog of about ${vis} metres on the ${len} before it, starting ${d} ahead. Slow to ${s} there.`,
    placeClear: (p, d) => `It's clear near ${p}, ${d} ahead.`,
    noneAhead: (label) => `I can't find a ${label} ahead on this route.`,
    nearest: (label, name, d) => `The nearest ${label}${name ? `, ${name},` : ''} is ${d} ahead.`,
    noMore: (label) => `No more ${label}s before Agra.`,
    next: (name, label, d, tail) => `${name || `The next ${label}`} is ${d} ahead.${tail}`,
    tail: (vis, s) => ` Visibility there is about ${vis} metres, so keep to ${s}.`,
    toAgra: (d) => `${d} to Agra.`,
    speedClear: (s) => `It's clear here. Up to ${s} is fine, within the posted limit.`,
    speedFog: (vis, s) => `Visibility is about ${vis} metres here, so keep to ${s}.`,
    help: 'I can tell you about fog ahead, visibility near a town, the next toll plaza, the nearest dhaba or fuel, and your safe speed.',
    labels: { food: 'dhaba', fuel: 'fuel station', toll: 'toll plaza', exit: 'interchange' },
  },
  hi: {
    inFog: (place, vis, s) => `आप अभी${place ? ` ${place} के पास` : ''} कोहरे में हैं, विज़िबिलिटी करीब ${vis} मीटर। ${s} पर रहिए।`,
    fogAhead: (place, d, vis, s) => `${d} आगे ${place} के पास कोहरा है, विज़िबिलिटी करीब ${vis} मीटर। वहाँ स्पीड ${s} कर लीजिए।`,
    clear40: 'अगले 40 किलोमीटर रास्ता साफ़ दिख रहा है। नॉर्मल स्पीड चलिए, पर ध्यान रखिए।',
    passed: (p) => `${p} तो आप पीछे छोड़ आए।`,
    nearVis: (p, d, vis, s) => `${p} के पास, ${d} आगे, विज़िबिलिटी करीब ${vis} मीटर है। वहाँ स्पीड ${s} कर लीजिए।`,
    approachIn: (p, vis, d, s) => `${p} में मौसम साफ़ है। आप अभी उससे पहले वाले कोहरे में हैं, करीब ${vis} मीटर, और ${d} तक। ${s} पर रहिए।`,
    approachAhead: (p, vis, len, d, s) => `${p} में मौसम साफ़ है, पर उससे पहले ${len} तक करीब ${vis} मीटर का कोहरा है, ${d} आगे से। वहाँ स्पीड ${s} कर लीजिए।`,
    placeClear: (p, d) => `${p} के पास मौसम साफ़ है, ${d} आगे।`,
    noneAhead: (label) => `इस रास्ते पर आगे कोई ${label} नहीं मिला।`,
    nearest: (label, name, d) => `सबसे पास ${label}${name ? `, ${name},` : ''} ${d} आगे है।`,
    noMore: (label) => `आगरा से पहले अब कोई ${label} नहीं है।`,
    next: (name, label, d, tail) => `${name || `अगला ${label}`} ${d} आगे है।${tail}`,
    tail: (vis, s) => ` वहाँ विज़िबिलिटी करीब ${vis} मीटर है, तो ${s} पर रहिए।`,
    toAgra: (d) => `आगरा ${d} दूर है।`,
    speedClear: (s) => `यहाँ मौसम साफ़ है। ${s} तक ठीक है, स्पीड लिमिट के अंदर।`,
    speedFog: (vis, s) => `यहाँ विज़िबिलिटी करीब ${vis} मीटर है, तो ${s} पर रहिए।`,
    help: 'मैं आगे के कोहरे, किसी शहर के पास विज़िबिलिटी, अगले टोल प्लाज़ा, सबसे पास के ढाबे या पेट्रोल पंप, और सही स्पीड के बारे में बता सकती हूँ।',
    labels: { food: 'ढाबा', fuel: 'पेट्रोल पंप', toll: 'टोल प्लाज़ा', exit: 'इंटरचेंज' },
  },
};

export function makeRules({ route, hazards, profile, table }) {
  const speed = (v) => safeSpeed(v, table).speed_kmh;

  return function answer(question, car, lang = getLang()) {
    const t = T[lang] ?? T.en;
    const D = (d) => dist(d, lang);
    const q = question.toLowerCase();
    const pins = [];
    const say = (text) => ({ answer: text, pins, source: 'rules', lang });

    const fogAhead = () => {
      const now = visibilityAt(car, profile);
      const zones = profile.zones.filter((z) => z.to_km > car && z.from_km < car + 40);
      if (now <= 500) return t.inFog(zones.find((z) => z.from_km <= car)?.place, now, speed(now));
      if (zones.length) { const z = zones[0]; return t.fogAhead(z.place, D(z.from_km - car), z.visibility_m, speed(z.visibility_m)); }
      return t.clear40;
    };

    const placeVis = (name) => {
      const { km, offsetKm } = projectToRoute(route, PLACES[name]);
      if (offsetKm > 15) return fogAhead();
      const d = km - car;
      const place = title(name);
      if (d < -1) return t.passed(place);
      const vis = visibilityAt(km, profile);
      const z = profile.zones.find((z) => z.place.toLowerCase() === name && z.to_km > car);
      if (vis < 1000) return t.nearVis(place, D(d), vis, speed(vis));
      if (z && car >= z.from_km) return t.approachIn(place, z.visibility_m, D(z.to_km - car), speed(z.visibility_m));
      if (z) return t.approachAhead(place, z.visibility_m, D(z.to_km - z.from_km), D(z.from_km - car), speed(z.visibility_m));
      return t.placeClear(place, D(d));
    };

    const nearby = (type, label) => {
      const h = hazards.find((h) => h.type === type && h.km > car);
      if (!h) return t.noneAhead(label);
      pins.push({ name: h.name || label, in_km: +(h.km - car).toFixed(1), lat: h.lat, lon: h.lon });
      return t.nearest(label, h.name, D(h.km - car));
    };

    const nextHazard = (type, label) => {
      const h = hazards.find((h) => h.type === type && h.km > car);
      if (!h) return t.noMore(label);
      const vis = visibilityAt(h.km, profile);
      return t.next(h.name, label, D(h.km - car), vis <= 500 ? t.tail(vis, speed(vis)) : '');
    };

    const intent = INTENTS.find(([, re]) => re.test(q))?.[0];
    if (intent === 'food') return say(nearby('food', t.labels.food));
    if (intent === 'fuel') return say(nearby('fuel', t.labels.fuel));
    if (intent === 'toll') return say(nextHazard('toll_plaza', t.labels.toll));
    if (intent === 'exit') return say(nextHazard('interchange', t.labels.exit));
    if (intent === 'distance') return say(t.toAgra(D(route.totalKm - car)));
    if (intent === 'speed') {
      const vis = visibilityAt(car, profile);
      return say(vis >= 1000 ? t.speedClear(speed(vis)) : t.speedFog(vis, speed(vis)));
    }
    const hiPlace = Object.keys(PLACE_HI).find((p) => q.includes(p));
    const place = hiPlace ? PLACE_HI[hiPlace] : Object.keys(PLACES).sort((a, b) => b.length - a.length).find((p) => q.includes(p));
    if (place) return say(placeVis(place));
    if (FOG.test(q)) return say(fogAhead());
    return say(t.help);
  };
}
