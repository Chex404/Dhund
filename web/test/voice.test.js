import { test } from 'node:test';
import assert from 'node:assert/strict';

// Browser voice stand-in: each line takes 50 ms; records what was said or cut off.
const said = [];
globalThis.window = {};
globalThis.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
let live = null;
globalThis.speechSynthesis = {
  getVoices: () => [],
  speak(u) { live = u; setTimeout(() => { if (live === u) { said.push(u.text); live = null; u.onend(); } }, 50); },
  cancel() { if (live) said.push(`(cut) ${live.text}`); live = null; },
};
const { speak, isSpeaking } = await import('../src/voice.js');
const idle = async () => { while (isSpeaking()) await new Promise((r) => setTimeout(r, 10)); };

test('priority order, first-come within a priority, critical cuts in, stale lines dropped', async () => {
  let km = 0;
  speak('answer', { priority: 'info' });                          // starts at once
  speak('toll ahead', { priority: 'warning', stale: () => km >= 10 });
  speak('fog ahead', { priority: 'warning' });
  speak('old exit', { priority: 'warning', stale: () => km >= 5 });
  await new Promise((r) => setTimeout(r, 20));
  speak('stopped vehicle', { priority: 'critical' });            // cuts off "answer"
  km = 6;                                                         // car passed the exit
  await idle();
  assert.deepEqual(said, ['(cut) answer', 'stopped vehicle', 'toll ahead', 'fog ahead', 'answer']);
});
