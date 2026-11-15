// THE APP STORE COPY'S PICTURES, drawn once into badge/insidor/art/.
//
// The Insidor badge app opens on a teammate's screen when it carries one (tools/badge-pack.mjs,
// badge/out/<slug>), and on Insidor's own screen when it does not: the copy anyone at Breakpoint
// installs from the badge App Store. That screen is the Keyhole Eye in the middle, looking left and
// right, with the wordmark under it; LEFT shows a QR to join Insidor with the event's invite code.
// The badge cannot draw the logo's gradients or smooth text, so badge/render-store.html draws them
// in a browser, at the badge's exact pixels, and this saves what it sends back:
//   art/store-bg.png    the whole 320 x 218 app area, still
//   art/store-eye.gif   the eye's window, played over the keyhole (main.lua restarts it every loop)
//   art/store-join.png  the join page, its QR read back before it is kept
//   art/store.json      where the eye's window sits, for main.lua
//
// It exists apart from badge-pack.mjs because those pictures are per teammate and go to badge/out;
// these are the app's own and ship in badge/insidor. Changing JOIN_URL changes what every store
// badge's QR opens: the code must exist (Owner tools) or a scan lands on a refusal.
//
//   node --experimental-strip-types tools/badge-store.mjs
//   then open http://localhost:5196/ in a browser; it draws, checks and saves, and says so.

import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { qrMatrix } from '../mobile/src/features/portfolio/qr.ts';

const root = new URL('..', import.meta.url).pathname;
const art = join(root, 'badge/insidor/art');
const PORT = 5196;
export const JOIN_URL = 'https://insidor.app/i/BREAKPOINT';
const SAVED = new Set(['store-bg.png', 'store-eye.gif', 'store-join.png', 'store.json']);

const qr = qrMatrix(JOIN_URL);
if (qr === null) throw new Error(`${JOIN_URL} does not fit a QR code`);

createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  if (req.method === 'POST' && url.pathname.startsWith('/save/')) {
    const file = url.pathname.slice('/save/'.length);
    if (!SAVED.has(file)) {
      res.writeHead(400).end();
      return;
    }
    const parts = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => {
      const body = Buffer.concat(parts);
      writeFileSync(join(art, file), body);
      console.log(`art/${file.padEnd(15)} ${body.length} bytes`);
      res.writeHead(204).end();
    });
    return;
  }
  if (url.pathname === '/') return send(res, 'text/html', readFileSync(join(root, 'badge/render-store.html')));
  if (url.pathname === '/store.json') return send(res, 'application/json', JSON.stringify({ url: JOIN_URL, qr }));
  res.writeHead(404).end();
}).listen(PORT, () => console.log(`open http://localhost:${PORT}/ to draw the store screen into badge/insidor/art/`));

function send(res, type, body) {
  res.writeHead(200, { 'content-type': type });
  res.end(body);
}
