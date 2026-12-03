// Espace enseignant (administrateur unique)
import { $, $$, esc, api, toast, dateFr } from './outils.js';
import { lireBanque, lireParcours, lireTables } from './banque.js';
import { ETAPES, NIVEAUX, COUL_NIV, ficheHTML } from './parcours.js';
import { tirerQuestion } from './moteur.js';
import naturels from './notions/entiers-naturels.js';
import scientifique from './notions/ecriture-scientifique.js';
import tables from './notions/tables-multiplication.js';
import { TABLES } from './notions/table.js';

const CATALOGUE = { ...Object.fromEntries(TABLES.map((x) => [x.id, x])), [tables.id]: tables, [scientifique.id]: scientifique, [naturels.id]: naturels };
const NIVEAUX_SCOL = ['6e', '5e', '4e', '3e', '2nde', '1re', 'Tle'];
let CLASSES = [], VUE = 'classes', IMPORT = null;
const pc = (x) => (x == null ? '—' : Math.round(x * 100) + ' %');
const pill = (x) => (x == null ? '<span class="pill">—</span>' : `<span class="pill ${x >= 0.85 ? 'ok' : x >= 0.5 ? 'mid' : 'ko'}">${pc(x)}</span>`);

// Session expirée : on réaffiche le formulaire de connexion (la vue demandée est rouverte ensuite)
function reconnexion() {
  $('#app').hidden = true; $('#who').hidden = true; $('#login').hidden = false;
  $('#lgErr').textContent = 'Ta session a expiré : reconnecte-toi.'; $('#lgEmail').focus();
}
let MOI = null;
async function demarrer() {
  // Lien d'activation (ou de nouveau mot de passe) envoyé par le superadmin
  const act = location.hash.match(/^#activation=([\w-]+)/);
  if (act) return ecranActivation(act[1]);
  try { MOI = await api('/api/prof/moi'); } catch (e) { $('#loading').hidden = true; if (e.status === 401) { $('#login').hidden = false; $('#lgEmail').focus(); } else $('#loading').textContent = e.message; return; }
  $('#loading').hidden = true; $('#login').hidden = true;
  if (MOI.installation) { $('#installation').hidden = false; $('#inPrenom').focus(); return; }
  $('#app').hidden = false; $('#who').hidden = false;
  $('#whoNom').innerHTML = `<b>${esc(MOI.prenom)} ${esc(MOI.nom)}</b>${MOI.admin ? ' <span class="pill">superadmin</span>' : ''}`;
  await chargerClasses();
  aller(location.hash.slice(1) || 'classes');
  majPresence();
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#lgErr').textContent = '';
  try {
    const totp = $('#lgTotpF').hidden ? undefined : $('#lgTotp').value;
    const r = await api('/api/prof/login', { method: 'POST', body: { email: $('#lgEmail').value, motDePasse: $('#lgPass').value, totp } });
    // Compte avec double authentification (comptes de la chasse au trésor) : on demande le code
    if (r.besoinTotp) { $('#lgTotpF').hidden = false; $('#lgTotp').focus(); return; }
    await demarrer();
  } catch (err) { $('#lgErr').textContent = err.message; }
});
$('#instForm').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#inErr').textContent = '';
  try { await api('/api/prof/installation', { method: 'POST', body: { prenom: $('#inPrenom').value, nom: $('#inNom').value, email: $('#inEmail').value, motDePasse: $('#inPass').value } }); $('#installation').hidden = true; await demarrer(); } catch (err) { $('#inErr').textContent = err.message; }
});
async function ecranActivation(jeton) {
  $('#loading').hidden = true; $('#activation').hidden = false;
  try { const r = await api('/api/prof/activation?jeton=' + encodeURIComponent(jeton)); $('#actTitre').textContent = `Bonjour ${r.prenom}`; $('#actTexte').textContent = `Choisis le mot de passe de ton compte ${r.email} (8 caractères au moins).`; $('#actPass').focus(); }
  catch (err) { $('#actErr').textContent = err.message; $('#actForm .btn').disabled = true; }
  $('#actForm').onsubmit = async (e) => {
    e.preventDefault(); $('#actErr').textContent = '';
    if ($('#actPass').value !== $('#actPass2').value) { $('#actErr').textContent = 'Les deux mots de passe ne sont pas identiques.'; return; }
    try { await api('/api/prof/activation', { method: 'POST', body: { jeton, motDePasse: $('#actPass').value } }); history.replaceState(null, '', location.pathname); $('#activation').hidden = true; await demarrer(); }
    catch (err) { $('#actErr').textContent = err.message; }
  };
}
$('#logout').addEventListener('click', async () => { await api('/api/logout', { method: 'POST', body: { role: 'prof' } }).catch(() => {}); location.reload(); });

async function chargerClasses() { CLASSES = await api('/api/prof/classes'); renderNav(); }
function renderNav() {
  $('#nav').innerHTML = `<button data-vue="classes">Vue d'ensemble</button>
    ${(() => {
      const btn = (c, prof) => `<button data-vue="classe-${c.id}"><span>${esc(c.nom)}${c.gclasse ? ` · ${esc(c.gclasse)}` : ''}${prof ? `<small class="nav-prof">${esc(c.enseignant || 'sans enseignant')}</small>` : ''}</span><span class="enligne" data-cl="${c.id}" title="Élèves en ligne"></span><span class="pill">${esc(c.niveau)}</span></button>`;
      if (MOI?.partage) {
        const ecoles = [...new Map(CLASSES.filter((c) => c.partage).map((c) => [c.ecole_id, c.ecole])).entries()];
        return ecoles.map(([id, nom]) => `<div class="sep">${esc(nom || 'École')}</div>` + CLASSES.filter((c) => c.ecole_id === id && c.automaths).map((c) => btn(c)).join('')).join('')
          + (CLASSES.some((c) => !c.partage) ? '<div class="sep">Anciennes classes</div>' + CLASSES.filter((c) => !c.partage).map((c) => btn(c)).join('') : '');
      }
      const miennes = CLASSES.filter((c) => c.enseignant_id === MOI?.id), autres = CLASSES.filter((c) => c.enseignant_id !== MOI?.id);
      return (miennes.length ? '<div class="sep">Mes classes</div>' + miennes.map((c) => btn(c)).join('') : '')
        + (autres.length ? '<div class="sep">Classes des autres enseignants</div>' + autres.map((c) => btn(c, true)).join('') : '');
    })()}
    <div class="sep">Contenu</div><button data-vue="banque">Banque d'exercices</button><button data-vue="signalements">Signalements</button>
    ${MOI?.admin ? `<div class="sep">Administration</div><button data-vue="enseignants">${MOI.partage ? 'Comptes' : 'Enseignants'}</button>` : ''}
    ${MOI?.partage ? `${MOI.admin ? '' : '<div class="sep">Administration</div>'}<button data-vue="moncompte">Mon compte</button>` : ''}`;
  $$('#nav button').forEach((b) => b.setAttribute('aria-current', b.dataset.vue === VUE));
  afficherPresence();
}
$('#nav').addEventListener('click', (e) => { const b = e.target.closest('[data-vue]'); if (b) aller(b.dataset.vue); });
function aller(vue) {
  VUE = vue; $('#main').onclick = null; history.replaceState(null, '', '#' + vue); renderNav();
  const m = vue.match(/^classe-(\d+)$/);
  if (m) return vueClasse(+m[1]);
  if (vue === 'banque') return vueBanque();
  if (vue === 'signalements') return vueSignalements();
  if (vue === 'enseignants' && MOI?.admin) return vueEnseignants();
  if (vue === 'moncompte' && MOI?.partage) return vueMonCompte();
  vueClasses();
}
// Confirmation en deux clics (les boîtes de dialogue sont évitées)
function confirmer(btn, texte) { if (btn.dataset.armed) return true; btn.dataset.armed = 1; const t = btn.textContent; btn.textContent = texte; setTimeout(() => { delete btn.dataset.armed; btn.textContent = t; }, 3000); return false; }

// Nom de l'élève pour l'enseignant : « Léa M. » et le pseudo en petit
const nomEleve = (e) => (e.nom ? `${esc(e.nom)} <small class="pseudo">${esc(e.pseudo)}</small>` : `${esc(e.pseudo)} <span class="pill mid">nom à compléter</span>`);
const nomCourt = (e) => e.nom || e.pseudo;

