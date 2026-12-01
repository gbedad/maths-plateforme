// Reprend les données de la base Cloudflare D1 dans la base SQLite du VPS.
// 1. Sur un poste connecté à Cloudflare : npx wrangler d1 export maths-par-l-exemple --remote --output d1.sql
// 2. Copier d1.sql sur le VPS, application arrêtée : node scripts/import-d1.mjs d1.sql data/automaths.sqlite
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const [dump, cible] = process.argv.slice(2);
if (!dump || !cible) { console.error('Usage : node scripts/import-d1.mjs d1.sql data/automaths.sqlite'); process.exit(1); }
if (fs.existsSync(cible)) { console.error(`${cible} existe déjà : déplacez-le d'abord, pour ne rien écraser.`); process.exit(1); }
const db = new DatabaseSync(cible);
db.exec(fs.readFileSync(dump, 'utf8'));
// Les migrations déjà passées chez Cloudflare sont notées comme faites
db.exec("CREATE TABLE IF NOT EXISTS _migrations (nom TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))");
const dossier = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'migrations');
for (const f of fs.readdirSync(dossier).filter((f) => f.endsWith('.sql'))) db.prepare('INSERT OR IGNORE INTO _migrations (nom) VALUES (?)').run(f);
db.exec('DROP TABLE IF EXISTS d1_migrations; DROP TABLE IF EXISTS _cf_KV; DROP TABLE IF EXISTS _cf_METADATA;');
for (const t of ['classes', 'eleves', 'enseignants', 'exercices', 'reponses', 'progression']) {
  try { console.log(t, db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n); } catch { /* table absente */ }
}
db.close();
console.log(`Base créée : ${cible}`);
