# Statistiques

Repères : onglet Stats, `/statistiques`, `src/screens/Statistics.tsx`, `src/model/stats.ts`, décision [Statistiques](../decisions/statistiques.md).

Un écran à blocs (`StatsCard` : titre, légende de ses couleurs), calculés sur les opérations que garde le filtre de la liste, le même objet tenu par `GroupHome` et passé en prop, file d'envoi comprise ; le filtre reste le mien (« Me concerne », « Payé par moi ») quelle que soit la personne regardée, qui ne change que la part et le payé affichés.

Sans pastilles, tout filtre posé s'y montre en étiquettes (`isActive`).

La personne, tenue par `GroupHome` (gardée d'un onglet à l'autre et en ouvrant une dépense, remise à moi avec un autre groupe ou à la réouverture de l'app, absente de l'adresse), se choisit dans une grille d'avatars (`MemberGrid`, ordre de la saisie) ; un membre parti redonne moi.

Chiffres clés : `spendingFigures`, comme l'en-tête de la liste, et le pourcentage de la part en entiers (`sharePercent`, « moins de 1 % » au-dessus de zéro). Dates dites : bornes de la période, une fin après aujourd'hui arrêtée à aujourd'hui ou à la dernière dépense gardée, sinon depuis la première dépense gardée (`statsSpan`).

Mois par mois (`monthlySpending`) : chaque mois de ces dates, à zéro sans dépense, la somme des mois égale au total et à la part, au centime.

Graphique en SVG dessiné à la largeur mesurée de la carte, 24 mois au plus à la fois, au-delà défilement horizontal calé sur le dernier, échelle et pic en euros entiers (`chartTicks`, `formatWholeEuros`), caché aux lecteurs d'écran, qui lisent un tableau masqué au centime, celui que relit aussi le test de bout en bout.

Couleurs des graphiques en variables (`--chart-paid` bleu, ce qu'un membre a payé ; `--chart-share` orange, une part ; `--chart-rest` gris, le reste du groupe, fond qui s'efface plutôt que série), une variante par thème.
