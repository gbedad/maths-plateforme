// Automaths : serveur (Cloudflare Worker + D1)
// Les pages (public/) sont servies par Cloudflare ; ce Worker ne répond qu'aux routes /api/*.
// Sur le VPS, src/node/server.js appelle ce même code. Avec env.COMMUN, élèves, groupes et comptes
// viennent de la base de la chasse au trésor (voir src/partage.js).
import * as partage from './partage.js';

const NOTIONS_PAR_NIVEAU = { '5e': ['table-2', 'table-3', 'table-4', 'table-5', 'table-6', 'table-7', 'table-8', 'table-9', 'tables-multiplication'], '6e': ['table-2', 'table-3', 'table-4', 'table-5', 'table-6', 'table-7', 'table-8', 'table-9', 'tables-multiplication'], '4e': ['ecriture-scientifique'], '2nde': ['entiers-naturels'] };
const ETAPES = ['explorer', 'comprendre', 'ensavoirplus', 'jouer', 'entrainer', 'retenir', 'plusloin'];
const REGLAGES_DEFAUT = (niveau) => ({
  etapes: Object.fromEntries(ETAPES.map((e) => [e, true])),
  auto: true,
  objectif: 50,
  notions: NOTIONS_PAR_NIVEAU[niveau] || ['entiers-naturels'],
});
// Badges de piège : générateur de la variante → nom du badge
const BADGES_PIEGE = { 'valeur(0)': { nom: 'Démineur du zéro', desc: 'Maîtriser la question « 0 est-il un entier naturel ? »' }, 'sci_dix()': { nom: 'Démineur du dix', desc: 'Maîtriser le piège 10 × 10ⁿ' }, 'tm_zero()': { nom: 'Zéro partout', desc: 'Maîtriser « 0 est dans toutes les tables »' }, 'mul_inverse()': { nom: 'Œil de lynx', desc: 'Maîtriser le piège des chiffres inversés' } };
const SESSION_JOURS = 30;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/') && !(env.COMMUN && url.pathname.startsWith('/q/'))) return env.ASSETS.fetch(request);
    try {
      return await route(request, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ erreur: e.message }, e.status);
      console.error(e);
      return json({ erreur: 'Erreur du serveur. Réessaie dans un instant.' }, 500);
    }
  },
};

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
async function body(request) { try { return await request.json(); } catch { throw new HttpError(400, 'Requête invalide.'); } }

/* ---------- Routeur ---------- */
async function route(req, env, url) {
  const p = url.pathname, m = req.method;
  let r;
  if (env.COMMUN) { const rp = await routePartage(req, env, url); if (rp) return rp; }

  // Enseignant
  if (p === '/api/prof/login' && m === 'POST') return profLogin(req, env);
  if (p === '/api/logout' && m === 'POST') return deconnecter(req, url);
  if (p === '/api/prof/activation' && m === 'GET') return verifierActivation(env, url.searchParams.get('jeton'));
  if (p === '/api/prof/activation' && m === 'POST') return activerCompte(req, env, url);
  if (p.startsWith('/api/prof/')) {
    const me = await exigerProf(req, env);
    if (p === '/api/prof/moi' && m === 'GET') return json({ role: 'prof', ...me });
    if (p === '/api/prof/installation' && m === 'POST') return installerSuperadmin(req, env, url, me);
    if (me.installation) throw new HttpError(403, 'Crée d’abord ton compte superadmin.');
    // Superadmin : gestion des comptes enseignants
    if (p.startsWith('/api/prof/enseignants')) {
      if (!me.admin) throw new HttpError(403, 'Réservé au superadmin.');
      if (p === '/api/prof/enseignants' && m === 'GET') return listerEnseignants(env);
      if (p === '/api/prof/enseignants' && m === 'POST') return creerEnseignant(req, env, url);
      if ((r = p.match(/^\/api\/prof\/enseignants\/(\d+)$/)) && m === 'PATCH') return modifierEnseignant(req, env, +r[1], me);
      if ((r = p.match(/^\/api\/prof\/enseignants\/(\d+)\/lien$/)) && m === 'POST') return nouveauLien(env, url, +r[1]);
    }
    // Cloisonnement : un enseignant n'agit que sur ses classes et ses élèves (le superadmin sur tout)
    if ((r = p.match(/^\/api\/prof\/classes\/(\d+)/))) await verifierClasse(env, me, +r[1]);
    if ((r = p.match(/^\/api\/prof\/eleves\/(\d+)/))) await verifierEleve(env, me, +r[1]);
    if ((r = p.match(/^\/api\/prof\/signalements\/(\d+)/))) await verifierSignalement(env, me, +r[1]);
    if (p === '/api/prof/presence' && m === 'GET' && url.searchParams.get('classe')) await verifierClasse(env, me, +url.searchParams.get('classe'));
    if (p === '/api/prof/classes' && m === 'GET') return listerClasses(env, me);
    if (p === '/api/prof/presence' && m === 'GET') return presenceClasses(env, url.searchParams.get('classe'), me);
    if (p === '/api/prof/classes' && m === 'POST') return creerClasse(req, env, me);
    if ((r = p.match(/^\/api\/prof\/classes\/(\d+)$/))) {
      if (m === 'GET') return detailClasse(env, +r[1]);
      if (m === 'PATCH') return modifierClasse(req, env, +r[1]);
      if (m === 'DELETE') return supprimer(env, 'classes', +r[1]);
    }
    if ((r = p.match(/^\/api\/prof\/eleves\/(\d+)\/pin$/)) && m === 'DELETE') return reinitPin(env, +r[1]);
    if ((r = p.match(/^\/api\/prof\/eleves\/(\d+)\/fiche$/)) && m === 'GET') return json(await compilerFiche(env, +r[1], url.searchParams.get('notion')));
    if ((r = p.match(/^\/api\/prof\/eleves\/(\d+)$/)) && m === 'DELETE') return supprimer(env, 'eleves', +r[1]);
    if ((r = p.match(/^\/api\/prof\/eleves\/(\d+)$/)) && m === 'PATCH') return modifierEleve(req, env, +r[1]);
    if (p === '/api/prof/banque' && m === 'GET') return lireBanque(env);
    if (p === '/api/prof/banque' && m === 'PUT') { if (!me.admin) throw new HttpError(403, 'Seul le superadmin peut modifier la banque d’exercices.'); return ecrireBanque(req, env, me); }
    if (p === '/api/prof/banque/apercu' && m === 'POST') return apercuImport(req, env);
    if (p === '/api/prof/contenu' && m === 'GET') return contenuCharge(env);
    if (p === '/api/prof/imports' && m === 'GET') return listerImports(env);
    if ((r = p.match(/^\/api\/prof\/imports\/(\d+)\/annuler$/)) && m === 'POST') { if (!me.admin) throw new HttpError(403, 'Réservé au superadmin.'); return annulerImport(req, env, +r[1], me); }
    if (p === '/api/prof/signalements' && m === 'GET') return listerSignalements(env, me);
    if ((r = p.match(/^\/api\/prof\/signalements\/(\d+)$/)) && m === 'PATCH') return traiterSignalement(req, env, +r[1]);
  }

  // Élève
  if (p === '/api/eleve/login' && m === 'POST') return eleveLogin(req, env, url);
  if (p.startsWith('/api/eleve/')) {
    const s = await exigerSession(req, env, 'eleve');
    if (env.COMMUN) eleveActif(env, s.id);
    if (p === '/api/eleve/moi' && m === 'GET') return eleveMoi(env, s.id);
    if (p === '/api/eleve/presence' && m === 'POST') return signalerPresence(req, env, s.id);
    if (p === '/api/eleve/nom' && m === 'POST') return enregistrerNom(req, env, s.id);
    // Toute action de l'élève (réponse, progression, jeu…) le garde « en ligne », même sans signal de présence
    if (m === 'POST') await env.DB.prepare("UPDATE eleves SET derniere_activite = datetime('now') WHERE id = ? AND (derniere_activite IS NULL OR derniere_activite < datetime('now', '-20 seconds'))").bind(s.id).run();
    if (p === '/api/eleve/series' && m === 'GET') return eleveSeries(env, s.id, url.searchParams.get('notion'));
    if (p === '/api/eleve/series' && m === 'POST') return enregistrerSerie(req, env, s.id);
    if (p === '/api/eleve/jeux' && m === 'POST') return enregistrerJeu(req, env, s.id);
    if (p === '/api/eleve/signalements' && m === 'POST') return signaler(req, env, s.id);
    if (p === '/api/eleve/reponses' && m === 'POST') return enregistrerReponses(req, env, s.id);
    if (p === '/api/eleve/progression' && m === 'POST') return enregistrerProgression(req, env, s.id);
    if (p === '/api/eleve/fiche' && m === 'GET') return json(await compilerFiche(env, s.id, url.searchParams.get('notion')));
  }
  throw new HttpError(404, 'Route inconnue.');
}

/* ---------- Sessions (jeton signé HMAC dans un cookie HttpOnly) ---------- */
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uStr = (s) => b64u(enc.encode(s));
const deb64u = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
async function cle(env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 16) throw new HttpError(500, 'SESSION_SECRET manquant ou trop court (16 caractères minimum).');
  return crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function signer(env, payload) {
  const data = b64uStr(JSON.stringify(payload));
  const sig = await crypto.subtle.sign('HMAC', await cle(env), enc.encode(data));
  return `${data}.${b64u(sig)}`;
}
async function verifier(env, jeton) {
  const [data, sig] = (jeton || '').split('.');
  if (!data || !sig) return null;
  const attendu = await crypto.subtle.sign('HMAC', await cle(env), enc.encode(data));
  if (!egal(b64u(attendu), sig)) return null;
  const p = JSON.parse(deb64u(data));
  return p.exp > Date.now() ? p : null;
}
function egal(a, b) { if (a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; }
// Un cookie par rôle (mpe_prof, mpe_eleve) : se connecter comme élève dans le même navigateur
// ne déconnecte plus l'enseignant, et inversement. L'ancien cookie commun (mpe_session) reste accepté.
function cookie(valeur, maxAge, url, nom = 'mpe_session') {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${nom}=${valeur}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}
const lireCookie = (req, nom) => ((req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${nom}=([^;]+)`)) || [])[1];
async function exigerSession(req, env, role) {
  for (const nom of [`mpe_${role}`, 'mpe_session']) {
    const v = lireCookie(req, nom);
    const s = v && (await verifier(env, v).catch(() => null));
    if (s && s.role === role) return s;
  }
  throw new HttpError(401, 'Connexion nécessaire.');
}
async function ouvrirSession(env, url, payload) {
  const jeton = await signer(env, { ...payload, exp: Date.now() + SESSION_JOURS * 864e5 });
  return cookie(jeton, SESSION_JOURS * 86400, url, `mpe_${payload.role}`);
}
async function deconnecter(req, url) {
  const b = await req.json().catch(() => ({}));
  const roles = ['prof', 'eleve'].includes(b.role) ? [b.role] : ['prof', 'eleve'];
  const h = new Headers({ 'content-type': 'application/json; charset=utf-8' });
  for (const r of roles) h.append('set-cookie', cookie('', 0, url, `mpe_${r}`));
  h.append('set-cookie', cookie('', 0, url)); // ancien cookie commun
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: h });
}
async function sha256(s) { return b64u(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
const aleatoire = (n, alphabet) => { const a = crypto.getRandomValues(new Uint8Array(n)); return [...a].map((x) => alphabet[x % alphabet.length]).join(''); };

/* ---------- Enseignant ---------- */
/* ---------- Comptes enseignants ----------
   Rôles : superadmin (gère les comptes, voit tout) et enseignant (ses classes uniquement).
   Mots de passe : empreinte PBKDF2-SHA256 salée, jamais en clair. Premier démarrage : ADMIN_PASSWORD
   ouvre l'installation du compte superadmin ; ensuite, « admin » + ADMIN_PASSWORD reste un accès de secours. */
const PBKDF2_ITER = 20000; // modéré pour rester dans le temps de calcul des Workers
let schemaProfOk = false;
async function assurerSchemaProf(env) {
  if (schemaProfOk) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS enseignants (
    id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE COLLATE NOCASE, prenom TEXT NOT NULL, nom TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'enseignant', pwd_sel TEXT, pwd_hash TEXT, actif INTEGER NOT NULL DEFAULT 1,
    jeton_hash TEXT, jeton_exp TEXT, echecs INTEGER NOT NULL DEFAULT 0, bloque_jusqu TEXT,
    derniere_connexion TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`).run();
  try { await env.DB.prepare('ALTER TABLE classes ADD COLUMN enseignant_id INTEGER').run(); } catch { /* existe déjà */ }
  schemaProfOk = true;
}
async function hacherMdp(mdp, sel) {
  const k = await crypto.subtle.importKey('raw', enc.encode(mdp), 'PBKDF2', false, ['deriveBits']);
  return b64u(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(sel), iterations: PBKDF2_ITER }, k, 256));
}
const verifierMdpFort = (m) => { if (String(m || '').length < 8) throw new HttpError(400, 'Le mot de passe doit faire au moins 8 caractères.'); };
const adminExiste = async (env) => !!(await env.DB.prepare("SELECT id FROM enseignants WHERE role = 'admin' AND actif = 1 LIMIT 1").first());

