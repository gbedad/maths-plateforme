// Applique les fichiers migrations/*.sql pas encore passés (suivi dans la table _migrations).
import fs from 'node:fs';
import path from 'node:path';

export function migrer(sqlite, dossier) {
  sqlite.exec('CREATE TABLE IF NOT EXISTS _migrations (nom TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime(\'now\')))');
  const faites = new Set(sqlite.prepare('SELECT nom FROM _migrations').all().map((r) => r.nom));
  for (const nom of fs.readdirSync(dossier).filter((f) => f.endsWith('.sql')).sort()) {
    if (faites.has(nom)) continue;
    sqlite.exec('BEGIN');
    try {
      sqlite.exec(fs.readFileSync(path.join(dossier, nom), 'utf8'));
      sqlite.prepare('INSERT INTO _migrations (nom) VALUES (?)').run(nom);
      sqlite.exec('COMMIT');
      console.log(`[migrations] ${nom} appliquée`);
    } catch (e) { sqlite.exec('ROLLBACK'); throw new Error(`Migration ${nom} : ${e.message}`); }
  }
}
