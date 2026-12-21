# praxedoAPP — automatisation de tâches web

Outil pour automatiser n'importe quelle tâche répétitive faite dans un navigateur (Praxedo ou autre site) :
on construit un **flow** de steps (ouvrir, cliquer, saisir, attendre, extraire, boucler, conditions…),
avec pour chaque step son **sélecteur** (id, classe… trouvé via l'inspecteur, le scanner ou le bookmarklet)
et son **timing**. Un **moniteur d'erreurs** surveille chaque run et applique les règles définies
(rafraîchir, réessayer, continuer, arrêter, notifier).

## Architecture

```
┌──────────────┐  REST + SSE   ┌──────────────────┐   REST (token)   ┌──────────────────────────┐
│ UI Next.js   │ ────────────▶ │ Backend Spring   │ ───────────────▶ │ Worker FastAPI           │
│ :3000        │ ◀──────────── │ Boot :8080       │ ◀─────────────── │ + Playwright (Chromium)  │
│ éditeur de   │  logs en      │ flows, runs,     │  événements du   │ exécute les flows,       │
│ flows, scan, │  direct       │ logs, notifs,    │  run (logs,      │ scanne les pages,        │
│ exécutions   │               │ export CSV       │  statut, data)   │ moniteur d'erreurs       │
└──────────────┘               └────────┬─────────┘                  └──────────────────────────┘
                                        │ JPA
                                 PostgreSQL (ou H2 en dev)
```

| Partie | Rôle | Pourquoi ce choix |
|---|---|---|
| **backend/** Spring Boot 3.5, Java 21 | Source de vérité : flows, runs, logs, captures, notifications (base + webhook), export CSV, flux en direct (SSE) | Demandé ; solide pour la persistance et l'API |
| **worker/** FastAPI + Playwright (Python) | Exécute les flows dans Chromium, scanne les pages, applique les règles d'erreur | Playwright Python est le meilleur outil d'automatisation navigateur ; FastAPI demandé |
| **ui/** Next.js 15 + TypeScript | Éditeur de flows, scanner, lancement, logs en direct, données extraites | Stack déjà maîtrisée |
| PostgreSQL / H2 | Persistance | H2 fichier = zéro installation en dev, Postgres en Docker |

La définition d'un flow est stockée en JSON (`startUrl`, `steps`, `errorRules`, `variables`, `settings`).
Le worker la valide avec Pydantic (`worker/app/models.py` = référence du format).

## Lancer

### Avec Docker (le plus simple)

```bash
git pull
cp .env.example .env      # puis changez WORKER_TOKEN et POSTGRES_PASSWORD
docker compose up -d --build
```

| Service | Port hôte | Variable `.env` |
|---|---|---|
| UI (à ouvrir dans le navigateur) | 2635 | `UI_PORT` |
| Backend (appelé par le navigateur) | 7322 | `BACKEND_PORT` |
| Worker + site de démo (`/demo/`) + enregistreur (WebSocket) | 1236 | `WORKER_PORT` |
| PostgreSQL | non exposé | `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` |

Sur le serveur : http://10.10.10.25:2635. Les conteneurs et volumes s'appellent `praxedo-*` pour ne pas
gêner les autres projets du serveur.

L'UI appelle le backend à l'adresse `NEXT_PUBLIC_API_URL` (fixée au build : relancez avec `--build` si vous la changez).
Par défaut `:7322` = même machine que la page, port 7322. Le backend accepte les origines de `CORS_ORIGINS`
(par défaut `http://*:2635`).

Un flow de démo est créé au premier démarrage : cliquez **Lancer**. Il se connecte au site de démo,
rencontre une « Erreur serveur » (simulée), la règle rafraîchit la page et notifie, puis il extrait
les 23 interventions sur 3 pages. Résultat dans l'onglet de l'exécution (tableau + CSV).

### Sans Docker (dev)

```bash
# 1. Worker (Python 3.11+)
cd worker
python -m venv .venv && .venv/bin/pip install -r requirements-dev.txt   # Windows : .venv\Scripts\pip
.venv/bin/playwright install chromium
HEADLESS=false .venv/bin/uvicorn app.main:app --port 8000   # HEADLESS=false pour voir le navigateur

# 2. Backend (Java 21) — base H2 dans ./data
cd backend && mvn spring-boot:run

# 3. UI (Node 20+)
cd ui && npm install && npm run dev
```

Les trois parties partagent le secret `WORKER_TOKEN` (défaut de dev : `dev-token-change-me`).

## Utilisation

1. **Créer un flow**, mettre la page de départ.
2. **Enregistreur** (menu Enregistreur) : le worker ouvre le site et l'affiche en direct dans l'app.
   - *Sélectionner* : cliquez un élément, un menu propose Cliquer, Saisir, Choisir, Extraire le texte,
     Extraire le tableau, Attendre, Survoler. Le step est ajouté avec un sélecteur solide (même moteur que le HTML collé).
   - *Naviguer + Enregistrer* : utilisez le site normalement ; chaque clic, saisie, choix ou Entrée devient un step,
     avec le délai réel entre deux actions (5 s max). Un mot de passe n'est jamais lu : il devient la variable `{{motDePasse}}`.
   - Puis « Créer le flow » ou « Ajouter à » un flow existant (sa session/cookies est réutilisée).
   - L'UI se connecte au worker en WebSocket : le port du worker (1236) doit être joignable depuis le navigateur
     (`NEXT_PUBLIC_WORKER_URL`, par défaut `:1236`).
3. **Trouver les sélecteurs** à la main :
   - **Coller l'élément HTML** (inspecteur > clic droit > Copier l'élément) dans le champ Sélecteur : il est converti
     en sélecteur solide (attributs de test, name, id stable, type+texte du bouton...), les ids générés comme `input27`
     sont écartés, et le type de step conseillé est proposé.
   - **Scanner** (panneau de droite) : le worker ouvre la page et liste tableaux (avec leurs colonnes à cocher),
     champs et boutons, avec un sélecteur proposé. Un clic ajoute le step (extraire le tableau, saisir, cliquer…).
   - **Bookmarklet « Sélecteur »** (page Outils) : à mettre dans les favoris ; sur le vrai site, même connecté,
     survoler + cliquer copie le sélecteur. Shift+clic = tableau parent.
   - Ou l'inspecteur du navigateur (`#id`, `.classe`, `button:has-text("Valider")`, `xpath=...`).
   - Bouton **Tester** : compte les éléments trouvés sur la page.
4. **Timing** : attente par défaut entre deux actions (Réglages) + attente avant/après et timeout par step.
5. **Boucles** : N fois, tant que (condition), pour chaque élément trouvé (`{{loop.selector}}`),
   pour chaque ligne d'un dataset (`{{item.Colonne}}`). Step « Sortir de la boucle ».
6. **Conditions** : Si/Sinon et Vérifier, sur élément présent/visible, texte dans la page, URL, variable.
7. **Variables** : `{{nom}}` partout ; modifiables au lancement. Aussi `{{loop.number}}`, `{{datasets.x|count}}`, `{{run.id}}`.
8. **Règles d'erreur** (le moniteur) : quand une erreur arrive (introuvable, timeout, page inaccessible…)
   ou quand la page montre un signe d'erreur (règle « surveillance » : texte, élément, URL), alors
   notifier / rafraîchir / attendre, puis refaire le step, continuer ou arrêter, avec un nombre max de tentatives.
   Ordre : `onError` du step → `retries` du step → première règle du flow qui correspond → arrêt du run.
9. **Notifications** : cloche dans l'UI + webhook (Slack, Teams, Discord, Google Chat) global ou par flow.
10. **Résultats** : logs en direct avec captures d'écran à chaque erreur, données extraites, export CSV (`;`, Excel FR).

Sites avec connexion : mettez les steps de login au début du flow (identifiants en variables), ou cochez
« Garder la session » dans Réglages. Après un run, le scanner peut réutiliser la session du flow pour
scanner les pages connectées.

## Types de steps

`navigate`, `refresh`, `click`, `type`, `select`, `press`, `hover`, `scroll`, `wait`, `waitFor`,
`extract`, `extractTable`, `extractList`, `setVariable`, `loop`, `if`, `break`, `assert`, `notify`,
`screenshot`, `script` (fonction JS exécutée dans la page).

## API (backend)

| Méthode | Chemin | |
|---|---|---|
| GET/POST | `/api/flows` | lister / créer |
| GET/PUT/DELETE | `/api/flows/{id}` | lire / modifier / supprimer |
| POST | `/api/flows/{id}/duplicate` | dupliquer |
| POST | `/api/flows/{id}/runs` | lancer (`{"variables": {...}}` optionnel) |
| GET | `/api/runs`, `/api/runs/{id}`, `/api/runs/{id}/logs` | exécutions |
| GET | `/api/runs/{id}/stream` | flux SSE (`log`, `status`, `data`, `notify`) |
| POST | `/api/runs/{id}/stop` | arrêter |
| GET | `/api/runs/{id}/datasets/{nom}.csv` | export CSV |
| POST | `/api/scan`, `/api/scan/selector` | scanner une page / tester un sélecteur |
| GET | `/api/notifications` | notifications |

## Tests

```bash
cd backend && mvn test                         # API, cycle de vie d'un run, CSV, sécurité du token
cd worker && .venv/bin/python -m pytest        # moteur (boucles, conditions, règles d'erreur) + e2e Chromium
cd ui && npm test && npm run build
```

Le test de bout en bout du worker (`tests/test_playwright_demo.py`) lance le flow de démo dans un vrai
Chromium ; il est ignoré si Chromium n'est pas installé. La CI GitHub (`.github/workflows/ci.yml`) l'exécute,
et construit aussi les images Docker, lance la pile avec `docker compose` et vérifie le flow de démo.

## Limites de la v1 (prévu pour la v2)

- Pas d'authentification sur l'UI/API : à n'exposer que sur un réseau de confiance.
- Les variables (y compris mots de passe) sont stockées en clair dans le flow : prévoir un coffre de secrets.
- Pas de planification (cron) : les runs se lancent à la main ou via l'API.
- Le contenu des iframes n'est pas scanné ; pas de gestion des téléchargements/uploads de fichiers.
- Enregistreur : pas d'iframes ni d'onglets multiples ; glisser-déposer non enregistré.
- Notifications : app + webhook ; e-mail à ajouter.
- Le bookmarklet (`ui/public/picker.js`) contient une copie de `worker/app/js/selector.js` ; un test vérifie qu'elles restent identiques.
