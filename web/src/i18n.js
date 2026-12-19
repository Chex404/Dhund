// English and Hindi (Hinglish) text. Place and toll names stay in English inside
// Hindi sentences, which is how drivers say them and how Polly Kajal reads them.

const store = typeof localStorage === 'undefined' ? null : localStorage;
let lang = store?.getItem('dhund-lang') === 'hi' ? 'hi' : 'en';
export const getLang = () => lang;
export const setLang = (l) => { lang = l === 'hi' ? 'hi' : 'en'; store?.setItem('dhund-lang', lang); };
// BCP 47 tag for speech in and out.
export const speechLang = (l = lang) => (l === 'hi' ? 'hi-IN' : 'en-IN');

// The route being driven (an entry of data/routes.json): its names go into the lines.
let route = { from: { en: 'Delhi', hi: 'दिल्ली' }, to: { en: 'Agra', hi: 'आगरा' },
  road: { en: 'Yamuna Expressway', hi: 'यमुना एक्सप्रेसवे' }, story: { en: '', hi: '' } };
let live = false;
export const setRoute = (meta, { liveFog = false } = {}) => { route = meta; live = liveFog; };
export const rname = (key, l = lang) => route[key]?.[l] ?? route[key]?.en ?? '';

const LEVEL_HI = {
  'very dense fog': 'बहुत घना कोहरा', 'dense fog': 'घना कोहरा', 'thick fog': 'काफ़ी कोहरा',
  fog: 'कोहरा', mist: 'हल्की धुंध', clear: 'साफ़',
};
export const levelLabel = (label, l = lang) => (l === 'hi' ? LEVEL_HI[label] ?? label : label);

export function dist(d, l = lang) {
  if (l === 'hi') return d < 1 ? `${Math.max(100, Math.round(d * 10) * 100)} मीटर` : `${Math.round(d)} किलोमीटर`;
  return d < 1 ? `${Math.max(100, Math.round(d * 10) * 100)} metres` : `${Math.round(d)} kilometre${Math.round(d) === 1 ? '' : 's'}`;
}

const cap = (s) => s[0].toUpperCase() + s.slice(1);