async function exigerProf(req, env) {
  await assurerSchemaProf(env);
  const s = await exigerSession(req, env, 'prof');
  if (env.COMMUN) return profPartage(env, s);
  if (s.installation) return { installation: true, admin: true, id: 0, prenom: '', nom: '' };
  if (!s.id) throw new HttpError(401, 'Connexion nécessaire.');
  const e = await env.DB.prepare('SELECT id, email, prenom, nom, role, actif FROM enseignants WHERE id = ?').bind(s.id).first();
  if (!e || !e.actif) throw new HttpError(401, 'Ce compte est désactivé. Contacte l’administrateur.');
  return { id: e.id, email: e.email, prenom: e.prenom, nom: e.nom, admin: e.role === 'admin' };
}

async function profLogin(req, env) {
  await assurerSchemaProf(env);
  const b = await body(req), url = new URL(req.url);
  const email = String(b.email || '').trim().toLowerCase(), mdp = String(b.motDePasse || '');
  await new Promise((r) => setTimeout(r, 300)); // ralentit les essais en série
  const session = async (payload) => json({ ok: true }, 200, { 'set-cookie': await ouvrirSession(env, url, { role: 'prof', ...payload }) });
  // Accès par ADMIN_PASSWORD : installation (aucun superadmin) ou secours (identifiant « admin »)
  if (env.ADMIN_PASSWORD && (!email || email === 'admin') && egal(await sha256(mdp), await sha256(env.ADMIN_PASSWORD))) {
    const admin = await env.DB.prepare("SELECT id FROM enseignants WHERE role = 'admin' AND actif = 1 ORDER BY id LIMIT 1").first();
    return admin ? session({ id: admin.id }) : session({ installation: true });
  }
  if (!email) throw new HttpError(400, 'Écris ton adresse e-mail.');
  const e = await env.DB.prepare('SELECT * FROM enseignants WHERE email = ?').bind(email).first();
  if (e?.bloque_jusqu && new Date(e.bloque_jusqu + 'Z') > new Date()) throw new HttpError(429, 'Trop d’essais. Réessaie dans quelques minutes.');
  const ok = e && e.actif && e.pwd_hash && egal(await hacherMdp(mdp, e.pwd_sel), e.pwd_hash);
  if (!ok) {
    if (e) await env.DB.prepare("UPDATE enseignants SET echecs = echecs + 1, bloque_jusqu = CASE WHEN echecs + 1 >= 5 THEN datetime('now', '+5 minutes') ELSE bloque_jusqu END WHERE id = ?").bind(e.id).run();
    if (e && !e.actif) throw new HttpError(401, 'Ce compte est désactivé. Contacte l’administrateur.');
    if (e && !e.pwd_hash) throw new HttpError(401, 'Ce compte n’est pas encore activé : utilise le lien d’activation reçu.');
    throw new HttpError(401, 'Adresse e-mail ou mot de passe incorrect.');
  }
  await env.DB.prepare("UPDATE enseignants SET echecs = 0, bloque_jusqu = NULL, derniere_connexion = datetime('now') WHERE id = ?").bind(e.id).run();
  return session({ id: e.id });
}

