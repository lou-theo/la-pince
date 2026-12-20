# Statistiques

Repères : onglet Stats, `/statistiques`, `src/screens/Statistics.tsx`, `src/model/stats.ts`, décision [Statistiques](../decisions/statistiques.md).

## Filtre et personne regardée

Un écran à blocs (`StatsCard` : titre, légende de ses couleurs), calculés sur les opérations que garde le filtre de la liste, le même objet tenu par `GroupHome` et passé en prop, file d'envoi comprise ; le filtre reste le mien (« Me concerne », moi comme payeur) quelle que soit la personne regardée, qui ne change que la part et le payé affichés.

Sous « À compléter », rien de ce que garde le filtre ne compte : l'onglet le dit à la place de ses blocs, avec un bouton qui retire ce filtre seul et rend le focus à celui qui ouvre les filtres.

Sans pastilles, tout filtre posé s'y montre en étiquettes (`isActive`) ; « 12 mois », période de départ commune avec la liste ([filtres.md](filtres.md)), n'en est pas un.

Les Stats ignorent le réglage des supprimées ([filtres.md](filtres.md)) : elles lisent le filtre sans lui (`withoutDeleted`), n'en montrent ni l'étiquette ni la ligne de la feuille, et le gardent pour le retour à la liste, « Tout effacer » et la croix compris.

La personne, tenue par `GroupHome` (gardée d'un onglet à l'autre et en ouvrant une dépense, remise à moi avec un autre groupe ou à la réouverture de l'app, absente de l'adresse), se choisit dans une grille d'avatars (`MemberGrid`, ordre de la saisie) ; un membre parti redonne moi.

## Chiffres clés et mois par mois

Chiffres clés : `spendingFigures`, comme l'en-tête de la liste, et le pourcentage de la part en entiers (`sharePercent`, « moins de 1 % » au-dessus de zéro, borné de 0 à 100 quand des remises mettent la part en dessous de zéro ou au-delà du total). Dates dites : sous « 12 mois », « N dépenses sur les 12 derniers mois » ; sinon bornes de la période, une fin après aujourd'hui arrêtée à aujourd'hui ou à la dernière dépense gardée, sinon depuis la première dépense gardée (`statsSpan`).

Sous « 12 mois », les dates couvertes partent de la première dépense gardée quand elle vient après le début des 12 mois, pour qu'un groupe jeune n'ait pas de mois vides devant les siens ; sans fin, comme la période. Sans dépense dans les 12 mois ni autre filtre, l'onglet dit « Aucune dépense sur les 12 derniers mois. ».

Mois par mois (`monthlySpending`) : chaque mois de ces dates, à zéro sans dépense, la somme des mois égale au total et à la part, au centime.

Graphique en SVG dessiné à la largeur mesurée de la carte, 24 mois au plus à la fois, au-delà défilement horizontal calé sur le dernier, échelle en euros entiers (`chartTicks`, `formatWholeEuros`), caché aux lecteurs d'écran, qui lisent un tableau masqué au centime, celui que relit aussi le test de bout en bout.

Sous les barres, la lettre de chaque mois, ou son nom court à six mois ou moins, et son année sous le premier mois et sous chaque janvier (`monthLabels`), aucune quand tous les mois sont de l'année en cours.

Une année suivie de celle d'un janvier finit sur le centre de sa barre plus 12 px (une demi-année, mesurée sur une capture) quand la place le permet, plus à gauche sinon, pour finir 5 px avant elle ; dès 11 mois sur la largeur d'un téléphone, celle du premier mois passe ainsi sur le pied vide de l'échelle. Au-delà de 24 mois, le graphique défile calé sur le dernier, et le premier mois en vue n'a d'année que s'il est un janvier.

La barre d'un mois donne à la part de 0 au total du mois (`chartShare`) : une part que des remises mettent en dessous de zéro n'en a pas, une part au-dessus du total (les remises des autres) prend toute la barre ; le tableau masqué garde la part au centime.

## Toucher les graphiques

Repères : `src/screens/chartTouch.tsx`, `src/model/statsLinks.ts`, décision [Statistiques](../decisions/statistiques.md), point 17.

