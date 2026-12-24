# Budgets de performance : chaque limite justifiée par un parcours

05/12/2026, décision du mainteneur, prise sur les relevés de la CI de la PR #112 : le rattrapage depuis 0, mesuré dans la page, a valu 959, 630, 1 059 puis 2 002 ms sur quatre passages du même code, le dernier au-dessus de la limite de 1 900 ms.

> « le cas que tu donnes est un cas très particulier : 1ere ouverture d'un groupe qui doit charger beaucoup de données, c'est exceptionnel, ça me semble ok que ça prenne plus de temps, surtout qu'on peut charger en prio ce qui est plus récent pour que ça ne soit pas vraiment visible ou avoir un écran de chargement ; en bref je pense que pour ce cas on pourrait surement relever la limite et adapter le parcours pour que ça soit plus smooth ; pour chaque limite se poser la question de sa légitimité et de savoir si on ne devrait pas passer par un autre mécanisme / parcours »

## Décision

- (a) **chaque limite se justifie par le parcours qu'elle protège** : ce que la personne fait, à quelle fréquence, et ce qu'elle ressent quand la limite est passée ; une limite sans parcours se retire.
- (b) **avant de serrer ou de relever une limite, se demander si elle est légitime**, et si un autre mécanisme ou un autre parcours (charger d'abord le plus récent, un écran de chargement) ne vaut pas mieux qu'un chiffre ; la réponse s'écrit dans la PR qui change la limite.
- (c) **rattrapage depuis 0 : cible relevée à 3 s, limite à 3 000 ms**, environ 1,5 fois le maximum observé en CI (2 002 ms), mesure unique gardée ; le parcours de la première ouverture d'un gros groupe (charger d'abord le plus récent, ou un écran de chargement) entre au plan, à cadrer.
- (d) **saisie visible : comparée à sa base sur la même machine** (24/12/2026, proposée par l'agent, acceptée par le mainteneur) : les machines de la CI n'ont pas la même vitesse, le même code y donnant de 26 à 44 ms, et une limite fixe de 45 ms échouait sans régression ; la nouvelle version échoue à partir de 25 % de plus que l'ancienne, mesurées tour à tour, et une limite fixe de 80 ms arrête un ralentissement réparti sur plusieurs PR.

## Revue des budgets existants

Mesures de la CI : PR #112, run 47550035096, passages 1 à 3 (le 4e s'est arrêté au rattrapage) ; saisie visible : dix derniers passages de `main` au 24/12/2026, et dix machines sur le même code.

| Budget                                         | Parcours protégé                                                                 | Fréquence, estimée                                        | Limite                      | Mesure CI           | Légitimité                                                                                                                     |
| ---------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------- | --------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Soldes et remboursements suggérés (cœur, Node) | tout écran qui montre un solde, recalculé à chaque saisie                        | à chaque ouverture et à chaque saisie                     | 100 ms                      | 6,2 à 8,4 ms        | légitime : arrête une régression de complexité du calcul sur un groupe de plusieurs années                                     |
| JS de la coquille, écart avec la base          | premier chargement et chaque mise à jour de l'app, puis son ouverture hors ligne | à chaque version                                          | +10 Ko par PR               | 0,0 Ko              | légitime : arrête une bibliothèque lourde ajoutée d'un coup (décision [Budget du JS de la coquille](budget-de-la-coquille.md)) |
| Catalogue des emoji (gzip)                     | ouverture du sélecteur et suggestion d'emoji à la saisie                         | à la première saisie après une mise à jour, puis en cache | 100 Ko                      | 80,4 Ko             | légitime : arrête un champ ou une langue d'emojibase ajoutés sans le vouloir                                                   |
| Rattrapage depuis 0                            | première ouverture d'un groupe sur un téléphone, jusqu'à « qui je suis »         | une fois par groupe et par téléphone                      | 3 000 ms                    | 630 à 2 002 ms      | légitime comme garde-fou d'un cas rare ; le confort se gagne par le parcours, point c                                          |
| Ouverture hors ligne jusqu'aux soldes          | ouverture de l'app depuis l'écran d'accueil, réseau ou pas                       | à chaque ouverture de l'app, le parcours le plus fréquent | 550 ms                      | 169 à 340 ms        | légitime : c'est ce que chacun ressent à chaque ouverture                                                                      |
| Saisie visible (médiane de 9)                  | ajout d'une dépense, jusqu'à la voir dans son détail                             | à chaque dépense                                          | +25 % sur la base, et 80 ms | médianes 26 à 44 ms | légitime comme détecteur de régression par l'écart avec la base (point d) ; la limite ressentie reste la cible de 100 ms       |

## Alternatives écartées

- Médiane de trois rattrapages sous 1 900 ms : ajoute deux rattrapages complets (environ 2 à 4 s) à chaque passage de la CI, pour un parcours que chaque personne ne vit qu'une fois par groupe.
- Mesure rejouée une fois en cas d'échec : cache une vraie régression sous un second tirage favorable.
- Saisie visible : relever seulement la limite fixe, à 60 ms, laisserait passer sur une machine rapide un ralentissement du double.
- Garder 1 900 ms : rouge au hasard (2 002 ms sur un passage sur quatre), donc une limite qu'on finit par ignorer.

## Coût si faux

La revue ne change aucune autre valeur ; les fréquences y sont estimées d'après le code et l'usage décrit par le mainteneur, non mesurées.

Une PR qui ralentit la saisie de moins de 25 % passe sans alerte, et plusieurs d'affilée jusqu'à 80 ms.

Une régression du rattrapage jusqu'à 3 s passe sans alerte ; la première ouverture d'un gros groupe reste lente tant que le parcours du point c n'est pas fait, ce que la personne voit une fois par groupe.