// Installation : création du compte superadmin ; les classes existantes lui sont rattachées
async function installerSuperadmin(req, env, url, me) {
  if (!me.installation) throw new HttpError(400, 'Le compte superadmin existe déjà.');
  if (await adminExiste(env)) throw new HttpError(400, 'Le compte superadmin existe déjà.');
  const b = await body(req);
  const { email, prenom, nom } = champsEnseignant(b); verifierMdpFort(b.motDePasse);
  const sel = aleatoire(16, 'abcdefghijklmnopqrstuvwxyz0123456789');
  const e = await env.DB.prepare("INSERT INTO enseignants (email, prenom, nom, role, pwd_sel, pwd_hash, derniere_connexion) VALUES (?, ?, ?, 'admin', ?, ?, datetime('now')) RETURNING id")
    .bind(email, prenom, nom, sel, await hacherMdp(b.motDePasse, sel)).first();
  await env.DB.prepare('UPDATE classes SET enseignant_id = ? WHERE enseignant_id IS NULL').bind(e.id).run();
  return json({ ok: true }, 200, { 'set-cookie': await ouvrirSession(env, url, { role: 'prof', id: e.id }) });
}
function champsEnseignant(b) {
  const email = String(b.email || '').trim().toLowerCase();
  const prenom = String(b.prenom || '').trim().replace(/[<>]/g, '').slice(0, 40), nom = String(b.nom || '').trim().replace(/[<>]/g, '').slice(0, 40);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Adresse e-mail invalide.');
  if (!prenom || !nom) throw new HttpError(400, 'Indique le prénom et le nom.');
  return { email, prenom, nom };
}
async function lienActivation(env, url, id) {
  const jeton = aleatoire(32, 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789');
  await env.DB.prepare("UPDATE enseignants SET jeton_hash = ?, jeton_exp = datetime('now', '+7 days') WHERE id = ?").bind(await sha256(jeton), id).run();
  return `${url.origin}/prof.html#activation=${jeton}`;
}
async function listerEnseignants(env) {
  const { results } = await env.DB.prepare(`SELECT t.id, t.email, t.prenom, t.nom, t.role, t.actif, t.derniere_connexion, t.created_at, (t.pwd_hash IS NOT NULL) AS active,
      (SELECT COUNT(*) FROM classes c WHERE c.enseignant_id = t.id) AS nb_classes,
      (SELECT COUNT(*) FROM eleves e JOIN classes c ON c.id = e.classe_id WHERE c.enseignant_id = t.id) AS nb_eleves
    FROM enseignants t ORDER BY t.role = 'admin' DESC, t.nom COLLATE NOCASE`).all();
  return json(results);
}
async function creerEnseignant(req, env, url) {
  const { email, prenom, nom } = champsEnseignant(await body(req));
  let e;
  try { e = await env.DB.prepare('INSERT INTO enseignants (email, prenom, nom) VALUES (?, ?, ?) RETURNING id').bind(email, prenom, nom).first(); }
  catch (err) { if (String(err).includes('UNIQUE')) throw new HttpError(400, 'Un compte existe déjà avec cette adresse.'); throw err; }
  return json({ ok: true, id: e.id, lien: await lienActivation(env, url, e.id) }, 201);
}
async function modifierEnseignant(req, env, id, me) {
  const b = await body(req);
  if (id === me.id && b.actif === false) throw new HttpError(400, 'Tu ne peux pas désactiver ton propre compte.');
  if (typeof b.actif === 'boolean') await env.DB.prepare('UPDATE enseignants SET actif = ? WHERE id = ?').bind(b.actif ? 1 : 0, id).run();
  if (b.prenom || b.nom || b.email) { const c = champsEnseignant(b); await env.DB.prepare('UPDATE enseignants SET email = ?, prenom = ?, nom = ? WHERE id = ?').bind(c.email, c.prenom, c.nom, id).run(); }
  return json({ ok: true });
}
async function nouveauLien(env, url, id) {
  if (!(await env.DB.prepare('SELECT id FROM enseignants WHERE id = ?').bind(id).first())) throw new HttpError(404, 'Compte introuvable.');
  return json({ ok: true, lien: await lienActivation(env, url, id) });
}
async function trouverJeton(env, jeton) {
  await assurerSchemaProf(env);
  if (!jeton || jeton.length < 20) throw new HttpError(400, 'Lien invalide.');
  const e = await env.DB.prepare("SELECT * FROM enseignants WHERE jeton_hash = ? AND jeton_exp > datetime('now') AND actif = 1").bind(await sha256(jeton)).first();
  if (!e) throw new HttpError(400, 'Ce lien n’est plus valable. Demande un nouveau lien à l’administrateur.');
  return e;
}
async function verifierActivation(env, jeton) { const e = await trouverJeton(env, jeton); return json({ ok: true, prenom: e.prenom, email: e.email }); }
async function activerCompte(req, env, url) {
  const b = await body(req); const e = await trouverJeton(env, b.jeton); verifierMdpFort(b.motDePasse);
  const sel = aleatoire(16, 'abcdefghijklmnopqrstuvwxyz0123456789');
  await env.DB.prepare("UPDATE enseignants SET pwd_sel = ?, pwd_hash = ?, jeton_hash = NULL, jeton_exp = NULL, echecs = 0, bloque_jusqu = NULL, derniere_connexion = datetime('now') WHERE id = ?")
    .bind(sel, await hacherMdp(b.motDePasse, sel), e.id).run();
  return json({ ok: true }, 200, { 'set-cookie': await ouvrirSession(env, url, { role: 'prof', id: e.id }) });
}
// Cloisonnement
async function verifierClasse(env, me, classeId) {
  if (me.admin) return;
  if (me.partage) return accesClasse(env, me, classeId);
  const c = await env.DB.prepare('SELECT enseignant_id FROM classes WHERE id = ?').bind(classeId).first();
  if (!c || c.enseignant_id !== me.id) throw new HttpError(404, 'Classe introuvable.');
}
async function verifierEleve(env, me, eleveId) {
  if (me.admin) return;
  if (me.partage) return accesClasse(env, me, env.SQLITE.prepare('SELECT classe_id FROM eleves WHERE id = ?').get(eleveId)?.classe_id, 'Élève introuvable.');
  const c = await env.DB.prepare('SELECT c.enseignant_id FROM eleves e JOIN classes c ON c.id = e.classe_id WHERE e.id = ?').bind(eleveId).first();
  if (!c || c.enseignant_id !== me.id) throw new HttpError(404, 'Élève introuvable.');
}
async function verifierSignalement(env, me, sigId) {
  if (me.admin) return;
  if (me.partage) return accesClasse(env, me, env.SQLITE.prepare('SELECT e.classe_id FROM signalements s JOIN eleves e ON e.id = s.eleve_id WHERE s.id = ?').get(sigId)?.classe_id, 'Signalement introuvable.');
  const c = await env.DB.prepare('SELECT c.enseignant_id FROM signalements s JOIN eleves e ON e.id = s.eleve_id JOIN classes c ON c.id = e.classe_id WHERE s.id = ?').bind(sigId).first();
  if (!c || c.enseignant_id !== me.id) throw new HttpError(404, 'Signalement introuvable.');
}

function lireReglages(classe) {
  let r = {}; try { r = JSON.parse(classe.reglages || '{}'); } catch {}
  const d = REGLAGES_DEFAUT(classe.niveau);
  const anciens = r.onglets || {}; // anciens réglages (3 onglets) repris dans les étapes
  const etapes = { ...d.etapes, ...anciens, ...(r.etapes || {}) };
  delete r.onglets;
  etapes.entrainer = true; // S'entraîner ne se masque pas
  return { ...d, ...r, etapes };
}

/* ---------- Présence : élèves en ligne ----------
   La page de l'élève donne signe de vie toutes les minutes (notion et étape en cours).
   « En ligne » = signe de vie depuis moins de 2 minutes. La colonne « activite » est créée au besoin. */
const EN_LIGNE = "datetime('now', '-2 minutes')";
let colonnesOk = false;
async function assurerColonneActivite(env) {
  if (colonnesOk) return;
  for (const c of ['activite', 'nom']) { try { await env.DB.prepare(`ALTER TABLE eleves ADD COLUMN ${c} TEXT`).run(); } catch { /* elle existe déjà */ } }
  colonnesOk = true;
}
// Nom affiché à l'enseignant : « Prénom I. » (prénom + initiale du nom, rien de plus)
function formerNom(prenom, initiale) {
  const p = String(prenom || '').trim().replace(/\s+/g, ' ').replace(/[<>]/g, '');
  const i = String(initiale || '').trim().replace(/[^\p{L}]/gu, '').slice(0, 1).toUpperCase();
  if (p.length < 2 || p.length > 30) throw new HttpError(400, 'Écris ton prénom (2 à 30 lettres).');
  if (!i) throw new HttpError(400, "Écris l'initiale de ton nom (une lettre).");
  const P = p.split(/([ -])/).map((x) => (x.length > 1 ? x[0].toUpperCase() + x.slice(1).toLowerCase() : x)).join('');
  return `${P} ${i}.`;
}
async function enregistrerNom(req, env, id) {
  const b = await body(req); await assurerColonneActivite(env);
  const nom = formerNom(b.prenom, b.initiale);
  await env.DB.prepare('UPDATE eleves SET nom = ? WHERE id = ?').bind(nom, id).run();
  if (env.COMMUN) nomVersCommun(env, id, nom);
  return json({ ok: true, nom });
}
async function modifierEleve(req, env, id) {
  const b = await body(req); await assurerColonneActivite(env);
  const nom = formerNom(b.prenom, b.initiale);
  await env.DB.prepare('UPDATE eleves SET nom = ? WHERE id = ?').bind(nom, id).run();
  if (env.COMMUN) nomVersCommun(env, id, nom);
  return json({ ok: true, nom });
}
async function signalerPresence(req, env, id) {
  const b = await body(req);
  await assurerColonneActivite(env);
  const activite = `${txt(b.notion, 40)}|${txt(b.etape, 30)}${b.cache ? '|cache' : ''}`;
  await env.DB.prepare("UPDATE eleves SET derniere_activite = datetime('now'), activite = ? WHERE id = ?").bind(activite, id).run();
  return json({ ok: true });
}
async function presenceClasses(env, classe, me = { admin: true }) {
  await assurerColonneActivite(env);
  if (classe) {
    const { results } = await env.DB.prepare(`SELECT id, derniere_activite, activite, (derniere_activite >= ${EN_LIGNE}) AS en_ligne FROM eleves WHERE classe_id = ?`).bind(+classe).all();
    return json(results);
  }
  const f = me.admin ? { sql: '1', args: [] } : me.partage ? filtreClasses(me) : { sql: 'c.enseignant_id = ?', args: [me.id] };
  const { results } = await env.DB.prepare(`SELECT e.classe_id, COUNT(*) AS n FROM eleves e JOIN classes c ON c.id = e.classe_id WHERE e.derniere_activite >= ${EN_LIGNE} AND ${f.sql} GROUP BY e.classe_id`).bind(...f.args).all();
  return json(Object.fromEntries(results.map((r) => [r.classe_id, r.n])));
}

async function listerClasses(env, me) {
  if (env.COMMUN) return listerClassesPartage(env, me);
  const { results } = await env.DB.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM eleves e WHERE e.classe_id = c.id) AS nb_eleves,
      (SELECT COUNT(*) FROM series s JOIN eleves e ON e.id = s.eleve_id WHERE e.classe_id = c.id) AS nb_series,
      t.prenom || ' ' || t.nom AS enseignant
    FROM classes c LEFT JOIN enseignants t ON t.id = c.enseignant_id ${me.admin ? '' : 'WHERE c.enseignant_id = ?'}
    ORDER BY (c.enseignant_id = ?) DESC, t.nom COLLATE NOCASE, c.created_at`).bind(...(me.admin ? [me.id] : [me.id, me.id])).all();
  return json(results.map((c) => ({ ...c, reglages: lireReglages(c) })));
}

async function creerClasse(req, env, me) {
  const { nom, niveau } = await body(req);
  if (!nom || !String(nom).trim()) throw new HttpError(400, 'Donne un nom à la classe.');
  if (!niveau) throw new HttpError(400, 'Choisis un niveau.');
  for (let essai = 0; essai < 5; essai++) {
    const code = aleatoire(6, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789');
    try {
      const row = await env.DB.prepare('INSERT INTO classes (nom, niveau, code, reglages, enseignant_id) VALUES (?, ?, ?, ?, ?) RETURNING *')
        .bind(String(nom).trim().slice(0, 60), niveau, code, JSON.stringify(REGLAGES_DEFAUT(niveau)), me.id).first();
      return json({ ...row, reglages: lireReglages(row) }, 201);
    } catch (e) { if (!String(e).includes('UNIQUE')) throw e; }
  }
  throw new HttpError(500, 'Impossible de générer un code de classe.');
}

async function detailClasse(env, id) {
  await assurerColonneActivite(env);
  if (env.COMMUN) partage.synchroniser(env.SQLITE, REGLAGES_DEFAUT);
  const c = await env.DB.prepare('SELECT * FROM classes WHERE id = ?').bind(id).first();
  if (!c) throw new HttpError(404, 'Classe introuvable.');
  const reglages = lireReglages(c);
  const [el, rep, prog, jx] = await Promise.all([
    env.DB.prepare("SELECT e.id, e.pseudo, e.nom, e.created_at, e.derniere_activite, (e.pin_hash IS NOT NULL) AS a_pin FROM eleves e WHERE e.classe_id = ? ORDER BY (e.nom IS NULL), e.nom COLLATE NOCASE, e.pseudo COLLATE NOCASE").bind(id).all(),
    env.DB.prepare(`SELECT r.eleve_id, r.notion, r.source, r.variante, r.libelle, r.ok1, r.ok2, r.created_at FROM reponses r JOIN eleves e ON e.id = r.eleve_id
      WHERE e.classe_id = ? AND r.source IN ('entrainer','retenir') ORDER BY r.created_at, r.id`).bind(id).all(),
    env.DB.prepare('SELECT p.eleve_id, p.notion, p.etape, p.fait, p.etoiles FROM progression p JOIN eleves e ON e.id = p.eleve_id WHERE e.classe_id = ?').bind(id).all(),
    env.DB.prepare('SELECT j.eleve_id, COUNT(*) AS parties FROM jeux j JOIN eleves e ON e.id = j.eleve_id WHERE e.classe_id = ? GROUP BY j.eleve_id').bind(id).all(),
  ]);
  const groupes = {}, libelles = {};
  for (const r of rep.results) { (groupes[r.eleve_id + '|' + r.notion] ||= []).push(r); libelles[r.notion + '|' + r.variante] = r.libelle; }
  const grille = {};
  let ancrees = 0;
  for (const [k, g] of Object.entries(groupes)) {
    const [eid, notion] = k.split('|'), m = calculerMaitrise(g);
    ((grille[eid] ||= {})[notion] = Object.fromEntries(Object.entries(m).map(([v, x]) => [v, x.niveau])));
    ancrees += Object.values(m).filter((x) => x.niveau >= 4).length;
  }
  const etapes = {};
  for (const p of prog.results) ((etapes[p.eleve_id] ||= {})[p.notion] ||= {})[p.etape] = { fait: p.fait, etoiles: p.etoiles };
  const parties = Object.fromEntries(jx.results.map((j) => [j.eleve_id, j.parties]));
  const eleves = env.COMMUN ? ajouterCartes(env, el.results) : el.results;
  const g = env.COMMUN && c.groupe_id ? env.SQLITE.prepare('SELECT g.tresor, g.automaths, g.classe AS gclasse, ec.name AS ecole, ec.slug AS ecole_slug FROM commun.groupes g LEFT JOIN commun.ecoles ec ON ec.id = g.ecole_id WHERE g.id = ?').get(c.groupe_id) : null;
  return json({ classe: { ...c, reglages, partage: !!c.groupe_id, ...(g ? { ...g } : {}) }, eleves, grille, etapes, parties, libelles, objectif: { cible: Math.max(1, +reglages.objectif || 50), atteint: ancrees } });
}

async function modifierClasse(req, env, id) {
  const c = await env.DB.prepare('SELECT * FROM classes WHERE id = ?').bind(id).first();
  if (!c) throw new HttpError(404, 'Classe introuvable.');
  const b = await body(req);
  const reglages = b.reglages ? { ...lireReglages(c), ...b.reglages } : lireReglages(c);
  const nom = b.nom ? String(b.nom).trim().slice(0, 60) : c.nom;
  await env.DB.prepare('UPDATE classes SET nom = ?, reglages = ? WHERE id = ?').bind(nom, JSON.stringify(reglages), id).run();
  return json({ ok: true, reglages });
}

async function supprimer(env, table, id) {
  await env.DB.prepare(`DELETE FROM ${table === 'classes' ? 'classes' : 'eleves'} WHERE id = ?`).bind(id).run();
  return json({ ok: true });
}

async function reinitPin(env, id) {
  await env.DB.prepare('UPDATE eleves SET pin_sel = NULL, pin_hash = NULL WHERE id = ?').bind(id).run();
  return json({ ok: true });
}

async function lireBanque(env) {
  const { results } = await env.DB.prepare('SELECT notion, numero, donnees, updated_at FROM exercices ORDER BY notion, numero').all();
  return json(results.map((r) => ({ ...JSON.parse(r.donnees), updated_at: r.updated_at })));
}

/* ---------- Contenu : imports, journal, retour en arrière ----------
   Chaque import garde, notion par notion, le contenu d'avant et d'après : on peut ainsi
   voir d'où vient le contenu en ligne et revenir à l'état précédent. */
let schemaContenuOk = false;
async function assurerSchemaContenu(env) {
  if (schemaContenuOk) return;
  await assurerSchemaProf(env);
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS imports (id INTEGER PRIMARY KEY AUTOINCREMENT, enseignant_id INTEGER, fichier TEXT,
    resume TEXT, annule_import INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')))`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS imports_notions (import_id INTEGER NOT NULL, notion TEXT NOT NULL,
    avant TEXT, apres TEXT, statut TEXT, PRIMARY KEY (import_id, notion))`).run();
  schemaContenuOk = true;
}
const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((c) => [c, x[c]])) : x));
const sansIds = (exos) => [...exos].sort((a, b) => a.numero - b.numero).map(({ updated_at, ...e }) => ({ ...e, variantes: (e.variantes || []).map(({ ligne, id, ...v }) => v) }));
// Identifiant d'une variante : on garde celui d'avant si la question est identique (la maîtrise des élèves est conservée),
// sinon un identifiant tiré de son contenu (jamais celui d'une autre question).
const signature = (v) => stable({ variable: v.variable, generateur: v.generateur, corrige: v.corrige, pourquoi: v.pourquoi, juste: v.juste, texte: v.texte });
const hash36 = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
function garderIds(nouveaux, anciens) {
  const parSig = new Map(), pris = new Set();
  for (const e of anciens) for (const v of e.variantes || []) if (!parSig.has(signature(v))) parSig.set(signature(v), v.id);
  for (const e of nouveaux) for (const v of e.variantes || []) {
    const sig = signature(v); let id = parSig.get(sig);
    if (!id || pris.has(id)) { id = 'v' + hash36(e.notion + '|' + e.numero + '|' + sig); let n = 2; while (pris.has(id)) id = 'v' + hash36(e.notion + '|' + e.numero + '|' + sig) + '-' + n++; }
    pris.add(id); v.id = id;
  }
}
async function etatNotion(env, notion) {
  const ex = await env.DB.prepare('SELECT donnees FROM exercices WHERE notion = ? ORDER BY numero').bind(notion).all();
  const cfg = await env.DB.prepare('SELECT donnees FROM notions_config WHERE notion = ?').bind(notion).first();
  return { exercices: ex.results.map((r) => JSON.parse(r.donnees)), config: cfg ? JSON.parse(cfg.donnees || '{}') : null };
}
// Ce que l'import changerait, notion par notion
async function comparerImport(env, exercices, config) {
  const notions = [...new Set([...exercices.map((e) => e.notion), ...Object.keys(config || {})])];
  const res = {};
  for (const n of notions) {
    const avant = await etatNotion(env, n), exN = exercices.filter((e) => e.notion === n), cN = (config || {})[n];
    garderIds(exN, avant.exercices);
    const apres = { exercices: exN.length ? exN : avant.exercices, config: cN ? { ...(avant.config || {}), ...cN } : avant.config };
    const vide = !avant.exercices.length && !avant.config;
    const memeEx = !exN.length || stable(sansIds(exN)) === stable(sansIds(avant.exercices));
    const memeCfg = !cN || Object.keys(cN).every((k) => stable(cN[k]) === stable((avant.config || {})[k]));
    const compte = (e) => ({ exercices: e.exercices.length, questions: e.exercices.reduce((a, x) => a + (x.variantes || []).length, 0), sequence1: (e.config?.sequence1 || []).length, seuil: e.config?.seuilExplorer || null });
    res[n] = { statut: vide ? 'nouvelle' : memeEx && memeCfg ? 'inchangée' : 'modifiée', avant: compte(avant), apres: compte(apres), _avant: avant, _apres: apres };
  }
  return res;
}
const publicResume = (res) => Object.fromEntries(Object.entries(res).map(([n, r]) => [n, { statut: r.statut, avant: r.avant, apres: r.apres }]));
async function apercuImport(req, env) {
  await assurerSchemaContenu(env);
  const { exercices = [], config = {} } = await body(req);
  return json(publicResume(await comparerImport(env, exercices, config)));
}
// Remplace le contenu d'une notion (exercices et réglages) par un état complet
function ecrireEtat(env, notion, etat) {
  const stmts = [env.DB.prepare('DELETE FROM exercices WHERE notion = ?').bind(notion)];
  for (const e of etat.exercices || []) stmts.push(env.DB.prepare('INSERT INTO exercices (notion, numero, donnees) VALUES (?, ?, ?)').bind(notion, e.numero, JSON.stringify(e)));
  stmts.push(etat.config
    ? env.DB.prepare("INSERT INTO notions_config (notion, donnees, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(notion) DO UPDATE SET donnees = excluded.donnees, updated_at = excluded.updated_at").bind(notion, JSON.stringify(etat.config))
    : env.DB.prepare('DELETE FROM notions_config WHERE notion = ?').bind(notion));
  return stmts;
}
async function journaliser(env, me, fichier, res, annule = null) {
  const imp = await env.DB.prepare('INSERT INTO imports (enseignant_id, fichier, resume, annule_import) VALUES (?, ?, ?, ?) RETURNING id')
    .bind(me.id || null, String(fichier || '').slice(0, 120), JSON.stringify(publicResume(res)), annule).first();
  const stmts = Object.entries(res).map(([n, r]) => env.DB.prepare('INSERT INTO imports_notions (import_id, notion, avant, apres, statut) VALUES (?, ?, ?, ?, ?)')
    .bind(imp.id, n, JSON.stringify(r._avant), JSON.stringify(r._apres), r.statut));
  if (stmts.length) await env.DB.batch(stmts);
  return imp.id;
}
async function ecrireBanque(req, env, me) {
  await assurerSchemaContenu(env);
  const { exercices, config, fichier } = await body(req);
  const aConfig = config && typeof config === 'object' && Object.keys(config).length;
  if (!Array.isArray(exercices) || (!exercices.length && !aConfig)) throw new HttpError(400, 'Le fichier ne contient aucun exercice.');
  for (const e of exercices) if (!e.notion || !e.numero || !Array.isArray(e.variantes) || !e.variantes.length) throw new HttpError(400, `Exercice incomplet (${e.notion || '?'} n°${e.numero || '?'}).`);
  for (const [n, c] of Object.entries(config || {})) if (JSON.stringify(c).length > 60000) throw new HttpError(400, `Réglages trop volumineux pour la notion ${n}.`);
  const res = await comparerImport(env, exercices, config || {});
  const changees = Object.entries(res).filter(([, r]) => r.statut !== 'inchangée');
  const stmts = changees.flatMap(([n, r]) => ecrireEtat(env, n, r._apres));
  if (stmts.length) await env.DB.batch(stmts);
  const id = await journaliser(env, me, fichier, res);
  return json({ ok: true, import: id, notions: publicResume(res), nb: exercices.length, changees: changees.length });
}
async function contenuCharge(env) {
  await assurerSchemaContenu(env);
  const ex = await env.DB.prepare('SELECT notion, donnees, updated_at FROM exercices ORDER BY notion, numero').all();
  const cfg = await env.DB.prepare('SELECT notion, donnees, updated_at FROM notions_config').all();
  const der = await env.DB.prepare(`SELECT n.notion, i.id, i.fichier, i.created_at, i.annule_import, t.prenom || ' ' || t.nom AS auteur FROM imports_notions n JOIN imports i ON i.id = n.import_id
    LEFT JOIN ${tableProfs(env)} t ON t.id = i.enseignant_id WHERE n.statut != 'inchangée' AND i.id = (SELECT MAX(n2.import_id) FROM imports_notions n2 WHERE n2.notion = n.notion AND n2.statut != 'inchangée')`).all();
  return json({
    exercices: ex.results.map((r) => ({ ...JSON.parse(r.donnees), updated_at: r.updated_at })),
    config: Object.fromEntries(cfg.results.map((c) => [c.notion, { ...JSON.parse(c.donnees || '{}'), _maj: c.updated_at }])),
    dernierImport: Object.fromEntries(der.results.map((d) => [d.notion, d])),
  });
}
async function listerImports(env) {
  await assurerSchemaContenu(env);
  const { results } = await env.DB.prepare(`SELECT i.id, i.fichier, i.resume, i.annule_import, i.created_at, t.prenom || ' ' || t.nom AS auteur FROM imports i
    LEFT JOIN ${tableProfs(env)} t ON t.id = i.enseignant_id ORDER BY i.id DESC LIMIT 60`).all();
  return json(results.map((r) => ({ ...r, resume: JSON.parse(r.resume || '{}') })));
}
// Revenir à l'état d'avant un import (toutes ses notions, ou une seule) ; le retour est lui-même journalisé
async function annulerImport(req, env, id, me) {
  await assurerSchemaContenu(env);
  const b = await req.json().catch(() => ({}));
  const { results } = await env.DB.prepare("SELECT notion, avant FROM imports_notions WHERE import_id = ? AND statut != 'inchangée'").bind(id).all();
  const lignes = results.filter((r) => !b.notion || r.notion === b.notion);
  if (!lignes.length) throw new HttpError(400, 'Rien à annuler pour cet import.');
  const res = {};
  for (const l of lignes) {
    const avant = await etatNotion(env, l.notion), cible = JSON.parse(l.avant);
    const compte = (e) => ({ exercices: e.exercices.length, questions: e.exercices.reduce((a, x) => a + (x.variantes || []).length, 0), sequence1: (e.config?.sequence1 || []).length, seuil: e.config?.seuilExplorer || null });
    res[l.notion] = { statut: 'modifiée', avant: compte(avant), apres: compte(cible), _avant: avant, _apres: cible };
  }
  await env.DB.batch(Object.entries(res).flatMap(([n, r]) => ecrireEtat(env, n, r._apres)));
  const nouvel = await journaliser(env, me, `Retour à l’état d’avant l’import n°${id}`, res, id);
  return json({ ok: true, import: nouvel, notions: publicResume(res) });
}

async function listerSignalements(env, me) {
  await assurerColonneActivite(env);
  const { results } = await env.DB.prepare(`
    SELECT s.*, e.pseudo, e.nom AS nom_eleve, c.nom AS classe FROM signalements s
    LEFT JOIN eleves e ON e.id = s.eleve_id LEFT JOIN classes c ON c.id = e.classe_id
    ${me.admin ? '' : me.partage ? `WHERE ${filtreClasses(me).sql}` : 'WHERE c.enseignant_id = ?'}
    ORDER BY s.traite, s.created_at DESC LIMIT 200`).bind(...(me.admin ? [] : [me.id])).all();
  return json(results);
}
async function traiterSignalement(req, env, id) {
  const { traite } = await body(req);
  await env.DB.prepare('UPDATE signalements SET traite = ? WHERE id = ?').bind(traite ? 1 : 0, id).run();
  return json({ ok: true });
}

/* ---------- Élève ---------- */
async function eleveLogin(req, env, url) {
  const b = await body(req);
  const code = String(b.code || '').trim().toUpperCase();
  const pseudo = String(b.pseudo || '').trim().replace(/\s+/g, ' ');
  const pin = String(b.pin || '').trim();
  if (!code) throw new HttpError(400, 'Écris le code de ta classe.');
  if (pseudo.length < 2 || pseudo.length > 24) throw new HttpError(400, 'Ton pseudo doit faire entre 2 et 24 caractères.');
  if (!/^\d{4}$/.test(pin)) throw new HttpError(400, 'Ton code secret doit faire 4 chiffres.');
  await new Promise((r) => setTimeout(r, 200));
  const classe = await env.DB.prepare('SELECT * FROM classes WHERE code = ?').bind(code).first();
  if (!classe) throw new HttpError(404, "Ce code de classe n'existe pas. Vérifie-le avec ton professeur.");
  await assurerColonneActivite(env);
  let eleve = await env.DB.prepare('SELECT * FROM eleves WHERE classe_id = ? AND pseudo = ? COLLATE NOCASE').bind(classe.id, pseudo).first();
  let nouveau = false;
  // Nouveau compte : prénom et initiale du nom obligatoires (l'enseignant les voit, pas les autres élèves)
  let nom = null;
  if (!eleve) {
    if (b.prenom === undefined && b.initiale === undefined) return json({ besoinNom: true, erreur: 'Nouveau compte : écris ton prénom et l’initiale de ton nom.' }, 409);
    nom = formerNom(b.prenom, b.initiale);
  }
  if (!eleve || !eleve.pin_hash) {
    const sel = aleatoire(16, 'abcdefghijklmnopqrstuvwxyz0123456789');
    const hash = await sha256(sel + pin);
    if (eleve) await env.DB.prepare('UPDATE eleves SET pin_sel = ?, pin_hash = ? WHERE id = ?').bind(sel, hash, eleve.id).run();
    else eleve = await env.DB.prepare('INSERT INTO eleves (classe_id, pseudo, pin_sel, pin_hash, nom) VALUES (?, ?, ?, ?, ?) RETURNING *').bind(classe.id, pseudo, sel, hash, nom).first();
    nouveau = true;
  } else if (!egal(await sha256(eleve.pin_sel + pin), eleve.pin_hash)) {
    throw new HttpError(401, "Ce pseudo existe déjà avec un autre code secret. Si c'est bien toi, demande à ton professeur de réinitialiser ton code.");
  }
  return json({ ok: true, nouveau }, 200, { 'set-cookie': await ouvrirSession(env, url, { role: 'eleve', id: eleve.id }) });
}

async function eleveMoi(env, id) {
  await assurerColonneActivite(env);
  const e = await env.DB.prepare('SELECT e.id, e.pseudo, e.nom, c.id AS classe_id, c.nom AS classe, c.niveau, c.reglages FROM eleves e JOIN classes c ON c.id = e.classe_id WHERE e.id = ?').bind(id).first();
  if (!e) throw new HttpError(401, 'Connexion nécessaire.');
  await env.DB.prepare("UPDATE eleves SET derniere_activite = datetime('now') WHERE id = ?").bind(id).run();
  const reglages = lireReglages(e);
  const ph = reglages.notions.map(() => '?').join(',') || "''";
  const [ex, prog, cfg, jeux, rep] = await Promise.all([
    env.DB.prepare(`SELECT donnees FROM exercices WHERE notion IN (${ph}) ORDER BY notion, numero`).bind(...reglages.notions).all(),
    env.DB.prepare('SELECT notion, etape, fait, etoiles, donnees, updated_at FROM progression WHERE eleve_id = ?').bind(id).all(),
    env.DB.prepare(`SELECT notion, donnees FROM notions_config WHERE notion IN (${ph})`).bind(...reglages.notions).all(),
    env.DB.prepare('SELECT notion, jeu, score, created_at FROM jeux WHERE eleve_id = ?').bind(id).all(),
    env.DB.prepare("SELECT notion, source, variante, ok1, ok2, created_at FROM reponses WHERE eleve_id = ? AND source IN ('entrainer','retenir') ORDER BY created_at, id").bind(id).all(),
  ]);
  const exercices = ex.results.map((r) => JSON.parse(r.donnees));
  const progression = prog.results.map((p) => ({ ...p, donnees: JSON.parse(p.donnees || '{}') }));
  const maitrise = {};
  // Notions ouvertes + tables de l'entraînement « Tables mélangées » (leurs calculs comptent aussi)
  const suivies = new Set([...reglages.notions, ...((reglages.melange?.tables || []).map((t) => `table-${t}`))]);
  for (const n of suivies) maitrise[n] = calculerMaitrise(rep.results.filter((r) => r.notion === n));
  return json({
    eleve: { id: e.id, pseudo: e.pseudo, nom: e.nom || null },
    classe: { id: e.classe_id, nom: e.classe, niveau: e.niveau, reglages },
    exercices, progression, maitrise,
    config: Object.fromEntries(cfg.results.map((c) => [c.notion, JSON.parse(c.donnees || '{}')])),
    badges: calculerBadges({ rep: rep.results, progression, jeux: jeux.results, maitrise, exercices }),
    semaine: joursActifs([...rep.results, ...jeux.results, ...prog.results.map((p) => ({ created_at: p.updated_at }))]),
    objectif: await objectifClasse(env, e.classe_id, reglages),
  });
}

/* ---------- Maîtrise : 0 jamais vue · 1 découverte · 2 en cours · 3 maîtrisée · 4 ancrée ---------- */
const H20 = 20 * 3600e3;
const ts = (s) => new Date(String(s).replace(' ', 'T') + 'Z').getTime();
function calculerMaitrise(rows) {
  const out = {};
  for (const r of rows) {
    const v = (out[r.variante] ||= { niveau: 1, serie: 0, maitriseeLe: null, ancree: false, justes: 0, erreurs: 0, rebond: false, dernier: null });
    const t = ts(r.created_at), plein = r.ok1 && (r.ok2 === null || r.ok2 === 1);
    if (plein) {
      v.justes++; v.serie++;
      if (v.erreurs) v.rebond = true;
      if (v.serie >= 3 && !v.maitriseeLe) v.maitriseeLe = t;
      if (r.source === 'retenir' && v.maitriseeLe && t - v.maitriseeLe >= H20) v.ancree = true;
    } else { v.erreurs++; v.serie = 0; v.maitriseeLe = null; v.ancree = false; }
    v.dernier = t;
    v.niveau = v.ancree ? 4 : v.maitriseeLe ? 3 : v.justes ? 2 : 1;
  }
  for (const v of Object.values(out)) v.revision = v.niveau < 4 ? new Date(v.dernier + H20).toISOString() : null;
  return out;
}

function joursActifs(rows) {
  const now = new Date(), jour = (now.getUTCDay() + 6) % 7; // lundi = 0
  const lundi = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - jour);
  const actifs = new Set();
  for (const r of rows) { const t = ts(r.created_at); if (t >= lundi) actifs.add(Math.floor((t - lundi) / 864e5)); }
  return [0, 1, 2, 3, 4, 5, 6].map((i) => actifs.has(i));
}

function calculerBadges({ rep, progression, jeux, maitrise, exercices }) {
  const niveaux = Object.values(maitrise).flatMap((m) => Object.values(m));
  const pourquoiJustes = rep.filter((r) => r.ok2 === 1).length;
  const fait = (etape) => progression.some((p) => p.etape === etape && p.fait);
  const jours = joursActifs([...rep, ...jeux]).filter(Boolean).length;
  const b = [
    { id: 'explorateur', nom: 'Explorateur', desc: 'Découvrir une règle dans Explorer.', got: fait('explorer') },
    { id: 'justificateur', nom: 'Justificateur', desc: 'Choisir 10 bonnes justifications.', got: pourquoiJustes >= 10, prog: `${Math.min(pourquoiJustes, 10)} sur 10` },
    { id: 'rebond', nom: 'Rebond', desc: "Réussir une question sur laquelle tu t'étais trompé.", got: niveaux.some((v) => v.rebond) },
    { id: 'joueur', nom: 'Joueur', desc: 'Terminer 3 parties.', got: jeux.length >= 3, prog: `${Math.min(jeux.length, 3)} sur 3` },
    { id: 'regulier', nom: 'Régulier', desc: 'Être actif 4 jours dans la même semaine.', got: jours >= 4, prog: `${jours} sur 4 cette semaine` },
    { id: 'ancre', nom: 'Bien ancré', desc: 'Ancrer une première compétence.', got: niveaux.some((v) => v.niveau >= 4) },
    { id: 'parcours', nom: 'Parcours complet', desc: "Aller jusqu'au bout d'Aller plus loin.", got: fait('plusloin') },
  ];
  for (const ex of exercices) for (const v of ex.variantes) {
    const p = BADGES_PIEGE[v.generateur]; if (!p) continue;
    const m = maitrise[ex.notion]?.[v.id];
    b.splice(1, 0, { id: 'piege-' + v.generateur, nom: p.nom, desc: p.desc, got: !!m && m.niveau >= 3 });
  }
  return b;
}

async function objectifClasse(env, classeId, reglages) {
  const { results } = await env.DB.prepare(`SELECT r.eleve_id, r.notion, r.source, r.variante, r.ok1, r.ok2, r.created_at FROM reponses r JOIN eleves e ON e.id = r.eleve_id
    WHERE e.classe_id = ? AND r.source IN ('entrainer','retenir') ORDER BY r.created_at, r.id`).bind(classeId).all();
  const groupes = {};
  for (const r of results) (groupes[r.eleve_id + '|' + r.notion] ||= []).push(r);
  let ancrees = 0;
  for (const g of Object.values(groupes)) ancrees += Object.values(calculerMaitrise(g)).filter((v) => v.niveau >= 4).length;
  return { cible: Math.max(1, +reglages.objectif || 50), atteint: ancrees };
}

/* ---------- Réponses et progression ---------- */
const txt = (s, n) => String(s ?? '').replace(/[<>]/g, '').slice(0, n);
async function enregistrerReponses(req, env, id) {
  const b = await body(req);
  if (!b.notion || !['entrainer', 'retenir', 'explorer'].includes(b.source) || !Array.isArray(b.items)) throw new HttpError(400, 'Réponses invalides.');
  const stmts = b.items.slice(0, 20).map((it) => env.DB.prepare('INSERT INTO reponses (eleve_id, notion, source, variante, libelle, question, ok1, ok2, choix, juste, corrige) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, txt(b.notion, 40), b.source, txt(it.variante, 40), txt(it.libelle, 120), txt(it.question, 120), it.ok1 ? 1 : 0, it.ok2 == null ? null : it.ok2 ? 1 : 0, txt(it.choix, 300), txt(it.juste, 300), txt(it.corrige, 600)));
  if (stmts.length) await env.DB.batch(stmts);
  return json({ ok: true }, 201);
}

async function enregistrerProgression(req, env, id) {
  const b = await body(req);
  if (!b.notion || !ETAPES.includes(b.etape)) throw new HttpError(400, 'Étape inconnue.');
  const cur = await env.DB.prepare('SELECT * FROM progression WHERE eleve_id = ? AND notion = ? AND etape = ?').bind(id, b.notion, b.etape).first();
  let donnees = {}; try { donnees = JSON.parse(cur?.donnees || '{}'); } catch {}
  if (b.donnees && typeof b.donnees === 'object') donnees = { ...donnees, ...b.donnees };
  const s = JSON.stringify(donnees); if (s.length > 8000) throw new HttpError(400, 'Données trop volumineuses.');
  const fait = Math.max(cur?.fait || 0, b.fait ? 1 : 0), etoiles = Math.max(cur?.etoiles || 0, Math.min(3, Math.max(0, +b.etoiles || 0)));
  await env.DB.prepare(`INSERT INTO progression (eleve_id, notion, etape, fait, etoiles, donnees, updated_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(eleve_id, notion, etape) DO UPDATE SET fait = excluded.fait, etoiles = excluded.etoiles, donnees = excluded.donnees, updated_at = excluded.updated_at`)
    .bind(id, txt(b.notion, 40), b.etape, fait, etoiles, s).run();
  return json({ ok: true, fait, etoiles, donnees });
}

/* ---------- Fiche mémo : construite à partir des traces de l'élève ---------- */
async function compilerFiche(env, eleveId, notion) {
  if (!notion) throw new HttpError(400, 'Notion manquante.');
  const [prog, rep] = await Promise.all([
    env.DB.prepare("SELECT etape, donnees FROM progression WHERE eleve_id = ? AND notion = ? AND etape IN ('explorer','comprendre')").bind(eleveId, notion).all(),
    env.DB.prepare("SELECT * FROM reponses WHERE eleve_id = ? AND notion = ? AND source IN ('entrainer','retenir') ORDER BY created_at, id").bind(eleveId, notion).all(),
  ]);
  const d = Object.fromEntries(prog.results.map((p) => [p.etape, JSON.parse(p.donnees || '{}')]));
  const m = calculerMaitrise(rep.results);
  const parV = {};
  for (const r of rep.results) (parV[r.variante] ||= []).push(r);
  const justifications = [], pieges = [], ancrer = [];
  for (const [v, rs] of Object.entries(parV)) {
    const bon = [...rs].reverse().find((r) => r.ok2 === 1);
    if (bon && bon.juste) justifications.push({ question: bon.question, juste: bon.juste });
    const faux = [...rs].reverse().find((r) => !r.ok1 || r.ok2 === 0);
    if (faux) pieges.push({ variante: v, question: faux.question, choix: faux.choix, corrige: faux.corrige, juste: faux.juste, niveau: m[v].niveau, depuis: faux.created_at, revision: m[v].revision, corrigeDepuis: m[v].serie > 0 });
    if (m[v].niveau < 4) ancrer.push({ variante: v, libelle: rs[rs.length - 1].libelle, niveau: m[v].niveau, revision: m[v].revision });
  }
  return {
    regle: d.explorer?.regle || null, regleCorrigee: d.comprendre?.regleCorrigee || null,
    exemples: d.comprendre?.exemples || [], justifications: justifications.slice(0, 8), pieges, ancrer,
  };
}

async function eleveSeries(env, id, notion) {
  const q = notion
    ? env.DB.prepare('SELECT id, notion, score, max, details, created_at FROM series WHERE eleve_id = ? AND notion = ? ORDER BY created_at DESC LIMIT 50').bind(id, notion)
    : env.DB.prepare('SELECT id, notion, score, max, details, created_at FROM series WHERE eleve_id = ? ORDER BY created_at DESC LIMIT 50').bind(id);
  const { results } = await q.all();
  return json(results.map((r) => ({ ...r, details: JSON.parse(r.details) })));
}

async function enregistrerSerie(req, env, id) {
  const b = await body(req);
  const score = Math.round(+b.score), max = Math.round(+b.max);
  if (!b.notion || !(max > 0) || !(score >= 0) || score > max) throw new HttpError(400, 'Résultat invalide.');
  const details = Array.isArray(b.details) ? b.details.slice(0, 50).map((d) => ({ variante: String(d.variante).slice(0, 40), libelle: String(d.libelle || '').slice(0, 80), texte: String(d.texte || '').slice(0, 60), pts: Math.max(0, Math.min(2, +d.pts || 0)) })) : [];
  await env.DB.prepare('INSERT INTO series (eleve_id, notion, exercice, score, max, details) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, String(b.notion).slice(0, 40), +b.exercice || 1, score, max, JSON.stringify(details)).run();
  return json({ ok: true }, 201);
}

async function enregistrerJeu(req, env, id) {
  const b = await body(req);
  if (!b.notion || !['attrape', 'intrus', 'relier', 'chrono'].includes(b.jeu) || !(+b.score >= 0)) throw new HttpError(400, 'Score invalide.');
  await env.DB.prepare('INSERT INTO jeux (eleve_id, notion, jeu, score) VALUES (?, ?, ?, ?)').bind(id, String(b.notion).slice(0, 40), b.jeu, Math.min(1000, Math.round(+b.score))).run();
  return json({ ok: true }, 201);
}

async function signaler(req, env, id) {
  const b = await body(req);
  const message = String(b.message || '').trim();
  if (message.length < 3) throw new HttpError(400, 'Décris le problème en quelques mots.');
  await env.DB.prepare('INSERT INTO signalements (eleve_id, notion, question, message) VALUES (?, ?, ?, ?)')
    .bind(id, String(b.notion || '').slice(0, 40), String(b.question || '').slice(0, 200), message.slice(0, 1000)).run();
  return json({ ok: true }, 201);
}

/* ---------- Base commune avec la chasse au trésor (env.COMMUN) ---------- */
// Comptes : table commun.users (superadmin → droits « admin » d'automaths, admin → enseignant qui voit tous les groupes)
const tableProfs = (env) => (env.COMMUN ? "(SELECT id, name AS prenom, '' AS nom FROM commun.users)" : 'enseignants');
const ipDe = (req) => (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local';

const superadminExiste = (env) => !!env.SQLITE.prepare("SELECT 1 FROM commun.users WHERE role = 'superadmin' LIMIT 1").get();
async function profPartage(env, s) {
  if (!s.partage) throw new HttpError(401, 'Connexion nécessaire.');
  // Premier démarrage (aucun compte) : ADMIN_PASSWORD ouvre la création du compte superadmin
  if (s.installation) { if (superadminExiste(env)) throw new HttpError(401, 'Connexion nécessaire.'); return { installation: true, admin: true, id: 0, prenom: '', nom: '', partage: true }; }
  if (!s.id) throw new HttpError(401, 'Connexion nécessaire.');
  const u = await env.DB.prepare('SELECT id, email, name, role, totp_secret FROM commun.users WHERE id = ?').bind(s.id).first();
  if (!u) throw new HttpError(401, 'Ce compte n’existe plus.');
  return { id: u.id, email: u.email, prenom: u.name || u.email, nom: '', admin: u.role === 'superadmin', partage: true, totp: !!u.totp_secret, ecoles: ecolesDe(env, u) };
}
function eleveActif(env, id) {
  const e = env.SQLITE.prepare(`SELECT e.student_id, s.active, g.automaths FROM eleves e LEFT JOIN commun.students s ON s.id = e.student_id
    LEFT JOIN commun.groupes g ON g.id = s.groupe_id WHERE e.id = ?`).get(id);
  if (!e) throw new HttpError(401, 'Connexion nécessaire.');
  if (e.student_id && (!e.active || !e.automaths)) throw new HttpError(401, 'Ta carte n’est plus active. Demande à ton professeur.');
}
function nomVersCommun(env, eleveId, nom) {
  // « Léa M. » → prénom « Léa » dans la chasse au trésor, seulement s'il n'y en a pas encore
  const prenom = nom.replace(/\s+\S\.$/, '');
  env.SQLITE.prepare("UPDATE commun.students SET name = ? WHERE id = (SELECT student_id FROM eleves WHERE id = ?) AND name = ''").run(prenom, eleveId);
}
function ajouterCartes(env, eleves) {
  const cartes = new Map(env.SQLITE.prepare('SELECT e.id, s.seat, s.emoji_pw, s.active FROM eleves e JOIN commun.students s ON s.id = e.student_id').all().map((c) => [c.id, c]));
  return eleves.map((e) => { const c = cartes.get(e.id); return c ? { ...e, carte: { place: c.seat, emojis: c.emoji_pw, active: !!c.active } } : e; });
}
// Écoles visibles : toutes pour un superadmin (null), sinon celles du compte
function ecolesDe(env, u) {
  if (u.role === 'superadmin') return null;
  return env.SQLITE.prepare('SELECT ecole_id FROM commun.users_ecoles WHERE user_id = ?').all(u.id).map((r) => r.ecole_id);
}
// Classes visibles par un admin : celles des groupes de ses écoles (les anciennes classes à code : superadmin seulement)
const filtreClasses = (me) => (me.admin ? { sql: '1', args: [] }
  : { sql: 'c.groupe_id IN (SELECT g2.id FROM commun.groupes g2 JOIN commun.users_ecoles ue ON ue.ecole_id = g2.ecole_id WHERE ue.user_id = ?)', args: [me.id] });
function accesClasse(env, me, classeId, message = 'Classe introuvable.') {
  if (me.admin) return;
  const f = filtreClasses(me);
  if (!classeId || !env.SQLITE.prepare(`SELECT 1 FROM classes c WHERE c.id = ? AND ${f.sql}`).get(classeId, ...f.args)) throw new HttpError(404, message);
}
function accesEcole(env, me, ecoleId) {
  if (!env.SQLITE.prepare('SELECT 1 FROM commun.ecoles WHERE id = ?').get(ecoleId)) throw new HttpError(404, 'École introuvable.');
  if (!me.admin && !me.ecoles.includes(ecoleId)) throw new HttpError(404, 'École introuvable.');
}
async function listerClassesPartage(env, me) {
  partage.synchroniser(env.SQLITE, REGLAGES_DEFAUT);
  const f = filtreClasses(me);
  const { results } = await env.DB.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM eleves e LEFT JOIN commun.students st ON st.id = e.student_id
        WHERE e.classe_id = c.id AND (e.student_id IS NULL OR st.active = 1)) AS nb_eleves,
      (SELECT COUNT(*) FROM series s JOIN eleves e ON e.id = s.eleve_id WHERE e.classe_id = c.id) AS nb_series,
      (c.groupe_id IS NOT NULL) AS partage, g.ecole_id, ec.name AS ecole, ec.slug AS ecole_slug, g.tresor, g.automaths, g.classe AS gclasse
    FROM classes c LEFT JOIN commun.groupes g ON g.id = c.groupe_id LEFT JOIN commun.ecoles ec ON ec.id = g.ecole_id
    WHERE ${f.sql}
    ORDER BY (c.groupe_id IS NULL), ec.name COLLATE NOCASE, c.groupe_id, c.created_at`).bind(...f.args).all();
  return json(results.map((c) => ({ ...c, reglages: lireReglages(c) })));
}
const sessionEleve = async (env, url, id) => ouvrirSession(env, url, { role: 'eleve', id });