// Spoken lines. Each takes one params object.
const LINES = {
  en: {
    fogZone: ({ label, here, place, vis, speed }) => `${cap(label)} ${here ? 'here' : 'ahead'} near ${place}, visibility about ${vis} metres. Slow to ${speed}.`,
    hazardShort: ({ name, d, speed }) => `${name} in ${d}. Keep to ${speed}.`,
    hazardLong: ({ name, d, vis, speed }) => `${name} in ${d}, visibility ${vis} metres. Keep to ${speed}.`,
    toll_plaza: 'Toll plaza', interchange: 'Interchange', bridge: 'Flyover',
    arrived: () => `You have reached ${rname('to', 'en')}. Drive safe.`,
    ready: () => `${live ? `Live fog now on the ${rname('road', 'en')}, ${rname('from', 'en')} to ${rname('to', 'en')}, from the current Open-Meteo forecast.` : rname('story', 'en')} Press Start drive, then tap Ask Dhund or press Space to talk.`,
    liveFail: 'I could not get the live fog forecast, so this is the replay night instead.',
    liveNone: ({ km }) => `Live forecast: no fog under 1 kilometre on the next ${km} kilometres right now.`,
    checkLead: ({ min }) => `You've been in dense fog for ${min} minutes.`,
    checkQ: 'Are you okay? Say yes if you are fine.',
    checkOk: 'Good. Stay slow and keep your fog lights on.',
    alerted: "I've emailed your family your location. Pull over safely if you can.",
    alertFailed: "I couldn't reach your family. If you need help, call 112.",
    alertRecent: 'Your family was alerted a moment ago. Pull over safely if you can.',
    alertDemo: '(Demo, no API) Your family would get an email with your location now.',
    sorry: ({ msg }) => `Sorry, I could not answer: ${msg}`,
    stoppedAhead: ({ d, speed }) => `Stopped vehicle ${d} ahead. Slow to ${speed}, and move to the other lane if it's clear.`,
    stopReported: "I've told the cars behind you that you've stopped. Keep your hazard lights on.",
    stopCleared: 'Good. Cars behind you will no longer be warned.',
    overspeed: ({ you, speed }) => `You're at ${you}. Slow to ${speed}.`,
    youAre: ({ you }) => `You're at ${you}.`,
    gpsWait: 'Finding your position. Allow location access if the browser asks.',
    gpsOn: ({ km }) => `On the ${rname('road', 'en')} at km ${km} from ${rname('from', 'en')}. I'll warn you about the road ahead.`,
    gpsOff: ({ d }) => `You're ${d} from the ${rname('from', 'en')} to ${rname('to', 'en')} route. I'll start warning you once you're on it.`,
    gpsNone: "This browser can't share your location.",
    gpsError: ({ msg }) => `Location problem: ${msg}`,
  },
  hi: {
    fogZone: ({ label, here, place, vis, speed }) => `${here ? 'यहाँ' : 'आगे'} ${place} के पास ${label} है, विज़िबिलिटी करीब ${vis} मीटर। स्पीड ${speed} कर लीजिए।`,
    hazardShort: ({ name, d, speed }) => `${d} में ${name}। ${speed} पर रहिए।`,
    hazardLong: ({ name, d, vis, speed }) => `${d} में ${name}, विज़िबिलिटी ${vis} मीटर। ${speed} पर रहिए।`,
    toll_plaza: 'टोल प्लाज़ा', interchange: 'इंटरचेंज', bridge: 'फ़्लाईओवर',
    arrived: () => `आप ${rname('to', 'hi')} पहुँच गए। ध्यान से चलाइए।`,
    ready: () => `${live ? `${rname('road', 'hi')} पर अभी का कोहरा, ${rname('from', 'hi')} से ${rname('to', 'hi')}, Open-Meteo के ताज़ा अनुमान से।` : rname('story', 'hi')} “ड्राइव शुरू” दबाइए, फिर “Dhund से पूछें” या Space दबाकर बोलिए।`,
    liveFail: 'कोहरे का ताज़ा अनुमान नहीं मिला, इसलिए रीप्ले वाली रात चला रही हूँ।',
    liveNone: ({ km }) => `ताज़ा अनुमान: अभी अगले ${km} किलोमीटर में 1 किलोमीटर से कम विज़िबिलिटी वाला कोहरा नहीं है।`,
    checkLead: ({ min }) => `आप ${min} मिनट से घने कोहरे में हैं।`,
    checkQ: 'क्या आप ठीक हैं? ठीक हैं तो हाँ बोलिए।',
    checkOk: 'बढ़िया। धीरे चलिए और फ़ॉग लाइट जलाए रखिए।',
    alerted: 'मैंने आपके परिवार को आपकी लोकेशन ईमेल कर दी है। हो सके तो गाड़ी सुरक्षित जगह रोक लीजिए।',
    alertFailed: 'आपके परिवार तक संदेश नहीं पहुँचा। मदद चाहिए तो 112 पर कॉल कीजिए।',
    alertRecent: 'आपके परिवार को अभी-अभी सूचना भेजी जा चुकी है। हो सके तो गाड़ी सुरक्षित जगह रोक लीजिए।',
    alertDemo: '(डेमो, API नहीं) अभी आपके परिवार को आपकी लोकेशन का ईमेल जाता।',
    sorry: ({ msg }) => `माफ़ कीजिए, जवाब नहीं दे पाई: ${msg}`,
    stoppedAhead: ({ d, speed }) => `${d} आगे एक गाड़ी रुकी हुई है। ${speed} पर आइए, और लेन खाली हो तो दूसरी लेन में चलिए।`,
    stopReported: 'पीछे वाली गाड़ियों को बता दिया है कि आप रुके हैं। हैज़र्ड लाइट जलाए रखिए।',
    stopCleared: 'ठीक है। अब पीछे वाली गाड़ियों को चेतावनी नहीं जाएगी।',
    overspeed: ({ you, speed }) => `आप ${you} पर हैं। ${speed} पर आइए।`,
    youAre: ({ you }) => `आप ${you} पर हैं।`,
    gpsWait: 'आपकी लोकेशन ढूँढ रही हूँ। ब्राउज़र पूछे तो लोकेशन की अनुमति दीजिए।',
    gpsOn: ({ km }) => `आप ${rname('road', 'hi')} पर ${rname('from', 'hi')} से ${km} किलोमीटर पर हैं। आगे के रास्ते के बारे में बताती रहूँगी।`,
    gpsOff: ({ d }) => `आप ${rname('from', 'hi')}-${rname('to', 'hi')} रास्ते से ${d} दूर हैं। रास्ते पर आते ही चेतावनी शुरू करूँगी।`,
    gpsNone: 'यह ब्राउज़र आपकी लोकेशन नहीं दे सकता।',
    gpsError: ({ msg }) => `लोकेशन में दिक्कत: ${msg}`,
  },
};

