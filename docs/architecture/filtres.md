# Filtres de la liste

Repères : `src/model/listFilter.ts`, `src/screens/ListFilters.tsx`, `FilterSheet.tsx`, décision [Filtres de la liste](../decisions/filtres-de-la-liste.md).

## Critères

Une fonction pure garde, dans l'ordre de la liste, les opérations que tous les critères posés gardent.

« Payé par moi » n'est que la liste des payeurs réduite à moi, et une dépense est gardée quand l'un des payeurs choisis l'a payée, co-payeurs compris ; pressé avec « Me concerne », il garde ce qui me concerne ou ce que j'ai payé (une avance sans part comprise), les autres critères se cumulant.

Concernés (part non nulle) : tous ou au moins un ; titre comparé sans casse ni accents ; montant sur le total de l'opération, bornes incluses, lues en centimes par `enteredAmountSchema` comme la saisie, une borne illisible ignorée et signalée.

Période gardée sous la forme choisie (`Period` de `src/model/dates.ts` : tout, « 30 jours », « Cette année », jours du calendrier dont le dernier facultatif), changée en jours par `periodBounds` contre le jour du téléphone (`localDay`, relu à minuit et au retour de l'app au premier plan par `src/screens/useToday.ts`), pour que « 30 jours » reste les 30 derniers jours passé minuit, puis comparée aux jours des opérations (`YYYY-MM-DD`) comme chaînes, bornes incluses.

Le calendrier (`DatesSheet.tsx`) tient son choix en brouillon (`src/model/calendar.ts`, grille du mois depuis le lundi, réducteur des appuis), appliqué par son bouton du bas seulement.

## Chiffre au-dessus de la liste

Au-dessus de la liste, `listHeading` donne, sans filtre, mon solde sur tout le groupe (file d'envoi comprise, comme l'écran Soldes, vers lequel la ligne mène), masqué sur un groupe sans opération ; filtrée, un gros chiffre que seuls les critères de personnes choisissent (`headlineFocus` : « J'ai payé », « Ma part » ou « Total »), les autres critères ne faisant que réduire l'ensemble compté, ou les remboursements et leur total quand rien d'affiché ne compte comme dépense ; rien sur une liste vide (décision [Statistiques](../decisions/statistiques.md)).

Les sommes viennent de `spendingFigures` (`src/model/figures.ts`), qui ne lit que l'effet et ne garde que `countsAsSpending`, en centimes entiers, pour un membre donné : réutilisable par toute statistique ; ce qu'il a payé est son paiement, et ce qu'il a avancé pour les autres ce qui dépasse sa part, dépense par dépense, rien pour un co-payeur qui a payé moins que sa part.

## Mémoire et écran

Les filtres vivent en mémoire de l'app, par jeton du lien (`listFilterMemory.ts`, une `Map` fournie par `App`) : gardés tant que l'app est ouverte, d'un écran ou d'un groupe à l'autre, jamais écrits sur le téléphone.

Pastilles ou résumé dans le bandeau de la liste, choix de la personne puis « Filtres » ou le résumé dans celui des statistiques (`chromeOf(...).filters`, prop `below` de `Layout`) ; feuille, grille des membres et calendrier en `dialog` modaux, grille et calendrier par-dessus la feuille ; chaque changement de la feuille s'applique aussitôt, la grille seulement à « Valider ».