Un seul état pour l'onglet (`ChartTouchProvider`, dans `Statistics`) : le graphique (`ChartId`) et la clé de l'élément touché, avec le filtre et la personne sous lesquels il l'a été ; un autre filtre ou une autre personne l'oublie sans effet, et un graphique ne lit sa clé que si elle est parmi ses éléments affichés.

`useChartTouch` donne à un graphique l'élément touché et les props du bouton de chaque élément : `aria-pressed`, un seul arrêt de tabulation par graphique (l'élément touché, sinon le premier), les flèches de son sens qui passent au suivant en le touchant ; `useChartSelection` donne l'accès nu (élément touché, toucher une clé) à un graphique qui choisit sans un bouton par élément.

On lâche l'élément par un `click` hors de tout ce qui porte `data-chart-touch` (boutons, ligne touchée, ligne de lecture, lien), écouté sur le document tant qu'un élément est touché : un défilement, qui ne fait pas de `click`, ne lâche rien ; par Échap aussi.

Le lien (`StatsLink`, `useStatsLink`) pose son filtre par `setFilter` de `GroupHome` puis ouvre la liste par un `Link` de wouter, une entrée d'historique ajoutée ; masqué quand son nombre vaut 0.

Filtre d'un lien (`linkFilter`) : le filtre de la liste, réglage des supprimées compris, avec Type : Dépenses, « seules » des supprimées remis à « masquées », et le critère de la cible : des jours ou un mois croisés avec les bornes de la période posée (`periodBounds`), ou un payeur à la place des payeurs posés. Sous `all` (les soldes), tout part de `NO_FILTER` (aucun critère, « 12 mois », supprimées masquées) au lieu du filtre posé, avec le seul critère de la cible, des jours qui atteignent aujourd'hui s'ouvrant sans fin.

Des membres concernés (`involved`), en mode « tous », s'ajoutent à ceux posés en mode « tous » ou à un seul posé, et remplacent sinon ceux posés en mode « au moins un ».

Des bornes de montant (`amounts`), en centimes et comprises, gardent le plus grand des minimums et le plus petit des maximums contre les bornes posées ; une borne posée qui borne autant ou plus reste telle que saisie, sinon celle du lien s'écrit comme la feuille la lit (`centsToInput`).

Des étiquettes d'un type (`tags`), `null` pour « Sans <type> », remplacent celles choisies de ce type, les autres types restant posés.

Une taille de dépense devient des bornes (`sizeTarget`) : sa borne basse et la suivante moins un centime (« 25 à 50 € » de 25,00 à 49,99 €), sans minimum pour la première, sans maximum pour la dernière ; la liste compare son montant payé, égal au total d'une dépense que compte la taille.

Nombre d'un lien (`linkCount`) : les dépenses de `view.operations` que garde ce filtre, ou toutes ses opérations sous `all`, sans les supprimées, soit ce que compte l'en-tête de la liste ouverte, même quand le payeur remplacé élargit la liste.

Mois par mois : un bouton transparent par mois, de la largeur de son pas et de toute la hauteur, posé sur le SVG dans la boîte qui défile, nommé par le mois et son année. Le mois touché est encadré à 4 px de sa barre (moins quand les barres sont plus serrées, pour que le cadre et son trait restent dans son mois), les autres à 35 % d'opacité, sa lettre en gras ; aucun montant n'est écrit au-dessus des barres, la place gardée au-dessus de la plus haute recevant la ligne de lecture.

La ligne de lecture, au-dessus du graphique et annoncée par `aria-live`, existe vide tant qu'aucun mois n'est touché ; elle dit le mois avec son année, le total et la part de la personne regardée au centime, ou « aucune dépense », puis le lien « Ses N dépenses ». Le nom d'un mois que coupe la période reste entier, l'étiquette de dates de la liste ouverte disant ses jours.

La ligne de lecture d'un mois a au moins la hauteur de son lien, présent ou non ; quand le texte du mois et le lien ne tiennent pas sur une ligne, le lien passe dessous et la ligne grandit.

