// Build the static site for Amplify: web/ (without tests) plus data/ -> dist/.
// Every local script, style and import gets ?v=<build id>, so browsers never mix
// a fresh app.js with a cached copy of an older module.
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
const root = new URL('..', import.meta.url);
const dist = new URL('dist/', root);
const V = (process.env.AWS_COMMIT_ID || Date.now().toString(36)).slice(0, 10);
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
for (const f of ['index.html', 'style.css', 'config.js', 'src', 'vendor']) cpSync(new URL(`web/${f}`, root), new URL(f, dist), { recursive: true });
cpSync(new URL('data/', root), new URL('data/', dist), { recursive: true });

const edit = (url, fn) => writeFileSync(url, fn(readFileSync(url, 'utf8')));
edit(new URL('index.html', dist), (s) => s.replace(/(href|src)="(\.\/(?:style\.css|config\.js|src\/app\.js))"/g, `$1="$2?v=${V}"`));
for (const f of readdirSync(new URL('src/', dist))) {
  if (f.endsWith('.js')) edit(new URL(`src/${f}`, dist), (s) => s.replace(/from '(\.\/[\w-]+\.js)'/g, `from '$1?v=${V}'`));
}
console.log(`built dist/ (v=${V})`);
