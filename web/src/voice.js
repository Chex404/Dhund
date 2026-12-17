// Speaking (Polly through the /speak Lambda, or the browser voice as fallback)
// and listening (Chrome's Web Speech API, en-IN).

const API = () => (window.DHUND_CONFIG?.API_URL || '').replace(/\/$/, '');
const queue = [];
let playing = false;

export const isSpeaking = () => playing || queue.length > 0;

export function speak(text, { urgent = false } = {}) {
  if (urgent) queue.unshift(text); else queue.push(text);
  if (!playing) next();
}

async function next() {
  const text = queue.shift();
  if (!text) { playing = false; return; }
  playing = true;
  try {
    if (API()) await playPolly(text); else await playBrowser(text);
  } catch (e) {
    console.warn('speak failed, using browser voice', e);
    try { await playBrowser(text); } catch {}
  }
  next();
}

async function playPolly(text) {
  const r = await fetch(`${API()}/speak`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }),
  });
  if (!r.ok) throw new Error(`speak ${r.status}`);
  const { audio } = await r.json();
  const el = new Audio(`data:audio/mpeg;base64,${audio}`);
  await new Promise((res, rej) => { el.onended = res; el.onerror = rej; el.play().catch(rej); });
}

function playBrowser(text) {
  return new Promise((res) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-IN';
    const v = speechSynthesis.getVoices().find((v) => v.lang === 'en-IN');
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
    rec.lang = 'en-IN';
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
        body: JSON.stringify({ question, car_km: carKm }),
      });
      if (r.ok) return await r.json();
      console.warn('ask failed', r.status);
    } catch (e) {
      console.warn('ask failed', e);
    }
  }
  return localAnswer(question, carKm);
}
