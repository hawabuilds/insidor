// ONE BADGE APP FOLDER PER TEAMMATE, drawn from badge/team.json.
//
// A teammate's Breakpoint badge shows their own screen: the Insidor keyhole with its eye, the QR
// to their scan page (insidor.app/c/<slug>), their picture, name and handle. The badge cannot draw
// smooth gradients or text in our font, so the screen is drawn here, in a browser, and shipped as
// pictures: art/bg.png (everything still) and art/eye.gif (the eye looking round, blinking and
// fading, played by the badge on top of the keyhole). badge/render.html draws them; this serves
// it and writes what it sends back to badge/out/<slug>/, next to a copy of badge/insidor/.
//
// It exists so nobody hand-draws a badge per person: the scan page's TEAM list
// (mobile/public/c/index.html), this team.json and the partner codes must name the same people,
// and a QR printed onto a badge cannot be fixed afterwards. The picture is the scan page's own
// (mobile/public/c/<slug>.png), so the badge and the page always show the same face.
//
// It does NOT create invite codes (Owner tools) or add people to the scan page.
//
//   node --experimental-strip-types tools/badge-pack.mjs
//   then open http://localhost:5192/ in a browser; it renders every teammate, checks each QR
//   scans to the right address, and prints what it wrote.

import { createServer } from 'node:http';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { qrMatrix } from '../mobile/src/features/portfolio/qr.ts';

const root = new URL('..', import.meta.url).pathname;
const app = join(root, 'badge/insidor');
const out = join(root, 'badge/out');
const team = JSON.parse(readFileSync(join(root, 'badge/team.json'), 'utf8'));
const PORT = 5192;

for (const p of team) {
  if (!/^[a-z0-9-]{2,20}$/.test(p.slug)) throw new Error(`${p.name}: bad slug "${p.slug}"`);
  if (!/^[A-Z0-9]{4,32}$/.test(p.code)) throw new Error(`${p.name}: bad code "${p.code}"`);
  if (!existsSync(join(root, 'mobile/public/c', `${p.slug}.png`))) throw new Error(`${p.name}: no picture at mobile/public/c/${p.slug}.png`);
}

rmSync(out, { recursive: true, force: true });
for (const p of team) {
  const dir = join(out, p.slug);
  cpSync(app, dir, { recursive: true });
  mkdirSync(join(dir, 'art'), { recursive: true });
  writeFileSync(join(dir, 'me.json'), JSON.stringify({ slug: p.slug, name: p.name }) + '\n');
}

const people = team.map((p) => {
  const url = `https://insidor.app/c/${p.slug}`;
  const qr = qrMatrix(url);
  if (qr === null) throw new Error(`${p.name}: ${url} does not fit a QR code`);
  return { ...p, url, qr };
});

createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  if (req.method === 'POST' && url.pathname.startsWith('/save/')) {
    const [, , slug, file] = url.pathname.split('/');
    if (!people.some((p) => p.slug === slug) || !/^[a-z0-9-]+\.(png|gif)$/.test(file ?? '')) {
      res.writeHead(400).end();
      return;
    }
    const parts = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => {
      const body = Buffer.concat(parts);
      writeFileSync(join(out, slug, 'art', file), body);
      console.log(`${slug.padEnd(10)} art/${file.padEnd(8)} ${body.length} bytes`);
      res.writeHead(204).end();
    });
    return;
  }
  if (url.pathname === '/') return send(res, 'text/html', readFileSync(join(root, 'badge/render.html')));
  if (url.pathname === '/people.json') return send(res, 'application/json', JSON.stringify(people));
  const pic = /^\/pic\/([a-z0-9-]+)\.png$/.exec(url.pathname);
  if (pic) return send(res, 'image/png', readFileSync(join(root, 'mobile/public/c', `${pic[1]}.png`)));
  res.writeHead(404).end();
}).listen(PORT, () => console.log(`open http://localhost:${PORT}/ to draw ${people.length} badge(s) into badge/out/`));

function send(res, type, body) {
  res.writeHead(200, { 'content-type': type });
  res.end(body);
}