/* ---------- Présence des élèves (mise à jour toutes les 30 secondes) ---------- */
let PRES = {}, PRES_CLASSE = [];
const dateUTC = (s) => (s ? new Date(String(s).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z')) : null);
function quand(s) {
  const d = dateUTC(s); if (!d || isNaN(d)) return '<span class="mini">jamais connecté</span>';
  const min = Math.round((Date.now() - d.getTime()) / 60000);
  return `<span class="mini">${min < 60 ? `il y a ${Math.max(1, min)} min` : min < 24 * 60 ? `il y a ${Math.round(min / 60)} h` : dateFr(s)}</span>`;
}
function activiteTxt(a) {
  const [n, e, cache] = String(a || '').split('|');
  if (cache) return `${activiteTxt(`${n}|${e}`)} · onglet en arrière-plan`;
  if (n === 'moi') return 'Mon espace';
  if (n === 'melange') return 'Tables mélangées';
  const et = { parcours: 'Parcours', maitrise: 'Ma maîtrise' }[e] || ETAPES.find((x) => x.id === e)?.nom || '';
  return [CATALOGUE[n]?.titreCourt || n, et].filter(Boolean).join(' · ');
}
function afficherPresence() {
  $$('[data-cl]').forEach((x) => { const n = PRES[x.dataset.cl] || 0; x.textContent = n ? (x.classList.contains('long') ? `● ${n} en ligne` : `● ${n}`) : ''; });
  for (const p of PRES_CLASSE) {
    const td = $(`[data-pres="${p.id}"]`); if (!td) continue;
    td.innerHTML = p.en_ligne ? `<span class="en-ligne">● En ligne</span><br><span class="mini">${esc(activiteTxt(p.activite))}</span>` : quand(p.derniere_activite);
  }
}
async function majPresence() {
  try {
    PRES = await api('/api/prof/presence');
    const m = String(VUE).match(/^classe-(\d+)$/);
    PRES_CLASSE = m ? await api('/api/prof/presence?classe=' + m[1]) : [];
    afficherPresence();
  } catch { /* hors ligne : on réessaiera */ }
}
setInterval(() => { if (!document.hidden && CLASSES.length) majPresence(); }, 30000);

/* ---------- Classes ---------- */
function vueClasses() {
  if (MOI.partage) return vueGroupes();
  $('#main').innerHTML = `
    <div class="head"><div class="eyebrow">Administration</div><h1>Mes classes</h1><p>Crée une classe, puis donne son code aux élèves. Ils se connectent sur la page d'accueil avec ce code, un pseudo et un code secret à 4 chiffres.</p></div>
    <form class="card inline-form" id="newClasse">
      <div class="field"><label for="ncNom">Nom de la classe</label><input id="ncNom" required maxlength="60" placeholder="ex. 4e B"></div>
      <div class="field" style="flex:0 1 140px"><label for="ncNiv">Niveau</label><select id="ncNiv">${NIVEAUX_SCOL.map((n) => `<option ${n === '4e' ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <button class="btn" type="submit">Créer la classe</button>
    </form>
    <div class="kpis">${CLASSES.map((c) => `<button class="kpi" data-vue="classe-${c.id}" style="text-align:left;cursor:pointer;display:grid;gap:4px">
      <span class="k">${esc(c.niveau)}</span><span class="v" style="font-size:1.2rem">${esc(c.nom)}</span><span class="code" style="font-size:1.1rem">${esc(c.code)}</span>
      <span style="color:var(--ink-soft);font-size:.85rem">${c.nb_eleves} élève${c.nb_eleves > 1 ? 's' : ''} · ${c.nb_series} série${c.nb_series > 1 ? 's' : ''}${c.enseignant_id !== MOI?.id ? ` · ${esc(c.enseignant || 'sans enseignant')}` : ''}</span><span class="enligne long" data-cl="${c.id}"></span></button>`).join('') || '<div class="card empty">Aucune classe pour l\'instant.</div>'}</div>`;
  afficherPresence();
  $('#main .kpis').addEventListener('click', (e) => { const b = e.target.closest('[data-vue]'); if (b) aller(b.dataset.vue); });
  $('#newClasse').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const c = await api('/api/prof/classes', { method: 'POST', body: { nom: $('#ncNom').value, niveau: $('#ncNiv').value } }); await chargerClasses(); toast(`Classe créée. Code : ${c.code}`); aller('classe-' + c.id); } catch (err) { toast(err.message); }
  });
}

// Mode partagé : les classes sont les groupes de la chasse au trésor, les élèves se connectent avec leur carte
// Base commune : les classes sont les groupes, rangés par école ; les élèves se connectent avec leur carte
let ECOLES = [];
async function vueGroupes() {
  try { ECOLES = await api('/api/prof/ecoles'); } catch (e) { toast(e.message); }
  const parEcole = ECOLES.map((ec) => ({ ec, groupes: CLASSES.filter((c) => c.ecole_id === ec.id) }));
  const anciennes = CLASSES.filter((c) => !c.partage);
  const carte = (c) => `<button class="kpi" data-vue="classe-${c.id}" style="text-align:left;cursor:pointer;display:grid;gap:4px;${c.partage && !c.automaths ? 'opacity:.55' : ''}">
      <span class="k">${esc(c.niveau)}${c.partage ? (c.automaths ? '' : ' · masqué dans automaths') : ' · ancienne classe'}</span><span class="v" style="font-size:1.2rem">${esc(c.nom)}${c.gclasse ? ` <small style="font-size:.8rem;opacity:.7">${esc(c.gclasse)}</small>` : ''}</span>${c.partage ? '' : `<span class="code" style="font-size:1.1rem">${esc(c.code)}</span>`}
      <span style="color:var(--ink-soft);font-size:.85rem">${c.nb_eleves} élève${c.nb_eleves > 1 ? 's' : ''} · ${c.nb_series} série${c.nb_series > 1 ? 's' : ''}</span><span class="enligne long" data-cl="${c.id}"></span></button>`;
  $('#main').innerHTML = `
    <div class="head"><div class="eyebrow">Administration</div><h1>Écoles et groupes</h1><p>Les écoles, les groupes et les élèves sont communs avec la chasse au trésor. Chaque élève se connecte avec sa carte : le QR code, ou son école, son groupe, son numéro et ses 3 emojis.</p></div>
    ${ECOLES.length ? `<form class="card inline-form" id="newGroupe">
      <div class="field"><label for="ngNom">Nouveau groupe</label><input id="ngNom" required maxlength="40" placeholder="ex. 4e B"></div>
      ${ECOLES.length > 1 ? `<div class="field"><label for="ngEc">École</label><select id="ngEc">${ECOLES.map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select></div>` : `<input type="hidden" id="ngEc" value="${ECOLES[0].id}">`}
      <div class="field" style="flex:0 1 140px"><label for="ngNb">Nombre d'élèves</label><input id="ngNb" type="number" min="0" max="40" value="24" required></div>
      <button class="btn" type="submit">Créer le groupe</button>
    </form>` : '<div class="card empty">Aucune école ne t\'est encore attribuée. Demande au superadmin.</div>'}
    ${parEcole.map(({ ec, groupes }) => `<div class="ecole-bloc"><h2 style="margin:22px 0 4px">${esc(ec.name)}</h2>
      <p class="mini" style="margin:0 0 10px">Adresse pour les élèves : <code>${esc(location.origin)}/?ecole=${esc(ec.slug)}</code>${MOI.admin ? ` · <button class="linkbtn" data-renommer="${ec.id}">Renommer l'école</button>` : ''}</p>
      <div class="kpis">${groupes.map(carte).join('') || '<div class="card empty">Aucun groupe dans cette école.</div>'}</div></div>`).join('')}
    ${anciennes.length ? `<h2 style="margin:22px 0 10px">Anciennes classes (code de classe)</h2><div class="kpis">${anciennes.map(carte).join('')}</div>` : ''}
    ${MOI.admin ? `<form class="card" id="newEcole" style="display:grid;gap:10px;margin-top:22px"><h3>Nouvelle école</h3>
      <div class="inline-form"><div class="field"><label for="neNom">Nom de l'école</label><input id="neNom" required maxlength="80" placeholder="ex. Collège Jean Jaurès"></div>
      <label class="vrow" style="flex:1 1 260px"><input type="checkbox" id="neHab" checked><span><b>Créer les 8 groupes habituels</b><small>Orion, Lyra, Véga, Sirius, Altaïr, Pégase, Cassiopée, Andromède</small></span></label>
      <div class="field" style="flex:0 1 140px"><label for="neNb">Élèves par groupe</label><input id="neNb" type="number" min="1" max="40" value="6"></div>
      <button class="btn" type="submit">Créer l'école</button></div>
      <p class="mini" style="margin:0">Pense ensuite à rattacher les comptes des enseignants à cette école (menu Comptes).</p></form>` : ''}`;
  afficherPresence();
  $('#main').onclick = async (e) => {
    const b = e.target.closest('[data-vue]'); if (b) return aller(b.dataset.vue);
    const rn = e.target.closest('[data-renommer]');
    if (rn) {
      const ec = ECOLES.find((x) => x.id === +rn.dataset.renommer);
      rn.outerHTML = `<form class="inline-form" id="rnEcole" style="display:inline-flex;gap:6px"><input name="n" value="${esc(ec.name)}" maxlength="80" aria-label="Nom de l'école" required><button class="btn sm">OK</button></form>`;
      $('#rnEcole').onsubmit = async (ev) => { ev.preventDefault(); try { await api('/api/prof/ecoles/' + ec.id, { method: 'PATCH', body: { nom: ev.target.n.value } }); await chargerClasses(); vueGroupes(); toast('École renommée.'); } catch (err) { toast(err.message); } };
    }
  };
  $('#newGroupe')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const c = await api('/api/prof/groupes', { method: 'POST', body: { nom: $('#ngNom').value, nb: +$('#ngNb').value, ecoleId: +$('#ngEc').value } }); await chargerClasses(); toast('Groupe créé. Imprime les cartes des élèves.'); aller('classe-' + c.id); } catch (err) { toast(err.message); }
  });
  $('#newEcole')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('/api/prof/ecoles', { method: 'POST', body: { nom: $('#neNom').value, groupesHabituels: $('#neHab').checked, nb: +$('#neNb').value } }); await chargerClasses(); toast('École créée.'); vueGroupes(); } catch (err) { toast(err.message); }
  });
}

