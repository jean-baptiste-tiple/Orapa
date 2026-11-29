# Éclats

Duel de déduction à deux, en direct, dans le navigateur. Chacun cache ses pièces dans une grille de 10 × 8 ; on envoie des rayons dans la grille de l'autre et on lit où ils ressortent et de quelle couleur.

Site statique, sans étape de build : `index.html` + `src/`.

## Fonctionnement

- Chaque joueur garde sa carte dans son navigateur. Quand l'adversaire envoie un rayon, c'est la page du joueur visé qui calcule et renvoie la réponse.
- Le relais est une fonction Vercel (`api/game.js`) adossée à Upstash Redis. Les pages l'interrogent environ chaque seconde (plus souvent juste après un coup) : une réponse arrive en général en moins d'une seconde.
- Le serveur garde le journal officiel de la partie et refuse un coup joué hors de son tour ou au nom de l'autre joueur. Un troisième visiteur du lien est refusé.
- Au départ, chaque joueur publie l'empreinte SHA-256 de sa carte. En fin de partie, les cartes sont révélées, comparées à l'empreinte, et toutes les réponses données sont rejouées pour vérification.
- Une page fermée ou rechargée reprend la partie là où elle en était. Une partie s'efface du serveur 24 h après le dernier coup.

| Fichier | Rôle |
| --- | --- |
| `src/engine.js` | Pièces, trajet des rayons, couleurs, règles de pose, déroulé de partie (pur, testé) |
| `src/net.js` | Connexion : relais `/api/game` s'il répond, sinon deux onglets du même navigateur |
| `src/app.js` | Interface et échanges entre joueurs |
| `src/ai.js` | IA : cartes compatibles avec les réponses (recuit simulé), choix de la question la plus utile, proposition (pur, testé) |
| `src/ainet.js` + `src/ai-worker.js` | Adversaire IA branché comme une connexion : cache sa carte, répond, joue ses tours dans un Web Worker |
| `api/game.js` | Fonction Vercel : relais des messages, journal officiel, contrôle des tours |
| `maquette/eclats.html` | Maquette de design (adversaire simulé) |

## Contre l'IA

Sur l'accueil, « Contre qui ? » → « L'IA », puis un niveau. Tout se passe dans le navigateur, sans serveur. Mesures sur des parties simulées (jeu de base) :

| Niveau | Nom | Questions avant de trouver |
| --- | --- | --- |
| Apprenti | Quartz | ≈ 19 (questions en partie au hasard, peut se lancer trop tôt) |
| Mineur | Onyx | ≈ 13 |
| Expert | Diamant | ≈ 9 |

Les réglages sont dans `LEVELS` (`src/ai.js`).

## Tester en local

```bash
npm test                     # tests du moteur
python -m http.server 5173   # ou : npm run dev
```

Sans la fonction serveur, le jeu passe en mode test local : ouvre http://localhost:5173, crée une partie, puis ouvre le lien de la partie dans un **deuxième onglet** ; chaque onglet est un joueur.

## Mettre en ligne (Vercel + Upstash Redis)

1. Importer le dépôt dans Vercel : framework « Other », sans commande de build. Chaque push redéploie.
2. Dans le projet Vercel, onglet **Storage** → **Upstash** (Redis, offre gratuite) → créer la base et la connecter au projet. Vercel ajoute seul les variables `STORAGE_KV_REST_API_URL` et `STORAGE_KV_REST_API_TOKEN` (les noms sans préfixe `KV_REST_API_*` ou `UPSTASH_REDIS_REST_*` sont aussi reconnus).
3. Redéployer une fois pour que la fonction voie ces variables. Vérification : `https://<ton-site>/api/game?health=1` doit renvoyer `{"ok":true}`.

Consommation : environ 3 commandes Redis par seconde et par joueur connecté, soit à peu près 20 000 commandes par heure de jeu à deux. Le quota gratuit d'Upstash est compté en commandes par mois : vérifier le chiffre actuel dans son tableau de bord.
