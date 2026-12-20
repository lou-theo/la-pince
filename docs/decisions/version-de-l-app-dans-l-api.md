# Version de l'app dans l'API

20/12/2026, proposée par l'assistant pour qu'une page restée affichée voie une nouvelle version (issue #290), validée par le mainteneur (« ok reco »).

- (a) le script de déploiement (`pnpm --filter @la-pince/server run deploy`), une fois l'app construite, calcule sa version, empreinte du fichier `sw.js` de la construction, et la donne au Worker par `wrangler deploy --var APP_VERSION:<version>` ; une instance auto-hébergée la reçoit par le même script, sans rien changer à sa config
- (b) chaque réponse de l'API porte cette version dans l'en-tête `App-Version` ; un Worker publié sans elle (développement, tests, `wrangler deploy` lancé seul) n'en envoie aucun
- (c) l'app retient la première version lue après son chargement, et cherche une nouvelle version quand une réponse de l'API en nomme une autre, une fois par version, ou jusqu'à quatre fois quand la recherche ne trouve rien ; l'écran de mise à jour prend ensuite le relais.

Raisons : app et serveur sont deux paquets qui ne s'importent pas, et seul le déploiement voit les deux ; le service worker liste chaque fichier de la coquille avec sa révision, si bien que son empreinte change quand l'app change, et seulement alors : un déploiement du seul serveur ne fait chercher aucune nouvelle version aux téléphones. La comparaison se fait sur les réponses que l'app reçoit déjà, dont la relecture du groupe toutes les 30 secondes, sans requête de plus.

Alternatives écartées : la version inscrite aussi dans l'app à sa construction, que l'app comparerait à celle du serveur (deux calculs à garder égaux, et une app servie par un autre script de déploiement qui chercherait une nouvelle version à chaque réponse) ; l'identifiant de version que Cloudflare donne au Worker (binding de métadonnées), qui change aussi à chaque déploiement du seul serveur et suppose un réglage de plus dans la config de chaque instance ; le commit git, absent d'une instance déployée depuis une copie sans historique et qui change aussi sans que l'app change.

Coût si faux : un téléphone qui garde une page affichée sur l'ancienne version jusqu'à son prochain retour au premier plan, comme avant, quand l'instance est publiée sans le script ; quatre recherches de nouvelle version de trop au plus, environ 50 Ko chacune, quand l'empreinte change sans que l'app change ou qu'une page lit sa première réponse sur un Worker pas encore déployé.
