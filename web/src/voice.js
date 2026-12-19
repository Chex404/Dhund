// Speaking (Polly through the /speak Lambda, or the browser voice as fallback)
// and listening (Chrome's Web Speech API, en-IN).

import { getLang, speechLang } from './i18n.js';

const API = () => (window.DHUND_CONFIG?.API_URL || '').replace(/\/$/, '');
// Spoken lines wait in a priority queue:
//   critical: a stopped vehicle ahead, the check-in, family alerts. Cuts off a lower line.
//   warning:  fog and road warnings.
//   info:     answers and confirmations.
// Same priority plays first-come first-served. A line is dropped if it goes
// stale before its turn: stale() says so (e.g. the car passed the toll), or it
// waited longer than maxAgeMs.
const RANK = { critical: 0, warning: 1, info: 2 };
const queue = [];
let current = null;          // { item, stop }
let seq = 0;

export const isSpeaking = () => !!current || queue.length > 0;

// key: a newer line with the same key replaces one still waiting (e.g. the latest speed advice).
export function speak(text, { priority, urgent = false, stale = null, maxAgeMs, key = null, lang = speechLang() } = {}) {
  priority = priority ?? (urgent ? 'warning' : 'info');
  const item = { text, lang, priority, rank: RANK[priority] ?? 2, stale, key, seq: seq++, at: Date.now(),
                 maxAgeMs: maxAgeMs ?? (priority === 'info' ? 60000 : 20000) };
  if (key) for (let i = queue.length - 1; i >= 0; i--) if (queue[i].key === key) queue.splice(i, 1);
  if (API()) fetchAudio(text, lang).catch(() => {});   // start fetching the audio now
  queue.push(item);
  queue.sort((a, b) => a.rank - b.rank || a.seq - b.seq);
  if (current && item.rank === 0 && current.item.rank > 0) {
    queue.unshift(current.item);         // say it again afterwards, if it's still worth saying
    queue.sort((a, b) => a.rank - b.rank || a.seq - b.seq);
    current.stop();
  } else if (!current) next();
}

const isStale = (it) => Date.now() - it.at > it.maxAgeMs || (it.stale && it.stale());

async function next() {
  let item;
  while ((item = queue.shift()) && isStale(item)) console.info('dropped stale line:', item.text);
  if (!item) { current = null; return; }
  const me = { item };
  me.stop = () => { me.stopped = true; current = null; next(); };   // replaced once audio starts
  current = me;
  try {
    if (API()) await playPolly(item, me); else await playBrowser(item, me);
  } catch (e) {
    if (current === me && !me.stopped) {
      console.warn('speak failed, using browser voice', e);
      try { await playBrowser(item, me); } catch {}
    }
  }
  if (current === me) { current = null; next(); }
}

// Polly audio is fetched as soon as a line is queued (not when its turn comes), and
// kept for lines that repeat, so there's no gap between lines. A failed fetch is
// retried twice; only then does that line fall back to the browser voice.
const audioCache = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchOnce(text, lang) {
  const r = await fetch(`${API()}/speak`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, lang }),
  });
  if (!r.ok) throw new Error(`speak ${r.status}`);
  return (await r.json()).audio;
}
function fetchAudio(text, lang) {
  const k = `${lang}|${text}`;
  if (!audioCache.has(k)) {
    const p = (async () => {
      for (let i = 0; ; i++) {
        try { return await fetchOnce(text, lang); } catch (e) { if (i >= 2) throw e; await sleep(400 * (i + 1)); }
      }
    })();
    p.catch(() => audioCache.delete(k));
    audioCache.set(k, p);
    if (audioCache.size > 60) audioCache.delete(audioCache.keys().next().value);
  }
  return audioCache.get(k);
}
// Wake the speak Lambda on page load, so the first warning isn't slowed by a cold start.
export function warmUp() { if (API()) fetchAudio('.', speechLang()).catch(() => {}); }

async function playPolly({ text, lang }, me) {
  const audio = await fetchAudio(text, lang);
  if (me.stopped) return;
  const el = new Audio(`data:audio/mpeg;base64,${audio}`);
  await new Promise((res, rej) => {
    me.stop = () => { me.stopped = true; el.pause(); res(); current = null; next(); };
    el.onended = res; el.onerror = rej; el.play().catch(rej);
  });
}

function playBrowser({ text, lang }, me) {
  return new Promise((res) => {
    me.stop = () => { me.stopped = true; speechSynthesis.cancel(); res(); current = null; next(); };
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    const v = speechSynthesis.getVoices().find((v) => v.lang === lang);
    if (v) u.voice = v;
    u.onend = res; u.onerror = res;
    speechSynthesis.speak(u);
  });
}

// One-shot recognition. Resolves with the transcript, or '' if nothing was heard.
export function listen() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return Promise.reject(new Error('Voice input needs Chrome or Edge. Type your question instead.'));
  return new Promise((resolve, reject) => {
    const rec = new SR();
    rec.lang = speechLang();
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    let said = '';
    rec.onresult = (e) => { said = e.results[0][0].transcript; };
    rec.onerror = (e) => (e.error === 'no-speech' ? resolve('') : reject(new Error(e.error)));
    rec.onend = () => resolve(said);
    rec.start();
  });
}

// Ask the agent API; with no API configured, or if it fails, answer locally.
// ctx: { route: route id, fog: live fog zones } so the API answers about the same road and fog.
export async function ask(question, carKm, localAnswer, ctx = {}) {
  if (API()) {
    try {
      const r = await fetch(`${API()}/ask`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question, car_km: carKm, lang: getLang(), ...ctx }),
      });
      if (r.ok) {
        const out = await r.json();
        // The API answers in English unless its model can do Hindi; then answer here.
        // An older API that doesn't know this route (or live fog) answers about Delhi to Agra: skip it.
        const sameRoute = (out.route ?? 'delhi-agra') === (ctx.route ?? 'delhi-agra') && (!ctx.fog || out.live_fog);
        if ((out.lang ?? 'en') === getLang() && sameRoute) return out;
      } else console.warn('ask failed', r.status);
    } catch (e) {
      console.warn('ask failed', e);
    }
  }
  return localAnswer(question, carKm);
}
