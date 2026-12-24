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

Sur toute dépense, complète ou à compléter, il écrit un identifiant pour chaque montant à part qui n'en a pas, ajouté ou enregistré sans, et garde la marque « frais communs ». Un téléphone dont l'app date d'avant leur lecture refuse la page de changements entière jusqu'à sa mise à jour.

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

`splitOperations` (`src/model/group.ts`) sépare, par la règle des soldes du cœur (`balanceStandings`), `operations`, ce qui compte, de `waiting`, les dépenses à compléter et les revenus liés à l'une d'elles ; `alive` réunit les deux dans l'ordre de la liste. `GroupView` porte les trois.

Soldes, statistiques, remboursements suggérés et suggestions de saisie ne lisent que `operations`, où une version 3 complète est déjà lue comme sa version 2. Ce qui montre, nomme ou compte des lignes lit `alive` : liste, détail, filtres, usages des étiquettes et des emoji.

Une dépense à compléter n'a pas d'effet : `paidSide` dit qui a payé et combien, pour toute opération montrée.

La suppression l'emporte : une dépense à compléter supprimée quitte `waiting`, son revenu avec elle.

La ligne « Ces soldes comptent N saisies non envoyées » (`PendingLine`, `pendingInBalances`) compte les opérations dont la file d'envoi change les soldes, donc aussi celle qu'elle en sort en la rendant à compléter ; une opération en attente sur le téléphone comme sur le serveur n'en est pas.

## Écrans

Liste : la ligne garde sa date et dit, à la place de ma part, ce que la dépense attend de moi (`waitingRole`, `group.ts`) : « À compléter » pour qui est dans `waitingFor`, « En attente » pour tout autre participant ou payeur, rien pour les autres membres. Un revenu lié dit « En attente » à ses concernés. Un lecteur d'écran entend « En attente des autres », « Pas concerné, à compléter » ou « En attente de « Chalet » ».

Un « ? » marque l'emoji de sa ligne, caché aux lecteurs d'écran puisque la mention le dit ; ni un revenu lié ni une dépense supprimée n'en ont.

« Je dois compléter N dépenses » (`ToCompleteLine.tsx`) : une ligne sous celle de mon solde, sur la liste sans aucun filtre seulement, compte les dépenses qui m'attendent, saisies non envoyées comprises ; un toucher active « Me concerne » et « À compléter » et donne le focus à cette pastille, la ligne partant.

Sous « À compléter », `byRole` (`src/model/listing.ts`) range la liste en deux groupes à la place des jours, et chaque ligne dit sa date.

« En attente des autres » réunit aussi celles qui ne me concernent pas, leur mention les distinguant.

Filtres (`keeps`, `listFilter.ts`) : ses participants sont ceux qu'elle concerne, « Me concerne » y ajoute ses payeurs, et le montant est celui payé. L'en-tête d'une liste filtrée ne la compte que quand rien d'autre ne compte ([filtres.md](filtres.md), Chiffres au-dessus de la liste) ; la feuille des filtres des statistiques annonce ses résultats et offre ses mois sans elle.

Détail (`WaitingBox`, `WaitingLine.tsx`) : entre qui a payé et la répartition, un encadré dit ce qui reste à attribuer et à qui il manque quelque chose, par leur nom jusqu'à deux et par leur nombre au-delà, ou la remise sans preneur. Pas de « Annulée ou remboursée ? » ; « Supprimer » reste.

« Compléter », fixé en bas de l'écran et visible de tous, ouvre `/operations/:id/modifier` droit sur la répartition (`directSplit`) ; « Modifier », en haut, ouvre la première étape du même formulaire.

« Relancer », dans le même encadré quand il manque quelque chose à quelqu'un d'autre que moi : section Rappels, Bouton.

« Partager à N » (`sharedRest`, `ShareRestSheet.tsx`) : offert dans l'encadré quand plus personne ne manque, qu'aucun montant à part n'est à attribuer et qu'il reste de l'argent. Une feuille demande « Partager 4,70 € à 4 ? » ; confirmer ajoute le reste en frais communs. La feuille se ferme d'elle-même si une synchro fait cesser ce cas.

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

La feuille d'un montant à part peut n'avoir personne de coché, sur toute dépense, dès l'ajout ; ce montant sort alors de ce que les autres se partagent à l'écran (`givenOf`).

