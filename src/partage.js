// Base commune avec la chasse au trésor (Coffre aux énigmes) : élèves, groupes et comptes admin
// sont dans une base SQLite à part, attachée sous le nom « commun » (voir src/node/server.js, COMMUN_DB).
// automaths fonctionne aussi sans la chasse au trésor.
//  - un groupe (Orion, Altaïr…) = une classe d'automaths, si sa colonne « automaths » vaut 1 ;
//  - un élève de la chasse au trésor = un élève d'automaths (lien eleves.student_id), connexion avec sa carte ;
//  - les comptes admin (table users, mot de passe scrypt + double authentification) servent aux deux espaces.
// Les progrès, réglages de classe, banque d'exercices… restent dans la base d'automaths.
import crypto from 'node:crypto';

// Mêmes emojis que la chasse au trésor (src/db.js), pour des cartes identiques
export const EMOJIS = ['🔥', '⚡', '🌙', '🎧', '🎮', '💎', '🌊', '🍀', '🎯', '🚀', '🪐', '🎲'];
const NIVEAU_GROUPE = '5e';

/* ---------- Schéma ---------- */
// Même schéma que dans la chasse au trésor (src/db.js) : la première des deux applications qui démarre crée les tables.
export const SCHEMA_COMMUN = `
CREATE TABLE IF NOT EXISTS commun.groupes (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL,
  tresor INTEGER NOT NULL DEFAULT 0,      -- visible dans la chasse au trésor
  automaths INTEGER NOT NULL DEFAULT 0,   -- visible dans automaths
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS commun.students (
  id INTEGER PRIMARY KEY, groupe_id INTEGER NOT NULL REFERENCES groupes(id), seat INTEGER NOT NULL,
  number INTEGER UNIQUE NOT NULL, name TEXT NOT NULL DEFAULT '',
  emoji_pw TEXT NOT NULL, qr_token TEXT UNIQUE NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (groupe_id, seat));
CREATE TABLE IF NOT EXISTS commun.users (
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, pw_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('superadmin','admin')), totp_secret TEXT, totp_pending TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);`;

export function preparerSchema(sqlite) {
  sqlite.exec('PRAGMA commun.journal_mode = WAL;' + SCHEMA_COMMUN);
  const cols = (t) => sqlite.prepare("SELECT name FROM pragma_table_info(?, 'main')").all(t).map((c) => c.name);
  if (!cols('classes').includes('groupe_id')) sqlite.exec('ALTER TABLE classes ADD COLUMN groupe_id INTEGER');
  sqlite.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_classes_groupe ON classes(groupe_id) WHERE groupe_id IS NOT NULL');
  for (const c of ['activite', 'nom', 'student_id']) if (!cols('eleves').includes(c)) sqlite.exec(`ALTER TABLE eleves ADD COLUMN ${c} ${c === 'student_id' ? 'INTEGER' : 'TEXT'}`);
  sqlite.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_eleves_student ON eleves(student_id) WHERE student_id IS NOT NULL');
}