Qui a payé : chaque ligne est un bouton, nommé par le membre et ses deux montants au centime. Touchée, elle est encadrée, le cadre débordant de la liste de son propre retrait pour que son contenu ne bouge pas, les autres pâlissent, ses montants passent au centime (la place réservée aux montants de tout le bloc s'élargit à ceux-ci, pour que les barres gardent une même échelle) et le lien vers les dépenses que le membre a payées vient sous elle.

Avec qui je partage : chaque ligne est un bouton comme celles de « Qui a payé », nommé par la personne, ses dépenses en commun et ses deux montants au centime, et touchée de même ; son lien ouvre les dépenses où la personne regardée et la personne touchée ont toutes deux une part, « Voir nos N dépenses en commun » quand l'une des deux est moi, « Voir leurs N dépenses en commun » sinon.

La taille des dépenses : chaque ligne est un bouton nommé par sa taille, son nombre et son pourcentage ; touchée, elle est encadrée comme les lignes de personnes, son texte en gras, et « Voir ces N dépenses » vient sous elle.

Le segment de la bande des tailles touche sa taille au clic, sans bouton ni arrêt de tabulation, la bande restant cachée aux lecteurs d'écran ; il est alors encadré, les autres segments pâlis.

Par étiquette : chaque ligne est un bouton nommé par l'étiquette (« archivée » dite), son nombre, son montant et son pourcentage, touchée comme celles des tailles, son lien ouvrant ses étiquettes ; la ligne « N autres étiquettes » ouvre toutes celles qu'elle regroupe.

La tranche de l'anneau touche sa ligne au clic, sans arrêt de tabulation ; touchée, sa bande s'élargit de 6 px, les autres pâlissent.

L'anneau garde la tranche des étiquettes repliées quand la liste est dépliée : une de ses étiquettes touchée dans la liste l'élargit, et la toucher replie la liste en touchant la ligne « N autres étiquettes ».

« Ma part » et « J'ai payé » ouvrent la liste sans étape de lecture : leur intitulé est le lien (concernés, ou payeur, réduits à la personne regardée), étiré sur tout le chiffre par un pseudo-élément posé au-dessus des montants pour qu'ils répondent aussi, un chevron à son bout, le chiffre teinté pendant l'appui ; un chiffre sans dépense garde un intitulé simple.

## Les soldes dans le temps

Repères : `src/screens/BalanceCurves.tsx`, `src/model/balanceDays.ts`, `src/model/balanceCurves.ts`, `balanceHistory` du cœur ([calcul.md](calcul.md)), décision [Statistiques](../decisions/statistiques.md), point 8.

L'historique des soldes se calcule une fois dans `Statistics`, sur `view.operations` (les opérations qui comptent dans les soldes : ni dépense à compléter, ni revenu qui l'attend, ni supprimée), mémorisé sur elles et passé aux cartes des soldes ; il est pris avant `filterOperations`, aucun filtre autre que la période ne s'y appliquant.

Jours affichés (`balanceAxis`) : jusqu'à aujourd'hui, ou jusqu'à la fin d'une période « Dates » déjà passée ; depuis le premier jour de « 30 jours » ou de « Dates », depuis la première opération sous « Tout », et sous « 12 mois » quand elle vient après son début ; jamais après aujourd'hui. Aucun jour, donc aucune carte, pour un groupe sans opération qui compte ou des dates qui commencent après aujourd'hui.

Jour lu (`shownBalances`) : à partir d'aujourd'hui, le dernier point de l'historique, opérations datées dans le futur comprises, pour égaler l'écran Soldes ; avant aujourd'hui, les soldes à la fin du jour, strictement (`balancesOn`). Le premier jour affiché compte ainsi tout ce qui le précède.

La carte « Les soldes dans le temps » vient juste après « Mois par mois », et aussi sous le message d'un onglet dont les filtres ne gardent aucune dépense, mais pas sous « À compléter ». Sous son titre, « Les filtres ne changent pas les soldes, sauf la période. » dès qu'un filtre autre que la période est posé (`showsBalancesNote` : `isActive` du filtre ramené à « 12 mois », sans le réglage des supprimées).

