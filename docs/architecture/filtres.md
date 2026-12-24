# Filtres de la liste

Repères : `src/model/listFilter.ts`, `src/screens/ListFilters.tsx`, `FilterSheet.tsx`, `TagFilterSheet.tsx`, décision [Filtres de la liste](../decisions/filtres-de-la-liste.md).

## Critères

Une fonction pure garde, dans l'ordre de la liste, les opérations que tous les critères posés gardent.

Une dépense est gardée quand l'un des payeurs choisis l'a payée, co-payeurs compris.

Moi comme payeur, choisi dans la feuille, se croise avec « Me concerne » comme tout autre critère : une dépense complète que j'ai avancée sans y avoir de part n'est pas gardée.

Le payeur choisi reste la même personne quand « Ce n'est pas moi » change qui je suis.

« À compléter » (`toComplete`) ne garde que les dépenses à compléter (`isToComplete`) : ni le revenu qui attend l'une d'elles, ni une supprimée, même avec « Avec » ou « Seules ».

Un revenu n'est jamais gardé par qui a payé, même pour qui l'a reçu (`direction`), et l'est par ses concernés ; « Me concerne » garde aussi celui que j'ai reçu sans y avoir de part, les concernés choisis dans la feuille restant ceux qui ont une part ; le type « Revenus » les garde seuls (décision [Revenus](../decisions/revenus.md), point 7).

Concernés (part non nulle) : tous ou au moins un ; titre comparé sans casse ni accents ; montant sur le montant payé de l'opération (le total de son effet, remises retirées), bornes incluses, lues en centimes par `enteredAmountSchema` comme la saisie, une borne illisible ignorée et signalée.

