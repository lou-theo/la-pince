# Calcul et modèle de données

## Modèle de données

**Montants en centimes entiers** : aucun nombre à virgule dans le calcul ; un montant saisi est converti à l'entrée (`enteredAmountSchema`) et refusé s'il est ambigu, jamais arrondi. ESLint interdit `parseFloat` et `toFixed` dans le cœur et dans l'app.

**Un seul type d'opération** : dépense, remboursement et revenu ont la même forme ; la nature sert à l'affichage et, par l'effet, à dire le sens de l'argent et si l'opération compte dans le total dépensé ; elle ne se déduit pas de la forme (une avance pour un ami a la forme d'un remboursement).

**Saisie séparée de son effet** : la saisie garde ce que la personne a entré, forme libre et versionnée (version 1 : une ligne par membre de la répartition ; version 2 : montants à part, remises, parts à virgule et co-payeurs en plus) ; l'effet, calculé depuis la saisie, donne le montant payé, ce que chaque payeur a payé, la part de chaque membre en centimes et s'il compte dans le total dépensé. Soldes, filtre « me concerne », notifications et statistiques ne lisent que l'effet : une nouvelle forme de saisie ne les touche pas.

**Soldes recalculés à la volée** depuis les effets, sans total stocké qui pourrait diverger ; la performance est un critère du projet et se mesure par des budgets en échec s'ils sont dépassés.

