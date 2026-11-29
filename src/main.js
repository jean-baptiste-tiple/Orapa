// Point d'entrée : ?r=CODE → salle à plusieurs ; sinon duel (accueil, ami en ligne ou IA).
if (new URLSearchParams(location.search).has('r')) import('./room-app.js');
else import('./app.js');
