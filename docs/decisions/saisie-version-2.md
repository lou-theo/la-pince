# Saisie version 2 : montants à part, parts à virgule, plusieurs payeurs

29/11/2026, contrat proposé par l'assistant pour la saisie d'une dépense en deux étapes, validé par le mainteneur (« ok reco ») ; les points marqués « choix de l'assistant » sont révisables.

## Décision

Une saisie version 2 (`entryV2Schema`) se lit à côté de la version 1, gardée telle quelle (`entryV1Schema`) : `entrySchema` est l'union des deux, distinguées par `version`. La version 2 sert aux dépenses que la version 1 ne sait pas ranger : un montant à part (une bouteille, une livraison) partagé à parts égales entre quelques membres, des parts à virgule (1,5 part), plusieurs payeurs. Elle s'écrit seulement quand elle est nécessaire : l'écran garde la version 1 chaque fois qu'elle suffit, et l'import Tricount n'écrit jamais que la version 1.

- **Forme** : `version: 2`, `kind: 'expense'` seulement (un remboursement reste en version 1), `payer`, `total` toujours donné et non nul, `lines` (une par membre, montant fixé ou poids en centièmes sous `weightHundredths`, éventuellement vide) et `items` facultatifs, au moins un s'ils sont présents (montant à part : `label` facultatif, jamais vide, lu et écrit comme le titre d'une opération, espaces de bord retirés à la saisie, `amount` non nul, `members` distincts). Les poids en centièmes portent une autre clé que `weight` de la version 1 : un code qui lit une ligne version 1 ne prend jamais 150 centièmes pour 150 parts ; un lecteur qui ne connaît qu'une version vérifie `version` avant de lire les lignes.
- **Plusieurs payeurs** : `payer` paie ce que laissent des `coPayers` facultatifs, au moins un s'ils sont présents, chacun à montant fixé non nul ; une dépense à un seul payeur s'écrit sans `coPayers`, `payer` gardant le sens qu'il a en version 1. Un membre au plus une fois parmi `payer` et `coPayers` (`duplicate_payer`) ; la somme des co-payeurs reste sous le total, le payeur payant plus que rien (`copayers_reach_total`). L'effet remplace le payeur unique par `payments`, triés par membre : chaque co-payeur à son montant et le payeur au reste, sans arrondi ; soldes, notifications (un co-payeur est destinataire), liste, détail et filtres les lisent tous.
- **Règles** : un membre au plus une fois dans `lines` et dans chaque montant à part ; montants à part et montants fixés au plus égaux au total (`amounts_exceed_total`) ; avec des poids, il reste quelque chose à répartir (`nothing_left_for_weights`, comme en version 1 ; choix de l'assistant) ; sans poids, rien ne reste (`unassigned_rest`). Un montant à part plus petit que le nombre de ses membres (0,02 € pour 3) est accepté, un membre à part nulle n'étant pas concerné (choix de l'assistant).
- **Calcul** : les montants fixés sont repris tels quels ; le reste (total moins montants à part moins montants fixés) se répartit par poids au plus grand reste, graine = identifiant de l'opération, comme en version 1 ; chaque montant à part se répartit à parts égales entre ses membres triés par `compareIds`, au plus grand reste, avec sa propre graine `<identifiant de l'opération>:<rang>`, le rang (à partir de 0) étant sa place dans la saisie ; la part d'un membre est la somme de ses morceaux. Un poids `w` en version 1 et `100 × w` en version 2 donnent les mêmes parts au centime.
- **Graine figée** : la graine de chaque montant à part fait partie du contrat et ne changera plus, chaque téléphone recalculant les effets depuis les saisies. Changer l'ordre des montants à part d'une saisie peut déplacer un centime.
- **Serveur** : il accepte la version 2 dès que le cœur la lit, avec le schéma strict de chaque étape, sans migration D1 (la saisie est stockée en JSON).
- **Irréversibilité** : dès la première version 2 stockée, la lecture ne peut plus être retirée : les notifications relisent les versions par le schéma du cœur et les téléphones refuseraient la page de changements entière. Seule l'écriture par l'écran peut être annulée.
- **Code antérieur** : un téléphone qui ne connaît pas la version 2 refuse la page de changements qui en porte une et garde sa copie ; il lit la page une fois rouvert sur le nouveau code (déduit du code de lecture, non mesuré) ; d'où la lecture livrée quelques jours avant l'écriture. Un code qui lit la version 2 sans savoir l'écrire n'ouvre pas son formulaire (« Saisie avec une version plus récente de l'app : rouvre l'app pour la modifier ») et la laisse supprimer (choix de l'assistant).

## Raisons

- Le modèle version 1 ne range ni un montant à part (une ligne porte un montant ou un poids, pas un nom ni une part d'un montant commun), ni une part à virgule, ni un second payeur.
- Garder la version 1 telle quelle laisse lisibles par tous les téléphones les dépenses qui n'ont pas besoin de la version 2.
- Une graine par montant à part : avec une seule graine, deux montants à part sur les mêmes membres suivent la même rotation et donnent toujours leurs centimes restants en tête de la même liste (exemple : vin 10,00 € et dessert 5,00 € pour trois, reste 55,00 € sur quatre ; 18,76 / 18,75 / 18,74 au lieu de 18,75 pour chacun) ; tirés chacun par sa graine, ils se dispersent, sans garantie : sur cet exemple, les parts sont égales pour environ la moitié des identifiants d'opération (1 536 sur 3 000 identifiants tirés au hasard, calcul du 29/11/2026), jamais avec une seule graine.

## Alternatives écartées

- **Liste `payers` où le premier prend le reste** : la position d'un élément aurait un sens et il faudrait une règle « un seul sans montant » ; avec `payer` plus `coPayers`, une dépense à un seul payeur s'écrit sans `coPayers`, `payer` gardant son sens de la version 1.
- **Garder `weight` avec une unité qui dépend de la version** : un code qui teste `'weight' in line` lirait 150 parts.
- **Toujours écrire la version 2** : plus simple, mais chaque dépense deviendrait illisible pour un téléphone pas encore rouvert.
- **Un tirage unique du centime restant pour toute la saisie**, ou un arrondi unique sur la somme exacte des parts de chacun : le premier fait tomber les centimes de montants à part semblables sur les mêmes membres ; le second demande des fractions au dénominateur sans borne et casse l'équivalence avec la version 1.
- **Refuser l'écriture d'une version 2 au serveur jusqu'à l'écran qui l'écrit** : garantit une base sans version 2, au prix d'un code temporaire, de ses tests et de son retrait.

## Coût si faux

Tant qu'aucune version 2 n'est stockée, le contrat se change sans migration. Ensuite, une graine ou une forme à changer demande une version 3 lue à côté des deux autres, les opérations passées gardant leurs parts ; retirer la lecture casserait la synchronisation de tous les téléphones.