**Parts inégales et opérations mêlant parts et montants** portées par le modèle dès la première version (courantes dans l'historique du groupe), même si leur saisie vient plus tard.

## Calcul

Modules purs de `packages/core`, appelés à l'identique par le téléphone et par le serveur (la suggestion d'emoji, décrite dans [emoji.md](emoji.md#suggestion-demoji), jamais par le serveur) :

### Saisie

Repères : `entrySchema`, union des versions distinguées par `version`.

Version 1 (`entryV1Schema`), un payeur et une ligne par membre de la répartition, chacune à montant fixe ou à poids entier ; avec des poids, le total est obligatoire et doit laisser quelque chose à répartir ; sans poids, le total est la somme des lignes.

Version 2 (`entryV2Schema`, dépense ou revenu, décision [Saisie version 2](../decisions/saisie-version-2.md)) : `payer` et des co-payeurs facultatifs (`coPayers`, chacun à montant fixé, leur somme sous le montant payé, le payeur payant le reste), total obligatoire, montants à part (`items`, chacun partagé à parts égales entre ses membres), puis une ligne par membre à montant fixe ou à poids en centièmes (`weightHundredths`) ; montants à part positifs et montants fixés au plus égaux au total, le reste allant aux poids, ou nul sans poids.

Une remise est un montant à part négatif : le total de la saisie est le montant de la dépense avant remise, le montant payé (`paidOf`) le total moins les remises, refusé s'il n'est pas au-dessus de zéro (`discounts_reach_total`). Une remise ne compte pas dans ce que les montants à part prennent au total : le reste à répartir se calcule sans elle.

Version 3 (`entryV3Schema`) : une dépense dont la répartition peut encore manquer de quelque chose ([depense-a-completer.md](depense-a-completer.md)).

Seule une saisie validée par le schéma se calcule (type marqué).

### Effet

Repères : `computeEffect`.

En version 1, les montants fixes sont repris tels quels et le reste du total se répartit au prorata des poids par la méthode du plus grand reste ; à reste égal, le centime restant suit une rotation tirée de la graine (l'identifiant de l'opération), pour ne pas toujours tomber sur le même membre tout en restant identique d'un calcul à l'autre (algorithme de Spliit).

En version 2, la même méthode s'applique en une fois à la part exacte de chaque membre (montant fixé, plus chaque montant à part ou remise dont il est membre divisé par le nombre de ses membres, plus le reste au prorata de son poids), calculée en fraction exacte (`BigInt`, dénominateur commun) : arrondi par le bas en centimes, sous zéro aussi, avec un reste entre zéro et un centime, centimes restants aux plus grands restes, égalité départagée par la même rotation sur les membres qui ont un poids ou un montant à part ; chaque part est ainsi à moins d'un centime de sa part exacte, quel que soit l'ordre des lignes, des montants à part et de leurs membres (décision [Saisie version 2](../decisions/saisie-version-2.md)).

Les membres sont ordonnés par unités de code (`compareIds`), jamais par `localeCompare`, dont l'ordre varie selon le moteur et la langue : le centime irait à un autre membre sur le serveur que sur le téléphone.

Une part nulle ne fait pas d'un membre un concerné ; une part négative, qu'une remise plus grande que sa part donne à un membre, en fait un, la dépense lui devant la différence (type `SignedCents`, sans plafond).

Les parts s'additionnent au montant payé, le total de l'effet : une remise se retire des parts de ses membres et du paiement du payeur.

Les paiements (`payments`) donnent, triés par membre, le payeur au total en version 1, et en version 2 chaque co-payeur à son montant et le payeur au reste du montant payé, sans arrondi.

L'effet dit aussi si l'opération compte dans le total dépensé (`countsAsSpending`), décidé par la nature (une dépense compte, un remboursement et un revenu non), pour que les statistiques ne lisent jamais la saisie.

Il dit enfin le sens de l'argent (`direction`) : `paid`, ou `received` pour un revenu (décision [Revenus](../decisions/revenus.md)), où `payments` est ce que chacun a reçu et `shares` ce qui lui revient. Les deux restent calculés comme ceux d'une dépense, sans signe inversé : tout lecteur de `payments` qui additionne doit lire `direction`.

Une table par nature (`ACCOUNTS`) fixe les deux réponses : une nature ajoutée sans elles ne compile pas.

### Effet d'une opération du contrat

Repères : `operationEffect`.

`computeEffect(operation.id, saisie)`, identique au centime d'un appel à l'autre, d'une version à l'autre et après le transit et le stockage en UTF-8 ; aucun pour une opération supprimée, ni pour une dépense à compléter.

### Soldes et remboursements suggérés

**Soldes** (`computeBalances`) : paiements moins parts, depuis les seuls effets ; leur somme vaut toujours 0.

Un revenu compte en sens inverse (`computeBalances`) : qui l'a reçu doit aux autres ce qui leur revient. Une dépense suivie d'un revenu de même payeur et de mêmes parts ramène donc les soldes à ceux d'avant, au centime, remises, parts négatives et co-payeurs compris ; la propriété est testée sur les deux versions de saisie.

**Historique des soldes** (`balanceHistory`) : les soldes à la fin de chaque jour qui a des opérations, du plus ancien au plus récent, chaque opération à sa date de dépense (`date`), jamais à son heure d'enregistrement (`recordedAt`), absente de bien des versions. Le solde d'un jour cumule toutes les opérations jusqu'à ce jour inclus, depuis le début du groupe : une période ne choisit que les jours lus, jamais les opérations comptées.

L'historique additionne les effets comme `computeBalances`, par la même fonction : son dernier point est, au centime et par construction, le solde de l'écran Soldes, à condition de recevoir les mêmes opérations que lui, les opérations qui comptent de l'app (`operations` de `groupTotals`, sans dépense à compléter, revenu qui l'attend ni opération supprimée).

Une opération datée après le jour lu n'y compte pas, alors que l'écran Soldes la compte : avec une dépense datée dans le futur, les soldes lus à aujourd'hui diffèrent du dernier point.

Les cartes des soldes des Stats lisent donc le dernier point pour aujourd'hui, pas `balancesOn` ([statistiques.md](statistiques.md)).

Il ne garde qu'un point par jour qui a des opérations, pas un par jour du calendrier : un historique de plusieurs années se calcule en un tri et un passage sur les opérations, chaque point gardant une copie des soldes de tous les membres apparus. `balancesOn` lit les soldes d'un jour quelconque par recherche dichotomique, ceux du dernier point à cette date ou avant, aucun avant la première opération ; une courbe jour par jour ou des soldes de fin de semaine sont autant de lectures, sans recalcul. Un membre manque des points antérieurs à sa première opération : son solde y vaut 0, comme pour `computeBalances`.

**Argent rendu sur une dépense** (`refundShares`, `src/refund.ts`) : un revenu se partage en proportion de ce qui reste à rendre à chacun, sa part de la dépense moins ce que les autres revenus lui ont rendu ; au-delà du reste, en proportion des parts de la dépense. Les centimes restants vont aux plus grands restes, puis par la rotation de l'identifiant du revenu.

Tout ce qui reste une fois rendu, en une ou plusieurs fois, les soldes reviennent donc à ceux d'avant la dépense, au centime, si chaque revenu est reçu par qui a payé (testé par propriété, remises et parts négatives comprises).

Le receveur proposé (`refundReceiver`) est une seule personne, celle qui a payé le plus ; à égalité, moi si j'en suis, sinon le premier payeur saisi.

**Remboursements suggérés** (`suggestTransfers`) : algorithme glouton de Spliit, créanciers puis débiteurs dans un ordre fixe ; un remboursement suggéré une fois fait laisse les suivants inchangés.

**Invités** : le second paramètre de `suggestTransfers`, facultatif, dit avec qui chaque invité règle, tel que `honouredReferents` le donne ; chaque invité sort du glouton et son solde s'ajoute à celui de ce membre, un invité ou un membre absent des soldes comptant pour 0 (décision [Remboursements suggérés](../decisions/remboursements-suggeres.md)).

Chaque invité à solde non nul a un seul remboursement suggéré, marqué par son identifiant (`guest`), de tout son solde : de l'invité vers son membre s'il doit, du membre vers l'invité s'il est créancier. Ces remboursements viennent en tête, par identifiant d'invité, puis ceux du glouton ; sans invité, le résultat est celui du glouton seul, sans champ `guest`.

Par défense, `suggestTransfers` ignore aussi un « Règle avec » vers un membre qui en a lui-même un, soi compris : une map passée brute ne forme jamais de chaîne.

Un remboursement entre un invité et son membre, entier, partiel ou en trop, laisse les remboursements suggérés du glouton inchangés, seul celui de l'invité changeant ; testé au centime sur le corpus en enregistrant chaque remboursement suggéré un par un dans quatre ordres, et par propriétés.

### Centime restant et plafonds

La règle du centime restant fait partie du contrat de chaque version de saisie : chaque téléphone recalcule les effets depuis les saisies, donc elle donne les mêmes parts au centime sur toute saisie acceptée avant ; une règle qui les changerait viendrait avec une nouvelle version de saisie. Sans remise, l'effet d'une version 2 est celui d'avant les remises, prouvé par un test par propriétés contre une copie figée de ce calcul.

Sans montant à part, un poids `w` en version 1 et `100 × w` en version 2 donnent les mêmes parts au centime.

Une saisie version 2 stockée rend sa lecture définitive : les notifications relisent les versions par le schéma du cœur et un téléphone qui ne la lit pas refuse la page de changements entière.

Plafonds : 99 999 999,99 € par montant et poids de 1 000 au plus (100 000 centièmes en version 2) gardent le produit d'un montant par un poids en nombre entier exact ; 100 lignes, 100 montants à part et 100 co-payeurs au plus, loin au-delà de la taille d'un groupe.

## Tests

Tests du cœur, sous Vitest.

Cas cités d'une autre app sous licence MIT, tests de propriétés (fast-check), couverture 100 %.

Corpus réel anonymisé du groupe (`packages/core/fixtures/tricount-demo.json` : prénoms et titres inventés, identifiants remplacés, dates, montants et répartitions gardés), chaque effet comparé aux allocations de Tricount et les soldes à un calcul fait hors de ce code.

Historique des soldes : son dernier point sur le corpus égal aux mêmes soldes, un point au milieu de l'historique non nul ; par propriétés, les soldes de tout jour égaux à `computeBalances` des opérations datées jusqu'à lui ; côté app (`group.test.ts`), une dépense à compléter, son revenu et une opération supprimée hors de l'historique.