Période gardée sous la forme choisie (`Period` de `src/model/dates.ts` : tout, « 30 jours », « 12 mois », jours du calendrier dont le dernier facultatif), changée en jours par `periodBounds` contre le jour du téléphone (`localDay`, relu à minuit et au retour de l'app au premier plan par `src/screens/useToday.ts`), pour que « 30 jours » reste les 30 derniers jours passé minuit, puis comparée aux jours des opérations (`YYYY-MM-DD`) comme chaînes, bornes incluses.

« 12 mois » (`DEFAULT_PERIOD`) est la période de `NO_FILTER`, d'où partent la liste et les Stats, et n'est pas un filtre posé (`hasAdvanced`, `isActive`) : du lendemain du même jour un an plus tôt (le 28 février pour un 29 février), sans fin, pour qu'une dépense datée plus tard reste dans la liste ; le 25/11/2026, du 26/11/2025.

Sous « À compléter », « 12 mois » ne réduit rien (`effectivePeriod`) : une dépense à compléter attend quelqu'un quel que soit son âge, comme le disent le bandeau et la pastille qui les comptent ; une autre période choisie s'applique.

Sous « 12 mois », `listing` met à part les lignes plus anciennes que gardent les autres filtres (`older` : leur nombre et leur type commun) ; la liste finit alors par l'intitulé « Plus d'un an » et une ligne « N dépenses plus anciennes », dont « Afficher » passe la période à « Tout » (`onShowAll`). Sur des 12 mois vides que suivent des lignes plus anciennes, ni liste vide ni message : la ligne de solde, puis cette ligne seule.

La ligne du bas nomme les opérations plus anciennes comme le bouton de la feuille nomme les siennes, par le même `commonKind` : « dépenses », « remboursements » ou « revenus » quand elles sont toutes de ce type, « résultats » sinon.

Après « Afficher », le focus passe à la première ligne montrée, qui suit les lignes des 12 mois, le bouton disparaissant avec la ligne du bas.

Le calendrier (`DatesSheet.tsx`) tient son choix en brouillon (`src/model/calendar.ts`, grille du mois depuis le lundi, réducteur des appuis), appliqué par son bouton du bas seulement.

## Étiquettes

Repères : décision [Étiquettes des dépenses](../decisions/etiquettes.md), points 4, 7 et 15.

`ListFilter.tags` liste les étiquettes choisies, chacune avec son type, `null` pour « Sans <type> » : le filtre garde le type pour que `keeps` n'ait pas à lire le groupe.

Dès qu'une étiquette est choisie, seules les dépenses restent, jamais un remboursement ni un revenu, même sous le type « Remboursements » (« Aucun résultat ») ; dans un type, une dépense qui a l'une des étiquettes choisies, entre types, une dépense qui satisfait chacun.

« Sans <type> » garde une dépense sans étiquette de ce type que le groupe a encore (`OperationView.tags`, lu par `knownTags`) et compte comme une étiquette du type : avec une étiquette du même type, l'une ou l'autre.

`withKnownTags` retire du filtre une étiquette ou un type que le groupe n'a plus, supprimé par un autre téléphone, et rend le même objet quand rien ne part ; `GroupHome` l'applique une fois au filtre gardé en mémoire, seule source de la liste, de son bandeau et des Stats, qui s'élargissent d'autant sans message.

Dans la feuille, chaque réglage a sa ligne, son nom à gauche et sa valeur à droite ; « Payé par » et « Concernés » y montrent les visages choisis puis « + », « Tous » et « Au moins un » sous la seconde. Le type et la période n'ont pas de titre visible, leur nom restant lu par un lecteur d'écran.

La ligne « Étiquettes », avant les montants, montre les étiquettes choisies (`TagChip` pleines, chacune retirée d'un toucher, ou `ChoiceChip` neutre pour « Sans <type> »), ou « Toutes », et un chevron qui ouvre leur feuille.

La ligne n'existe que si le groupe a une étiquette, archivée comprise, « Sans <type> » gardant sinon toutes les dépenses, ou si un choix reste posé.

La feuille des étiquettes (`TagFilterSheet`), une `dialog` par-dessus celle des filtres, porte une recherche (`searchTags`, archivées comprises, sans « Sans <type> », oubliée à la fermeture), puis une section par type (`TagTypeName`) : ses étiquettes par nom, ses archivées après elles marquées « archivée », « Sans <type> » à la fin ; chaque toucher s'applique aussitôt, « OK », Échap ou le fond la ferment.

La ligne et le résumé de la liste ordonnent les choix par type, puis par nom, « Sans <type> » en dernier (`typedChoices`) ; le résumé montre chacun après « Concernés », avec une icône d'étiquette, dans la teinte de son type (« Sans <type> » en neutre).

## Supprimées

La ligne « Supprimées » de la feuille, sous le type, choisit `ListFilter.deleted` : « Cachées » (`hidden`, par défaut, remis par « Tout effacer » et la croix du résumé), « Avec » (`with`) ou « Seules » (`only`) ; « Avec » et « Seules » comptent comme un critère de la feuille, qui fait passer des pastilles au résumé (décision [Détail et historique](../decisions/detail-et-historique.md), point 10).

Seules s'y montrent les opérations qu'un membre a supprimées, dont la version courante est une suppression avec auteur (`deletedOperations`, `src/model/history.ts`) ; une suppression sans auteur, écrite par l'import Tricount, reste toujours cachée, l'opération restant ouverte par son adresse et son historique.

Une supprimée se lit à sa dernière version vivante, dans l'historique du téléphone : tant que ses versions ne sont pas toutes lues, le téléphone ne connaît que sa suppression et ne la montre pas. `GroupHome` ne les calcule que pour la liste, quand le réglage n'est pas sur « Cachées » ; les Stats, qui l'ignorent, ne les lisent jamais.

Une opération qu'une révision encore en attente d'envoi garde vivante reste une vivante, même quand le serveur dit qu'un autre téléphone l'a supprimée depuis : elle n'apparaît jamais aussi en supprimée.

Les autres critères s'appliquent à cette dernière version vivante (titre, montant, jour, payeurs, concernés, type), et `listing` (`src/model/listFilter.ts`) fusionne vivantes et supprimées gardées dans l'ordre de la liste (`listOrder` : jour, puis ordre de saisie).

Une supprimée est une carte estompée, titre barré, avec l'avatar estompé de qui l'a supprimée et « Supprimée par Basile, dim. 22 nov. » (« par moi », « Supprimé » pour un remboursement, sans jour quand la suppression n'a pas d'heure), sans rien à droite ; son toucher ouvre son détail ([detail.md](detail.md)).

Un revenu supprimé avec sa dépense est listé à son propre jour, « Supprimé avec « Chalet » », avec l'avatar de qui a supprimé la dépense ; il l'est aussi, sans avatar, quand l'import l'a supprimée, alors que cette dépense reste absente de la liste.

Le résumé la dit par une étiquette « Avec les supprimées » ou « Seules les supprimées », icône corbeille, en couleur de danger, après celle du type ; le bouton de la feuille compte toutes les lignes affichées, supprimées comprises.

## Chiffres au-dessus de la liste

Sans filtre, `listHeading` donne mon solde sur tout le groupe (file d'envoi comprise, comme l'écran Soldes, vers lequel la ligne mène), masqué sur un groupe sans opération, mais gardé sur des 12 mois vides que suivent des opérations plus anciennes (`BalanceLine`).

Filtrée, elle donne le total des dépenses gardées, leur nombre dans son libellé, et ma part, à la même place quel que soit le filtre ; rien sur une liste vide (décision [Statistiques](../decisions/statistiques.md)).

Sans dépense affichée, remboursements et revenus ont chacun leur ligne, leur nombre et leur total (`apartFigures`), jamais additionnés, sans ma part.

L'en-tête ne compte jamais une supprimée : quand des supprimées sont affichées, son libellé devient « Total · 3 dépenses, hors supprimées » ; avec « Seules », aucune vivante, aucun chiffre.

Les dépenses à compléter affichées (`toComplete` de `listing`) n'entrent dans aucun de ces chiffres et n'y sont pas mentionnées. Quand rien d'affiché ne compte, l'en-tête dit la somme de ce qui en a été payé et leur nombre, sans ma part (`waiting`). Un revenu qui attend sa dépense n'y est ni compté ni additionné, et n'a pas d'en-tête seul.

Les sommes viennent de `spendingFigures` (`src/model/figures.ts`), qui ne lit que l'effet et ne garde que `countsAsSpending`, en centimes entiers, pour un membre donné : réutilisable par toute statistique ; ce qu'il a payé est son paiement, et ce qu'il a avancé pour les autres ce qui dépasse sa part, dépense par dépense, rien pour un co-payeur qui a payé moins que sa part (`paidForOthers`, qu'aucun écran n'affiche et qui contrôle les montants par partenaire des statistiques dans `stats.test.ts`).

Une remise qui met la part d'un payeur en dessous de zéro compte comme avancée pour les autres (décision [Import de ticket](../decisions/import-de-ticket.md)), comme sur la ligne de la liste : 20,00 € pour trois, payés 5,00 € par Alice avec un code de 15,00 € pour elle seule, donnent 13,33 € avancés pour les autres, au-delà de ses 5,00 € payés.

## Mémoire et écran

Les filtres vivent en mémoire de l'app, par jeton du lien (`listFilterMemory.ts`, une `Map` fournie par `App`) : gardés tant que l'app est ouverte, d'un écran ou d'un groupe à l'autre, jamais écrits sur le téléphone, une réouverture repartant de « 12 mois » ; aucune période retenue n'est donc à reprendre d'une version à l'autre.

Dans la feuille, « 12 mois » est encadré sans croix tant qu'aucune autre période n'est choisie ; la croix d'une autre, un second toucher sur elle, « Effacer » puis « Revenir aux 12 mois » dans le calendrier, « Tout effacer » et la croix du résumé y ramènent. « Tout » se nomme « Tout l'historique » dans le résumé (`periodTag`), « 12 mois » n'y a pas d'étiquette.

Les pastilles « Me concerne » et « À compléter » se pressent et se relâchent chacune seule.

« À compléter » porte le nombre des dépenses à compléter du groupe, sauf à zéro ou sous « Me concerne », qui peut en garder moins.

Sous 24rem de large, les pastilles se resserrent pour tenir avec « Filtres », icône seule en tête, sur un écran de 360 px.

Le résumé est une seule pastille : il montre les premiers filtres que sa ligne tient, le premier toujours, abrégé s'il le faut, et compte les autres dans « +N » (`fitting`, `src/model/fit.ts`), sur leurs largeurs mesurées à chaque changement de filtre ou de largeur.

« Tout effacer » n'est dans la feuille que si un filtre est posé ; touché, il disparaît et donne le focus au bouton du bas.

Pastilles ou résumé dans le bandeau de la liste, dans celui des statistiques « Filtres » puis le choix de la personne, ou le choix de la personne puis le résumé (`chromeOf(...).filters`, prop `below` de `Layout`) ; feuille, grille des membres et calendrier en `dialog` modaux, grille et calendrier par-dessus la feuille ; chaque changement de la feuille s'applique aussitôt, la grille seulement à « Valider ».

## Tests

Modèle : `fit.test.ts` (« +N »), `listFilter.test.ts` (réglage, supprimées gardées à leur dernière version vivante, fusion par jour, en-tête « hors supprimées » qui ne les compte pas, rien avec « Seules » ; étiquettes : l'une ou l'autre dans un type, les deux entre types, « Sans <type> », remboursement exclu, `withKnownTags`), `tags.test.ts` (`typedChoices`, `lowerFirst`), `history.test.ts` (`deletedOperations` : suppression par un membre, dans la file, par l'import, opération restaurée, historique pas encore lu).

Écran (`ListFilters.test.tsx`) : réglage de la feuille, ligne barrée et son détail, étiquette du résumé, « Tout effacer » ; ligne « Étiquettes » absente sans étiquette, choix, recherche, résumé, Stats sous le même filtre, type supprimé ailleurs retiré du filtre, feuille des étiquettes gardée ouverte quand son dernier choix part dans un groupe resté sans étiquette ; soldes, résumé de Mes groupes et Stats inchangés avec « Avec », réglage gardé au retour des Stats. Bout en bout (`stats.spec.ts`) : en-tête « hors supprimées » et Stats égaux au calcul de référence avec une supprimée par un membre et une par l'import ajoutées au groupe de démo.

« 12 mois », modèle : `dates.test.ts` (bornes : passage d'année, 29 février, sans fin), `listFilter.test.ts` (départ sans être posé, lignes plus anciennes comptées sous les autres filtres, aucune sous une autre période, solde gardé sur des 12 mois vides, dépense à compléter ancienne gardée sous « À compléter »).

« 12 mois », écran (`ListFilters.test.tsx`) : encadré sans croix, « 30 jours » et « Tout » ramenés à lui par leur croix ou un second toucher, calendrier vidé qui y ramène ; bas de liste « Plus d'un an » (nombre, pastilles et solde gardés, « Afficher » qui pose « Tout l'historique », croix du résumé qui y revient, focus sur la première ligne montrée, nombre qui suit « Me concerne », mot qui suit le type, aucune ligne sous une recherche qui n'en garde pas). Bout en bout (`filters.spec.ts`) : lignes des 12 mois et plus anciennes égales au corpus, « Afficher » puis la croix.

Les specs de bout en bout prennent le `test` de `tests/app.ts`, qui met chaque contexte du navigateur, celui du test et ceux qu'il ouvre pour un second téléphone, au 24/11/2026, l'heure avançant de là : « 12 mois » garde le corpus entier quel que soit le jour où elles tournent. Les budgets de performance gardent le `test` de Playwright et l'heure réelle : son horloge simule aussi `performance.now`, qui fausse leurs mesures (ouverture hors ligne lue à 1 200 ms au lieu de moins de 550). De même `update.spec.ts`, qui ne lit aucune liste du groupe : sous cette horloge, la page n'a plus l'entrée de première peinture que l'un de ses tests mesure. Un instant comparé à ce qu'écrit l'app se lit dans la page (`page.evaluate`), pas dans le processus du test.

Bout en bout (`etiquettes-filtres.spec.ts`, groupe `tags-filters`, étiquettes de `seedTags`) : Rallye dans la liste, le résumé et les Stats, l'archivée Livraison, « Sans catégorie » sur toutes les dépenses du groupe de démo, aucun résultat parmi les remboursements.

Captures : `liste-plus-d-un-an` ; `filtres-supprimees-feuille`, `liste-avec-supprimees`, `liste-seules-supprimees`, `liste-avec-supprimees-sombre` ; `filtres-etiquettes-ligne`, `filtres-etiquettes-choix`, `filtres-etiquettes-choix-sombre`, `filtres-etiquettes-resume` (sur les étiquettes de `withTags`).