export function line(key, params = {}, l = lang) {
  const v = LINES[l][key] ?? LINES.en[key];
  return typeof v === 'function' ? v(params) : v;
}

// Screen labels: elements with data-i18n="key" get their text swapped.
const UI = {
  en: {
    advised: 'km/h advised', vis: 'Visibility', from: () => `From ${rname('from', 'en')}`, to: () => `To ${rname('to', 'en')}`, time: 'Time',
    start: '▶ Start drive', pause: '❚❚ Pause', resume: '▶ Resume drive', speed: 'Speed', jump: 'Jump to km',
    ask: '🎙 Ask Dhund', listening: '● Listening…', thinking: '… thinking', askBtn: 'Ask',
    placeholder: () => `or type: How bad is it near ${rname('to', 'en')}?`, sos: 'SOS', checkNow: 'Check in now',
    stopped: "⚠ I've stopped", moving: '▶ Moving again',
    rate: 'Replay', driver: 'Driver', obey: 'obeys Dhund', you: 'Your speed', gps: '📍 Use my GPS', gpsStop: '📍 Stop GPS', gpsLost: 'no GPS signal right now',
    driveView: 'Drive view', mapView: 'Map view', next: 'Next', toDest: () => `to ${rname('to', 'en')}`,
    routeLbl: 'Route', fogLbl: 'Fog', replay: 'Replay night', liveFog: 'Live now',
    tag: () => `hands-free fog co-pilot · ${rname('road', 'en')} · ${live ? 'live fog from the current forecast' : rname('tag', 'en')}`,
    okQ: 'Are you okay?', okHint: 'Say “yes”, or tap the button. Otherwise your family gets an email in', okBtn: "I'm OK",
  },
  hi: {
    advised: 'km/h सलाह', vis: 'विज़िबिलिटी', from: () => `${rname('from', 'hi')} से`, to: () => `${rname('to', 'hi')} तक`, time: 'समय',
    start: '▶ ड्राइव शुरू', pause: '❚❚ रोकें', resume: '▶ फिर चलें', speed: 'स्पीड', jump: 'km पर जाएँ',
    ask: '🎙 Dhund से पूछें', listening: '● सुन रही हूँ…', thinking: '… सोच रही हूँ', askBtn: 'पूछें',
    placeholder: () => `या लिखें: ${rname('to', 'hi')} के पास कोहरा कैसा है?`, sos: 'SOS', checkNow: 'अभी पूछें',
    stopped: '⚠ गाड़ी रुकी है', moving: '▶ फिर चल रहे हैं',
    rate: 'रीप्ले', driver: 'ड्राइवर', obey: 'Dhund की मानें', you: 'आपकी स्पीड', gps: '📍 मेरा GPS', gpsStop: '📍 GPS बंद', gpsLost: 'अभी GPS सिग्नल नहीं है',
    driveView: 'ड्राइव व्यू', mapView: 'मैप व्यू', next: 'आगे', toDest: () => `${rname('to', 'hi')} तक`,
    routeLbl: 'रास्ता', fogLbl: 'कोहरा', replay: 'रीप्ले वाली रात', liveFog: 'अभी का',
    tag: () => `हैंड्स-फ़्री फ़ॉग को-पायलट · ${rname('road', 'hi')} · ${live ? 'ताज़ा अनुमान से असली कोहरा' : rname('tag', 'hi')}`,
    okQ: 'क्या आप ठीक हैं?', okHint: '“हाँ” बोलिए या बटन दबाइए। नहीं तो आपके परिवार को ईमेल जाएगा,', okBtn: 'मैं ठीक हूँ',
  },
};
export const ui = (key) => { const v = UI[lang][key] ?? UI.en[key]; return typeof v === 'function' ? v() : v; };

export function applyUI(doc = document) {
  doc.documentElement.lang = lang;
  for (const el of doc.querySelectorAll('[data-i18n]')) el.textContent = ui(el.dataset.i18n);
  for (const el of doc.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = ui(el.dataset.i18nPlaceholder);
}
