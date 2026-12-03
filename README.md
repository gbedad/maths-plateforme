# Automaths

Plateforme pour comprendre les notions de maths par l'exemple. Pour chaque notion, l'élève suit un **parcours en 7 étapes** ; chaque étape ouvre la suivante :

1. **Explorer** : ranger des nombres dans deux familles, sans note, puis écrire la règle avec ses mots. Le nombre de bonnes réponses qui ouvre l'étape suivante se règle dans la feuille « Parcours » de l'Excel.
2. **Comprendre** : la définition officielle à côté de la règle de l'élève, le testeur, les pièges.
3. **En savoir plus** : d'où vient la notion et à quoi elle sert.
4. **Jouer** : deux mini-jeux, sans score.
5. **S'entraîner** : questions oui/non + pourquoi. Jusqu'à 3 étoiles.
6. **Retenir** : la fiche mémo construite à partir du parcours de l'élève, et des révisions espacées. Jusqu'à 3 étoiles.
7. **Aller plus loin** : la suite de la notion et deux défis. Jusqu'à 3 étoiles.

Pas de note : chaque type de question est une **compétence** (Découverte → En cours → Maîtrisée → Ancrée). Il y a aussi des badges, les jours actifs de la semaine et un objectif de classe coopératif. La notion suivante s'ouvre à la fin du parcours.

- **Élèves** : page d'accueil `/`. Connexion avec le code de la classe, un pseudo et un code secret à 4 chiffres. Aucune adresse e-mail n'est demandée.
- **Enseignant (administrateur)** : `/prof.html`. Il crée les classes, règle les onglets visibles et les notions ouvertes, voit les résultats, importe la banque Excel et lit les signalements.

Notions disponibles :

| Notion | Niveau |
|---|---|
| Les entiers naturels ℕ | 2nde |
| L'écriture scientifique a × 10ⁿ | 4e |
| Les tables de multiplication (révision ×) | 6e |
| La table de 2, 3, … 9 (une notion par table, `public/js/notions/table.js`) | 6e |

## Architecture

L'application tourne sur le VPS OVH, dans Docker :

- **Un serveur Node** (`src/node/server.js`). Il sert les pages du dossier `public/` et passe l'API `/api/*` à `src/index.js`, le même code que l'ancien Worker Cloudflare.
- **Une base SQLite** (`data/automaths.sqlite`), lue par `src/node/d1.js`, qui garde la même interface que D1. Elle contient les classes, les élèves, la banque d'exercices, les séries, les scores des jeux et les signalements. Le schéma est dans `migrations/`.
- **La banque d'exercices reste un fichier Excel.** Exemple : `data/banque-exercices.xlsx`. L'enseignant l'importe depuis son espace. L'onglet « Générateurs » du fichier explique comment les nombres sont tirés au hasard.

```
public/            pages élève (index.html) et enseignant (prof.html), CSS, JS
public/js/moteur.js      générateurs de nombres + tirage d'une série
public/js/banque.js      lecture du fichier Excel
public/js/notions/       une notion = un fichier (Comprendre, Aller plus loin, jeux)
src/index.js       API (sessions, classes, résultats, banque)
src/node/          serveur Node, couche SQLite compatible D1, migrations au démarrage
src/partage.js     base commune avec la chasse au trésor (groupes, élèves, comptes)
migrations/        schéma de la base
scripts/seed.mjs   Excel → SQL pour remplir la base en ligne de commande
```

## Installation sur le VPS OVH (automaths.gbecloud.org)

L'application tourne dans Docker, comme la chasse au trésor. Il faut Docker et Docker Compose sur le VPS.

1. **DNS** : dans l'espace client OVH, zone DNS de `gbecloud.org`, ajoutez un enregistrement `A` pour `automaths` qui pointe vers l'adresse IP du VPS (la même que `tresor`).
2. **Code** :
   ```sh
   cd /opt
   git clone https://github.com/gbedad/maths-plateforme.git automaths
   cd automaths
   cp .env.example .env
   nano .env   # SESSION_SECRET (openssl rand -base64 32) et ADMIN_PASSWORD
   mkdir -p data && sudo chown 1000:1000 data
   sudo mkdir -p /opt/commun && sudo chown 1000:1000 /opt/commun   # base commune avec la chasse au trésor
   ```
   **Ordre important :** mettez d'abord à jour la chasse au trésor (elle recopie ses groupes, élèves et comptes dans `/opt/commun/commun.sqlite` à son premier démarrage), puis lancez automaths.
