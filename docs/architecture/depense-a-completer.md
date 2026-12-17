# Dépense à compléter

Une dépense dont il manque encore des parts : elle se voit partout sans compter nulle part, jusqu'à ce que rien ne manque (décision [Dépense à compléter](../decisions/depense-a-completer.md)).

Elle naît d'une réponse à la question que pose « Ajouter » ou « Enregistrer » quand la saisie laisse quelque chose à personne, jamais sans ce geste, ou en restaurant une de ses versions.

## Saisie version 3

Repères : `entryV3Schema`, `packages/core/src/entry.ts`.

Dépense seulement : payeurs et total comme en version 2, `participants` (au moins un, le payeur seulement s'il partage), `lines` à montants fixés seuls, éventuellement vide, et des montants à part (`items`) dont les membres sont vides tant que personne ne les a pris, remises comprises.

Ce qui manque n'est jamais un refus du schéma. Les montants fixés et tous les montants à part positifs, pris ou non, restent au plus égaux au total (`amounts_exceed_total`) ; un membre servi est un participant (`unknown_participant`).

`FullEntry` réunit les versions 1 et 2, dont l'effet se calcule toujours ; les contrôles communs aux versions 2 et 3 vivent dans `checkPaid`.

## Identifiant et frais communs d'un montant à part

`id` (`ItemId`), obligatoire en version 3, facultatif en version 2, unique dans la saisie (`duplicate_item`) ; `common: true` marque des frais communs, absent sinon, refusé sur une remise (`common_discount`) et, en version 3, sans membres (`common_without_members`).

Aucun calcul de part ne les lit, et l'historique ne montre pas leur changement. Deux versions qui ne diffèrent que par eux ont le même contenu (`sameContent`), sauf la marque tant qu'il manque quelque chose : elle décide qui est attendu.

Le formulaire les garde de la lecture à l'écriture (`ItemDraft`, `operationForm.ts`) ; un montant à part changé en remise perd la marque à l'enregistrement, pas l'identifiant.

`withItemIds` (`operationForm.ts`) est le seul endroit qui tire un identifiant, à la lecture du formulaire, pour un montant à part ajouté ; jamais sur un revenu ou un remboursement.

Sur une dépense ordinaire, il n'écrit ni identifiant ni marque pour un montant à part ajouté tant que `IDENTIFIES_ORDINARY_ITEMS` est faux : un téléphone dont l'app date d'avant leur lecture refuserait la page de changements entière. Une dépense à compléter les écrit toujours.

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

`splitOperations` (`src/model/group.ts`) sépare `operations`, ce qui compte, de `waiting`, les dépenses à compléter et les revenus liés à l'une d'elles ; `alive` réunit les deux dans l'ordre de la liste. `GroupView` porte les trois.

Soldes, statistiques, remboursements suggérés et suggestions de saisie ne lisent que `operations`, où une version 3 complète est déjà lue comme sa version 2. Ce qui montre, nomme ou compte des lignes lit `alive` : liste, détail, filtres, usages des étiquettes et des emoji.

Une dépense à compléter n'a pas d'effet : `paidSide` dit qui a payé et combien, pour toute opération montrée.

La suppression l'emporte : une dépense à compléter supprimée quitte `waiting`, son revenu avec elle.

La ligne « Ces soldes comptent N saisies non envoyées » (`syncLine`, `pendingInBalances`) compte les opérations dont la file d'envoi change les soldes, donc aussi celle qu'elle en sort en la rendant à compléter ; une opération en attente sur le téléphone comme sur le serveur n'en est pas.

## Écrans

Liste : la ligne garde sa date et dit, à la place de ma part, ce que la dépense attend de moi (`waitingRole`, `group.ts`) : « Je dois compléter » pour qui est dans `waitingFor`, « En attente des autres » pour tout autre participant ou payeur, « Pas concerné, à compléter » pour les autres membres. Un revenu lié dit « En attente de « Chalet » ».

Un « ? » marque l'emoji de sa ligne, caché aux lecteurs d'écran puisque la mention le dit ; ni un revenu lié ni une dépense supprimée n'en ont.

Filtres (`keeps`, `listFilter.ts`) : ses participants sont ceux qu'elle concerne, « Me concerne » y ajoute ses payeurs, et le montant est celui payé. L'en-tête chiffré d'une liste filtrée la compte à part ([filtres.md](filtres.md), Chiffre au-dessus de la liste) ; la feuille des filtres des statistiques annonce ses résultats et offre ses mois sans elle.

Détail (`WaitingBox`, `WaitingLine.tsx`) : entre qui a payé et la répartition, un encadré dit ce qui reste à attribuer et à qui il manque quelque chose, ou la remise sans preneur. Pas de « Annulée ou remboursée ? » ; « Supprimer » reste.

« Compléter », fixé en bas de l'écran et visible de tous, ouvre `/operations/:id/modifier` droit sur la répartition (`directSplit`) ; « Modifier », en haut, ouvre la première étape du même formulaire.

« Partager à N » (`sharedRest`, `ShareRestSheet.tsx`) : offert dans l'encadré quand plus personne ne manque, qu'aucun montant à part n'est à attribuer et qu'il reste de l'argent. Une feuille dit ce que chacun aurait et que la dépense comptera ; confirmer ajoute le reste en frais communs. La feuille se ferme d'elle-même si une synchro fait cesser ce cas.

Répartition (`waitingSplit`, `SplitView.tsx`) : les montants à part, « à attribuer » sous un rond « ? » quand personne ne les a pris, puis les participants qui ont un montant fixé ou à qui il manque quelque chose. La part de chacun d'un plat n'est dite que si elle tombe juste, les centimes restants ne se donnant qu'une fois la dépense complète.

Revenu lié : il mène à la dépense qu'il attend, reste modifiable et supprimable, et son formulaire nomme la dépense en la disant à compléter.

## Formulaire

Repères : `editWaiting`, `completionIn`, `restTaker`, `readEntry` (`operationForm.ts`), `waitingHeading`, `takesItems` (`split.ts`), `EditExpense` (`Forms.tsx`).

`editWaiting` ouvre une version 3 incomplète avec `toComplete`, gardé jusqu'à l'enregistrement : montants fixés dans leurs champs, montants à part avec leur identifiant et leur marque. Enregistrer sans rien toucher réécrit la même saisie (testé par propriété).

Un participant sans montant y est « manquant » et jamais une part du reste : la répartition reste en montants, sans onglets, sans « Remettre à parts égales » ni « chacun », et corriger le titre ou le montant ne complète rien.

`readEntry` écrit la version 2 équivalente dès que rien ne manque (`completedEntry`), la version 3 sinon ; un manque n'est pas une erreur.

Les montants à part sans personne comptent dans les sommes du formulaire (`countsIn`) : au-delà du total, c'est une erreur du formulaire et non un refus du schéma. Le montant de la dépense reste obligatoire, la somme de ce qui est déjà donné n'étant pas un total.

« Donner à Isidore » (« Prendre le reste » pour moi) écrit tout le reste comme montant de la seule personne à qui il manque quelque chose, quand aucun montant à part n'est à attribuer.

« Partager à N » crée un montant à part en frais communs ; sans la marque tant que quelqu'un n'avait rien, sa part devenant ce qu'il a à lui, qu'un plat reste à attribuer ou non.

« Partager les N à M » donne tous les montants à payer sans personne, lus ou tapés, sans les marquer frais communs.

Décocher un membre rend ses plats à attribuer, et en cocher un l'ajoute aux frais communs qui étaient pour tous les cochés ; une fois tout le monde décoché, ces frais restent à attribuer.

Des frais communs que plus personne ne partage s'écrivent sans la marque, que le schéma refuse sans membre (`itemOf`) ; le formulaire la garde, pour que les redonner à quelqu'un revienne au même.

L'étape de la répartition montre les champs des membres, ou à leur place « Part de chacun » repliée quand la dépense a des plats et qu'aucun montant n'était fixé à l'ouverture (`takesItems`) ; ce qui manque se dit alors au-dessus des plats.

Un montant à part ajouté ou changé depuis l'ouverture du formulaire est teinté (`itemChanged`).

La feuille d'un montant à part accepte « Personne » sur toute dépense, dès l'ajout ; ce montant sort alors de ce que les autres se partagent à l'écran (`givenOf`).

L'emoji suggéré ne s'enregistre que si le titre a changé depuis l'ouverture : compléter une dépense ne lui en donne pas un qu'elle n'avait pas.

`EditExpense` est le même composant pour une dépense complète ou non : complétée par un autre téléphone pendant la saisie, elle garde le formulaire monté et ce qui y est tapé.

## Question à l'enregistrement

Repères : `restQuestion` (`src/model/restQuestion.ts`), `RestQuestionSheet.tsx`, option `asks` de `useOperationForm` (`FormFrame.tsx`).

Une seule question à la fois, dans cet ordre : des montants à part à personne (`dishes`), des remises à personne (`discounts`), des membres sans montant (`people`), un reste quand chacun a quelque chose (`rest`), des membres sans rien alors que rien ne reste (`nothing`).

Chaque réponse porte le formulaire qu'elle enregistre : `shared`, complet, ce qui reste étant donné ; `waiting`, à compléter. Une réponse dont le formulaire complet ne se lirait pas n'est pas offerte.

Les autres erreurs du formulaire passent d'abord (titre, montant, dépassement) : la lecture se juge sur ce que la réponse enregistrerait, et « Ajouter » n'est pas grisé par ce qui se demande.

Échap, un appui à côté ou le retour du navigateur ferment la feuille sans toucher à la saisie ; « Continuer la répartition » et « Corriger les montants » mènent à l'étape de la répartition.

Aucune question à parts égales depuis l'étape de la dépense, en parts quand chaque montant à part est à quelqu'un, ni quand des montants à part laissent un reste à partager et qu'aucun montant n'est tapé pour un membre : le geste dit déjà que le reste est pour tous.

Une répartition ouverte puis laissée telle quelle pose la question, son bouton disant « Ajouter » et non « Ajouter à parts égales ».

En parts, un montant à part à personne se partage ou s'attribue, sans pouvoir attendre : une part prend tout ce qui reste, et rien ne manquerait.

« Les laisser compléter » ne se dit que si plusieurs membres sont sans montant, sans moi, et qu'un participant au moins n'aurait rien à lui ; sinon « Enregistrer à compléter ».

À la modification d'une dépense complète, `people` et `nothing` ne se demandent que si la répartition a changé : corriger un titre n'en pose aucune. Une dépense ouverte à compléter n'en pose pas non plus, sauf si une réponse encore dans la file l'avait complétée.

`shared` écrit la même saisie, au centime, qu'un enregistrement sans question quand celui-ci était possible (testé par propriété) ; les identifiants des montants à part ne sont tirés que pour `waiting`.

## Réponse envoyée

Repères : `answerStartOf` (`group.ts`), `FormState.basedOn` (`operationForm.ts`), `nextBatch` (`groupStore.ts`).

Une version porte `basedOn` quand celle qu'on a ouverte était à compléter, ou attendait encore dans la file en étant elle-même une réponse. Toute autre version part sans, et remplace ce qui est enregistré.

Le départ est `written` si la version montrée vient du serveur, `sent` si elle vient de la file d'envoi. Il est figé à l'ouverture du formulaire : une synchro pendant la saisie ne le change pas, sinon la réponse paraîtrait retirer ce que les autres viennent de prendre.

Un lot porte au plus 5 réponses (`MAX_BATCH_ANSWERS`), les autres versions ne comptant pas : comparer une dépense de 100 plats prend environ 0,7 ms, et l'offre gratuite en donne 10 par requête.

## Réponse refusée

Repères : `refusedAnswers`, `keepAnswersOf` (`groupStore.ts`), `RefusedAnswer.tsx`.

Un refus n'est publié qu'après la lecture qui suit l'envoi, pour que le bandeau arrive sur la dépense à jour. L'app ne dit « a pris « Quatre fromages » » qu'au-dessus d'une répartition qui le montre.

Il n'est dit que si la réponse est partie avec du réseau et que l'écran de la dépense est resté ouvert : un envoi en échec, l'écran quitté ou le formulaire rouvert l'oublient ; une lecture en échec le garde pour la suivante. La réponse sort alors de la file sans avis, et la dépense reste à compléter. Un refus lu par une autre fenêtre du même groupe n'est pas dit non plus.

Le bandeau nomme qui et quoi d'après le conflit, et la ligne concernée est surlignée (`concernedBy`), ou les plats de la personne quand elle n'a pas de ligne ; il part par sa croix ou dès qu'une nouvelle version de la même dépense est enregistrée.

`already_answered` et `answered_since` se disent « La part de Firmin a changé entre-temps. », jamais « Firmin a répondu » : quelqu'un d'autre a pu répondre pour lui.

`item_taken` se dit « Firmin a pris « Calzone » entre-temps. » même quand Firmin l'avait déjà et que c'est Agathe qui l'a quittée : le conflit ne dit que qui l'a maintenant.

Une réponse dont le formulaire était ouvert sur une version refusée depuis repart du départ de celle-ci (`refusedStarts`, en mémoire) : le serveur n'en a rien gardé et refuserait tout ce qui part d'elle (`unknown_base`). Enregistrée pendant que la première est encore en vol, ou quand une autre fenêtre du groupe a reçu le refus, elle est refusée ainsi.

Refusée alors qu'elle part, directement ou non, d'une réponse refusée (`unseen`, en mémoire : une autre fenêtre ne le sait pas), une réponse ne dit que « La dépense a changé entre-temps. » : le serveur l'a comparée à une version que personne d'autre n'a vue, et le conflit peut nommer un changement qui n'a pas eu lieu.

## Historique et restauration

Chaque version s'ouvre, à compléter ou non. Le résumé d'une carte ajoute « complète » ou « à compléter » quand la version a changé cela, et « qui doit compléter » quand elle n'a changé que cela (`waitedFor`, une marque de frais communs) ; un montant fixé absent s'y lit « non fixé ».

Ni le détail d'une dépense à compléter ni ses versions passées ne disent qu'elle est hors des soldes ; l'en-tête d'une liste filtrée et le revenu qui l'attend le disent.

La feuille de restauration dit ce que le geste fait aux soldes : la dépense en sort, ou y revient, avec l'argent rendu sur elle s'il y en a (`countingText`, `RestoreSheet.tsx`). Une version d'un revenu dit de même qu'il attend sa dépense, ou qu'il compte quand celui d'aujourd'hui attend.

## Différence entre deux versions

Quand l'une des deux est à compléter, la répartition se compare telle que saisie (montants fixés, montants à part, participants ajoutés et retirés), faute de parts ; `completion` dit que la dépense est devenue complète (`completed`) ou qu'il lui manque de nouveau quelque chose (`reopened`).

## Réponse ajoutée à la version actuelle

Repères : `mergeRevision`, `packages/core/src/mergeRevision.ts`, appelé par le serveur ([synchronisation.md](synchronisation.md), section « Réponse à une dépense à compléter »).

`mergeRevision` reçoit la version de départ, l'actuelle et la réponse, et rend soit la version à écrire, soit un seul `Conflict` ; fonction pure, qui ne lève aucune exception. Les règles sont aux points 25 à 33 de la décision.

La version rendue porte les identifiants, l'auteur et l'heure de la réponse ; elle s'écrit en version 2 dès que plus rien ne manque.

Sur la saisie, si un côté n'a rien changé, celle de l'autre est rendue telle quelle : corriger un titre passe donc même quand la répartition a été refaite en parts égales.

Sinon les trois saisies se lisent en version 3 (`asV3`). Une saisie à poids, une ligne sans identifiant ou une opération qui n'est plus une dépense ne s'y lit pas : `split_changed`.

Les montants à part se comparent par identifiant, leurs membres et les participants comme des ensembles. Un plat déjà pris par un autre est remplacé par un plat identique resté libre, cherché une fois tous les autres placés.

Des frais communs partagés entre tous les participants de leur version le restent entre tous ceux du résultat ; donnés à quelques-uns sur l'une des trois, leurs ajouts et leurs retraits s'additionnent, ou donnent `item_taken` si la part de quelqu'un dépasse ce que chaque côté lui donnait. Ajoutés depuis le départ par un seul côté pour tous ses participants, ils s'étendent à tous ceux du résultat ; par les deux, seulement si chacun les partage entre tous. Marqués d'un côté seulement, ils suivent la règle d'un plat.

Plusieurs conflits : `RANK` dit lequel est rendu. `unknown_base` ne vient jamais de la comparaison, mais de qui cherche la version de départ ; `item_taken` a une liste `members` vide quand le plat a été laissé par ceux qui l'avaient.

## Serveur et avis

Le serveur accepte et rend la version 3 par le schéma du cœur ; il contrôle aussi ses participants (`unknownMembers`).

Une version 3 qui ne manque de rien est écrite et servie en version 2 (`writtenRevision`, `packages/core/src/operation.ts`).

Repères des avis : `kindOf` et `isAsked`, `packages/core/src/notifications.ts` ; l'auteur d'une version n'en reçoit jamais d'avis.

Créée à compléter, ou restaurée ainsi après une suppression, elle envoie `to_complete` à ceux de `waitingFor` : un payeur qui ne partage pas la dépense n'est donc prévenu qu'à la fin, sauf s'il reste quelque chose sans que personne ne manque.

Tant qu'elle reste à compléter, une version ne prévient que dans deux cas, par `to_complete` : le participant ajouté que la dépense attend, lui seul ; tous les participants et payeurs, une fois, quand plus personne ne manque (le dernier a quelque chose à lui, ou a été décoché) et qu'il reste pourtant de quoi attribuer. Qui perd ce qu'il avait pris n'est pas prévenu.

Devenue complète, elle envoie `completed` à tous ses participants et payeurs, même à celui dont une remise annule la part ; un participant décoché entre-temps ne reçoit rien.

Supprimée à compléter, elle envoie `deleted` à ses participants et payeurs.

Complète puis de nouveau à compléter, elle envoie `to_complete` à ceux qu'elle attend et `changed` aux autres que touchait sa version complète.

Créée et complétée par la même personne dans le même envoi, elle n'envoie que `added`.

Si un membre complète, dans le même envoi, ce qu'un autre lui y laissait (deux membres sur un téléphone hors ligne), il ne reçoit pas `to_complete`, sauf si elle l'attend encore.

Un revenu lié à une dépense à compléter prévient comme tout revenu, les avis ne lisant que son propre effet.

Une réponse qui laisse la dépense telle qu'elle était (`sameContent`) ne prévient personne, alors qu'une version sans départ qui redit la même chose prévient toujours (`queueNotifications`, `apps/server/src/notifications.ts`).

Le genre d'avis `reminder`, seul sans auteur, est lu par le service worker et jamais envoyé.

## Tests

`completion.test.ts` : chaque cas de la règle, et par propriété les mêmes parts et paiements que la version 2 équivalente, leur somme égale au montant payé.

`mergeRevision.test.ts` : chaque champ changé d'un côté, de l'autre, pareil et différemment, chaque conflit, et par propriété : personne ne reçoit ce qu'aucun des deux côtés n'a dit, ni deux fois ce que chacun a dit une fois, et deux réponses qui prennent des plats ou donnent des montants passent dans les deux ordres ou dans aucun, aux mêmes parts.

`notifications.test.ts` (cœur) : qui reçoit quel avis à chaque passage entre absente, à compléter, complète et supprimée ; celui du serveur en rejoue les principaux depuis la base, et une version d'une autre requête intercalée.

`group.test.ts` : les soldes au centime avant, après et de retour, depuis le serveur et depuis la file d'envoi, revenu lié compris, et ce que la ligne des saisies non envoyées compte.

`ExpenseToComplete.test.tsx` : les écrans, dont chaque mention de la liste, les en-têtes des listes filtrées, les soldes et les statistiques identiques au texte près avec et sans elle, et chaque sens de restauration suivi de son annulation.

`operationForm.toComplete.test.ts` : le formulaire au centime, et par propriété la même saisie réécrite sans rien toucher ; les deux états de `IDENTIFIES_ORDINARY_ITEMS`. `EditExpense.test.tsx` : ses écrans, sans passer par le détail. `CompleteExpense.test.tsx` : le parcours depuis le détail, « Partager à N », le bandeau, et ses silences.

`restQuestion.test.ts` : chaque question, ses réponses au centime, et par propriété que rien ne s'enregistre à compléter sans la réponse qui le dit. `RestQuestion.test.tsx` : ses textes et ses boutons, la saisie intacte une fois fermée, l'ajout puis la modification sans réseau.

`answerStart.test.ts` (modèle) : de quelle version et sous quelle forme part une réponse. `answers.test.ts` (app) : ce qui part avec elle, les lots, et quand un refus est publié. `RefusedAnswer.test.ts` : la phrase de chaque conflit et ce qu'elle surligne.

`previousApp.test.ts` fige le schéma de l'app d'avant : page refusée entière pour une version 3 comme pour une version 2 à identifiant ou à marque, copie et file gardées, tout relu une fois à jour. `notification.test.ts` fige de même la lecture du service worker d'avant.

Bout en bout (`depense-a-completer.spec.ts`) : écrite par l'API, elle se voit sur deux téléphones, dont un hors ligne, sans changer aucun solde, puis compte au centime une fois complète.

Bout en bout (`completer.spec.ts`) : ajoutée à compléter sans réseau, complétée d'un autre navigateur, mêmes soldes au centime avant et après ; complétée depuis deux téléphones dont un hors ligne, deux modifications à la suite, mêmes soldes au centime sur les deux ; le même plat pris par les deux, le second le lit sur la dépense à jour et en prend un autre.
