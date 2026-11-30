# Éclats

Jeu de déduction dans le navigateur : en duel avec un ami, contre l'IA, ou à plusieurs (jusqu'à 8) sur une carte tirée au sort. Chacun cache ses pièces dans une grille de 10 × 8 ; on envoie des rayons dans la grille de l'autre et on lit où ils ressortent et de quelle couleur.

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
| `src/main.js` | Point d'entrée : `?r=CODE` ouvre une salle à plusieurs, sinon le duel |
| `src/sketch.js` | Brouillon au crayon : bulle de marquage d'une case (couleur + occupée / miroir ╱ ╲), pinceau, tracés à la souris, pièces en hypothèse |
| `src/draw.js` | Dessin partagé (grilles, rayons, repères, icônes, aide-mémoire des couleurs) |
| `src/room.js` | Salles à plusieurs : Course et Table ouverte, scores, classement, vue filtrée par joueur (pur, testé) |
| `src/roomnet.js` | Accès aux salles : `/api/room` en ligne, sinon mode test local entre onglets |
| `src/room-app.js` | Interface des salles : attente, partie, classement en direct, résultats |
| `api/room.js` | Fonction Vercel : garde la carte secrète, répond aux questions, applique les règles |
| `maquette/eclats.html` | Maquette de design (adversaire simulé) |

## Notes, hypothèses et solution

Sur la grille à deviner (duel, IA, salles), trois mots pour trois choses :

- **Ma solution** : le premier exemplaire de chaque pièce posé sous la grille (compteur « Ma solution 3/5 »), le seul proposé.
- **Hypothèses** : reprendre dans la barre une pièce déjà posée (marquée « + ») pose des copies en pointillés, dans le même sens ; la copie reste en main pour en poser plusieurs, Échap la lâche. Jamais proposées.
- **Notes** : toucher une case ouvre une bulle de largeur fixe (couleur, puis occupée ou miroir ╱ ╲, « Vide », « Effacer »). La couleur proposée est celle du dernier résultat (ou de la question surlignée) quand elle désigne une seule pièce.
- **Tracés** : glisser à la souris d'une case à l'autre, ou depuis une coordonnée du bord, dessine le trajet d'un rayon, toujours en gris. Une astuce unique l'indique après la première réponse ; les coordonnées déjà interrogées montrent un curseur crayon.
- **Cases vides certaines** : grisées d'office (rayon incolore ressorti juste en face, sans pièce transparente en jeu ; case sondée vide).
- **Couleurs** : la légende surligne le dernier résultat (ou la question surlignée).

La **Gomme** efface au toucher ou au glissé (notes, tracés, pièces entières) avec « Annuler » ; elle porte aussi **Tout effacer**, après confirmation.

## Contre l'IA

Sur l'accueil, « Contre qui ? » → « L'IA », puis un niveau. Tout se passe dans le navigateur, sans serveur. Mesures sur des parties simulées (jeu de base) :

| Niveau | Nom | Questions avant de trouver |
| --- | --- | --- |
| Apprenti | Quartz | ≈ 19 (questions en partie au hasard, peut se lancer trop tôt) |
| Mineur | Onyx | ≈ 13 |
| Expert | Diamant | ≈ 9 |

Les réglages sont dans `LEVELS` (`src/ai.js`).

## À plusieurs

Accueil → « À plusieurs » → « Créer une salle », puis partager le lien. L'hôte choisit le mode dans la salle :

- **Course** : tout le monde cherche en même temps et ne voit que ses réponses. Score = temps + 15 s par question + pénalité par proposition fausse (1, 2 ou 3 min, 2 par défaut). Le plus petit score gagne ; le classement est en direct.
- **Table ouverte** : chacun son tour, toutes les questions sont publiques, proposition fausse = éliminé. Quand quelqu'un trouve, le tour de table se termine (plusieurs gagnants possibles). Pas de chrono ; un joueur inactif depuis 2 min peut voir son tour passé.

La carte est tirée et gardée par le serveur (`api/room.js`) : aucun joueur ne peut la lire. Son empreinte est affichée au départ et vérifiée à la fin.

En local sans la fonction serveur, la salle tourne dans le navigateur et se partage entre onglets (la carte y est lisible : mode test uniquement).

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

Consommation Redis : chaque interrogation coûte 1 commande, 3 avec le battement de présence (toutes les 5 s). Duel : environ 1 interrogation par seconde et par joueur. Course : toutes les 3 s. Table ouverte : toutes les 1,5 s. Soit environ 10 000 commandes par heure de jeu, même à 6. Le quota gratuit d'Upstash (500 000 commandes par mois) est visible dans son tableau de bord.