Courbes : un sommet au premier jour, à chaque jour d'opération entre les deux et au dernier jour (`curveDays`), en escalier, le solde changeant le jour de l'opération et tenant jusqu'à la suivante ; dessinées en SVG à la largeur mesurée de la carte quel que soit le nombre de jours, sans défilement, un rond au dernier jour ; la courbe de la personne regardée plus épaisse, par-dessus les autres.

Courbes ajoutées (`CurveSlots`) : jusqu'à 4 autres membres, tenus à la place de leur couleur (`toggleCurve`), une place libérée allant au prochain ajouté. « Ajouter » ouvre une feuille avec `MemberGrid` dans l'ordre des formulaires, sans la personne regardée, membres ajoutés cochés ; à 4, « 4 au plus » et les autres désactivés (`disabled` de `MemberGrid`). L'état vit dans `GroupHome` comme la personne regardée, retenu d'un onglet à l'autre ; choisir comme personne regardée un membre ajouté le retire (`withoutCurve`), et un membre qui a quitté le groupe ou qui est la personne regardée n'a pas de courbe, sa couleur restant libre.

Échelle (`signedTicks`), sur les soldes de toutes les courbes affichées, recalculée à chaque ajout : zéro toujours parmi les lignes, sa ligne appuyée ; un pas de 1, 2 ou 5 fois une puissance de dix euros, le plus petit qui tient en huit pas, les bouts arrondis vers l'extérieur ; une ligne de chaque côté de zéro quand tous les soldes sont nuls ; libellés en euros entiers.

Axe des jours (`curveMarks`), choisi par le nombre de jours affichés quelle que soit la période : chaque lundi jusqu'à 63 jours (« 2 nov. », puis « 9 », le mois redit quand il change), le libellé d'un lundi au bord droit finissant sur ce bord ; chaque premier du mois jusqu'à 24 mois, sa lettre ou son nom court centrés sur ce qui se voit du mois, l'année sous le premier et sous janvier (`monthLabels`) ; chaque premier janvier au-delà, l'année pour libellé, celle du premier jour aussi, sans trait, quand au moins une demi-année s'en voit. Une année suivie d'une autre se décale comme celles de « Mois par mois ».

Un groupe jeune sous « 12 mois » ou « Tout » a donc des lundis plutôt qu'un ou deux mois ; les repères se construisent mois par mois ou année par année, jamais jour par jour, une date saisie des siècles trop tôt ne coûtant qu'un repère par année.

Une ligne de lecture dit le jour lu, « Aujourd'hui : », ou « Au <date> : » pour une période « Dates » finie ; dessous, une pastille par courbe, cerclée de sa couleur (avatar, nom, solde de ce jour par `BalanceAmount` : `+139,23 €` en bleu, `−330,57 €` en rouge, « à jour » en gris à zéro), puis « + Ajouter ».

Toucher : une zone `role="slider"` couvre la courbe (`useChartSelection('balances')` du geste commun, `keepTouch`) ; un appui ou un glissé choisit le jour sous le doigt (`dayAt`, au jour entier le plus proche), une souris qui passe sans bouton ne choisit rien, `touch-action: pan-y` laissant le défilement vertical à la page, un appui devenu défilement (`pointercancel`) rendant le jour touché d'avant ; flèches d'un jour, Début et Fin, bornés aux jours affichés ; Échap et un toucher ailleurs relâchent. Jour touché : trait vertical pointillé, rond par courbe, ligne de lecture « Au <date en gras>, le jour touché : », pastilles aux soldes de ce jour, et « Voir ce jour » à droite, absent quand le jour n'a aucune opération.

Le lien d'un jour passe par `linkFilter(…, 'all')` (section « Toucher les graphiques »).

La ligne de lecture garde la hauteur du lien (1,5 rem), qu'il soit là ou non et avant le premier toucher, et tient sur une ligne à toute largeur (`oneLine`), le texte du jour coupé par des points de suspension plutôt que le lien passé dessous : la courbe ne bouge pas sous le doigt qui glisse sur des jours avec et sans opérations.

