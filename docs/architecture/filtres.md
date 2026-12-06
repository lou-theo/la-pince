# Filtres de la liste

Repères : `src/model/listFilter.ts`, `src/screens/ListFilters.tsx`, `FilterSheet.tsx`, décision [Filtres de la liste](../decisions/filtres-de-la-liste.md).

## Critères

Une fonction pure garde, dans l'ordre de la liste, les opérations que tous les critères posés gardent.

« Payé par moi » n'est que la liste des payeurs réduite à moi, et une dépense est gardée quand l'un des payeurs choisis l'a payée, co-payeurs compris ; pressé avec « Me concerne », il garde ce qui me concerne ou ce que j'ai payé (une avance sans part comprise), les autres critères se cumulant.

Concernés (part non nulle) : tous ou au moins un ; titre comparé sans casse ni accents ; montant sur le montant payé de l'opération (le total de son effet, remises retirées), bornes incluses, lues en centimes par `enteredAmountSchema` comme la saisie, une borne illisible ignorée et signalée.

Période gardée sous la forme choisie (`Period` de `src/model/dates.ts` : tout, « 30 jours », « Cette année », jours du calendrier dont le dernier facultatif), changée en jours par `periodBounds` contre le jour du téléphone (`localDay`, relu à minuit et au retour de l'app au premier plan par `src/screens/useToday.ts`), pour que « 30 jours » reste les 30 derniers jours passé minuit, puis comparée aux jours des opérations (`YYYY-MM-DD`) comme chaînes, bornes incluses.

Le calendrier (`DatesSheet.tsx`) tient son choix en brouillon (`src/model/calendar.ts`, grille du mois depuis le lundi, réducteur des appuis), appliqué par son bouton du bas seulement.

## Supprimées

La ligne « Supprimées » de la feuille, sous le type, choisit `ListFilter.deleted` : « Cachées » (`hidden`, par défaut, remis par « Tout effacer » et la croix du résumé), « Avec » (`with`) ou « Seules » (`only`) ; « Avec » et « Seules » comptent comme un critère de la feuille, qui fait passer des pastilles au résumé (décision [Détail et historique](../decisions/detail-et-historique.md), point 10).

Seules s'y montrent les opérations qu'un membre a supprimées, dont la version courante est une suppression avec auteur (`deletedOperations`, `src/model/history.ts`) ; une suppression sans auteur, écrite par l'import Tricount, reste toujours cachée, l'opération restant ouverte par son adresse et son historique.

Une supprimée se lit à sa dernière version vivante, dans l'historique du téléphone : tant que ses versions ne sont pas toutes lues, le téléphone ne connaît que sa suppression et ne la montre pas. `GroupHome` ne les calcule que pour la liste, quand le réglage n'est pas sur « Cachées » ; les Stats, qui l'ignorent, ne les lisent jamais.

Une opération qu'une révision encore en attente d'envoi garde vivante reste une vivante, même quand le serveur dit qu'un autre téléphone l'a supprimée depuis : elle n'apparaît jamais aussi en supprimée.

Les autres critères s'appliquent à cette dernière version vivante (titre, montant, jour, payeurs, concernés, type), et `listing` (`src/model/listFilter.ts`) fusionne vivantes et supprimées gardées dans l'ordre de la liste (`listOrder` : jour, puis ordre de saisie).

Une supprimée est une carte estompée, titre barré, avec l'avatar estompé de qui l'a supprimée et « Supprimée par Basile, dim. 22 nov. » (« par moi », « Supprimé » pour un remboursement, sans jour quand la suppression n'a pas d'heure), et « Supprimée » à droite à la place de ma part ; son toucher ouvre son détail ([detail.md](detail.md)).

Le résumé la dit par une étiquette « Avec les supprimées » ou « Seules les supprimées », icône corbeille, en couleur de danger, après celle du type ; le bouton de la feuille compte toutes les lignes affichées, supprimées comprises.

## Chiffre au-dessus de la liste

Au-dessus de la liste, `listHeading` donne, sans filtre, mon solde sur tout le groupe (file d'envoi comprise, comme l'écran Soldes, vers lequel la ligne mène), masqué sur un groupe sans opération ; filtrée, un gros chiffre que seuls les critères de personnes choisissent (`headlineFocus` : « J'ai payé », « Ma part » ou « Total »), les autres critères ne faisant que réduire l'ensemble compté, ou les remboursements et leur total quand rien d'affiché ne compte comme dépense ; rien sur une liste vide (décision [Statistiques](../decisions/statistiques.md)).

L'en-tête ne compte que les opérations vivantes de `listing` (`live`), jamais une supprimée : quand des supprimées sont affichées, son libellé devient « Total, hors supprimées » (« Ma part, hors supprimées », etc.), sa ligne de détails gardée ; avec « Seules », aucune vivante, aucun chiffre.

Les sommes viennent de `spendingFigures` (`src/model/figures.ts`), qui ne lit que l'effet et ne garde que `countsAsSpending`, en centimes entiers, pour un membre donné : réutilisable par toute statistique ; ce qu'il a payé est son paiement, et ce qu'il a avancé pour les autres ce qui dépasse sa part, dépense par dépense, rien pour un co-payeur qui a payé moins que sa part.

Une remise qui met la part d'un payeur en dessous de zéro compte comme avancée pour les autres (décision [Import de ticket](../decisions/import-de-ticket.md)), comme sur la ligne de la liste : 20,00 € pour trois, payés 5,00 € par Alice avec un code de 15,00 € pour elle seule, donnent « dont 13,33 € pour les autres », au-delà de ses 5,00 € payés.

## Mémoire et écran

Les filtres vivent en mémoire de l'app, par jeton du lien (`listFilterMemory.ts`, une `Map` fournie par `App`) : gardés tant que l'app est ouverte, d'un écran ou d'un groupe à l'autre, jamais écrits sur le téléphone.

Pastilles ou résumé dans le bandeau de la liste, choix de la personne puis « Filtres » ou le résumé dans celui des statistiques (`chromeOf(...).filters`, prop `below` de `Layout`) ; feuille, grille des membres et calendrier en `dialog` modaux, grille et calendrier par-dessus la feuille ; chaque changement de la feuille s'applique aussitôt, la grille seulement à « Valider ».

## Tests

Modèle : `listFilter.test.ts` (réglage, supprimées gardées à leur dernière version vivante, fusion par jour, en-tête « hors supprimées » qui ne les compte pas, rien avec « Seules »), `history.test.ts` (`deletedOperations` : suppression par un membre, dans la file, par l'import, opération restaurée, historique pas encore lu).

Écran (`ListFilters.test.tsx`) : réglage de la feuille, ligne barrée et son détail, étiquette du résumé, « Tout effacer » ; soldes, résumé de Mes groupes et Stats inchangés avec « Avec », réglage gardé au retour des Stats. Bout en bout (`stats.spec.ts`) : en-tête « Total, hors supprimées » et Stats égaux au calcul de référence avec une supprimée par un membre et une par l'import ajoutées au groupe de démo.

Captures : `filtres-supprimees-feuille`, `liste-avec-supprimees`, `liste-seules-supprimees`, `liste-avec-supprimees-sombre`.
