// "Are you okay?" check-in. If the driver doesn't answer in time, alert the
// family through the /alert Lambda (Amazon SNS email).
import { speak, listen } from './voice.js';

const API = () => (window.DHUND_CONFIG?.API_URL || '').replace(/\/$/, '');
const YES = /\b(yes|yeah|yep|ok|okay|fine|good|i'?m (ok|okay|fine|good)|haan|ha|theek|thik|all good)\b/i;
const NEED_HELP = /\b(help|no|not ok|not okay|emergency|sos|bachao)\b/i;

let active = null;

export function checkInActive() { return !!active; }

// ctx(): returns { car_km, lat, lon, visibility_m, place } at alert time.
export async function startCheckIn({ seconds, ctx, log, onDone, lead = '' }) {
  if (active) return;
  const card = document.getElementById('checkin');
  const count = document.getElementById('checkin-count');
  const okBtn = document.getElementById('checkin-ok');
  let left = seconds;
  let resolved = false;
  active = { stop: () => { resolved = true; } };
  card.hidden = false;
  count.textContent = left;

  const finish = (text, kind) => {
    if (resolved) return;
    resolved = true;
    clearInterval(timer);
    card.hidden = true;
    active = null;
    log('dhund', text);
    speak(text, { urgent: true });
    onDone?.(kind);
  };

  okBtn.onclick = () => finish('Good. Stay slow and keep your fog lights on.', 'ok');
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

  const q = `${lead ? `${lead} ` : ''}Are you okay? Say yes if you are fine.`;
  log('warn', q);
  speak(q, { urgent: true });
  // Keep listening until answered or the countdown ends. Wait for the question to be spoken first.
  await new Promise((r) => setTimeout(r, 2500 + lead.length * 60));
  while (!resolved) {
    let said = '';
    try { said = await listen(); } catch { break; }      // no mic or no permission: the button still works
    if (resolved) break;
    if (said && NEED_HELP.test(said) && !YES.test(said)) {
      resolved = true; clearInterval(timer); card.hidden = true; active = null;
      log('you', said);
      await alertFamily('sos', ctx(), log);
      onDone?.('alerted');
      break;
    }
    if (said && YES.test(said)) { log('you', said); finish('Good. Stay slow and keep your fog lights on.', 'ok'); }
  }
}

export async function alertFamily(reason, where, log) {
  let ok = false;
  if (API()) {
    try {
      const r = await fetch(`${API()}/alert`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason, ...where }),
      });
      ok = r.ok;
      if (!ok) console.warn('alert failed', r.status, await r.text());
    } catch (e) { console.warn('alert failed', e); }
  }
  const text = ok
    ? "I've emailed your family your location. Pull over safely if you can."
    : API() ? "I couldn't reach your family. If you need help, call 112."
      : '(Demo, no API) Your family would get an email with your location now.';
  log('warn', text);
  speak(text, { urgent: true });
  return ok;
}
