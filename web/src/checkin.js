// "Are you okay?" check-in. If the driver doesn't answer in time, alert the
// family through the /alert Lambda (Amazon SNS email).
import { speak, listen, isSpeaking } from './voice.js';
import { line } from './i18n.js';

const API = () => (window.DHUND_CONFIG?.API_URL || '').replace(/\/$/, '');
const YES = /\b(yes|yeah|yep|ok|okay|fine|i'?m (ok|okay|fine|good)|haan|theek|thik|all good)\b|हाँ|हां|ठीक|बढ़िया|सब ठीक/i;
const NEED_HELP = /\b(help|no|not ok|not okay|emergency|sos|bachao|madad|nahi|nahin)\b|मदद|बचाओ|नहीं|नही|ठीक नहीं|इमरजेंसी/i;

// "Not okay" contains "okay": check it first.
const NOT_OK = /\bnot (ok|okay|fine)\b|\b(theek|thik) nahi|ठीक नहीं|ठीक नही/i;

// The microphone also hears Dhund's own voice ("Say yes if you are fine"): never
// listen while Dhund is speaking, and ignore anything that sounds like the question.
const ECHO = /say yes|are you (ok|okay)|if you are fine|ठीक हैं तो|हाँ बोलिए|क्या आप ठीक/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let active = null;

export function checkInActive() { return !!active; }
// SOS pressed during a check-in: the SOS alert replaces it.
export function cancelCheckIn() { active?.stop(); }

// ctx(): returns { car_km, lat, lon, visibility_m, place } at alert time.
export async function startCheckIn({ seconds, ctx, log, onDone, lead = '' }) {
  if (active) return;
  const card = document.getElementById('checkin');
  const count = document.getElementById('checkin-count');
  const okBtn = document.getElementById('checkin-ok');
  let left = seconds;
  let resolved = false;
  active = { stop: () => { resolved = true; clearInterval(timer); card.hidden = true; active = null; } };
  card.hidden = false;
  count.textContent = left;

  const finish = (text, kind) => {
    if (resolved) return;
    resolved = true;
    clearInterval(timer);
    card.hidden = true;
    active = null;
    log('dhund', text);
    speak(text, { priority: 'info' });
    onDone?.(kind);
  };

  okBtn.onclick = () => finish(line('checkOk'), 'ok');
  const timer = setInterval(async () => {
    left -= 1;
    count.textContent = left;
    if (left <= 0 && !resolved) {
      resolved = true;
      clearInterval(timer);
      card.hidden = true;
      active = null;
      await alertFamily('no_response', ctx(), log);
      onDone?.('alerted');
    }
  }, 1000);

  const q = `${lead ? `${lead} ` : ''}${line('checkQ')}`;
  log('warn', q);
  speak(q, { priority: 'critical' });
  // Keep listening until answered or the countdown ends. Wait for the question to be spoken first.
  await sleep(1500);
  while (!resolved) {
    while (isSpeaking() && !resolved) await sleep(200);
    if (resolved) break;
    let said = '';
    try { said = await listen(); } catch { break; }      // no mic or no permission: the button still works
    if (resolved) break;
    if (said && ECHO.test(said)) { said = ''; continue; }
    if (said && (NOT_OK.test(said) || (NEED_HELP.test(said) && !YES.test(said)))) {
      resolved = true; clearInterval(timer); card.hidden = true; active = null;
      log('you', said);
      await alertFamily('sos', ctx(), log);
      onDone?.('alerted');
      break;
    }
    // Only a short answer counts as yes ("yes", "I'm fine"), not a yes-word inside other talk.
    if (said && YES.test(said) && said.trim().split(/\s+/).length <= 5) { log('you', said); finish(line('checkOk'), 'ok'); }
  }
}

let sending = false;
export async function alertFamily(reason, where, log) {
  if (sending) return false;          // one alert at a time
  sending = true;
  let ok = false, recent = false;
  if (API()) {
    try {
      const r = await fetch(`${API()}/alert`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason, ...where }),
      });
      ok = r.ok;
      recent = r.status === 429;     // the family got an alert in the last two minutes
      if (!ok) console.warn('alert failed', r.status, await r.text());
    } catch (e) { console.warn('alert failed', e); }
  }
  sending = false;
  const text = line(ok ? 'alerted' : recent ? 'alertRecent' : API() ? 'alertFailed' : 'alertDemo');
  log('warn', text);
  speak(text, { priority: 'critical' });
  return ok;
}
