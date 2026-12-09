# Budget du JS de la coquille : un écart par PR, pas un plafond

29/11/2026, proposé par l'assistant et retenu par le mainteneur, avant le morceau « période dans la feuille de filtres » des Statistiques, qui risquait de passer le plafond de 150 Ko.

- (a) **le test des budgets échoue quand le JS compressé de la coquille dépasse de plus de 10 Ko celui de sa base**, et non plus au-delà de 150 Ko ; la mesure absolue reste écrite dans le journal de la CI (ligne `MESURE`), avec celle de la base
- (b) **la base est mesurée, jamais écrite à la main** : la CI construit l'app du premier parent du commit qu'elle vérifie, c'est-à-dire la branche de base pour une PR (vérifiée sous son commit de fusion) et le `main` précédent pour une arrivée sur `main`, dans une copie de travail à part avec ses propres dépendances, puis la mesure de la même façon que l'app vérifiée (somme des `.js` de `assets`, chacun compressé par gzip) ; un passage local sans cette base (`E2E_BASE_DIST`) mesure sans comparer
- (c) **le risque visé est une dépendance lourde** (une bibliothèque de graphiques, de dates), qui ajoute d'un coup des dizaines de Ko ; la croissance d'une fonction à l'autre est attendue

Raisons : le plafond de 150 Ko (choix de l'assistant du 19/11, mesure initiale 110,3 Ko dans la PR #14) était presque atteint, 147,7 Ko au 29/11 sur `main`, par des ajouts légitimes : plus gros saut d'une PR, +7,2 Ko (guides d'installation iPhone), puis +4,7 (installation sur téléphone), +4,2 (filtres), +3,1 (photos et édition du groupe) ; relever le plafond à chaque fois l'aurait vidé de son sens. 10 Ko laissent passer le plus gros saut légitime observé et arrêtent une bibliothèque entière. Construire la base dans la CI ajoute une installation et une construction de l'app au job `verifier` (de l'ordre d'une minute, au jugé), sous sa limite de 20 minutes.

Alternatives écartées : relever le plafond absolu (même impasse dans quelques PR) ; une valeur de référence committée et tenue à la main (oubliée ou relevée sans regard) ; la taille de la base lue dans le journal du dernier passage de `main` (dépend d'un passage gardé et de l'API de GitHub).

Coût si faux : une suite de PR moyennes fait grossir la coquille sans arrêt, d'où la mesure absolue gardée au journal, à relire ; l'ouverture hors ligne jusqu'aux soldes, budgétée à part, reste le garde-fou de ce que la personne ressent.
