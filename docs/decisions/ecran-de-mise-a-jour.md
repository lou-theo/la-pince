# Écran de mise à jour

20/12/2026, demandé par le mainteneur après qu'un membre a gardé une ancienne version jusqu'à recharger la page à la main : « je me demande s'il ne faudrait pas un écran qui s'affiche "la pince se maj" dès qu'on a détecté une nouvelle version ? », puis « l'écran de maj doit s'afficher le plus tôt possible, si possible avec un loader » ; moment et cas proposés par l'assistant, validés (« oui je valide que l'écran apparait dès que possible sans dans les cas évoqués ») ; dessin choisi sur quatre pistes du canevas (« ok pour a », « garder les phrases de a »).

- (a) l'écran couvre toute l'app dès que le navigateur a trouvé une nouvelle version, à l'ouverture comme au retour au premier plan, et jusqu'au rechargement ; l'ancienne version reste visible le temps de cette découverte (le nouveau `sw.js`, environ 50 Ko transférés)
- (b) pas d'écran tant qu'une saisie retient le rechargement : la nouvelle version s'installe sans rien montrer, et la page se recharge à la fin de la saisie ; l'écran revient si la saisie finit avant la fin de l'installation
- (c) une installation qui échoue retire l'écran, la page restant sur la version qu'elle exécute, et le navigateur réessaie au lancement ou au retour au premier plan suivants
- (d) dessin : la mascotte sur le fond de l'app, « La Pince se met à jour », « Ça prend quelques secondes. » puis, passé 5 secondes (seuil au jugé), « Connexion lente, encore un instant. », et un anneau qui tourne, sans pourcentage, le navigateur ne disant pas où en est l'installation.

Raisons : sans écran, l'ancienne version restait affichée plusieurs secondes sans aucun signe, puis la page se rechargeait d'un coup, assez longtemps pour qu'un membre recharge lui-même et croie que c'est son geste qui a tout réglé.

Alternatives écartées : cacher l'app à chaque lancement jusqu'à savoir s'il existe une nouvelle version (une fraction de seconde à quelques secondes de plus à chaque ouverture, même sans nouvelle version, et un délai maximal à inventer hors ligne) ; barre de progression (calculée par le service worker fichier par fichier, pour un écran de quelques secondes) ; la mascotte qui se balance sur le fond de l'icône (fond qui tranche avec le reste de l'app), une carte sur l'écran en cours voilé, un écran sobre à barre « Nouvelle version de La Pince ».

Coût si faux : un écran plein qui interrompt quelques secondes un membre qui consultait l'app sans rien saisir, à chaque version ; un écran qui resterait affiché si l'installation ne finissait ni ne tombait en échec, que seul un rechargement ou une relance de l'app lèverait.