L'emoji suggéré ne s'enregistre que si le titre a changé depuis l'ouverture : compléter une dépense ne lui en donne pas un qu'elle n'avait pas.

`EditExpense` est le même composant pour une dépense complète ou non : complétée par un autre téléphone pendant la saisie, elle garde le formulaire monté et ce qui y est tapé.

## Question à l'enregistrement

Repères : `restQuestion` (`src/model/restQuestion.ts`), `RestQuestionSheet.tsx`, option `asks` de `useOperationForm` (`FormFrame.tsx`).

Une seule question à la fois, dans cet ordre : des montants à part à personne (`dishes`), des remises à personne (`discounts`), des membres sans montant (`people`), un reste quand chacun a quelque chose (`rest`), des membres sans rien alors que rien ne reste (`nothing`).

Chaque réponse porte le formulaire qu'elle enregistre : `shared`, complet, ce qui reste étant donné ; `waiting`, à compléter. Une réponse dont le formulaire complet ne se lirait pas n'est pas offerte.

Les autres erreurs du formulaire passent d'abord (titre, montant, dépassement) : la lecture se juge sur ce que la réponse enregistrerait, et « Ajouter » n'est pas grisé par ce qui se demande.

Échap ou un appui à côté ferment la feuille sans toucher à la saisie ; « Continuer la répartition » et « Corriger les montants » mènent à l'étape de la répartition.

À l'étape de la répartition, le retour du navigateur ferme aussi la feuille et ramène à l'étape de la dépense ; à celle de la dépense, il quitte le formulaire, comme sans la feuille.

Aucune question à parts égales depuis l'étape de la dépense, ni en parts quand chaque montant à part est à quelqu'un.

Aucune non plus quand des montants à part laissent un reste à partager et qu'aucun montant n'est tapé pour un membre : le reste est pour tous.

Une répartition ouverte puis laissée telle quelle pose la question, depuis la seconde étape seulement ; revenu à la première, son bouton vert ajoute à parts égales, sans question.

En parts, un montant à part à personne se partage ou s'attribue, sans pouvoir attendre : une part prend tout ce qui reste, et rien ne manquerait.

Des plats et une remise à personne s'y partagent ensemble, le bouton disant « Tout partager » et le texte « remise comprise ».

« Les laisser compléter » ne se dit que si plusieurs membres sont sans montant, sans moi, et que la dépense attendrait chacun d'eux ; sinon « Enregistrer à compléter ».

À la modification d'une dépense complète, `people` et `nothing` ne se demandent que si la répartition a changé : corriger un titre, ou le nom d'un montant à part, n'en pose aucune. Une dépense ouverte à compléter n'en pose pas non plus, sauf si une réponse encore dans la file l'avait complétée.

`shared` écrit la même saisie, au centime, qu'un enregistrement sans question quand celui-ci était possible (testé par propriété).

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

Ni le détail d'une dépense à compléter ni ses versions passées ne disent qu'elle est hors des soldes ; le revenu qui l'attend le dit.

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

## Rappels

Repères : `packages/core/src/reminders.ts` (échéances et contrat), `apps/server/src/reminders.ts`.

Un membre reçoit au plus un rappel par jour, demandé par quelqu'un ou automatique. Il dit combien de dépenses du groupe l'attendent (`waitingFor`) au moment de l'envoi, qu'on l'ait relancé pour elles ou non, ou donne le titre s'il n'y en a qu'une. Deux groupes font deux messages.

### Limite d'un par jour

La clé de la table `reminders` fait la limite : groupe, membre, genre (`to_complete`, le seul), jour UTC compté depuis 1970. La ligne s'insère avant l'envoi : de deux demandes simultanées, une seule l'écrit et envoie.

Un Worker arrêté entre l'insertion et l'envoi perd un rappel et n'en double aucun. Si la file refuse, les lignes des membres pour qui aucun message n'est parti sont effacées, et l'essai suivant envoie.

Un doublon reste possible hors de cette table, rare : la file a pris les messages tout en répondant par une erreur, en livre un deux fois, ou le réessaie parce que la réponse du service de notifications s'est perdue, comme pour tout avis.

Un rappel prend la place du précédent du même groupe, en attente d'envoi comme affiché ([notifications.md](notifications.md), Rappel remplacé par le suivant).

Un membre sans téléphone abonné, ou dont chaque téléphone a coupé les rappels, n'a pas de ligne : il reçoit le rappel dès qu'il s'abonne ou les rallume, si l'échéance court encore.