Lecteurs d'écran : le SVG est caché ; chaque pastille dit le sens en mots (`balanceWords`, « Moi, doit, 330,57 € », comme l'écran Soldes), dans une zone `aria-live` avec la ligne de lecture ; la zone du toucher, curseur, dit le jour lu (`aria-valuetext`) ; un tableau masqué (`StatsTable`) donne une ligne par sommet et une colonne par courbe, montant signé au centime, celui que relit le test de bout en bout.

## Les soldes, semaine par semaine

Repères : `src/screens/BalanceWeeks.tsx`, `src/model/balanceWeeks.ts`, décision [Statistiques](../decisions/statistiques.md), points 10 et 17.

La carte suit « Les soldes dans le temps », sous les mêmes conditions (onglet sans dépense, mais pas « À compléter »), avec le même historique, les mêmes jours affichés (`balanceAxis`) et la même phrase sur les filtres.

Semaines (`balanceWeeks`) : du lundi au dimanche, en UTC, toute semaine qui a un jour dans l'axe, la première et la dernière coupées aux jours de l'axe ; une case vaut le solde à la fin de son dernier jour affiché (`shownBalances`), soit le dimanche, ou aujourd'hui pour la semaine en cours, opérations datées dans le futur comprises, ou la fin d'une période « Dates » passée.

Lignes (`weekRows`) : la personne regardée, en gras et séparée par un trait, puis les autres par le total des dépenses où leur part est non nulle, sur la seule période (`filterOperations` de `NO_FILTER` et de la période), égalités dans l'ordre du groupe ; les membres sont ceux de l'écran Soldes, ceux du groupe puis ceux qu'une opération nomme hors de sa liste. Cinq lignes, puis `More` (« Voir les N membres »), qui déplie sur place.

Couleur d'une case (`heatLevel`) : paliers fixes en euros, gris sous 5 €, puis rouge (doit) ou bleu (en positif) plus foncé à partir de 5, 50, 100, 150 et 200 €, pour qu'une couleur dise le même montant d'une période ou d'un groupe à l'autre ; ni légende ni phrase d'aide, le montant exact se lisant en bout de ligne.

Au-dessus des cases, la lettre d'un mois sur la semaine de son premier jour.

Jusqu'à 53 semaines, elles tiennent dans la largeur, chacune large de 13 px au plus, espace compris, calées à gauche ; au-delà, chaque semaine garde la largeur d'une sur 53 et les cases défilent de côté, la dernière en vue, noms et montants fixes.

La semaine lue revient en vue quand elle bouge (clavier, retour à la dernière semaine) ; une colonne touchée se lit sur la case sous le doigt, que le navigateur peut décaler du pas calculé sur beaucoup de semaines, l'abscisse ne servant qu'entre deux cases ; un toucher à droite des semaines, dans la place que « 30 jours » laisse libre, lâche la semaine comme un toucher ailleurs.