let BANQUE = null;
async function banque() { if (!BANQUE) BANQUE = await api('/api/prof/banque'); return BANQUE; }
const sq = (n) => `<span class="sq" style="background:${COUL_NIV[n]}" title="${NIVEAUX[n]}" aria-label="${NIVEAUX[n]}"></span>`;

async function vueClasse(id) {
  $('#main').innerHTML = '<div class="loading">Chargement…</div>';
  let d, bq; try { [d, bq] = await Promise.all([api('/api/prof/classes/' + id), banque()]); } catch (e) { if (e.status === 401) return reconnexion(); $('#main').innerHTML = `<div class="card">${esc(e.message)}</div>`; return; }
  const c = d.classe, r = c.reglages, o = d.objectif;
  // Une carte désactivée (place en trop après l'import d'une liste) n'est pas un élève du groupe : ni comptée, ni dans les grilles
  const actifs = d.eleves.filter((e) => !e.carte || e.carte.active);
  const notions = [...new Set([...r.notions, ...((r.melange?.tables || []).map((t) => `table-${t}`))])].filter((n) => CATALOGUE[n]);
  const vars = (n) => { const v = bq.filter((x) => x.notion === n).flatMap((x) => x.variantes); return v.length ? v : (CATALOGUE[n].competences || []); };
  const etapesFaites = (eid, n) => { const p = (d.etapes[eid] || {})[n] || {}; return { faites: ETAPES.filter((e) => p[e.id]?.fait).length, etoiles: ETAPES.reduce((a, e) => a + (p[e.id]?.etoiles || 0), 0) }; };
  const grilles = notions.map((n) => {
    const vs = vars(n); if (!vs.length || !actifs.length) return '';
    const moy = vs.map((v) => ({ v, m: actifs.reduce((a, e) => a + (((d.grille[e.id] || {})[n] || {})[v.id] || 0), 0) / actifs.length }));
    const faibles = moy.filter((x) => x.m > 0).sort((a, b) => a.m - b.m).slice(0, 2).map((x) => x.v.variable);
    return `<div class="card"><div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;align-items:baseline"><h3>Maîtrise · ${esc(CATALOGUE[n].titreCourt)}</h3>
        <div class="legend">${[1, 2, 3, 4].map((k) => `<span><i style="background:${COUL_NIV[k]}"></i>${NIVEAUX[k]}</span>`).join('')}</div></div>
      ${faibles.length ? `<p class="mini" style="margin:0 0 10px">À retravailler en classe : <b>${faibles.map(esc).join(' · ')}</b></p>` : ''}
      <div class="tbl-wrap grille"><table><tr><th>Élève</th>${vs.map((v) => `<th style="font-size:.7rem;text-transform:none;letter-spacing:0;min-width:70px">${esc(v.variable)}</th>`).join('')}<th>Étapes</th><th></th></tr>
      ${actifs.map((e) => { const ef = etapesFaites(e.id, n); return `<tr><th scope="row" style="text-transform:none;letter-spacing:0;font-size:.9rem;color:var(--ink);font-weight:600">${esc(nomCourt(e))}</th>${vs.map((v) => `<td class="cell">${sq(((d.grille[e.id] || {})[n] || {})[v.id] || 0)}</td>`).join('')}
        <td style="white-space:nowrap">${ef.faites}/7 · <span class="stars" style="font-size:.9rem">★</span>${ef.etoiles}</td><td><button class="btn sm ghost" data-fiche="${e.id}" data-n="${n}">Fiche</button></td></tr>`; }).join('')}</table></div></div>`;
  }).join('');
  $('#main').innerHTML = `
    <div class="head"><div class="eyebrow">${c.partage ? 'Groupe' : 'Classe'} · ${esc(c.niveau)}${!MOI?.partage && c.enseignant_id !== MOI?.id ? ` · ${esc(CLASSES.find((x) => x.id === c.id)?.enseignant || 'sans enseignant')}` : ''}</div><h1>${esc(c.nom)}${c.gclasse ? ` · ${esc(c.gclasse)}` : ''}</h1>${c.partage ? `<p>${esc(c.ecole || '')} · Les élèves se connectent avec leur carte (QR code, ou école + groupe + numéro + 3 emojis).</p>
      <div class="row" style="gap:8px;flex-wrap:wrap"><a class="btn sm" href="/api/prof/classes/${c.id}/cartes" target="_blank" rel="noopener">Imprimer les cartes</a>
      <form id="ajoutEleves" class="inline-form" style="gap:6px"><label class="mini" for="aeNb">Ajouter</label><input id="aeNb" type="number" min="1" max="40" value="1" class="small-input" style="width:5em"><button class="btn sm ghost">élève(s)</button></form></div>` : `<p>Code à donner aux élèves : <span class="code">${esc(c.code)}</span></p>`}</div>
    ${c.partage ? `<div class="card" id="groupeCard" style="display:grid;gap:12px"><h3>Groupe</h3>
      <form class="inline-form" id="grNom" style="gap:6px"><label class="mini" for="grN">Nom</label><input id="grN" value="${esc(c.nom)}" maxlength="40" required><label class="mini" for="grC">Classe</label><input id="grC" value="${esc(c.gclasse || '')}" maxlength="20" placeholder="ex. 5e1" class="small-input" style="width:7em"><button class="btn sm ghost">Enregistrer</button></form>
      <div class="vis"><label class="vrow"><input type="checkbox" data-app="automaths" ${c.automaths ? 'checked' : ''}><span><b>Visible dans automaths</b><small>Décoché : les élèves de ce groupe ne peuvent plus se connecter ici.</small></span></label>
        <label class="vrow"><input type="checkbox" data-app="tresor" ${c.tresor ? 'checked' : ''}><span><b>Visible dans la chasse au trésor</b><small>Même réglage que « Désactiver / Réactiver le groupe » dans la chasse au trésor.</small></span></label></div>
      <details><summary><b>Importer la liste des élèves</b></summary>
        <form id="importListe" style="display:grid;gap:8px;margin-top:8px"><p class="mini" style="margin:0">Un prénom par ligne, dans l'ordre des cartes (élève 1, 2, 3…). Les cartes manquantes sont créées ; les places en trop sont désactivées. Les cartes déjà imprimées restent valables.</p>
        <textarea id="ilNoms" rows="8" placeholder="Léa&#10;Tom&#10;Inès"></textarea><div><button class="btn sm">Importer</button></div></form></details></div>` : ''}
    <div class="kpis"><div class="kpi"><div class="k">Élèves</div><div class="v">${actifs.length}</div><span class="enligne long" data-cl="${c.id}"></span></div>
      <div class="kpi"><div class="k">Compétences ancrées</div><div class="v">${o.atteint}</div></div>
      <div class="kpi"><div class="k">Objectif de classe</div><div class="bar" style="margin:10px 0 6px"><i style="width:${Math.min(100, (o.atteint / o.cible) * 100)}%"></i></div>
        <form id="objForm" class="inline-form" style="gap:6px"><label class="mini" for="objIn">Cible</label><input id="objIn" type="number" min="1" max="10000" value="${o.cible}" class="small-input" style="width:6em"><button class="btn sm ghost">Enregistrer</button></form></div></div>
    ${grilles || '<div class="card mini">La grille de maîtrise apparaîtra quand les élèves auront répondu à des questions.</div>'}
    <div class="card"><h3>Élèves</h3>${d.eleves.length ? `<div class="tbl-wrap"><table><tr><th>Élève</th><th>En ce moment</th><th>Parties jouées</th><th></th></tr>
      ${d.eleves.map((e) => `<tr><td><b>${nomEleve(e)}</b>${e.carte ? ` <span class="mini">n°${e.carte.place} · ${esc(e.carte.emojis)}</span>${e.carte.active ? '' : ' <span class="pill ko">carte désactivée</span>'}` : e.a_pin ? '' : ' <span class="pill mid">code à choisir</span>'}</td><td class="pres" data-pres="${e.id}" style="font-size:.85rem">${quand(e.derniere_activite)}</td><td>${d.parties[e.id] || 0}</td>
      <td><div class="actions"><button class="btn sm ghost" data-nom="${e.id}">${e.nom ? 'Modifier le nom' : 'Ajouter le nom'}</button>${e.carte ? '' : `<button class="btn sm ghost" data-pin="${e.id}">Réinitialiser le code</button><button class="btn sm danger" data-del="${e.id}">Supprimer</button>`}</div></td></tr>`).join('')}</table></div>`
      : `<p style="color:var(--ink-soft);margin:0">Aucun élève connecté pour l'instant. Donne-leur le code <b>${esc(c.code)}</b> et l'adresse de la page d'accueil.</p>`}</div>
    <div class="card"><h3>Étapes visibles pour les élèves</h3><p class="mini" style="margin:0">Une étape masquée est sautée : elle ne bloque pas la suivante. S'entraîner reste toujours visible.</p>
      <div class="vis" id="vis">${ETAPES.filter((e) => e.id !== 'entrainer').map((e) => `<label class="vrow"><input type="checkbox" data-k="${e.id}" ${r.etapes[e.id] !== false ? 'checked' : ''}><span><b>${e.nom}</b><small>${esc(e.desc)}</small></span></label>${e.id === 'comprendre' ? `<label class="vrow sub" style="${r.etapes.comprendre !== false ? 'opacity:.5' : ''}"><input type="checkbox" data-k="auto" ${r.auto ? 'checked' : ''} ${r.etapes.comprendre !== false ? 'disabled' : ''}><span><b>Dévoiler « Comprendre » après 2 erreurs</b><small>Si l'étape est masquée, elle s'ouvre pour l'élève dès qu'il se trompe deux fois dans une série.</small></span></label>` : ''}`).join('')}</div>
      <h3 style="margin-top:18px">Notions ouvertes</h3><p class="mini" style="margin:0">Dans l'ordre : chaque notion s'ouvre quand l'élève a fini le parcours de la précédente.</p>
      <div class="vis" id="notions">${Object.values(CATALOGUE).map((n) => `<label class="vrow"><input type="checkbox" data-n="${n.id}" ${r.notions.includes(n.id) ? 'checked' : ''}><span><b>${n.titreCourt}</b><small>${n.niveau} · ${n.sousTheme}</small></span></label>`).join('')}</div></div>
    <div class="card" id="melangeCard"><h3>Tables mélangées</h3>
      <p class="mini" style="margin:0 0 10px">Un entraînement en plus des parcours : des calculs tirés au hasard dans les tables cochées. Il apparaît en haut de la carte des élèves. Chaque calcul compte pour la maîtrise de sa table. Aucune table cochée : l'entraînement est masqué.</p>
      <div class="tables-choix"><label class="tc tous"><input type="checkbox" data-mt="toutes" ${(r.melange?.tables || []).length === 8 ? 'checked' : ''}><span>Toutes</span></label>
        ${[2, 3, 4, 5, 6, 7, 8, 9].map((t) => `<label class="tc"><input type="checkbox" data-mt="${t}" ${(r.melange?.tables || []).includes(t) ? 'checked' : ''}><span>× ${t}</span></label>`).join('')}</div>
      <div class="row" style="margin-top:12px;gap:8px;align-items:center"><label for="mtNb" class="mini">Calculs par série</label><select id="mtNb">${[10, 12, 20, 30].map((n) => `<option ${(r.melange?.nb || 12) === n ? 'selected' : ''}>${n}</option>`).join('')}</select>
        <span class="mini" id="mtEtat"></span></div></div>
    ${c.partage ? '' : '<div><button class="btn danger" id="delClasse">Supprimer la classe et ses résultats</button></div>'}`;
  $('#grNom')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api(`/api/prof/classes/${id}/groupe`, { method: 'PATCH', body: { nom: $('#grN').value, classe: $('#grC').value } }); toast('Groupe enregistré.'); await chargerClasses(); vueClasse(id); } catch (err) { toast(err.message); }
  });
  $('#groupeCard')?.addEventListener('change', async (e) => {
    const app = e.target.dataset.app; if (!app) return;
    try { await api(`/api/prof/classes/${id}/groupe`, { method: 'PATCH', body: { [app]: e.target.checked } }); toast('Réglage enregistré.'); await chargerClasses(); } catch (err) { toast(err.message); }
  });
  $('#importListe')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const noms = $('#ilNoms').value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    try { const r = await api(`/api/prof/classes/${id}/import`, { method: 'POST', body: { noms } }); toast(`${r.total} élève(s) importé(s). Imprime les nouvelles cartes s'il y en a.`); await chargerClasses(); vueClasse(id); } catch (err) { toast(err.message); }
  });
  $('#ajoutEleves')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api(`/api/prof/classes/${id}/eleves`, { method: 'POST', body: { nb: +$('#aeNb').value } }); toast('Élève(s) ajouté(s). Imprime leurs cartes.'); await chargerClasses(); vueClasse(id); } catch (err) { toast(err.message); }
  });

  majPresence();
  const sauver = async (reglages) => { try { await api('/api/prof/classes/' + id, { method: 'PATCH', body: { reglages } }); toast('Réglage enregistré.'); } catch (e) { toast(e.message); } };
  $('#vis').addEventListener('change', async (e) => {
    const k = e.target.dataset.k; if (!k) return;
    if (k === 'auto') r.auto = e.target.checked; else r.etapes[k] = e.target.checked;
    const auto = $('#vis [data-k="auto"]'); auto.disabled = r.etapes.comprendre !== false; auto.closest('.vrow').style.opacity = auto.disabled ? 0.5 : 1;
    await sauver({ etapes: r.etapes, auto: r.auto });
  });
  $('#notions').addEventListener('change', async () => {
    const n = $$('#notions input:checked').map((i) => i.dataset.n);
    if (!n.length) { toast('Garde au moins une notion ouverte.'); aller(VUE); return; }
    r.notions = n; await sauver({ notions: n });
  });
  // Tables mélangées
  const majMel = async (e) => {
    const t = e?.target?.dataset?.mt;
    if (t === 'toutes') $$('#melangeCard [data-mt]').forEach((c) => (c.checked = e.target.checked));
    const tables = $$('#melangeCard [data-mt]:checked').map((c) => c.dataset.mt).filter((x) => x !== 'toutes').map(Number);
    $('#melangeCard [data-mt="toutes"]').checked = tables.length === 8;
    r.melange = { tables, nb: +$('#mtNb').value };
    $('#mtEtat').textContent = tables.length ? `Visible par les élèves : ${tables.length === 8 ? 'toutes les tables' : 'tables ' + tables.join(', ')}.` : 'Masqué pour les élèves.';
    if (e) await sauver({ melange: r.melange });
  };
  $('#melangeCard').addEventListener('change', majMel); majMel();
  $('#objForm').addEventListener('submit', async (e) => { e.preventDefault(); const v = parseInt($('#objIn').value, 10); if (v > 0) { await sauver({ objectif: v }); vueClasse(id); } });
  $('#main').onclick = async (e) => {
    const pin = e.target.closest('[data-pin]'), del = e.target.closest('[data-del]'), fi = e.target.closest('[data-fiche]'), nm = e.target.closest('[data-nom]');
    if (nm) {
      const el = d.eleves.find((x) => x.id === +nm.dataset.nom), td = nm.closest('tr').firstElementChild;
      const [pr = '', ini = ''] = (el.nom || '').replace(/\.$/, '').split(/ (?=\S$)/);
      td.innerHTML = `<form class="nom-form"><input name="p" value="${esc(pr)}" placeholder="Prénom" maxlength="30" aria-label="Prénom" required><input name="i" value="${esc(ini)}" placeholder="I" maxlength="1" aria-label="Initiale du nom" required style="width:3em;text-align:center;text-transform:uppercase"><button class="btn sm">OK</button></form><small class="pseudo">${esc(el.pseudo)}</small>`;
      td.querySelector('input').focus();
      td.querySelector('form').onsubmit = async (ev) => {
        ev.preventDefault();
        try { await api('/api/prof/eleves/' + el.id, { method: 'PATCH', body: { prenom: ev.target.p.value, initiale: ev.target.i.value } }); toast('Nom enregistré.'); vueClasse(id); } catch (err) { toast(err.message); }
      };
      return;
    }
    if (fi) return vueFiche(id, +fi.dataset.fiche, fi.dataset.n, nomCourt(d.eleves.find((x) => x.id === +fi.dataset.fiche) || {}));
    if (pin && confirmer(pin, 'Confirmer ?')) { await api(`/api/prof/eleves/${pin.dataset.pin}/pin`, { method: 'DELETE' }); toast("Code réinitialisé : l'élève en choisira un nouveau à sa prochaine connexion."); vueClasse(id); }
    if (del && confirmer(del, 'Confirmer ?')) { await api(`/api/prof/eleves/${del.dataset.del}`, { method: 'DELETE' }); toast('Élève supprimé.'); vueClasse(id); }
    if (e.target.id === 'delClasse' && confirmer(e.target, 'Cliquer encore pour confirmer')) { await api('/api/prof/classes/' + id, { method: 'DELETE' }); await chargerClasses(); toast('Classe supprimée.'); aller('classes'); }
  };
}