La journée change à 00:00 UTC, soit 1 h ou 2 h à Paris.

### Demandé par un membre

`GET` et `POST /api/groups/:token/operations/:id/reminders` (`?member=`, ou `{ member }` en corps : qui demande, jamais relancé lui-même). S'adresse à ceux à qui il manque quelque chose (`missing`), calculés sur la version du serveur.

Les deux répondent par des nombres, jamais un nom (une seule personne manquante, le nombre la désigne pourtant) : `reachable` (ont les notifications et les rappels sur au moins un téléphone), `remindedToday` (parmi eux, déjà relancés aujourd'hui, par n'importe qui et pour n'importe quelle dépense), `withoutNotifications` (aucun téléphone abonné), et `remindersOff` (abonnés, mais rappels coupés sur chacun de leurs téléphones), absent quand il vaut zéro : une app d'avant ce champ refuse une réponse qui le porte. `POST` ajoute `sent`, ceux que cette demande vient de relancer : zéro quand tous l'étaient déjà, ce qui n'est pas une erreur.

`operation_not_waiting` (409) : complète, supprimée, inconnue, ou plus personne n'y manque même s'il reste de l'argent. `notifications_unavailable` (503) : la file a refusé, à redemander ; ceux dont le message était parti restent relancés. Si la base échoue aussi au moment de retirer les autres, la route répond 500 et ils passent pour relancés jusqu'au lendemain.

### Bouton

Repères : `RemindBox` (`WaitingLine.tsx`), `useReminder.ts`, `remindedTexts` (`src/model/reminders.ts`).

L'état se lit à l'ouverture du détail, quand ceux à qui il manque quelque chose changent, au retour du réseau et au retour au premier plan. Tant qu'il n'est pas connu, ou si sa lecture échoue, le bouton s'offre sans rien dire de plus.

La réponse à un appui l'emporte sur une lecture partie avant lui, et un double appui n'envoie qu'une demande. Ce qui est connu ne vaut que pour les personnes pour qui il a été demandé, et pour le jour où il l'a été.

Un appui réussi relit le groupe : le serveur relance ceux que sa version attend, que le téléphone ne montre peut-être pas encore. Entre une lecture de l'état et la synchronisation, une phrase peut ainsi nommer la mauvaise personne, 30 secondes au plus quand le réseau répond ; la réponse ne dit pas de quelle version elle parle.

Tous déjà relancés aujourd'hui, fût-ce pour une autre dépense : l'encadré le dit dès l'ouverture (« 4 déjà relancées aujourd'hui ») et le bouton reste actif. Il devient « Relancé », grisé, après un appui qui ne laisse personne à relancer, et redevient actif dès qu'il y a de nouveau quelqu'un.

Personne de joignable : pas de bouton, l'encadré dit qui prévenir autrement. Pas de bouton non plus sur une instance sans notifications, ni pour une version encore dans la file d'envoi, que le serveur ne connaît pas.

Le serveur ne donne que des nombres : l'encadré ne nomme quelqu'un que si tous ceux qu'il nomme sont dans le même cas. Nommés, ils se disent sans accord (« Rappel envoyé aujourd'hui »), l'app ne connaissant pas leur genre.

Ceux qui ont coupé les rappels (`remindersOff`) comptent avec ceux qui n'ont pas les notifications, comme personnes que la relance n'atteint pas ; dès qu'il y en a un, l'encadré dit « ne reçoit pas les rappels » (« 1 ne reçoit pas les rappels », ou « 2 sans rappels » sous la ligne de ceux qui ont été relancés) plutôt que « n'a pas activé les notifications », faux pour lui, sans dire lequel des deux cas.

Hors ligne, le bouton est grisé, sans phrase à lui : la ligne « Hors ligne » du groupe le dit à la première lecture qui échoue. Une relance ne passe jamais par la file d'envoi, elle partirait quand la dépense est peut-être complète. Un échec se dit « non confirmé », une partie des rappels ayant pu partir, et laisse le bouton actif ; il reste dit jusqu'à l'appui suivant, ou jusqu'à ce qu'une lecture ne trouve plus personne à relancer.

Dépense complétée entre-temps (`operation_not_waiting`) : le groupe est relu et l'encadré part avec ce qui manquait, le focus allant à « Modifier ».

### Automatique