Curseur : un `<input type="range">` sous les cases, une valeur par semaine, son bouton centré sur la semaine lue (la boîte qui défile s'élargit d'un demi-bouton de chaque côté pour qu'il ne la fasse pas défiler) ; la colonne lue cerclée dans chaque ligne, plus épais une fois touchée ; en bout de ligne, le solde de cette semaine (`BalanceAmount`). Au repos, la dernière semaine.

Glisser le curseur ou toucher une colonne (un `click` sur les cases) touche la semaine (`useChartSelection('weeks')`) : retoucher la colonne touchée, Échap ou toucher un autre graphique la lâche et ramène le curseur à la dernière semaine.

Sous le bouton, centrée et gardée dans la carte, hors de la boîte qui défile pour pouvoir passer sous les noms et les montants, la date de la semaine lue (« 28 juin »), suivie, une fois touchée, du lien « Voir cette semaine » (`linkFilter(…, 'all')`, section « Toucher les graphiques »), absent pour une semaine sans opération.

Lecteurs d'écran : cases et noms cachés ; les montants disent le sens en mots (`balanceWords`) ; le curseur est nommé « Semaine lue », sa valeur dite « Semaine du 22 au 28 juin 2026 » ; la date et le lien dans une zone `aria-live` ; un tableau masqué, une ligne par semaine et une colonne par membre, tous même repliés, montants signés au centime.

## Trois blocs

Trois blocs ensuite (`src/screens/StatsBlocks.tsx`), calculés en une passe par `blockFigures`, qui ne garde que `countsAsSpending` : « Qui a payé, pour quelle part », par membre ce qu'il a payé (son paiement, co-payeurs compris) et sa part, la somme des payés et celle des parts égales au total.

« Avec qui je partage le plus », pour la personne regardée P et chaque autre membre X, les dépenses en commun (P et X y ont tous deux une part non nulle), ce que P a payé pour X et ce que X a payé pour P.

« La taille des dépenses », leur nombre par tranche du total en centimes, borne basse incluse (moins de 10 €, 10 à 25, 25 à 50, 50 à 100, 100 € et plus), la dépense du milieu (moyenne des deux du milieu pour un nombre pair) et la moyenne, au demi-centime supérieur, pourcentages des tranches aux plus forts restes pour faire 100 (`countPercents`).

Ce qu'un membre a payé pour un autre se lit dépense par dépense (`advances`) : chaque membre qui a payé plus que sa part (prêteur) a avancé la différence à ceux qui ont payé moins que la leur (débiteurs) ; prêteur après prêteur, chacun répartit ce qu'il a avancé au prorata de ce qui manque encore à chaque débiteur, au centime par les plus forts restes, l'égalité tournant d'un débiteur au suivant à chaque prêteur, le dernier soldant ce qui reste ; avec un seul payeur, c'est la part de chaque autre membre.

Une remise compte comme de l'argent avancé pour les autres (`advances` lit le paiement moins la part) : un membre qu'elle met en dessous de zéro avance ce qui lui est dû, même sans avoir payé, et un payeur qui en a une avance plus que son paiement.

Ce que P a payé pour tous les autres égale ainsi le « payé pour les autres » de `spendingFigures`, sauf ce qu'une remise lui fait avancer sur une dépense où il n'a rien payé, que `spendingFigures` ne compte pas, et ce que les autres ont payé pour P ce qui lui manquait dépense par dépense, au centime.

Une ligne s'affiche dès qu'un de ses chiffres est non nul, la personne regardée toujours dans le premier bloc ; tri par montant payé, puis part, puis ordre du groupe, et par dépenses en commun, puis somme des deux montants, puis ordre du groupe ; huit puis cinq lignes, la personne regardée remplaçant la dernière si elle vient plus loin (`firstRows`), puis un bouton « Voir les N membres » qui déplie sur place.

Barres en CSS, une échelle par bloc (le plus grand des deux montants du bloc), au moins 2 px au-dessus de zéro, aucune à zéro ni en dessous, montants affichés en euros entiers (au centime sur la ligne touchée), « moins de 1 € » sous 50 centimes à côté d'une barre, la place des montants réservée selon le plus long du bloc ; tableau masqué au centime par bloc (`StatsTable`), les barres cachées aux lecteurs d'écran.

## Par étiquette

Repères : `src/screens/StatsTags.tsx`, `tagSpending` dans `src/model/stats.ts`, `tagShades` dans `src/model/tagColors.ts`, décision [Étiquettes des dépenses](../decisions/etiquettes.md), point 16.

Sixième bloc (`tagSpending`), calculé pour chaque type du groupe : chaque dépense gardée (`countsAsSpending`) compte, à son montant payé, remises déduites, dans la ligne de son étiquette du type, archivée comprise, ou dans « Sans <type> » ; ce sont les montants du groupe, que la personne regardée ne change pas.

Une dépense lit ses étiquettes dans `OperationView.tags`, d'où une étiquette ou un type supprimé, ou une étiquette rangée sous un autre type, versés dans « Sans <type> » ; la lecture passe par `Object.hasOwn`, un type d'identifiant `constructor` lisant sinon le champ du prototype sur une dépense sans lui.

Une étiquette par type et par dépense : la somme des lignes et de « Sans <type> » égale, au centime et en nombre, le total et le nombre des chiffres clés, propriété tirée au hasard dans les tests.

Lignes par montant, puis nombre de dépenses, puis nom ; « Sans <type> » en dernier, masquée quand aucune dépense ne lui revient, le nom du type écrit avec une minuscule initiale (« Sans catégorie »), un sigle gardé (`lowerFirst`, `apps/app/src/model/tags.ts`).

Pourcentages par `countPercents` sur les montants de toutes les lignes, une fois : une étiquette garde le sien pliée, dépliée et dans le tableau masqué, la ligne « N autres étiquettes » prenant la somme de ceux qu'elle regroupe.

Le bloc est caché quand aucune dépense gardée ne porte d'étiquette ; il montre le type choisi tant que le groupe l'a, sinon le premier type, dans l'ordre du groupe, qui a une dépense étiquetée dans le filtre ; un type choisi sans étiquette dans le filtre montre un anneau tout « Sans <type> ».

Le type choisi est tenu par `GroupHome` comme la personne regardée : gardé d'un onglet à l'autre, oublié avec un autre groupe ou à la réouverture de l'app.

Changer de type ne remonte pas le bloc, pour que la puce garde le focus que la feuille lui rend en se fermant ; le dépliage vaut pour un type, un autre type s'affichant plié.

Les six premières étiquettes ont chacune leur tranche et leur ligne ; les suivantes forment une tranche et une ligne « N autres étiquettes », que « Voir les N étiquettes » déplie sur place en une ligne chacune, la tranche restant entière ; le tableau masqué donne toujours chaque ligne au centime, archivées dites.

L'anneau, en SVG, trace chaque tranche comme un tiret d'un même cercle, ce qui fait d'une tranche seule un cercle entier ; 1,5 px entre deux tranches, 2 px au moins pour une tranche minuscule, les montants restant exacts dans la liste ; le total et le nombre de dépenses en son milieu ; caché aux lecteurs d'écran, qui lisent le tableau.

Le type se choisit par une puce à son nom, aux couleurs d'une étiquette choisie par l'app, en bout de titre du bloc (`action` de `StatsCard`), qui ouvre la feuille « Répartir par » : une ligne par type, son point, le nombre de ses étiquettes présentes dans l'anneau sous le filtre (« Aucune dans ces filtres » à zéro), la coche du type affiché.

Nuances (`tagShades`) : la couleur forte du type mélangée à la surface de la carte par huitièmes, de 0 à 6, dans chaque thème, posées sur l'élément (`--shade-light`, `--shade-dark`) ; une nuance par étiquette des six premières, la septième, la plus claire, à « N autres étiquettes », « Sans <type> » prenant `--chart-rest`.

Les nuances ne portent aucun texte : les tests leur demandent de s'éloigner de la carte une à une et de garder entre deux voisines un contraste d'au moins 1,15:1, sur toutes les teintes et les deux thèmes, l'information étant redite par la liste.

## Couleurs

Couleurs des graphiques en variables (`--chart-paid` bleu, ce qu'un membre a payé ; `--chart-share` orange, une part ; `--chart-rest` gris, le reste du groupe, fond qui s'efface plutôt que série ; `--chart-size-0` à `--chart-size-4`, rampe du vert de la marque des petites aux grosses dépenses, foncée vers la fin en clair, claire vers la fin en sombre), une variante par thème.

Courbe de la personne regardée et ligne du zéro en `--color-text`, soldes en `--color-positive` et `--color-danger`, déjà variés par thème.

Cases des soldes semaine par semaine : `--balance-heat-zero`, puis `--balance-heat-owes-1` à `-5` et `--balance-heat-ahead-1` à `-5`, du plus proche de zéro au plus loin ; en clair, plus foncées en s'éloignant de zéro ; en sombre, plus claires, le gris de zéro se fondant dans la carte, chaque bras passé au validateur des rampes ordonnées (une teinte, clarté monotone, écart d'au moins 0,06 entre voisines, premier pas à 2:1 de la carte).