async function routePartage(req, env, url) {
  const p = url.pathname, m = req.method;
  let r;
  // Carte de l'élève : QR code (lien /q/<jeton>) ou groupe + place + 3 emojis
  if ((r = p.match(/^\/q\/([\w-]{10,64})$/)) && m === 'GET') {
    const st = env.SQLITE.prepare('SELECT s.id FROM commun.students s JOIN commun.groupes g ON g.id = s.groupe_id WHERE s.qr_token = ? AND s.active = 1 AND g.automaths = 1').get(r[1]);
    if (!st) return new Response(null, { status: 302, headers: { location: '/?qr=invalide' } });
    partage.synchroniser(env.SQLITE, REGLAGES_DEFAUT);
    const e = env.SQLITE.prepare('SELECT id FROM eleves WHERE student_id = ?').get(st.id);
    return new Response(null, { status: 302, headers: { location: '/', 'set-cookie': await sessionEleve(env, url, e.id) } });
  }
  if (p === '/api/eleve/config' && m === 'GET') {
    // ?ecole=<slug> : adresse propre à une école, le choix de l'école est déjà fait
    const slug = url.searchParams.get('ecole');
    const groupes = env.SQLITE.prepare(`SELECT g.id, g.name, g.classe, g.ecole_id, (SELECT MAX(seat) FROM commun.students s WHERE s.groupe_id = g.id AND s.active = 1) AS places
      FROM commun.groupes g JOIN commun.ecoles ec ON ec.id = g.ecole_id WHERE g.automaths = 1 ${slug ? 'AND ec.slug = ?' : ''} ORDER BY g.id`).all(...(slug ? [slug] : [])).filter((g) => g.places);
    const ids = new Set(groupes.map((g) => g.ecole_id));
    const ecoles = env.SQLITE.prepare('SELECT id, name FROM commun.ecoles ORDER BY name COLLATE NOCASE').all().filter((e) => ids.has(e.id)).map((e) => ({ ...e }));
    return json({ partage: true, emojis: partage.EMOJIS, ecoles, groupes });
  }
  if (p === '/api/eleve/carte' && m === 'POST') {
    const b = await body(req), cle = 'eleve|' + ipDe(req);
    if (partage.tropEssais(cle)) throw new HttpError(429, 'Trop d’essais. Attends 5 minutes.');
    await new Promise((res) => setTimeout(res, 200));
    const st = env.SQLITE.prepare('SELECT s.* FROM commun.students s JOIN commun.groupes g ON g.id = s.groupe_id WHERE s.groupe_id = ? AND s.seat = ? AND s.active = 1 AND g.automaths = 1').get(+b.groupeId, +b.place);
    const pw = Array.isArray(b.emojis) ? b.emojis.join('') : '';
    if (!st || st.emoji_pw !== pw) { partage.noterEchec(cle); throw new HttpError(401, 'Mot de passe incorrect. Vérifie ta carte.'); }
    partage.effacerEchecs(cle);
    partage.synchroniser(env.SQLITE, REGLAGES_DEFAUT);
    const e = env.SQLITE.prepare('SELECT id FROM eleves WHERE student_id = ?').get(st.id);
    return json({ ok: true }, 200, { 'set-cookie': await sessionEleve(env, url, e.id) });
  }
  // Espace enseignant : comptes de la base commune (les mêmes que dans la chasse au trésor), avec double authentification
  if (p === '/api/prof/login' && m === 'POST') {
    const b = await body(req);
    const email = String(b.email || '').trim().toLowerCase(), mdp = String(b.motDePasse || ''), cle = 'prof|' + email;
    await new Promise((res) => setTimeout(res, 300));
    const session = async (id) => json({ ok: true }, 200, { 'set-cookie': await ouvrirSession(env, url, { role: 'prof', id, partage: true, ...(id ? {} : { installation: true }) }) });
    if (env.ADMIN_PASSWORD && (!email || email === 'admin') && egal(await sha256(mdp), await sha256(env.ADMIN_PASSWORD))) {
      const sa = env.SQLITE.prepare("SELECT id FROM commun.users WHERE role = 'superadmin' ORDER BY id LIMIT 1").get();
      return session(sa ? sa.id : 0);
    }
    if (!email) throw new HttpError(400, 'Écris ton adresse e-mail.');
    if (partage.tropEssais(cle)) throw new HttpError(429, 'Trop d’essais. Réessaie dans quelques minutes.');
    const u = env.SQLITE.prepare('SELECT * FROM commun.users WHERE email = ?').get(email);
    if (!u || !partage.verifierMotDePasse(mdp, u.pw_hash)) { partage.noterEchec(cle); throw new HttpError(401, 'Adresse e-mail ou mot de passe incorrect.'); }
    if (u.totp_secret) {
      if (!b.totp) return json({ besoinTotp: true });
      if (!partage.verifierTotp(u.totp_secret, b.totp)) { partage.noterEchec(cle); throw new HttpError(401, 'Code de vérification incorrect.'); }
    }
    partage.effacerEchecs(cle);
    return session(u.id);
  }
  // Une classe ou un élève de la base commune ne se suppriment pas d'ici
  if (m === 'DELETE' && (r = p.match(/^\/api\/prof\/(classes|eleves)\/(\d+)$/))) {
    const lie = r[1] === 'classes' ? env.SQLITE.prepare('SELECT groupe_id AS x FROM classes WHERE id = ?').get(+r[2]) : env.SQLITE.prepare('SELECT student_id AS x FROM eleves WHERE id = ?').get(+r[2]);
    if (lie?.x) { await exigerProf(req, env); throw new HttpError(400, r[1] === 'classes' ? 'Ce groupe est dans la base commune : il ne se supprime pas d’ici.' : 'Cet élève a une carte de la base commune : il ne se supprime pas d’ici.'); }
  }
  if (p === '/api/prof/activation') throw new HttpError(400, 'Ce lien n’est plus utilisé : demande un mot de passe à l’administrateur.');
  if (p === '/api/prof/installation' && m === 'POST') {
    const me = await exigerProf(req, env);
    if (!me.installation || superadminExiste(env)) throw new HttpError(400, 'Le compte superadmin existe déjà.');
    const b = await body(req);
    const { email, prenom, nom } = champsEnseignant(b); verifierMdpFort(b.motDePasse);
    const id = Number(env.SQLITE.prepare("INSERT INTO commun.users (email, name, pw_hash, role) VALUES (?, ?, ?, 'superadmin')").run(email, `${prenom} ${nom}`, partage.hacherMotDePasse(b.motDePasse)).lastInsertRowid);
    return json({ ok: true }, 200, { 'set-cookie': await ouvrirSession(env, url, { role: 'prof', id, partage: true }) });
  }
  if (p.startsWith('/api/prof/enseignants') || p.startsWith('/api/prof/moncompte') || p.startsWith('/api/prof/groupes') || p.startsWith('/api/prof/ecoles') || /^\/api\/prof\/classes\/\d+\/(eleves|cartes|import|groupe)$/.test(p)) {
    const me = await exigerProf(req, env);
    if (me.installation) throw new HttpError(403, 'Crée d’abord ton compte superadmin.');
    if (p.startsWith('/api/prof/enseignants')) return comptes(req, env, me, p, m);
    if (p.startsWith('/api/prof/moncompte')) return monCompte(req, env, me, p, m);
    if (p.startsWith('/api/prof/ecoles')) return ecoles(req, env, me, p, m);
    // Nouveau groupe d'élèves dans une école (cartes comme celles de la chasse au trésor)
    if (p === '/api/prof/groupes' && m === 'POST') {
      const b = await body(req);
      const nom = String(b.nom || '').trim().replace(/[<>]/g, '').slice(0, 40), nb = Math.trunc(+b.nb), ecoleId = +b.ecoleId;
      accesEcole(env, me, ecoleId);
      if (!nom) throw new HttpError(400, 'Donne un nom au groupe.');
      if (!(nb >= 0 && nb <= 40)) throw new HttpError(400, 'Entre 0 et 40 élèves.');
      if (env.SQLITE.prepare('SELECT 1 FROM commun.groupes WHERE ecole_id = ? AND name = ? COLLATE NOCASE').get(ecoleId, nom)) throw new HttpError(400, 'Un groupe de cette école porte déjà ce nom.');
      const gid = partage.creerGroupe(env.SQLITE, ecoleId, nom, nb);
      partage.synchroniser(env.SQLITE, REGLAGES_DEFAUT);
      const c = env.SQLITE.prepare('SELECT id, code FROM classes WHERE groupe_id = ?').get(gid);
      return json({ ok: true, id: c.id, code: c.code }, 201);
    }
    if ((r = p.match(/^\/api\/prof\/classes\/(\d+)\/(eleves|cartes|import|groupe)$/))) {
      accesClasse(env, me, +r[1]);
      const c = env.SQLITE.prepare('SELECT * FROM classes WHERE id = ?').get(+r[1]);
      if (!c || !c.groupe_id) throw new HttpError(404, 'Cette classe n’a pas de cartes élèves.');
      // Liste de prénoms, un par ligne : une carte par élève, places en trop désactivées
      if (r[2] === 'import' && m === 'POST') {
        const b = await body(req);
        const noms = (Array.isArray(b.noms) ? b.noms : []).map((n) => String(n).trim().replace(/\s+/g, ' ').replace(/[<>]/g, '').slice(0, 30)).filter(Boolean);
        if (!noms.length) throw new HttpError(400, 'Colle au moins un prénom.');
        if (noms.length > 40) throw new HttpError(400, '40 élèves au plus par groupe.');
        partage.importerListe(env.SQLITE, c.groupe_id, noms);
        partage.synchroniser(env.SQLITE, REGLAGES_DEFAUT);
        return json({ ok: true, total: noms.length });
      }
      // Nom du groupe, et visibilité dans chaque application
      if (r[2] === 'groupe' && m === 'PATCH') {
        const b = await body(req);
        const g = env.SQLITE.prepare('SELECT * FROM commun.groupes WHERE id = ?').get(c.groupe_id);
        const nom = b.nom === undefined ? g.name : String(b.nom).trim().replace(/[<>]/g, '').slice(0, 40);
        if (!nom) throw new HttpError(400, 'Donne un nom au groupe.');
        if (nom !== g.name && env.SQLITE.prepare('SELECT 1 FROM commun.groupes WHERE ecole_id = ? AND name = ? COLLATE NOCASE AND id != ?').get(g.ecole_id, nom, g.id)) throw new HttpError(400, 'Un groupe de cette école porte déjà ce nom.');
        const tresor = b.tresor === undefined ? g.tresor : b.tresor ? 1 : 0, automaths = b.automaths === undefined ? g.automaths : b.automaths ? 1 : 0;
        const classe = b.classe === undefined ? g.classe : String(b.classe).trim().replace(/\s+/g, ' ').replace(/[<>]/g, '').slice(0, 20);
        env.SQLITE.prepare('UPDATE commun.groupes SET name = ?, classe = ?, tresor = ?, automaths = ? WHERE id = ?').run(nom, classe, tresor, automaths, g.id);
        partage.synchroniser(env.SQLITE, REGLAGES_DEFAUT);
        return json({ ok: true });
      }
      if (r[2] === 'eleves' && m === 'POST') {
        const nb = Math.trunc(+(await body(req)).nb);
        if (!(nb >= 1 && nb <= 40)) throw new HttpError(400, 'Entre 1 et 40 élèves.');
        partage.ajouterEleves(env.SQLITE, c.groupe_id, nb);
        partage.synchroniser(env.SQLITE, REGLAGES_DEFAUT);
        return json({ ok: true });
      }
      if (r[2] === 'cartes' && m === 'GET') return cartesHTML(env, url, c);
    }
  }
  return null;
}