`remindAutomatically`, appelé par le gestionnaire `scheduled` du Worker. Cloudflare l'appelle chaque jour à 17:00 UTC, soit 18 h à Paris en hiver et 19 h en été, par `triggers` dans la config de l'instance ; une instance qui ne l'a jamais déployée n'envoie aucun rappel seul, et le bouton y marche.

La même tâche dépose ensuite la passe de la relance des remboursements ([relance-remboursements.md](relance-remboursements.md)).

Ni `wrangler dev` ni les tests ne déclenchent la tâche d'eux-mêmes (vérifié avec une planification à chaque minute) : en local, elle se lance par `curl "http://localhost:8787/cdn-cgi/local/scheduled"`.

Les jours se comptent par personne, en jours UTC, depuis celui où le serveur a reçu la version depuis laquelle la dépense l'attend sans interruption (`automaticReminders`). Premier rappel du 2e au 6e jour, second du 7e au 9e, puis plus rien : un passage manqué se rattrape le lendemain.

Ce compte repart quand la dépense redevient à compléter ou est restaurée, quand la personne est ajoutée ou perd ce qu'elle avait pris, et pour tous quand plus personne ne manque alors qu'il reste quelque chose. La réponse d'un autre ou un titre corrigé ne le change pas.

Dans ce dernier cas, tous les participants et payeurs sont relancés, sauf l'auteur de la dernière version.

Une échéance est tenue par tout message parti ce jour-là ou après qui comptait cette dépense, demandé ou automatique : `reminders.operations` garde la liste des dépenses comptées.

Une version reçue avant que son heure soit gardée (`received_at` vide) compte comme très ancienne : elle ne rappelle personne.

L'adresse de l'instance est celle de l'abonnement, à défaut celle de n'importe quel autre ; sans aucune, rien ne part et le journal le dit (`withoutAddress`).

Chaque passage mené au bout écrit une ligne de journal, sans titre ni nom, après celle d'une file en échec (`not_queued`) s'il y en a une : dépenses lues, rappels échus, membres relancés, messages déposés. Il efface les lignes de plus de 30 jours.

### Coût d'un passage

Cinq appels à la base au plus pour un passage, quel que soit le nombre de groupes, comme pour une demande, recherche du groupe et du membre comprises (comptés par des tests, ces deux recherches à part).

L'index partiel `operations_waiting` ne contient que les dépenses en version 3, donc à compléter ; D1 ne l'emploie que pour une requête qui écrit la même condition, son `3` en toutes lettres. `revisions_operations` (opération, `seq`) donne les versions d'une dépense. Un test lit le plan de chaque requête.

`operations_waiting` fait refuser par SQLite tout contenu d'opération qui n'est pas du JSON.

Un passage relit l'historique de 50 dépenses au plus (`MAX_PASS_EXPENSES`), tous groupes confondus, parmi celles dont la dernière version a 9 jours au plus. Au-delà, chaque jour lit la tranche suivante et le journal dit leur nombre (`over`). Un passage manqué ne se rattrape alors qu'au retour de la tranche, et une dépense peut perdre un rappel quand la liste change d'un jour à l'autre ; au-delà de 150, certaines n'auraient pas leur second rappel.

Ni le nombre de versions d'une dépense ni celui des dépenses à compléter d'un groupe relancé ne sont bornés : 1 000 dépenses oubliées dans un groupe coûteraient environ 11 ms de plus (mesuré sous Node, dépenses de 20 plats).

Calcul mesuré sous Node sur un ordinateur portable, base simulée, donc sans la lecture des réponses de D1 : 0,15 ms pour 2 dépenses de 5 versions, 5 ms pour 50 dépenses de 15 versions à 20 plats, 17 ms à 100 plats. L'offre gratuite donne 10 ms par passage ; l'usage réel reste à lire dans les journaux de Cloudflare.

## Tests

`completion.test.ts` : chaque cas de la règle, et par propriété les mêmes parts et paiements que la version 2 équivalente, leur somme égale au montant payé.

`mergeRevision.test.ts` : chaque champ changé d'un côté, de l'autre, pareil et différemment, chaque conflit, et par propriété : personne ne reçoit ce qu'aucun des deux côtés n'a dit, ni deux fois ce que chacun a dit une fois, et deux réponses qui prennent des plats ou donnent des montants passent dans les deux ordres ou dans aucun, aux mêmes parts.

