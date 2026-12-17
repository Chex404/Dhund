// Build the static site for Amplify: web/ (without tests) plus data/ -> dist/.
import { cpSync, rmSync, mkdirSync } from 'node:fs';
const root = new URL('..', import.meta.url);
const dist = new URL('dist/', root);
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
for (const f of ['index.html', 'style.css', 'config.js', 'src', 'vendor']) cpSync(new URL(`web/${f}`, root), new URL(f, dist), { recursive: true });
cpSync(new URL('data/', root), new URL('data/', dist), { recursive: true });
console.log('built dist/');
