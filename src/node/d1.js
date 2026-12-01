// Couche compatible D1 (Cloudflare) au-dessus de node:sqlite.
// Le code de src/index.js garde ses appels env.DB.prepare(...).bind(...).first()/all()/run() et env.DB.batch([...]).
import { DatabaseSync } from 'node:sqlite';

const valeur = (v) => {
  if (v === undefined) throw new TypeError('D1_TYPE_ERROR: undefined n’est pas une valeur acceptée');
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
};
const ligne = (r) => (r ? { ...r } : null);

class Statement {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...args) { return new Statement(this.db, this.sql, args.map(valeur)); }
  _st() { return this.db.prepare(this.sql); }
  async first(col) { return this.firstSync(col); }
  firstSync(col) {
    const r = ligne(this._st().get(...this.args));
    if (col === undefined) return r;
    return r ? r[col] ?? null : null;
  }
  async all() { return this.allSync(); }
  allSync() { return { results: this._st().all(...this.args).map(ligne), success: true, meta: {} }; }
  async run() { return this.runSync(); }
  runSync() {
    const st = this._st();
    // Une requête avec RETURNING renvoie des lignes : on les garde, comme D1.
    if (/\breturning\b/i.test(this.sql)) return { results: st.all(...this.args).map(ligne), success: true, meta: {} };
    const r = st.run(...this.args);
    return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  async raw() { return this._st().all(...this.args).map((r) => Object.values(r)); }
}

export function ouvrirBase(fichier) {
  const db = new DatabaseSync(fichier);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  return {
    sqlite: db,
    prepare: (sql) => new Statement(db, sql),
    exec: async (sql) => { db.exec(sql); return { count: 0 }; },
    // batch : tout ou rien, comme D1
    async batch(stmts) {
      db.exec('BEGIN');
      try {
        const res = stmts.map((s) => s.runSync());
        db.exec('COMMIT');
        return res;
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}