/* ---------- Synchronisation groupes → classes, élèves → eleves ---------- */
const codeClasse = () => Array.from({ length: 6 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[crypto.randomInt(31)]).join('');
export function synchroniser(sqlite, reglagesDefaut) {
  const groupes = sqlite.prepare('SELECT id, name FROM commun.groupes WHERE automaths = 1').all();
  const classes = new Map(sqlite.prepare('SELECT id, nom, groupe_id FROM classes WHERE groupe_id IS NOT NULL').all().map((c) => [c.groupe_id, c]));
  sqlite.exec('BEGIN');
  try {
    for (const g of groupes) {
      const c = classes.get(g.id);
      if (!c) {
        for (let essai = 0; essai < 5; essai++) {
          try {
            const r = sqlite.prepare('INSERT INTO classes (nom, niveau, code, reglages, groupe_id) VALUES (?, ?, ?, ?, ?) RETURNING id, nom, groupe_id')
              .get(g.name, NIVEAU_GROUPE, codeClasse(), JSON.stringify(reglagesDefaut(NIVEAU_GROUPE)), g.id);
            classes.set(g.id, { ...r }); break;
          } catch (e) { if (!String(e).includes('UNIQUE')) throw e; }
        }
      } else if (c.nom !== g.name) sqlite.prepare('UPDATE classes SET nom = ? WHERE id = ?').run(g.name, c.id);
    }
    const eleves = new Map(sqlite.prepare('SELECT id, classe_id, pseudo, nom, student_id FROM eleves WHERE student_id IS NOT NULL').all().map((e) => [e.student_id, e]));
    for (const s of sqlite.prepare('SELECT s.id, s.groupe_id, s.seat, s.name FROM commun.students s JOIN commun.groupes g ON g.id = s.groupe_id WHERE g.automaths = 1').all()) {
      const classe = classes.get(s.groupe_id); if (!classe) continue;
      const pseudo = `Élève ${s.seat}`, nom = s.name ? s.name : null;
      const e = eleves.get(s.id);
      if (!e) {
        // Une place libérée (élève déplacé) peut garder l'ancien pseudo : on la renomme d'abord
        sqlite.prepare("UPDATE eleves SET pseudo = pseudo || ' (ancien)' WHERE classe_id = ? AND pseudo = ? AND (student_id IS NULL OR student_id != ?)").run(classe.id, pseudo, s.id);
        sqlite.prepare('INSERT INTO eleves (classe_id, pseudo, nom, student_id) VALUES (?, ?, ?, ?)').run(classe.id, pseudo, nom, s.id);
      } else if (e.classe_id !== classe.id || e.pseudo !== pseudo || (nom && e.nom !== nom)) {
        sqlite.prepare("UPDATE eleves SET pseudo = pseudo || ' (ancien)' WHERE classe_id = ? AND pseudo = ? AND id != ?").run(classe.id, pseudo, e.id);
        sqlite.prepare('UPDATE eleves SET classe_id = ?, pseudo = ?, nom = COALESCE(?, nom) WHERE id = ?').run(classe.id, pseudo, nom, e.id);
      }
    }
    sqlite.exec('COMMIT');
  } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
}

/* ---------- Comptes admin (table users de la chasse au trésor) ---------- */
export function hacherMotDePasse(pw) {
  const sel = crypto.randomBytes(16);
  return `scrypt$${sel.toString('hex')}$${crypto.scryptSync(String(pw), sel, 32).toString('hex')}`;
}
export function verifierMotDePasse(pw, stocke) {
  const [, sel, hash] = String(stocke || '').split('$');
  if (!sel || !hash) return false;
  const h = crypto.scryptSync(String(pw), Buffer.from(sel, 'hex'), 32);
  return crypto.timingSafeEqual(h, Buffer.from(hash, 'hex'));
}
function base32(str) {
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, v = 0; const out = [];
  for (const c of str.replace(/=+$/, '').toUpperCase()) { const i = B32.indexOf(c); if (i < 0) continue; v = (v << 5) | i; bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export function nouveauSecretTotp() {
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, v = 0, out = '';
  for (const b of crypto.randomBytes(20)) { v = (v << 8) | b; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } }
  return out;
}
export function verifierTotp(secret, code) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  const now = Math.floor(Date.now() / 30000);
  return [-1, 0, 1].some((d) => {
    const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(now + d));
    const h = crypto.createHmac('sha1', base32(secret)).update(buf).digest();
    const o = h[h.length - 1] & 15;
    return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0') === c;
  });
}

/* ---------- Limite d'essais (mémoire du processus) ---------- */
const echecs = new Map();
export const tropEssais = (cle) => { const e = echecs.get(cle); return !!e && e.n >= 8 && Date.now() - e.t < 5 * 60e3; };
export const noterEchec = (cle) => { const e = echecs.get(cle); const fresh = !e || Date.now() - e.t > 5 * 60e3; echecs.set(cle, { n: fresh ? 1 : e.n + 1, t: Date.now() }); };
export const effacerEchecs = (cle) => echecs.delete(cle);

/* ---------- Création de groupes et d'élèves (mêmes règles que la chasse au trésor) ---------- */
const nouveauJeton = () => crypto.randomBytes(18).toString('base64url');
const emojisAuHasard = () => { const pool = [...EMOJIS]; return Array.from({ length: 3 }, () => pool.splice(crypto.randomInt(pool.length), 1)[0]).join(''); };
export function ajouterEleves(sqlite, groupeId, nb) {
  const maxNum = sqlite.prepare('SELECT COALESCE(MAX(number), 0) m FROM commun.students').get().m;
  const maxSeat = sqlite.prepare('SELECT COALESCE(MAX(seat), 0) m FROM commun.students WHERE groupe_id = ?').get(groupeId).m;
  const ins = sqlite.prepare('INSERT INTO commun.students (groupe_id, seat, number, emoji_pw, qr_token) VALUES (?,?,?,?,?)');
  for (let i = 1; i <= nb; i++) ins.run(groupeId, maxSeat + i, maxNum + i, emojisAuHasard(), nouveauJeton());
}
export function creerGroupe(sqlite, nom, nb) {
  sqlite.exec('BEGIN');
  try {
    // tresor = 0 : le groupe n'apparaît pas dans la chasse au trésor (son admin peut l'y activer)
    const id = Number(sqlite.prepare('INSERT INTO commun.groupes (name, tresor, automaths) VALUES (?, 0, 1)').run(nom).lastInsertRowid);
    ajouterEleves(sqlite, id, nb);
    sqlite.exec('COMMIT');
    return id;
  } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
}