Courbes ajoutées : `--chart-member-1` à `--chart-member-4` (vert d'eau, violet, ambre, framboise), distinctes deux à deux y compris pour un daltonien, une variante sombre plus claire passée au validateur de palette sur la surface sombre ; l'ambre, sous 3:1 sur blanc, est toujours nommé par sa pastille et le tableau masqué.

## Tests

### Bout en bout

Repères : `tools/e2e/tests/stats.spec.ts`, `tools/e2e/src/reference.ts`, `tools/e2e/tests/figures.ts` (lecture de l'en-tête et de l'onglet).

En-tête de la liste et onglet Stats : chaque chiffre, tableaux masqués compris, égal au centime à un calcul de référence fait sur l'export du corpus lui-même, sans le cœur ni le modèle de l'app, ancré par quelques chiffres connus du groupe (`reference.test.ts`) ; textes des chiffres compris (première ou troisième personne, dates couvertes).

Cas joués : deux membres « moi » et d'autres membres regardés (dont une part sous 1 % et un membre sans aucune dépense dans la période), sous « 12 mois » (`since` de la référence, qui laisse de côté la première dépense du corpus) puis avec « Me concerne », moi comme payeur, les deux, une recherche, « Tout » et sa croix, des dates, « 30 jours » et une combinaison avec « Tout », chaque filtre sur l'un des deux membres ; le filtre posé dans un onglet relu dans l'autre ; horloge figée au 29/11/2026, le corpus finissant le 25/11/2026.

Graphiques touchés : un mois lu au centime contre la référence, puis son lien et celui d'une ligne de « Qui a payé », l'en-tête de la liste ouverte égal à la référence (`payer` de `ReferenceFilter`, un payeur quelconque), les étiquettes du filtre comprises.

Liens cumulés : « J'ai payé », puis la ligne du premier partenaire, puis « 25 à 50 € », chacun ajouté aux filtres du précédent, l'en-tête de la liste ouverte égal à la référence (`involved`, `minTotal` et `maxTotal` de `ReferenceFilter`), la règle du gros chiffre de la référence suivant celle de l'app.

Soldes dans le temps (`tools/e2e/tests/soldes-dans-le-temps.spec.ts`, `balanceOn` de la référence) : le tableau de la courbe d'Agathe égal à la référence à chaque sommet, sous « 12 mois » et « 30 jours », son dernier sommet et sa pastille égaux à l'écran Soldes ; le 27/06 touché au clavier, Gaspard ajouté, pastilles égales à la référence au centime (−330,57 € et +284,96 €), puis « Voir ce jour » et l'en-tête de la liste ouverte égal à la référence ; la courbe à la même place, depuis le haut de la carte, sur un téléphone de 360 px, avant le premier toucher et sur des jours avec et sans lien ; une dépense datée en 2027, déposée par l'API, comptée aujourd'hui et pas au jour d'opération d'avant.

Soldes semaine par semaine (`tools/e2e/tests/soldes-semaine-par-semaine.spec.ts`) : sous « 12 mois », les cinq lignes et le tableau des 53 semaines pour les 14 membres égaux à la référence (`balanceOn`, `balanceOf` pour la semaine en cours), les montants de la dernière semaine égaux à l'écran Soldes ; le curseur sur la semaine du 22 au 28 juin et ses cinq soldes, puis son lien, l'en-tête de la liste ouverte égal à la référence ; sous « 30 jours », ses cinq lignes et ses semaines.

Par étiquette (`tagStats` de la référence) : le corpus étiqueté par ses titres (un mot d'un titre donne son étiquette, dans deux types, une archivée), comparé au tableau masqué au centime sur les deux types, pour deux personnes, sous « 30 jours » et « Me concerne », puis après la suppression d'une étiquette, dont les dépenses passent dans « Sans catégorie ».

Le corpus n'a qu'un payeur par opération : dans l'en-tête et les Stats, la répartition entre co-payeurs n'est couverte de bout en bout que par l'aller et retour de [historique.md](historique.md) (en-tête et chiffres clés), le reste par les tests de l'app.