3. **Démarrage.** Le Caddy de la chasse au trésor occupe déjà les ports 80 et 443 : on lance la variante sans Caddy, qui écoute sur `127.0.0.1:3020`.
   ```sh
   docker compose -f docker-compose.sans-caddy.yml up -d --build
   ```
   Puis on ajoute ce bloc à la configuration du Caddy existant et on le recharge :
   ```
   automaths.gbecloud.org {
   	reverse_proxy 127.0.0.1:3020
   }
   ```
   - Caddy installé sur le système : bloc dans `/etc/caddy/Caddyfile`, puis `sudo systemctl reload caddy`.
   - Caddy dans le conteneur de la chasse au trésor : `127.0.0.1` désigne ce conteneur. Écrivez plutôt `reverse_proxy automaths-app:3000`, reliez les réseaux avec `docker network connect <réseau du caddy> automaths-app`, ajoutez le bloc au `Caddyfile` de la chasse au trésor, puis `docker exec <conteneur caddy> caddy reload --config /etc/caddy/Caddyfile`.

   Si aucun Caddy ne tourne sur le VPS, `docker compose up -d --build` lance automaths avec son propre Caddy (le domaine vient de `DOMAIN` dans `.env`).
4. **Reprendre les données de Cloudflare** (facultatif, avant le premier démarrage) :
   ```sh
   # sur un poste connecté à Cloudflare
   npx wrangler d1 export maths-par-l-exemple --remote --output d1.sql
   # sur le VPS, application arrêtée (Node n'a pas besoin d'être installé, Docker suffit)
   docker run --rm -u 1000 -v "$PWD":/w -w /w node:22-alpine node scripts/import-d1.mjs d1.sql data/automaths.sqlite
   ```
   Sans reprise, la banque d'exercices est vide : importez-la depuis l'espace enseignant. Les anciennes classes reprises gardent la connexion par code de classe.
5. **Sauvegardes** (les 30 dernières sont gardées), chaque nuit avec `crontab -e` :
   ```
   0 3 * * * cd /opt/automaths && COMPOSE="docker compose -f docker-compose.sans-caddy.yml" ./scripts/backup.sh
   ```

**Mise à jour** : `git pull && docker compose -f docker-compose.sans-caddy.yml up -d --build`. Les nouvelles migrations (`migrations/*.sql`) sont appliquées au démarrage.

## Base commune avec la chasse au trésor

Les **groupes, les élèves et les comptes** sont dans une base à part, `commun.sqlite` (`COMMUN_DB`, dans `/opt/commun` sur le VPS), partagée avec la chasse au trésor (`tresor.gbecloud.org`). automaths fonctionne aussi seul : si la base commune est vide, il la crée.