async function vueFiche(classeId, eleveId, notion, pseudo) {
  $('#main').onclick = null;
  $('#main').innerHTML = '<div class="loading">Chargement…</div>';
  try {
    const f = await api(`/api/prof/eleves/${eleveId}/fiche?notion=${encodeURIComponent(notion)}`);
    $('#main').innerHTML = `<div class="etape-head"><button class="linkbtn" id="retour">← ${esc(CLASSES.find((c) => c.id === classeId)?.nom || 'Classe')}</button><div class="eyebrow">${esc(CATALOGUE[notion]?.titreCourt || notion)}</div><h1>Fiche mémo de ${esc(pseudo || '')}</h1></div><div class="fiche">${ficheHTML(f, CATALOGUE[notion]?.definition || '', { pourProf: true })}</div>`;
    $('#retour').onclick = () => vueClasse(classeId);
  } catch (e) { $('#main').innerHTML = `<div class="card">${esc(e.message)}</div>`; }
}

/* ---------- Banque d'exercices : contenu en ligne, téléchargement, import, journal ---------- */
const STATUT = { 'inchangée': '<span class="pill">inchangée</span>', 'modifiée': '<span class="pill mid">modifiée</span>', 'nouvelle': '<span class="pill ok">nouvelle</span>' };
const resumeContenu = (r) => [r.exercices ? `${r.exercices} exercice${r.exercices > 1 ? 's' : ''} · ${r.questions} question${r.questions > 1 ? 's' : ''}` : '', r.sequence1 ? `séquence 1 : ${r.sequence1} question${r.sequence1 > 1 ? 's' : ''}` : '', r.seuil ? `seuil Explorer : ${r.seuil}` : ''].filter(Boolean).join(' · ') || 'contenu par défaut';
let CONTENU = null;
async function vueBanque() {
  $('#main').innerHTML = '<div class="loading">Chargement…</div>';
  let journal = [];
  try { [CONTENU, journal] = await Promise.all([api('/api/prof/contenu'), api('/api/prof/imports')]); } catch (e) { $('#main').innerHTML = `<div class="card">${esc(e.message)}</div>`; return; }
  const { exercices, config, dernierImport } = CONTENU;
  const notions = Object.keys(CATALOGUE);
  const ligne = (n) => {
    const ex = exercices.filter((e) => e.notion === n), c = config[n] || {}, d = dernierImport[n], estTable = /^table-\d$/.test(n);
    const nbQ = ex.reduce((a, e) => a + e.variantes.length, 0);
    const contenu = [ex.length ? `${ex.length} exercice${ex.length > 1 ? 's' : ''} oui/non · ${nbQ} question${nbQ > 1 ? 's' : ''}` : '', estTable ? `séquence 1 : ${c.sequence1?.length ? `${c.sequence1.length} questions importées` : '13 questions par défaut'}` : '', c.seuilExplorer ? `seuil Explorer : ${c.seuilExplorer}` : ''].filter(Boolean).join('<br>') || '<span class="mini">aucun exercice oui/non</span>';
    const aContenu = ex.length || c.sequence1?.length || c.seuilExplorer;
    const source = !aContenu ? `<span class="mini">Contenu par défaut de la plateforme${d ? `<br>rétabli le ${dateFr(d.created_at)}` : ''}</span>`
      : d ? `Importé le ${dateFr(d.created_at)}${d.auteur ? ` par ${esc(d.auteur)}` : ''}<br><small>${esc(d.fichier || '')}</small>` : `Importé${c._maj ? ` le ${dateFr(c._maj)}` : ''} <small>(avant le journal)</small>`;
    const voir = ex.length || estTable ? `<button class="btn sm ghost" data-voir="${n}">Voir</button>` : '';
    return `<tr><td><b>${esc(CATALOGUE[n].titreCourt)}</b><br><small>${esc(CATALOGUE[n].niveau)} · <span style="font-family:var(--f-mono)">${n}</span></small></td><td style="font-size:.85rem">${source}</td><td style="font-size:.85rem">${contenu}</td><td>${voir}</td></tr><tr class="detail" data-detail="${n}" hidden><td colspan="4"></td></tr>`;
  };
  $('#main').innerHTML = `
    <div class="head"><div class="eyebrow">Contenu</div><h1>Banque d'exercices</h1><p>Ce que voient les élèves, notion par notion. La banque est commune à tous les enseignants${MOI?.admin ? ' ; toi seul peux l’importer ou revenir en arrière' : ' et gérée par l’administrateur'}.</p></div>
    <div class="card"><h3>Télécharger le contenu (Excel)</h3><p class="mini" style="margin:0 0 10px">Le fichier contient exactement ce que voient les élèves (questions importées, ou questions par défaut pour les tables). ${MOI?.admin ? 'Modifie-le puis réimporte-le : seules les notions qu’il contient seront concernées.' : ''}</p>
      <div class="tables-choix" id="dlNotions"><label class="tc tous"><input type="checkbox" data-dl="tout"><span>Toutes</span></label>${notions.map((n) => `<label class="tc tous"><input type="checkbox" data-dl="${n}"><span>${esc(CATALOGUE[n].titreCourt)}</span></label>`).join('')}</div>
      <div class="actions" style="margin-top:12px"><button class="btn" id="dlBtn" disabled>Télécharger</button><span class="mini" id="dlInfo">Coche une ou plusieurs notions.</span></div></div>
    ${MOI?.admin ? `<div class="card"><h3>Importer un fichier Excel</h3>
      <div class="drop"><input type="file" id="xl" accept=".xlsx,.xlsb,.xls" aria-label="Fichier Excel"><p style="margin:8px 0 0;font-size:.85rem">Feuilles lues : « Banque » (ou la première), « Parcours » et « Tables ». Un aperçu indique, pour chaque notion, ce qui va changer avant l’enregistrement.</p></div>
      <div id="apercu"></div></div>` : ''}
    <div class="card"><h3>Contenu en ligne</h3><div class="tbl-wrap"><table><tr><th>Notion</th><th>D’où vient le contenu</th><th>Contenu</th><th></th></tr>${notions.map(ligne).join('')}</table></div></div>
    <div class="card"><h3>Journal des imports</h3>${journal.length ? `<div class="tbl-wrap"><table><tr><th>Date</th><th>Fichier</th><th>Notions</th><th></th></tr>
      ${journal.map((j) => { const ch = Object.entries(j.resume).filter(([, r]) => r.statut !== 'inchangée');
        return `<tr><td style="font-size:.85rem">${dateFr(j.created_at)}<br><small>${esc(j.auteur || '')}</small></td><td style="font-size:.85rem">${esc(j.fichier || '—')}</td>
        <td style="font-size:.85rem">${Object.entries(j.resume).map(([n, r]) => `${esc(CATALOGUE[n]?.titreCourt || n)} ${STATUT[r.statut] || ''}${r.statut === 'modifiée' ? ` <small>${resumeContenu(r.avant)} → ${resumeContenu(r.apres)}</small>` : ''}`).join('<br>')}</td>
        <td>${MOI?.admin && ch.length ? `<button class="btn sm ghost" data-annuler="${j.id}">Revenir avant cet import</button>` : ''}</td></tr>`; }).join('')}</table></div>` : '<p class="mini">Aucun import depuis la mise en place du journal.</p>'}</div>`;
  // Téléchargement
  const cocher = () => { const sel = $$('#dlNotions [data-dl]:checked').map((c) => c.dataset.dl).filter((x) => x !== 'tout'); $('#dlBtn').disabled = !sel.length; $('#dlInfo').textContent = sel.length ? `${sel.length} notion${sel.length > 1 ? 's' : ''} sélectionnée${sel.length > 1 ? 's' : ''}.` : 'Coche une ou plusieurs notions.'; return sel; };
  $('#dlNotions').onchange = (e) => { if (e.target.dataset.dl === 'tout') $$('#dlNotions [data-dl]').forEach((c) => (c.checked = e.target.checked)); else $('#dlNotions [data-dl="tout"]').checked = $$('#dlNotions [data-dl]:not([data-dl="tout"])').every((c) => c.checked); cocher(); };
  $('#dlBtn').onclick = async () => {
    if (!window.XLSX) { toast('Le module Excel ne s’est pas chargé. Recharge la page.'); return; }
    const { exporterExcel } = await import('./contenu.js');
    exporterExcel(window.XLSX, { notions: cocher(), exercices, config, titres: Object.fromEntries(notions.map((n) => [n, CATALOGUE[n].titreCourt])) });
  };
  $('#xl')?.addEventListener('change', lireFichier);
  $('#main').onclick = async (e) => {
    const v = e.target.closest('[data-voir]'), an = e.target.closest('[data-annuler]');
    if (v) {
      const n = v.dataset.voir, tr = $(`[data-detail="${n}"]`); tr.hidden = !tr.hidden; v.textContent = tr.hidden ? 'Voir' : 'Masquer';
      if (!tr.hidden && !tr.firstElementChild.innerHTML) {
        const { sequence1De } = await import('./contenu.js');
        const s1 = /^table-\d$/.test(n) ? sequence1De(n, config[n]) : null;
        tr.firstElementChild.innerHTML = exercices.filter((x) => x.notion === n).map(tableExercice).join('') + (s1 ? tableSeq1(n, s1.questions, s1.source) : '');
      }
    }
    if (an && confirmer(an, 'Cliquer encore pour confirmer')) {
      try { await api(`/api/prof/imports/${an.dataset.annuler}/annuler`, { method: 'POST', body: {} }); toast('Contenu remis comme avant cet import.'); vueBanque(); } catch (err) { toast(err.message); }
    }
  };
}
function tableExercice(ex) {
  const n = CATALOGUE[ex.notion];
  return `<div class="card"><div class="eyebrow">${esc(n ? n.titreCourt : ex.notion)} · ${esc(ex.niveau)} · exercice n°${ex.numero}${ex.updated_at ? ' · mis à jour ' + dateFr(ex.updated_at) : ''}</div>
    <h3 style="margin-top:4px">« ${esc(ex.enonce)} »</h3>
    <div class="tbl-wrap"><table><tr><th>Ligne</th><th>Variable</th><th>Exemple tiré</th><th>Occ.</th><th>Corrigé</th><th>Pourquoi (bonne réponse en vert)</th></tr>
    ${ex.variantes.map((v) => { let exemple = '—'; try { exemple = tirerQuestion(v).html; } catch (e) { exemple = `<span class="pill ko">${esc(e.message)}</span>`; }
      return `<tr><td>${v.ligne}</td><td>${esc(v.variable)}<br><small style="color:var(--ink-soft);font-family:var(--f-mono)">${esc(v.generateur)}</small></td><td class="m">${exemple}</td><td>${v.occ}</td><td>${v.corrige}</td>
      <td>${v.pourquoi.length ? `<ol>${v.pourquoi.map((t, k) => `<li class="${k === v.juste ? 'right' : ''}">${esc(t)}</li>`).join('')}</ol>` : '<small style="color:var(--ink-soft)">Pas de « Pourquoi ? » : oui/non seulement</small>'}</td></tr>`; }).join('')}
    </table></div></div>`;
}
function tableSeq1(n, qs, source = '') {
  const t = +n.split('-')[1];
  return `<div class="card"><div class="eyebrow">${esc(CATALOGUE[n]?.titreCourt || n)} · Explorer, séquence 1${source ? ` · questions ${source === 'importé' ? 'importées' : 'par défaut'}` : ''}</div>
    <div class="tbl-wrap"><table><tr><th>Ordre</th><th>Calcul</th><th>Pourquoi ? (justes en vert)</th></tr>
    ${qs.map((q, i) => `<tr><td>${i + 1}</td><td class="m">${t} × ${q.k} = ${t * q.k}</td><td><ol>${q.options.map((o) => `<li class="${o.ok ? 'right' : ''}">${esc(o.texte)}${o.expl ? `<br><small style="color:var(--ink-soft)">Si choisi : ${esc(o.expl)}</small>` : ''}</li>`).join('')}</ol></td></tr>`).join('')}
    </table></div></div>`;
}
async function lireFichier(e) {
  const f = e.target.files[0]; if (!f) return;
  const out = $('#apercu');
  if (!window.XLSX) { out.innerHTML = '<p class="err" style="margin-top:12px">Le lecteur de fichiers Excel ne s’est pas chargé. Recharge la page (Ctrl + Maj + R) puis réessaie.</p>'; return; }
  try {
    const wb = window.XLSX.read(await f.arrayBuffer(), { type: 'array' });
    const feuille = (nom) => { const n = wb.SheetNames.find((x) => x.trim().toLowerCase() === nom); return n ? window.XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '' }) : null; };
    // Feuille « Tables » : questions de la séquence 1 des tables de multiplication
    const tb = lireTables(feuille('tables'));
    // Banque : la feuille « Banque », sinon la première feuille (si ce n'est pas « Tables »)
    const nomBanque = wb.SheetNames.find((x) => x.trim().toLowerCase() === 'banque') || (wb.SheetNames[0].trim().toLowerCase() !== 'tables' ? wb.SheetNames[0] : null);
    if (nomBanque) {
      try { IMPORT = lireBanque(window.XLSX.utils.sheet_to_json(wb.Sheets[nomBanque], { header: 1, defval: '' })); }
      catch (err) { if (!Object.keys(tb.config).length) throw err; IMPORT = { exercices: [], avertissements: [] }; }
    } else IMPORT = { exercices: [], avertissements: [] };
    IMPORT.config = lireParcours(feuille('parcours'));
    for (const [n, c] of Object.entries(tb.config)) IMPORT.config[n] = { ...(IMPORT.config[n] || {}), ...c };
    IMPORT.avertissements.push(...tb.avertissements);
    if (!IMPORT.exercices.length && !Object.keys(tb.config).length) throw new Error('Aucune question valide trouvée dans ce fichier.');
    const inconnues = IMPORT.exercices.filter((x) => !CATALOGUE[x.notion]).map((x) => x.notion);
    out.innerHTML = `<div class="verdict ${IMPORT.avertissements.length ? '' : 'yes'}" style="margin-top:14px"><div class="v">${IMPORT.exercices.length ? `${IMPORT.exercices.length} exercice(s) trouvé(s)` : 'Questions des tables trouvées'} dans « ${esc(f.name)} »</div>
      ${Object.entries(IMPORT.config).map(([n, c]) => [c.seuilExplorer ? `${esc(CATALOGUE[n]?.titreCourt || n)} : Explorer s'ouvre vers Comprendre après ${c.seuilExplorer} bonnes réponses` : '', c.sequence1 ? `${esc(CATALOGUE[n]?.titreCourt || n)} : ${c.sequence1.length} question(s) pour la séquence 1 d'Explorer (${c.sequence1.reduce((a, q) => a + q.options.length, 0)} choix de « Pourquoi ? »)` : ''].filter(Boolean).join('<br>')).join('<br>')}${Object.keys(IMPORT.config).length ? '<br>' : ''}
      ${IMPORT.exercices.map((x) => `${esc(CATALOGUE[x.notion]?.titreCourt || x.notion)} n°${x.numero} : ${x.variantes.length} variantes, ${x.variantes.reduce((a, v) => a + v.occ, 0)} questions par série`).join('<br>')}
      ${inconnues.length ? `<p class="err">Notion inconnue de la plateforme : ${esc(inconnues.join(', '))}. Ces exercices seront enregistrés mais pas affichés.</p>` : ''}
      ${IMPORT.avertissements.length ? `<p style="margin:10px 0 4px;font-weight:600">À vérifier :</p><ul style="margin:0;padding-left:20px">${IMPORT.avertissements.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}</div>
      <div class="card apercu-notions" id="apercuNotions"><span class="mini">Comparaison avec le contenu en ligne…</span></div>
      <div class="actions" style="margin-top:12px"><button class="btn" id="saveImport">Enregistrer dans la plateforme</button><button class="btn ghost" id="cancelImport">Annuler</button></div>
      ${IMPORT.exercices.map(tableExercice).join('')}${Object.entries(IMPORT.config).filter(([, c]) => c.sequence1).map(([n, c]) => tableSeq1(n, c.sequence1)).join('')}`;
    // Tables dont les questions sont exactement celles par défaut (ex. fichier téléchargé puis réimporté) : rien à enregistrer
    const { sequence1De } = await import('./contenu.js');
    const st = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((c) => [c, x[c]])) : x));
    const parDefaut = [];
    for (const [n, c] of Object.entries(IMPORT.config)) {
      if (/^table-\d$/.test(n) && c.sequence1 && !CONTENU?.config?.[n]?.sequence1?.length && st(c.sequence1) === st(sequence1De(n, null).questions)) {
        delete c.sequence1; parDefaut.push(n); if (!Object.keys(c).length) delete IMPORT.config[n];
      }
    }
    try {
      const ap = await api('/api/prof/banque/apercu', { method: 'POST', body: { exercices: IMPORT.exercices, config: IMPORT.config } });
      for (const n of parDefaut) ap[n] = ap[n] || { statut: 'inchangée', avant: { sequence1: 13 }, apres: { sequence1: 13 }, defaut: true };
      $('#apercuNotions').innerHTML = `<h3 style="margin:0 0 8px">Ce qui va changer</h3><div class="tbl-wrap"><table><tr><th>Notion</th><th>État</th><th>En ligne aujourd’hui</th><th>Après l’import</th></tr>${Object.entries(ap).map(([n, r]) => `<tr><td>${esc(CATALOGUE[n]?.titreCourt || n)}</td><td>${STATUT[r.statut]}</td><td style="font-size:.85rem">${r.statut === 'nouvelle' ? '—' : resumeContenu(r.avant)}</td><td style="font-size:.85rem">${resumeContenu(r.apres)}</td></tr>`).join('')}</table></div>`;
      if (Object.values(ap).every((r) => r.statut === 'inchangée')) $('#saveImport').textContent = 'Rien ne change : enregistrer quand même dans le journal';
    } catch (err) { $('#apercuNotions').innerHTML = `<p class="err">${esc(err.message)}</p>`; }
    $('#saveImport').addEventListener('click', async () => {
      if (!IMPORT.exercices.length && !Object.keys(IMPORT.config).length) { toast('Rien à enregistrer : ce fichier contient exactement le contenu en ligne.'); IMPORT = null; vueBanque(); return; }
      try { const r = await api('/api/prof/banque', { method: 'PUT', body: { exercices: IMPORT.exercices, config: IMPORT.config, fichier: f.name } }); toast(r.changees ? `${r.changees} notion(s) mise(s) à jour.` : 'Aucune notion modifiée.'); IMPORT = null; BANQUE = null; vueBanque(); } catch (err) { toast(err.message); }
    });
    $('#cancelImport').addEventListener('click', () => { IMPORT = null; vueBanque(); });
  } catch (err) { out.innerHTML = `<p class="err" style="margin-top:12px">${esc(err.message)}</p>`; }
}

/* ---------- Comptes de la base commune (mêmes comptes que la chasse au trésor) ---------- */
async function vueComptes(liste) {
  try { ECOLES = await api('/api/prof/ecoles'); } catch {}
  const cases = (sel, prefix) => ECOLES.map((e) => `<label class="tc tous"><input type="checkbox" data-${prefix}="${e.id}" ${sel.includes(e.id) ? 'checked' : ''}><span>${esc(e.name)}</span></label>`).join('');
  $('#main').innerHTML = `<div class="head"><div class="eyebrow">Administration</div><h1>Comptes</h1><p>Ces comptes servent dans automaths et dans la chasse au trésor. Un admin voit les groupes des écoles cochées ; un superadmin voit tout, gère les comptes, les écoles et la banque d'exercices. Donne à la personne son adresse et le mot de passe provisoire : elle le change dans « Mon compte ».</p></div>
    <form class="card inline-form" id="newCompte">
      <div class="field"><label for="ncpNom">Nom</label><input id="ncpNom" required maxlength="60"></div>
      <div class="field" style="flex:2 1 220px"><label for="ncpEmail">Adresse e-mail</label><input id="ncpEmail" type="email" required></div>
      <div class="field"><label for="ncpPass">Mot de passe provisoire</label><input id="ncpPass" required minlength="8" autocomplete="new-password"></div>
      <div class="field" style="flex:0 1 150px"><label for="ncpRole">Rôle</label><select id="ncpRole"><option value="admin">admin</option><option value="superadmin">superadmin</option></select></div>
      <div class="field" style="flex:1 1 100%"><label>Écoles (pour un admin)</label><div class="tables-choix" id="ncpEc">${cases(ECOLES.length === 1 ? [ECOLES[0].id] : [], 'nce')}</div></div>
      <button class="btn" type="submit">Créer le compte</button>
    </form>
    <div class="card"><div class="tbl-wrap"><table><tr><th>Compte</th><th>Rôle</th><th>Écoles</th><th>Double authentification</th><th></th></tr>
    ${liste.map((t) => `<tr><td><b>${esc(t.name || '')}</b><br><small>${esc(t.email)}</small></td><td>${t.role === 'superadmin' ? '<span class="pill">superadmin</span>' : 'admin'}</td>
      <td>${t.role === 'superadmin' ? '<span class="mini">toutes</span>' : `<div class="tables-choix" data-ecu="${t.id}">${cases(t.ecoles, 'ec')}</div>`}</td><td>${t.totp ? '<span class="pill ok">activée</span>' : '—'}</td>
      <td><div class="actions">${t.id === MOI.id ? '' : `<button class="btn sm ghost" data-mdp="${t.id}">Nouveau mot de passe</button><button class="btn sm danger" data-supp="${t.id}">Supprimer</button>`}</div></td></tr>`).join('')}</table></div></div>`;
  $('#newCompte').onsubmit = async (e) => {
    e.preventDefault();
    const ecoles = $$('#ncpEc [data-nce]:checked').map((x) => +x.dataset.nce);
    try { await api('/api/prof/enseignants', { method: 'POST', body: { nom: $('#ncpNom').value, email: $('#ncpEmail').value, motDePasse: $('#ncpPass').value, role: $('#ncpRole').value, ecoles } }); toast('Compte créé.'); vueEnseignants(); } catch (err) { toast(err.message); }
  };
  $('#main').onchange = async (e) => {
    const bloc = e.target.closest('[data-ecu]'); if (!bloc) return;
    const ecoles = $$('[data-ec]:checked', bloc).map((x) => +x.dataset.ec);
    try { await api(`/api/prof/enseignants/${bloc.dataset.ecu}/ecoles`, { method: 'PUT', body: { ecoles } }); toast('Écoles du compte enregistrées.'); } catch (err) { toast(err.message); }
  };
  $('#main').onclick = async (e) => {
    const m = e.target.closest('[data-mdp]'), d = e.target.closest('[data-supp]');
    if (m) {
      const td = m.closest('td');
      td.innerHTML = `<form class="inline-form" style="gap:6px"><input name="p" required minlength="8" placeholder="Nouveau mot de passe" aria-label="Nouveau mot de passe" autocomplete="new-password"><button class="btn sm">OK</button></form><small class="mini">La double authentification de ce compte sera retirée.</small>`;
      td.querySelector('input').focus();
      td.querySelector('form').onsubmit = async (ev) => { ev.preventDefault(); try { await api('/api/prof/enseignants/' + m.dataset.mdp, { method: 'PATCH', body: { motDePasse: ev.target.p.value } }); toast('Mot de passe changé.'); vueEnseignants(); } catch (err) { toast(err.message); } };
    }
    if (d && confirmer(d, 'Confirmer ?')) { try { await api('/api/prof/enseignants/' + d.dataset.supp, { method: 'DELETE' }); toast('Compte supprimé.'); vueEnseignants(); } catch (err) { toast(err.message); } }
  };
}

async function vueMonCompte() {
  $('#main').onclick = null;
  let c; try { c = await api('/api/prof/moncompte'); } catch (e) { $('#main').innerHTML = `<div class="card">${esc(e.message)}</div>`; return; }
  $('#main').innerHTML = `<div class="head"><div class="eyebrow">${esc(c.email)}</div><h1>Mon compte</h1><p>Ce compte sert aussi dans la chasse au trésor.</p></div>
    <form class="card" id="mdpForm" style="display:grid;gap:10px;max-width:460px"><h3>Changer de mot de passe</h3>
      <div class="field"><label for="mcAct">Mot de passe actuel</label><input id="mcAct" type="password" required autocomplete="current-password"></div>
      <div class="field"><label for="mcNew">Nouveau mot de passe (8 caractères au moins)</label><input id="mcNew" type="password" required minlength="8" autocomplete="new-password"></div>
      <button class="btn">Enregistrer</button></form>
    <div class="card" id="totpCard" style="display:grid;gap:10px;max-width:460px"><h3>Double authentification</h3>
      ${c.totp ? `<p class="mini" style="margin:0"><span class="pill ok">activée</span> Un code de ton application est demandé à chaque connexion.</p>
        <form id="totpOff" class="inline-form" style="gap:6px"><input name="p" type="password" required placeholder="Mot de passe" aria-label="Mot de passe" autocomplete="current-password"><button class="btn sm danger">Désactiver</button></form>`
      : `<p class="mini" style="margin:0">Avec une application d'authentification (Google Authenticator, Authy…), un code à 6 chiffres est demandé à chaque connexion.</p><div><button class="btn sm" id="totpPrep">Activer</button></div><div id="totpZone"></div>`}</div>`;
  $('#mdpForm').onsubmit = async (e) => { e.preventDefault(); try { await api('/api/prof/moncompte/motdepasse', { method: 'POST', body: { actuel: $('#mcAct').value, nouveau: $('#mcNew').value } }); toast('Mot de passe changé.'); vueMonCompte(); } catch (err) { toast(err.message); } };
  if ($('#totpOff')) $('#totpOff').onsubmit = async (e) => { e.preventDefault(); try { await api('/api/prof/moncompte/totp', { method: 'POST', body: { action: 'retirer', motDePasse: e.target.p.value } }); toast('Double authentification désactivée.'); vueMonCompte(); } catch (err) { toast(err.message); } };
  if ($('#totpPrep')) $('#totpPrep').onclick = async () => {
    try {
      const r = await api('/api/prof/moncompte/totp', { method: 'POST', body: { action: 'preparer' } });
      $('#totpZone').innerHTML = `<p class="mini">Scanne ce QR code avec ton application (ou saisis la clé <code>${esc(r.secret)}</code>), puis écris le code affiché.</p><div style="width:180px">${r.qr}</div>
        <form id="totpOn" class="inline-form" style="gap:6px"><input name="c" inputmode="numeric" maxlength="6" required placeholder="123456" aria-label="Code à 6 chiffres" autocomplete="one-time-code"><button class="btn sm">Valider</button></form>`;
      $('#totpOn').onsubmit = async (e) => { e.preventDefault(); try { await api('/api/prof/moncompte/totp', { method: 'POST', body: { action: 'activer', code: e.target.c.value } }); toast('Double authentification activée.'); vueMonCompte(); } catch (err) { toast(err.message); } };
    } catch (err) { toast(err.message); }
  };
}

/* ---------- Enseignants (superadmin) ---------- */
async function vueEnseignants() {
  $('#main').innerHTML = '<div class="loading">Chargement…</div>';
  let liste = []; try { liste = await api('/api/prof/enseignants'); } catch (e) { $('#main').innerHTML = `<div class="card">${esc(e.message)}</div>`; return; }
  if (MOI.partage) return vueComptes(liste);
  const etat = (t) => (!t.actif ? '<span class="pill ko">désactivé</span>' : !t.active ? '<span class="pill mid">lien d’activation envoyé</span>' : '<span class="pill ok">actif</span>');
  $('#main').innerHTML = `
    <div class="head"><div class="eyebrow">Administration</div><h1>Enseignants</h1><p>Inscris un enseignant : la plateforme crée un lien d'activation (valable 7 jours) que tu lui transmets. Avec ce lien, il choisit son mot de passe, puis il se connecte avec son e-mail et crée ses classes. Il ne voit que ses classes ; toi, tu vois tout.</p></div>
    <form class="card inline-form" id="newProf">
      <div class="field"><label for="npPrenom">Prénom</label><input id="npPrenom" required maxlength="40"></div>
      <div class="field"><label for="npNom">Nom</label><input id="npNom" required maxlength="40"></div>
      <div class="field" style="flex:2 1 220px"><label for="npEmail">Adresse e-mail</label><input id="npEmail" type="email" required></div>
      <button class="btn" type="submit">Inscrire</button>
    </form>
    <div id="lienBox"></div>
    <div class="card"><div class="tbl-wrap"><table><tr><th>Enseignant</th><th>État</th><th>Classes</th><th>Élèves</th><th>Dernière connexion</th><th></th></tr>
      ${liste.map((t) => `<tr><td><b>${esc(t.prenom)} ${esc(t.nom)}</b>${t.role === 'admin' ? ' <span class="pill">superadmin</span>' : ''}<br><small>${esc(t.email)}</small></td><td>${etat(t)}</td><td>${t.nb_classes}</td><td>${t.nb_eleves}</td><td style="font-size:.85rem">${t.derniere_connexion ? dateFr(t.derniere_connexion) : '—'}</td>
        <td><div class="actions">${t.id === MOI.id ? '' : `<button class="btn sm ghost" data-lien="${t.id}">${t.active ? 'Lien nouveau mot de passe' : 'Nouveau lien d’activation'}</button><button class="btn sm ${t.actif ? 'danger' : 'ghost'}" data-actif="${t.id}" data-v="${t.actif ? 0 : 1}">${t.actif ? 'Désactiver' : 'Réactiver'}</button>`}</div></td></tr>`).join('')}
    </table></div></div>`;
  const montrerLien = (t, lien) => {
    $('#lienBox').innerHTML = `<div class="card lien-card"><h3>Lien pour ${esc(t)}</h3><p class="mini">Transmets-le-lui (e-mail, messagerie). Il est valable 7 jours et ne sert qu'une fois.</p>
      <div class="row" style="gap:8px"><input class="lien-in" readonly value="${esc(lien)}" aria-label="Lien"><button class="btn sm" id="copieLien">Copier</button></div></div>`;
    $('#copieLien').onclick = async () => { try { await navigator.clipboard.writeText(lien); toast('Lien copié.'); } catch { $('.lien-in').select(); } };
  };
  $('#newProf').onsubmit = async (e) => {
    e.preventDefault();
    try { const r = await api('/api/prof/enseignants', { method: 'POST', body: { prenom: $('#npPrenom').value, nom: $('#npNom').value, email: $('#npEmail').value } }); const nom = `${$('#npPrenom').value} ${$('#npNom').value}`; await vueEnseignants(); montrerLien(nom, r.lien); toast('Enseignant inscrit.'); }
    catch (err) { toast(err.message); }
  };
  $('#main').onclick = async (e) => {
    const l = e.target.closest('[data-lien]'), a = e.target.closest('[data-actif]');
    if (l) { const t = liste.find((x) => x.id === +l.dataset.lien); try { const r = await api(`/api/prof/enseignants/${t.id}/lien`, { method: 'POST' }); montrerLien(`${t.prenom} ${t.nom}`, r.lien); } catch (err) { toast(err.message); } }
    if (a && confirmer(a, 'Confirmer ?')) { try { await api('/api/prof/enseignants/' + a.dataset.actif, { method: 'PATCH', body: { actif: a.dataset.v === '1' } }); vueEnseignants(); } catch (err) { toast(err.message); } }
  };
}

/* ---------- Signalements ---------- */
async function vueSignalements() {
  $('#main').innerHTML = '<div class="loading">Chargement…</div>';
  let s = []; try { s = await api('/api/prof/signalements'); } catch (e) { toast(e.message); }
  $('#main').innerHTML = `<div class="head"><div class="eyebrow">Retours des testeurs</div><h1>Signalements</h1><p>Les élèves peuvent signaler un problème sur chaque question.</p></div>
    ${s.length ? `<div class="tbl-wrap"><table><tr><th>Date</th><th>Élève</th><th>Question</th><th>Message</th><th></th></tr>${s.map((x) => `<tr style="${x.traite ? 'opacity:.55' : ''}"><td style="font-size:.85rem">${dateFr(x.created_at)}</td><td>${esc(x.nom_eleve || x.pseudo || '—')}${x.nom_eleve ? ` <small class="pseudo">${esc(x.pseudo)}</small>` : ''}<br><small>${esc(x.classe || '')}</small></td><td style="font-size:.85rem">${esc(CATALOGUE[x.notion]?.titreCourt || x.notion || '')}<br>${esc(x.question)}</td><td>${esc(x.message)}</td><td><button class="btn sm ghost" data-sig="${x.id}" data-t="${x.traite ? 0 : 1}">${x.traite ? 'Rouvrir' : 'Traité'}</button></td></tr>`).join('')}</table></div>` : '<div class="card empty">Aucun signalement pour l\'instant.</div>'}`;
  $('#main').onclick = async (e) => { const b = e.target.closest('[data-sig]'); if (!b) return; await api('/api/prof/signalements/' + b.dataset.sig, { method: 'PATCH', body: { traite: b.dataset.t === '1' } }); vueSignalements(); };
}

demarrer();