// Écoles : liste (celles du compte), création et renommage (superadmin)
async function ecoles(req, env, me, p, m) {
  const db = env.SQLITE;
  if (p === '/api/prof/ecoles' && m === 'GET') {
    const liste = db.prepare(`SELECT e.id, e.name, e.slug, (SELECT COUNT(*) FROM commun.groupes g WHERE g.ecole_id = e.id) AS nb_groupes
      FROM commun.ecoles e ORDER BY e.name COLLATE NOCASE`).all().map((e) => ({ ...e }));
    return json(me.admin ? liste : liste.filter((e) => me.ecoles.includes(e.id)));
  }
  if (!me.admin) throw new HttpError(403, 'Réservé au superadmin.');
  const b = await body(req);
  const nom = String(b.nom || '').trim().replace(/[<>]/g, '').slice(0, 80);
  if (!nom) throw new HttpError(400, 'Donne un nom à l’école.');
  if (p === '/api/prof/ecoles' && m === 'POST') {
    const nb = Math.trunc(+b.nb || 0);
    if (b.groupesHabituels && !(nb >= 1 && nb <= 40)) throw new HttpError(400, 'Entre 1 et 40 élèves par groupe.');
    const id = partage.creerEcole(db, nom, !!b.groupesHabituels, nb);
    partage.synchroniser(db, REGLAGES_DEFAUT);
    return json({ ok: true, id }, 201);
  }
  const r = p.match(/^\/api\/prof\/ecoles\/(\d+)$/);
  if (r && m === 'PATCH') {
    accesEcole(env, me, +r[1]);
    db.prepare('UPDATE commun.ecoles SET name = ? WHERE id = ?').run(nom, +r[1]);
    return json({ ok: true });
  }
  throw new HttpError(404, 'Route inconnue.');
}

