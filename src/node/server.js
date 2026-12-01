// Serveur Node pour le VPS : sert public/ et passe /api/* au même code que le Worker (src/index.js).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import worker from '../index.js';
import { ouvrirBase } from './d1.js';
import { migrer } from './migrations.js';
import * as partage from '../partage.js';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PUBLIC = path.join(racine, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(racine, 'data');
const PORT = +process.env.PORT || 3000;

fs.mkdirSync(DATA_DIR, { recursive: true });
const DB = ouvrirBase(path.join(DATA_DIR, 'automaths.sqlite'));
migrer(DB.sqlite, path.join(racine, 'migrations'));

// Base commune avec la chasse au trésor (élèves, groupes, comptes admin) : COMMUN_DB=/commun/commun.sqlite
const COMMUN_DB = process.env.COMMUN_DB;
if (COMMUN_DB) {
  fs.mkdirSync(path.dirname(COMMUN_DB), { recursive: true });
  DB.sqlite.prepare("ATTACH DATABASE ? AS commun").run(COMMUN_DB);
  partage.preparerSchema(DB.sqlite);
  console.log(`Mode partagé : élèves, groupes et comptes de ${COMMUN_DB}`);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.woff2': 'font/woff2' };

// Équivalent de env.ASSETS : fichiers de public/, « /prof » → prof.html, « / » → index.html
const ASSETS = {
  async fetch(request) {
    let p;
    try { p = decodeURIComponent(new URL(request.url).pathname); } catch { return new Response('Requête invalide', { status: 400 }); }
    const candidats = p.endsWith('/') ? [p + 'index.html'] : [p, p + '.html', p + '/index.html'];
    for (const c of candidats) {
      const f = path.join(PUBLIC, path.normalize(c));
      if (!f.startsWith(PUBLIC + path.sep)) break;
      let st; try { st = fs.statSync(f); } catch { continue; }
      if (!st.isFile()) continue;
      const type = TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream';
      const headers = { 'content-type': type, 'content-length': String(st.size), 'cache-control': type.startsWith('text/html') ? 'no-cache' : 'public, max-age=300' };
      if (request.method === 'HEAD') return new Response(null, { headers });
      return new Response(Readable.toWeb(fs.createReadStream(f)), { headers });
    }
    return new Response('Page introuvable', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  },
};

const env = { DB, ASSETS, SQLITE: DB.sqlite, COMMUN: !!COMMUN_DB, SESSION_SECRET: process.env.SESSION_SECRET, ADMIN_PASSWORD: process.env.ADMIN_PASSWORD };

const server = http.createServer(async (req, res) => {
  try {
    if (req.url === '/healthz') { res.end('ok'); return; }
    // Même adresse que dans la chasse au trésor : /admin mène à l'espace enseignant
    if (/^\/admin\/?(\?.*)?$/.test(req.url)) { res.writeHead(302, { location: '/prof' }); res.end(); return; }
    // Derrière Caddy : le protocole d'origine vient de X-Forwarded-Proto (cookies Secure en HTTPS)
    const proto = req.headers['x-forwarded-proto'] || 'http';
    const url = new URL(req.url, `${proto}://${req.headers.host || 'localhost'}`);
    const avecCorps = !['GET', 'HEAD'].includes(req.method);
    const request = new Request(url, { method: req.method, headers: req.headers, body: avecCorps ? Readable.toWeb(req) : undefined, duplex: avecCorps ? 'half' : undefined });
    const r = await worker.fetch(request, env);
    const headers = {};
    r.headers.forEach((v, k) => { if (k !== 'set-cookie') headers[k] = v; });
    const cookies = r.headers.getSetCookie();
    if (cookies.length) headers['set-cookie'] = cookies;
    res.writeHead(r.status, headers);
    if (r.body && req.method !== 'HEAD') Readable.fromWeb(r.body).pipe(res); else res.end();
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Erreur du serveur');
  }
});
server.listen(PORT, () => console.log(`automaths en écoute sur le port ${PORT}`));
const arret = () => server.close(() => { DB.sqlite.close(); process.exit(0); });
process.on('SIGTERM', arret); process.on('SIGINT', arret);