`notifications.test.ts` (cœur) : qui reçoit quel avis à chaque passage entre absente, à compléter, complète et supprimée ; celui du serveur en rejoue les principaux depuis la base, et une version d'une autre requête intercalée.

`group.test.ts` : les soldes au centime avant, après et de retour, depuis le serveur et depuis la file d'envoi, revenu lié compris, et ce que la ligne des saisies non envoyées compte.

`ExpenseToComplete.test.tsx` : les écrans, dont chaque mention de la liste, les en-têtes des listes filtrées, le bandeau et le filtre « À compléter » jusque dans les statistiques, les soldes et les statistiques identiques au texte près avec et sans elle, et chaque sens de restauration suivi de son annulation.

`operationForm.toComplete.test.ts` : le formulaire au centime, et par propriété la même saisie réécrite sans rien toucher ; un plat retiré d'une dépense enregistrée complète n'attend que son membre, ses frais marqués. `EditExpense.test.tsx` : ses écrans, sans passer par le détail. `CompleteExpense.test.tsx` : le parcours depuis le détail, « Partager à N », le bandeau, et ses silences.

`restQuestion.test.ts` : chaque question, ses réponses au centime, et par propriété que rien ne s'enregistre à compléter sans la réponse qui le dit. `RestQuestion.test.tsx` : ses textes et ses boutons, la saisie intacte une fois fermée, l'ajout puis la modification sans réseau.

`answerStart.test.ts` (modèle) : de quelle version et sous quelle forme part une réponse. `answers.test.ts` (app) : ce qui part avec elle, les lots, et quand un refus est publié. `RefusedAnswer.test.ts` : la phrase de chaque conflit et ce qu'elle surligne.

`previousApp.test.ts` fige le schéma de l'app d'avant : page refusée entière pour une version 3 comme pour une version 2 à identifiant ou à marque, copie et file gardées, tout relu une fois à jour. `notification.test.ts` fige de même la lecture du service worker d'avant.

`reminders.test.ts` (cœur) : qui est rappelé chaque jour sur vingt jours, pour chaque remise à zéro. Celui du serveur, sur la base locale et une file simulée : un seul message pour trois demandes, deux demandes ou deux passages simultanés, demande le matin puis passage le soir, passage manqué, file en échec, changement d'heure. `api-notifications.test.ts` : les routes, et la tâche planifiée dans workerd avec la planification de `wrangler.jsonc`, la même que celle du modèle de production.

`RemindMissing.test.tsx` : chaque état du bouton, double appui, échec, hors ligne, dépense complétée entre-temps, lecture arrivée après un appui, personnes changées pendant l'envoi, lendemain. `reminders.test.ts` (app) : ses textes.

Bout en bout (`depense-a-completer.spec.ts`) : écrite par l'API, elle se voit sur deux téléphones, dont un hors ligne, sans changer aucun solde, se retrouve par le bandeau, ne donne rien à compter aux statistiques sous son filtre, puis compte au centime une fois complète.

Bout en bout (`completer.spec.ts`), trois téléphones : ajoutée avec deux plats à personne, complétée par les deux autres, la réponse saisie la première, hors ligne, arrivant la dernière ; à chaque étape, soldes et statistiques des trois identiques à ceux d'avant, puis changés du montant exact.

Même fichier, deux téléphones : une dépense complète rouverte par un plat retiré sort des soldes avec l'argent rendu sur elle, et les deux y reviennent au centime ; supprimée pendant qu'une réponse attend hors ligne, rien ne la ramène, puis restaurée elle se complète.

Même fichier, deux téléphones : ajoutée à compléter sans réseau, retrouvée par le bandeau et complétée de l'autre, d'où le bandeau part, le nombre de la pastille partant sur les deux, mêmes soldes au centime avant et après ; le même plat pris par les deux, le second le lit sur la dépense à jour et en prend un autre.

Bout en bout du bouton, dans le même fichier : « Relancer » depuis un téléphone, « déjà envoyé » sur l'autre, puis plus de bouton une fois la dépense complète. Les abonnements y portent une clé invalide, sur laquelle le Worker s'arrête avant tout envoi, comme dans les captures.

Bout en bout (`depense-avec-ticket.spec.ts`) : un ticket enregistré avec des plats à attribuer, complété d'un autre téléphone, compte au centime, sa capture et la marque de ses frais gardées.
