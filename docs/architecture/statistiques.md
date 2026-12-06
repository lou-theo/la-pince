# Statistiques

Repères : onglet Stats, `/statistiques`, `src/screens/Statistics.tsx`, `src/model/stats.ts`, décision [Statistiques](../decisions/statistiques.md).

## Filtre et personne regardée

Un écran à blocs (`StatsCard` : titre, légende de ses couleurs), calculés sur les opérations que garde le filtre de la liste, le même objet tenu par `GroupHome` et passé en prop, file d'envoi comprise ; le filtre reste le mien (« Me concerne », « Payé par moi ») quelle que soit la personne regardée, qui ne change que la part et le payé affichés.

Sans pastilles, tout filtre posé s'y montre en étiquettes (`isActive`).

Les Stats ignorent le réglage des supprimées ([filtres.md](filtres.md)) : elles lisent le filtre sans lui (`withoutDeleted`), n'en montrent ni l'étiquette ni la ligne de la feuille, et le gardent pour le retour à la liste, « Tout effacer » et la croix compris.

La personne, tenue par `GroupHome` (gardée d'un onglet à l'autre et en ouvrant une dépense, remise à moi avec un autre groupe ou à la réouverture de l'app, absente de l'adresse), se choisit dans une grille d'avatars (`MemberGrid`, ordre de la saisie) ; un membre parti redonne moi.

## Chiffres clés et mois par mois

Chiffres clés : `spendingFigures`, comme l'en-tête de la liste, et le pourcentage de la part en entiers (`sharePercent`, « moins de 1 % » au-dessus de zéro, borné de 0 à 100 quand des remises mettent la part en dessous de zéro ou au-delà du total). Dates dites : bornes de la période, une fin après aujourd'hui arrêtée à aujourd'hui ou à la dernière dépense gardée, sinon depuis la première dépense gardée (`statsSpan`).

Mois par mois (`monthlySpending`) : chaque mois de ces dates, à zéro sans dépense, la somme des mois égale au total et à la part, au centime.

Graphique en SVG dessiné à la largeur mesurée de la carte, 24 mois au plus à la fois, au-delà défilement horizontal calé sur le dernier, échelle et pic en euros entiers (`chartTicks`, `formatWholeEuros`), caché aux lecteurs d'écran, qui lisent un tableau masqué au centime, celui que relit aussi le test de bout en bout.

La barre d'un mois donne à la part de 0 au total du mois (`chartShare`) : une part que des remises mettent en dessous de zéro n'en a pas, une part au-dessus du total (les remises des autres) prend toute la barre ; le tableau masqué garde la part au centime.

## Trois blocs

Trois blocs ensuite (`src/screens/StatsBlocks.tsx`), calculés en une passe par `blockFigures`, qui ne garde que `countsAsSpending` : « Qui a payé, pour quelle part », par membre ce qu'il a payé (son paiement, co-payeurs compris) et sa part, la somme des payés et celle des parts égales au total.

« Avec qui je partage le plus », pour la personne regardée P et chaque autre membre X, les dépenses en commun (P et X y ont tous deux une part non nulle), ce que P a payé pour X et ce que X a payé pour P.

« La taille des dépenses », leur nombre par tranche du total en centimes, borne basse incluse (moins de 10 €, 10 à 25, 25 à 50, 50 à 100, 100 € et plus), la dépense du milieu (moyenne des deux du milieu pour un nombre pair) et la moyenne, au demi-centime supérieur, pourcentages des tranches aux plus forts restes pour faire 100 (`countPercents`).

Ce qu'un membre a payé pour un autre se lit dépense par dépense (`advances`) : chaque membre qui a payé plus que sa part (prêteur) a avancé la différence à ceux qui ont payé moins que la leur (débiteurs) ; prêteur après prêteur, chacun répartit ce qu'il a avancé au prorata de ce qui manque encore à chaque débiteur, au centime par les plus forts restes, l'égalité tournant d'un débiteur au suivant à chaque prêteur, le dernier soldant ce qui reste ; avec un seul payeur, c'est la part de chaque autre membre.

Une remise compte comme de l'argent avancé pour les autres (`advances` lit le paiement moins la part) : un membre qu'elle met en dessous de zéro avance ce qui lui est dû, même sans avoir payé, et un payeur qui en a une avance plus que son paiement.

Ce que P a payé pour tous les autres égale ainsi le « payé pour les autres » de `spendingFigures`, sauf ce qu'une remise lui fait avancer sur une dépense où il n'a rien payé, que `spendingFigures` ne compte pas, et ce que les autres ont payé pour P ce qui lui manquait dépense par dépense, au centime.

Une ligne s'affiche dès qu'un de ses chiffres est non nul, la personne regardée toujours dans le premier bloc ; tri par montant payé, puis part, puis ordre du groupe, et par dépenses en commun, puis somme des deux montants, puis ordre du groupe ; huit puis cinq lignes, la personne regardée remplaçant la dernière si elle vient plus loin (`firstRows`), puis un bouton « Voir les N membres » qui déplie sur place.

Barres en CSS, une échelle par bloc (le plus grand des deux montants du bloc), au moins 2 px au-dessus de zéro, aucune à zéro ni en dessous, montants affichés en euros entiers, « moins de 1 € » sous 50 centimes à côté d'une barre, la place des montants réservée selon le plus long du bloc ; tableau masqué au centime par bloc (`StatsTable`), les barres cachées aux lecteurs d'écran.

## Couleurs

Couleurs des graphiques en variables (`--chart-paid` bleu, ce qu'un membre a payé ; `--chart-share` orange, une part ; `--chart-rest` gris, le reste du groupe, fond qui s'efface plutôt que série ; `--chart-size-0` à `--chart-size-4`, rampe du vert de la marque des petites aux grosses dépenses, foncée vers la fin en clair, claire vers la fin en sombre), une variante par thème.

## Tests

### Bout en bout

Repères : `tools/e2e/tests/stats.spec.ts`, `tools/e2e/src/reference.ts`, `tools/e2e/tests/figures.ts` (lecture de l'en-tête et de l'onglet).

En-tête de la liste et onglet Stats : chaque chiffre, tableaux masqués compris, égal au centime à un calcul de référence fait sur l'export du corpus lui-même, sans le cœur ni le modèle de l'app, ancré par quelques chiffres connus du groupe (`reference.test.ts`) ; textes des chiffres compris (première ou troisième personne, dates couvertes).

Cas joués : deux membres « moi » et d'autres membres regardés (dont une part sous 1 % et un membre sans aucune dépense dans la période), sans filtre puis avec « Me concerne », « Payé par moi », les deux, une recherche, des dates, « 30 jours » et une combinaison avec « Cette année », chaque filtre sur l'un des deux membres ; le filtre posé dans un onglet relu dans l'autre ; horloge figée, le corpus finissant le 25/11/2026.

Le corpus n'a qu'un payeur par opération : dans l'en-tête et les Stats, la répartition entre co-payeurs n'est couverte de bout en bout que par l'aller et retour de [historique.md](historique.md) (en-tête et chiffres clés), le reste par les tests de l'app.