// Comptes (superadmin) : mêmes règles que dans la chasse au trésor
async function comptes(req, env, me, p, m) {
  if (!me.admin) throw new HttpError(403, 'Réservé au superadmin.');
  const db = env.SQLITE;
  if (p === '/api/prof/enseignants' && m === 'GET') {
    return json(db.prepare(`SELECT id, email, name, role, (totp_secret IS NOT NULL) AS totp, created_at,
      (SELECT group_concat(ecole_id) FROM commun.users_ecoles WHERE user_id = u.id) AS ecoles FROM commun.users u
      ORDER BY role = 'superadmin' DESC, name COLLATE NOCASE`).all().map((u) => ({ ...u, ecoles: u.ecoles ? String(u.ecoles).split(',').map(Number) : [] })));
  }
  if (p === '/api/prof/enseignants' && m === 'POST') {
    const b = await body(req);
    const email = String(b.email || '').trim().toLowerCase(), name = String(b.nom || '').trim().replace(/[<>]/g, '').slice(0, 60);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Adresse e-mail invalide.');
    if (!name) throw new HttpError(400, 'Indique le nom.');
    verifierMdpFort(b.motDePasse);
    const role = b.role === 'superadmin' ? 'superadmin' : 'admin';
    let id;
    try { id = Number(db.prepare('INSERT INTO commun.users (email, name, pw_hash, role) VALUES (?, ?, ?, ?)').run(email, name, partage.hacherMotDePasse(b.motDePasse), role).lastInsertRowid); }
    catch (e) { if (String(e).includes('UNIQUE')) throw new HttpError(400, 'Un compte existe déjà avec cette adresse.'); throw e; }
    for (const ec of Array.isArray(b.ecoles) ? b.ecoles : []) db.prepare('INSERT OR IGNORE INTO commun.users_ecoles (user_id, ecole_id) SELECT ?, id FROM commun.ecoles WHERE id = ?').run(id, +ec);
    return json({ ok: true }, 201);
  }
  const r = p.match(/^\/api\/prof\/enseignants\/(\d+)(\/ecoles)?$/);
  const u = r && db.prepare('SELECT * FROM commun.users WHERE id = ?').get(+r[1]);
  if (!u) throw new HttpError(404, 'Compte introuvable.');
  // Écoles du compte (un superadmin les voit toutes)
  if (r[2] && m === 'PUT') {
    const b = await body(req);
    const ids = (Array.isArray(b.ecoles) ? b.ecoles : []).map(Number).filter((id) => db.prepare('SELECT 1 FROM commun.ecoles WHERE id = ?').get(id));
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM commun.users_ecoles WHERE user_id = ?').run(u.id);
      for (const id of ids) db.prepare('INSERT INTO commun.users_ecoles (user_id, ecole_id) VALUES (?, ?)').run(u.id, id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return json({ ok: true });
  }
  if (m === 'PATCH') {
    // Nouveau mot de passe donné par le superadmin : la double authentification est retirée (comme dans la chasse au trésor)
    const b = await body(req);
    verifierMdpFort(b.motDePasse);
    db.prepare('UPDATE commun.users SET pw_hash = ?, totp_secret = NULL, totp_pending = NULL WHERE id = ?').run(partage.hacherMotDePasse(b.motDePasse), u.id);
    return json({ ok: true });
  }
  if (m === 'DELETE') {
    if (u.id === me.id) throw new HttpError(400, 'Tu ne peux pas supprimer ton propre compte.');
    db.prepare('DELETE FROM commun.users WHERE id = ?').run(u.id);
    return json({ ok: true });
  }
  throw new HttpError(404, 'Route inconnue.');
}

// Mon compte : mot de passe et double authentification (application TOTP)
async function monCompte(req, env, me, p, m) {
  const db = env.SQLITE, u = db.prepare('SELECT * FROM commun.users WHERE id = ?').get(me.id);
  if (p === '/api/prof/moncompte' && m === 'GET') return json({ email: u.email, nom: u.name, role: u.role, totp: !!u.totp_secret });
  const b = await body(req);
  if (p === '/api/prof/moncompte/motdepasse' && m === 'POST') {
    if (!partage.verifierMotDePasse(b.actuel, u.pw_hash)) throw new HttpError(400, 'Mot de passe actuel incorrect.');
    verifierMdpFort(b.nouveau);
    db.prepare('UPDATE commun.users SET pw_hash = ? WHERE id = ?').run(partage.hacherMotDePasse(b.nouveau), u.id);
    return json({ ok: true });
  }
  if (p === '/api/prof/moncompte/totp' && m === 'POST') {
    if (b.action === 'preparer') {
      const secret = partage.nouveauSecretTotp();
      db.prepare('UPDATE commun.users SET totp_pending = ? WHERE id = ?').run(secret, u.id);
      const uri = `otpauth://totp/automaths:${encodeURIComponent(u.email)}?secret=${secret}&issuer=automaths`;
      const { default: QRCode } = await import('qrcode');
      return json({ secret, qr: await QRCode.toString(uri, { type: 'svg', margin: 1 }) });
    }
    if (b.action === 'activer') {
      if (!u.totp_pending || !partage.verifierTotp(u.totp_pending, b.code)) throw new HttpError(400, 'Code incorrect.');
      db.prepare('UPDATE commun.users SET totp_secret = ?, totp_pending = NULL WHERE id = ?').run(u.totp_pending, u.id);
      return json({ ok: true });
    }
    if (b.action === 'retirer') {
      if (!partage.verifierMotDePasse(b.motDePasse, u.pw_hash)) throw new HttpError(400, 'Mot de passe incorrect.');
      db.prepare('UPDATE commun.users SET totp_secret = NULL, totp_pending = NULL WHERE id = ?').run(u.id);
      return json({ ok: true });
    }
  }
  throw new HttpError(404, 'Route inconnue.');
}

// Cartes imprimables : QR code qui connecte à automaths, et le mot de passe en emojis
async function cartesHTML(env, url, c) {
  const { default: QRCode } = await import('qrcode');
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  const st = env.SQLITE.prepare('SELECT * FROM commun.students WHERE groupe_id = ? AND active = 1 ORDER BY seat').all(c.groupe_id);
  const ecole = env.SQLITE.prepare('SELECT ec.name, ec.slug, g.classe FROM commun.groupes g JOIN commun.ecoles ec ON ec.id = g.ecole_id WHERE g.id = ?').get(c.groupe_id);
  const cartes = await Promise.all(st.map(async (s) => {
    const svg = await QRCode.toString(`${url.origin}/q/${s.qr_token}`, { type: 'svg', margin: 1 });
    return `<div class="c">${ecole ? `<p class="ec">${esc(ecole.name)}</p>` : ''}<h2>${esc(c.nom)}${ecole?.classe ? ` · ${esc(ecole.classe)}` : ''} · élève ${s.seat}</h2>${svg}<p class="pw">${esc(s.emoji_pw)}</p><p class="nm">Prénom : ${s.name ? `<b>${esc(s.name)}</b>` : '______________'}</p></div>`;
  }));
  const html = `<!doctype html><meta charset="utf-8"><title>Cartes ${esc(c.nom)}</title>
<style>body{font-family:system-ui,sans-serif;margin:12px}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.c{border:1.5px dashed #999;border-radius:10px;padding:10px;text-align:center;break-inside:avoid}.c svg{width:120px;height:120px}
h2{margin:0 0 4px;font-size:18px}.ec{margin:0;font-size:12px;color:#555}.pw{font-size:22px;margin:4px 0}.nm{margin:4px 0 0;font-size:14px}.np{margin-bottom:12px}@media print{.np{display:none}}</style>
<p class="np"><button onclick="print()">Imprimer</button> ${st.length} carte(s), à découper.${ecole ? ` Adresse de l'école : ${esc(url.origin)}/?ecole=${esc(ecole.slug)}.` : ''} Le QR code connecte l'élève à ${esc(url.host)} ; le mot de passe en emojis sert aussi pour la chasse au trésor, si le groupe y est activé.</p>
<div class="g">${cartes.join('')}</div>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}