- **Écoles.** Chaque groupe appartient à une école (deux écoles peuvent avoir chacune leur « Orion »). Les groupes d'avant les écoles sont rangés dans « Mon école », à renommer. Le superadmin crée une école dans « Écoles et groupes », avec si on veut les 8 groupes habituels. Chaque école a son adresse pour les élèves, `https://automaths.gbecloud.org/?ecole=<nom-de-l-ecole>`, qui leur évite de choisir l'école.
- **Groupe = classe.** Chaque groupe y devient une classe, avec ses réglages (niveau, étapes, notions ouvertes). Sur la page du groupe, carte « Groupe » : renommer, indiquer la classe (ex. 5e1, commune avec la chasse au trésor, affichée sur les cartes et à la connexion), visible dans automaths, visible dans la chasse au trésor (les deux cochés pour un nouveau groupe).
- **Élèves.** Chaque élève a une carte : QR code, ou école + groupe + numéro + 3 emojis. La même carte sert dans les deux applications (le QR code ouvre l'application qui a imprimé la carte). Sur la page du groupe : « Importer la liste des élèves » (un prénom par ligne, comme dans la chasse au trésor), « Imprimer les cartes » et « Ajouter ». Les progrès restent dans la base d'automaths.
- **Comptes.** Les mêmes comptes servent dans les deux applications. Un superadmin voit tout, gère les comptes, les écoles et la banque d'exercices ; un admin voit les groupes des écoles cochées pour lui dans le menu Comptes. Chacun change son mot de passe et active la double authentification dans « Mon compte ».
- **Premier démarrage sans aucun compte** : sur `/prof`, laissez l'e-mail vide et entrez `ADMIN_PASSWORD` pour créer le compte superadmin. Ensuite, `admin` + `ADMIN_PASSWORD` reste un accès de secours.
- Sans `COMMUN_DB` (par exemple en local), automaths garde son ancien fonctionnement : classes avec code, pseudo et code secret, comptes enseignants propres.

**En local** : `SESSION_SECRET=dev-secret-a-changer-0123456789 ADMIN_PASSWORD=prof-test npm start` (Node 22.5 ou plus), puis http://localhost:3000 et `/prof`. La base est dans `data/automaths.sqlite`. Ajoutez `COMMUN_DB=data/commun.sqlite` pour le mode base commune.

## Ancienne mise en ligne chez Cloudflare

Gardée pour mémoire, tant que la version Cloudflare tourne encore.

Il faut un compte Cloudflare et Node.js 22 ou plus.

```bash
npm install
npx wrangler login

# 1. Créer la base, stockée en Europe de l'Ouest
npx wrangler d1 create maths-par-l-exemple --location weur
#    → copier le "database_id" affiché dans wrangler.jsonc

# 2. Créer les tables et charger la banque d'exercices
npm run db:migrate:remote
npm run seed:remote

# 3. Définir les deux secrets
npx wrangler secret put ADMIN_PASSWORD     # mot de passe de l'espace enseignant
npx wrangler secret put SESSION_SECRET     # longue chaîne aléatoire, ex. : openssl rand -hex 32

# 4. Publier
npm run deploy
```

Wrangler affiche ensuite l'adresse du site, du type `https://maths-plateforme.<ton-compte>.workers.dev`. Tu peux lui associer un nom de domaine dans le tableau de bord Cloudflare : Workers → le Worker → Settings → Domains & Routes.

**Déploiement automatique (facultatif).** Mets le dossier sur GitHub. Dans le tableau de bord Cloudflare, relie le dépôt au Worker : Workers & Pages → le Worker → Settings → Builds. Commande de déploiement : `npx wrangler deploy`. Chaque `git push` met alors le site à jour.

## Comptes enseignants

- **Premier démarrage** : sur `/prof.html`, laisse l'adresse e-mail vide et entre `ADMIN_PASSWORD`. Un écran te fait créer ton compte **superadmin** (prénom, nom, e-mail, mot de passe). Les classes existantes te sont rattachées.
- **Inscrire un enseignant** : menu Administration → Enseignants → Inscrire. La plateforme affiche un **lien d'activation** (valable 7 jours, à usage unique) à lui transmettre ; il y choisit son mot de passe.
- Chaque enseignant ne voit que **ses** classes et ses élèves ; le superadmin voit tout. La banque d'exercices est **commune** et seul le superadmin peut l'importer.
- Mot de passe oublié : bouton « Lien nouveau mot de passe ». Un compte peut être désactivé / réactivé.
- **Accès de secours** : identifiant `admin` + `ADMIN_PASSWORD` ouvre le compte superadmin.
- Sécurité : mots de passe hachés (PBKDF2-SHA256 salé), blocage 5 minutes après 5 essais ratés, cloisonnement vérifié côté serveur.

## Premier test en classe

1. Ouvre `/prof.html` et connecte-toi avec `ADMIN_PASSWORD`.
2. Crée les classes, par exemple « 4e B » (niveau 4e) et « 2nde A » (niveau 2nde). Le niveau ouvre la bonne notion par défaut. Tu peux changer ce choix dans « Notions ouvertes ».
3. Donne à chaque classe son **code** (6 caractères) et l'adresse du site.
4. Les élèves choisissent un pseudo et un code secret à la première connexion. Si l'un d'eux oublie son code, utilise « Réinitialiser le code » dans la fiche de la classe.
5. Les retours des élèves arrivent dans « Signalements ».

## Travailler en local

```bash
cp .dev.vars.example .dev.vars          # mot de passe et secret de test
npm run db:migrate:local
npm run seed:local
npm run dev                              # http://localhost:8787 et /prof.html
```

## Mettre à jour une installation existante

Après avoir récupéré une nouvelle version du code :

```bash
npm install
npm run db:migrate:remote   # ajoute les nouvelles tables si besoin (sans toucher aux données)
npm run seed:remote         # recharge la banque et la feuille « Parcours »
git push                    # déploie
```

## Mettre à jour les exercices

**Méthode conseillée (page Banque d'exercices) :**
1. **Télécharger le contenu** : coche une ou plusieurs notions (ou « Toutes ») → un fichier `contenu_<notion>_<date>.xlsx` avec exactement ce que voient les élèves (questions importées, ou questions par défaut pour les tables).
2. Modifie le fichier, puis **importe-le** : l'aperçu indique pour chaque notion « inchangée », « modifiée » ou « nouvelle » avant l'enregistrement. Seules les notions présentes dans le fichier sont concernées ; une question inchangée garde son identifiant (la maîtrise des élèves est conservée).
3. **Contenu en ligne** : pour chaque notion, d'où vient le contenu (fichier, date, auteur, ou contenu par défaut) ; bouton « Voir » pour relire les questions.
4. **Journal des imports** : chaque import est noté ; « Revenir avant cet import » remet les notions concernées dans leur état précédent (et ce retour est lui-même noté, donc annulable).


Deux façons :

- **Depuis le site** : Espace enseignant → Banque d'exercices → Importer un fichier Excel. Un aperçu s'affiche, avec les avertissements (doublons, réponse juste introuvable…), avant l'enregistrement.
- **En ligne de commande** : `npm run seed:remote`, qui lit `data/banque-exercices.xlsx`.

Importer un fichier remplace les exercices des notions qu'il contient.

**Créer un exercice sans toucher au code** : dans la colonne « Générateur », utilise les générateurs génériques (paramètres séparés par « ; ») :
`liste(12; 18; 2,5; -3; 7/2)`, `entier(1; 100)`, `entier(1; 100; pair)`, `entier(1; 100; multiple de 6)`, `entier(1; 100; pas multiple de 6)`, `decimal(0; 10; 2)`, `fraction(1; 40)`, `fraction(1; 40; entière)`.
Leurs repères (`{m}`, `{q}`, `{bas}`, `{haut}`, `{num}`…) sont listés dans l'onglet « Générateurs » de l'Excel. Les autres notions ne changent pas.

**Questions des tables de multiplication** : la séquence 1 d'Explorer (« 8 × k = ? » puis « Pourquoi ? ») se règle dans une feuille « Tables ». Modèle : `data/table-8-questions.xlsx` (une ligne = un choix de réponse ; repères `{calc}`, `{autre}`, `{×10}` ; mode d'emploi dans le fichier). On peut importer ce fichier seul : la banque n'est pas touchée. Sans import, la plateforme utilise ses questions par défaut.

## Ajouter une notion

1. Ajoute ses générateurs de nombres dans `public/js/moteur.js`.
2. Crée `public/js/notions/ma-notion.js`, sur le modèle des deux notions existantes : définition, testeur, pièges, aller plus loin et jeux.
3. Déclare-la dans `CATALOGUE`, dans `public/js/eleve.js` et `public/js/prof.js`. Ajoute aussi son niveau par défaut dans `src/index.js` (`NOTIONS_PAR_NIVEAU`).
4. Ajoute ses lignes dans le fichier Excel, avec la colonne `Notion`, puis importe le fichier.

## Données personnelles

- Les élèves se connectent avec un pseudo. À la création du compte, ils indiquent leur prénom et l'initiale de leur nom (« Léa M. ») : seul l'enseignant les voit, et il peut les corriger. Aucune adresse e-mail, aucun nom complet.
- Prévenir l'établissement (référent RGPD) que la plateforme conserve ces données d'élèves mineurs ; elles sont hébergées en France, sur le VPS OVH.
- Le code secret est stocké haché. La session est un cookie `HttpOnly` signé, valable 30 jours.
- Supprimer une classe supprime ses élèves et tous leurs résultats.
