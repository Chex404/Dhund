// Speaking (Polly through the /speak Lambda, or the browser voice as fallback)
// and listening (Chrome's Web Speech API, en-IN).

import { getLang, speechLang } from './i18n.js';

const API = () => (window.DHUND_CONFIG?.API_URL || '').replace(/\/$/, '');
const queue = [];
let playing = false;

export const isSpeaking = () => playing || queue.length > 0;

export function speak(text, { urgent = false, lang = speechLang() } = {}) {
  const item = { text, lang };
  if (urgent) queue.unshift(item); else queue.push(item);
  if (!playing) next();
}

async function next() {
  const item = queue.shift();
  if (!item) { playing = false; return; }
  playing = true;
  try {
    if (API()) await playPolly(item); else await playBrowser(item);
  } catch (e) {
    console.warn('speak failed, using browser voice', e);
    try { await playBrowser(item); } catch {}
  }
  next();
}

async function playPolly({ text, lang }) {
  const r = await fetch(`${API()}/speak`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, lang }),
  });
  if (!r.ok) throw new Error(`speak ${r.status}`);
  const { audio } = await r.json();
  const el = new Audio(`data:audio/mpeg;base64,${audio}`);
  await new Promise((res, rej) => { el.onended = res; el.onerror = rej; el.play().catch(rej); });
}

function playBrowser({ text, lang }) {
  return new Promise((res) => {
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
export async function ask(question, carKm, localAnswer) {
  if (API()) {
    try {
      const r = await fetch(`${API()}/ask`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question, car_km: carKm, lang: getLang() }),
      });
      if (r.ok) {
        const out = await r.json();
        // The API answers in English unless its model can do Hindi; then answer here.
        if ((out.lang ?? 'en') === getLang()) return out;
      } else console.warn('ask failed', r.status);
    } catch (e) {
      console.warn('ask failed', e);
    }
  }
  return localAnswer(question, carKm);
}
