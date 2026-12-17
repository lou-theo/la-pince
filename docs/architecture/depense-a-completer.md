# Dépense à compléter

Une dépense dont il manque encore des parts : elle se lit partout sans compter nulle part, jusqu'à ce que rien ne manque (décision [Dépense à compléter](../decisions/depense-a-completer.md)).

L'app n'en crée aucune et ne la montre dans aucun écran : une dépense à compléter n'arrive que par l'API.

## Saisie version 3

Repères : `entryV3Schema`, `packages/core/src/entry.ts`.

Dépense seulement : payeurs et total comme en version 2, `participants` (au moins un, le payeur seulement s'il partage), `lines` à montants fixés seuls, éventuellement vide, et des montants à part (`items`) dont les membres sont vides tant que personne ne les a pris, remises comprises.

Ce qui manque n'est jamais un refus du schéma. Les montants fixés et tous les montants à part positifs, pris ou non, restent au plus égaux au total (`amounts_exceed_total`) ; un membre servi est un participant (`unknown_participant`).

`FullEntry` réunit les versions 1 et 2, dont l'effet se calcule toujours ; les contrôles communs aux versions 2 et 3 vivent dans `checkPaid`.

## Identifiant et frais communs d'un montant à part

`id` (`ItemId`), obligatoire en version 3, facultatif en version 2, unique dans la saisie (`duplicate_item`) ; `common: true` marque des frais communs, absent sinon, refusé sur une remise (`common_discount`) et, en version 3, sans membres (`common_without_members`).

Aucun calcul de part ne les lit, et l'historique ne montre pas leur changement. Deux versions qui ne diffèrent que par eux ont le même contenu (`sameContent`), sauf la marque tant qu'il manque quelque chose : elle décide qui est attendu.

Le formulaire les garde de la lecture à l'écriture (`ItemDraft`, `operationForm.ts`) sans jamais en créer ; un montant à part changé en remise perd la marque à l'enregistrement, pas l'identifiant.

Une saisie que le formulaire ne sait pas redire (montants fixés et poids inégaux à côté d'un montant à part, qu'aucun écran n'écrit, ou une part nulle) se rouvre en montants par membre : ses montants à part s'y perdent, identifiants compris, sans changer une part.

## Ce qui manque

Repères : `completionOf`, `packages/core/src/completion.ts`.

Complète quand les montants fixés et les montants à part pris couvrent le total, que chaque montant à part et chaque remise a un membre, et que chaque participant a un montant fixé ou un montant à part positif hors frais communs, même partagé (`withoutOwn`).

Une dépense faite seulement de frais communs, tous donnés, est complète quand chaque participant en partage un : sans plat ni montant fixé, seuls manquent ceux qui n'ont aucun de ces frais. Dès qu'un plat ou un montant fixé existe, qui n'a que des frais manque.

Chaque participant d'une dépense complète se retrouve donc dans la version 2 équivalente, sur une ligne ou un montant à part positif (testé par propriété).

`missing` nomme les participants sans rien à eux ; `waitingFor` nomme qui peut compléter : eux, ou tous les participants et payeurs quand il reste quelque chose sans que personne ne manque.

`completedEntry` rend la version 2 équivalente d'une version 3 qui ne manque de rien, `fullEntry` la saisie à calculer quelle que soit sa version, `undefined` pour une dépense à compléter. Aucun lecteur ne teste `version === 3` pour savoir si elle compte : une version 3 complète est acceptée partout.

`computeEffect` ne rend aucun effet tant qu'il manque quelque chose ; `paymentsOf` dit quand même qui a payé.

## Dans l'app

`splitOperations` (`src/model/group.ts`) sépare `operations`, ce qui compte, de `waiting`, les dépenses à compléter et les revenus liés à l'une d'elles ; `groupTotals` et `GroupView` portent les deux. Soldes, statistiques, filtres et remboursements suggérés ne lisent que `operations`, où une version 3 complète est déjà lue comme sa version 2.

La suppression l'emporte : une dépense à compléter supprimée quitte `waiting`, son revenu avec elle.

La ligne « Ces soldes comptent N saisies non envoyées » (`syncLine`) ne compte pas les opérations en attente. Elle ne dit donc rien d'une saisie non envoyée qui fait redevenir à compléter une dépense complète sur le serveur, alors que les soldes l'ont déjà retirée.

Son adresse et celle de sa modification disent qu'elle n'existe pas. Dans l'historique, une version à compléter a sa carte et son montant, sans se déplier (`viewable` faux), donc sans « Voir » ni « Restaurer » ; les flèches d'une version voisine n'y mènent pas.

## Différence entre deux versions

Quand l'une des deux est à compléter, la répartition se compare telle que saisie (montants fixés, montants à part, participants ajoutés et retirés), faute de parts ; `completion` dit que la dépense est devenue complète (`completed`) ou qu'il lui manque de nouveau quelque chose (`reopened`).

## Réponse ajoutée à la version actuelle

Repères : `mergeRevision`, `packages/core/src/mergeRevision.ts` ; aucun appelant, ni serveur ni app.

`mergeRevision` reçoit la version de départ, l'actuelle et la réponse, et rend soit la version à écrire, soit un seul `Conflict` ; fonction pure, qui ne lève aucune exception. Les règles sont aux points 25 à 33 de la décision.

La version rendue porte les identifiants, l'auteur et l'heure de la réponse ; elle s'écrit en version 2 dès que plus rien ne manque.

Sur la saisie, si un côté n'a rien changé, celle de l'autre est rendue telle quelle : corriger un titre passe donc même quand la répartition a été refaite en parts égales.

Sinon les trois saisies se lisent en version 3 (`asV3`). Une saisie à poids, une ligne sans identifiant ou une opération qui n'est plus une dépense ne s'y lit pas : `split_changed`.

Les montants à part se comparent par identifiant, leurs membres et les participants comme des ensembles. Un plat déjà pris par un autre est remplacé par un plat identique resté libre, cherché une fois tous les autres placés.

Des frais communs partagés entre tous les participants de leur version le restent entre tous ceux du résultat ; donnés à quelques-uns sur l'une des trois, leurs ajouts et leurs retraits s'additionnent, ou donnent `item_taken` si la part de quelqu'un dépasse ce que chaque côté lui donnait. Ajoutés depuis le départ par un seul côté pour tous ses participants, ils s'étendent à tous ceux du résultat ; par les deux, seulement si chacun les partage entre tous. Marqués d'un côté seulement, ils suivent la règle d'un plat.

Plusieurs conflits : `RANK` dit lequel est rendu. `unknown_base` ne vient jamais de la comparaison, mais de qui cherche la version de départ ; `item_taken` a une liste `members` vide quand le plat a été laissé par ceux qui l'avaient.

## Serveur et avis

Le serveur accepte et rend la version 3 par le schéma du cœur, sans migration ; il contrôle aussi ses participants (`unknownMembers`).

Une dépense à compléter ne prévient personne.

Une dépense qui devient complète, ou qui ne l'est plus, envoie « a modifié » à ceux que touche sa version complète.

Un revenu lié à une dépense à compléter prévient comme tout revenu, les avis ne lisant que son propre effet.

Trois genres d'avis sont lus par le service worker et jamais envoyés : `to_complete`, `completed`, et `reminder`, seul sans auteur.

## Tests

`completion.test.ts` : chaque cas de la règle, et par propriété les mêmes parts et paiements que la version 2 équivalente, leur somme égale au montant payé.

`mergeRevision.test.ts` : chaque champ changé d'un côté, de l'autre, pareil et différemment, chaque conflit, et par propriété : personne ne reçoit ce qu'aucun des deux côtés n'a dit, ni deux fois ce que chacun a dit une fois, et deux réponses qui prennent des plats ou donnent des montants passent dans les deux ordres ou dans aucun, aux mêmes parts.

`group.test.ts` : les soldes au centime avant, après et de retour, depuis le serveur et depuis la file d'envoi, revenu lié compris.

`previousApp.test.ts` fige le schéma de l'app d'avant : page refusée entière pour une version 3 comme pour une version 2 à identifiant ou à marque, copie et file gardées, tout relu une fois à jour. `notification.test.ts` fige de même la lecture du service worker d'avant.

Bout en bout (`depense-a-completer.spec.ts`) : écrite par l'API, elle ne change aucun solde, puis compte au centime une fois complète.
