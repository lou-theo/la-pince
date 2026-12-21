# Relance des remboursements

Chaque soir, un membre qui doit plus que le seuil de relance du groupe reçoit un avis qui dit combien il doit et à qui, puis un rappel chaque semaine tant qu'il doit plus (décision [Relance des remboursements](../decisions/relance-des-remboursements.md)).

## Dette et décision

Repères : `debtsOf`, `refundReminderStep`, `packages/core/src/refundReminder.ts`.

La dette d'un membre est le total de ses remboursements suggérés (`from` à ce membre), calculés comme ceux d'une demande de remboursement : `countedEffects`, soldes, `suggestTransfers` avec les invités que `honouredReferents` retient (`suggestedTransfersOf`, [demande-de-remboursement.md](demande-de-remboursement.md)).

Un invité doit au seul membre avec qui il règle ; ce membre doit aux autres sa part et celle de son invité. Un membre à qui l'on doit ne doit rien et n'est jamais relancé.

Les créanciers d'une dette sont rangés du plus gros montant au plus petit, puis dans l'ordre des membres.

`refundReminderStep` décide pour un membre, d'après sa dette, le seuil du jour et l'état de sa relance :

- dette strictement au-dessus du seuil, sans état : passage (`crossed`) ; 50,00 € de dette pour 50,00 € de seuil ne relancent pas, 50,01 € relancent ;
- au-dessus, avec un dernier avis vieux de 7 jours ou plus (`REFUND_REMINDER_DAYS`) : rappel (`weekly`) ; un soir manqué se rattrape le lendemain, et le rappel suivant compte depuis ce lendemain ;
- au seuil ou en dessous, avec un état : état effacé (`cleared`), si bien que repasser au-dessus est un nouveau passage ;
- sinon rien.

Le seuil se lit chaque soir : relevé au-dessus d'une dette, il efface son état ; abaissé sous une dette sans état, il la fait passer.

## Contrat

Repères : `refundThresholdSchema` (`packages/core/src/refundReminder.ts`), `groupResponseSchema` et `groupUpdateSchema` (`packages/core/src/group.ts`), `pushMessageSchema` (`packages/core/src/notifications.ts`).

`refundThreshold`, en centimes entiers, de 1 à `MAX_CENTS` : toujours rendu par le serveur dans le groupe ; absent d'une copie du groupe gardée avant lui, ou illisible, il vaut `DEFAULT_REFUND_THRESHOLD` (5 000, soit 50,00 €).

`PATCH /api/groups/:token` le change, seul ou avec le titre et l'icône ; 0, un nombre négatif, non entier ou au-dessus du plafond répondent `invalid_request`. Comme le titre, la dernière écriture gagne et personne n'est notifié.

Message reçu : `{ type: 'refund_reminder', groupId, kind, amount, creditorNames, creditorCount }`, `kind` à `crossed` ou `weekly`, `amount` la dette en centimes, `creditorNames` les noms des premiers créanciers au moment de l'envoi, tous jusqu'à trois (`MAX_NAMED_CREDITORS`), `creditorCount` leur nombre.

## Serveur

Repères : `apps/server/src/refundReminders.ts`.

### Passe quotidienne

La tâche planifiée de 17:00 UTC (`plannedTask` ; [depense-a-completer.md](depense-a-completer.md), section Automatique) dépose, après les rappels des dépenses à compléter et même si ceux-ci échouent (leur erreur journalisée puis relancée), un message par groupe qui a au moins un téléphone abonné (`queueRefundPasses`), dans la file des notifications : `{ type: 'refund_pass', groupId, day }`, le jour UTC de la tâche. Un groupe sans abonné n'est pas calculé.

Le consommateur de la file (`consumeBatch`) joue chaque passe dans sa propre invocation (un message par lot), et passe les autres messages à l'envoi des notifications ; une passe en échec est rejouée 30 s plus tard, 3 fois au plus.

Une passe (`passRefunds`) lit en un appel à la base les opérations courantes, les membres dans leur ordre d'ajout, les abonnements, le seuil et l'état des relances du groupe, puis décide pour chaque membre.

Un membre sans téléphone abonné garde son état tel quel, et le reprend avec son prochain téléphone : un passage s'il n'avait pas d'état, sinon le rappel qui suit son dernier avis. L'effacement, lui, vaut pour tous les membres d'un groupe qui a au moins un téléphone abonné.

### État des relances

Table `refund_reminders` : une ligne par groupe et membre qui doit plus que le seuil, avec le jour UTC du passage (`since`) et celui du dernier avis (`last`), en jours depuis 1970 ; la ligne disparaît au premier soir où le membre ne doit plus plus que le seuil et où son groupe a un téléphone abonné. `since` ne sert à aucune décision : il garde le jour du passage, pour dire depuis quand une dette dure.

L'état avance dès que la passe décide un avis, que des téléphones le laissent passer ou non : un membre qui a coupé le passage sur tous ses téléphones reçoit quand même son rappel 7 jours après.

Une ligne ne s'écrit ou ne s'efface que si elle est encore celle lue (insertion sans conflit, mise à jour et effacement sur l'ancien `last`) : une passe rejouée le même jour par la file ne renvoie rien. Si la file refuse les avis, les lignes des membres sans message parti reprennent leur valeur d'avant et la passe échoue, pour être rejouée.

Un Worker arrêté entre l'écriture et le dépôt perd les avis du jour plutôt que de les envoyer deux fois, comme les rappels des dépenses à compléter ; un membre dont le premier lot de 100 messages part et le second échoue garde son état, ses autres téléphones sans avis.

Une dette déjà au-dessus du seuil sans ligne dans la table, sur une instance où la relance tourne pour la première fois, reçoit l'avis de passage dès le premier soir, sans traitement particulier (décision, point c).

### Envoi

Un message par téléphone du membre dont les préférences laissent passer l'avis : `belowThreshold` pour un passage, `weeklyBelowThreshold` pour un rappel ([notifications.md](notifications.md), section Préférences). L'adresse de l'instance est celle de l'abonnement, à défaut celle de n'importe quel autre ; un téléphone sans aucune n'a pas de message.

Aucun en-tête `Topic` : le remplacement se fait à l'affichage (section App).

### Journal

Chaque passe écrit une ligne en nombres seulement, sans nom ni montant : `{"refundReminders":"passed","group":…,"operations":…,"above":…,"crossed":…,"weekly":…,"cleared":…,"messages":…}` (`above` : membres au-dessus du seuil, avec ou sans téléphone ; `crossed`, `weekly` : avis décidés pour les membres qui ont un téléphone ; `cleared` : effacements décidés ; `messages` : messages déposés dans la file, un par téléphone qui laisse passer l'avis). La tâche écrit `{"refundReminders":"queued","groups":…}`, une passe en échec `failed` avec son essai.

### Coût

Calcul d'une passe sur le corpus (266 opérations, 14 membres : `countedEffects`, soldes, `debtsOf`), sans D1 ni lecture du JSON, sous Node 24 sur un ordinateur portable : 0,4 ms en médiane sur 2 000 passes répétées, 2 ms au premier appel d'un processus. L'offre gratuite donne 10 ms de CPU par invocation, et chaque passe a la sienne.

Sur l'instance, le temps de CPU, à comparer aux 10 ms, se lit dans Workers Logs : onglet Observability du Worker, ou l'API de requête des journaux, événements filtrés sur `$workers.eventType` à `scheduled` (la tâche) et à `queue` (une passe ou un envoi), champ `$workers.cpuTimeMs` ; la ligne `refundReminders` de la console donne le groupe de chaque passe.

## App

`notificationOf` (`apps/app/src/model/notification.ts`), titré du nom du groupe : « Je dois 99,10 € à Gaspard et Eulalie » pour un passage, « Toujours 99,10 € à rembourser à Gaspard et Eulalie » pour un rappel. Les noms sont joints par `Intl.ListFormat` ; au-delà de trois créanciers, les deux premiers et le nombre des autres (« Gaspard, Eulalie et 3 autres »).

Le toucher ouvre Moi (`/g/<jeton>/moi`), où sont les remboursements suggérés du membre. L'étiquette est propre au groupe, commune aux deux avis : le suivant remplace celui encore affiché.

Repères : `apps/app/src/screens/RefundThreshold.tsx`, `apps/app/src/model/refundThreshold.ts`.

Le seuil se lit dans le groupe (`thresholdOf`) : `refundThreshold`, ou `DEFAULT_REFUND_THRESHOLD` pour une copie gardée avant lui. La vue du groupe le porte en centimes (`GroupView.refundThreshold`).

Dans Le groupe (`/moi/groupe`), sous la ligne des étiquettes, la ligne « Relancer qui doit plus de » montre le seuil (« 50,00 € ») et ouvre la feuille « Relance des remboursements » : la case de montant des formulaires, préremplie du seuil (« 50,00 »), et « Enregistrer ».

La saisie se lit comme un montant des formulaires (`readThreshold`, `enteredAmountSchema`) : vide, illisible ou à zéro, elle est refusée sur le téléphone avec le message du formulaire, dit au premier « Enregistrer » puis à chaque frappe. Un seuil inchangé ferme la feuille sans requête.

La réponse d'un envoi ne touche qu'à la feuille qui l'a fait : une feuille fermée pendant l'envoi (deux fois Échap dans Chrome) puis rouverte n'est ni fermée ni bloquée par elle.

Comme les autres changements du groupe, le seuil demande le réseau : hors ligne, la ligne est grisée et la feuille ouverte dit pourquoi ; un échec garde la saisie et dit la cause sous la case, et le groupe se relit (`shown` de `GroupScreen`). Réussi, le groupe rendu par le serveur s'affiche et la feuille se ferme.

L'écran des notifications nomme ce seuil dans sa section Remboursements ([notifications.md](notifications.md), section Ligne de Moi et écran des réglages).

## Tests

Cœur : `refundReminder.test.ts` (dette au centime, invité et son membre, créancier jamais débiteur, ordre des créanciers, corpus égal aux demandes de remboursement ; décision : 50,00 € puis 50,01 €, J+1 à J+6 puis J+7, soir manqué, effacement et nouveau passage, seuil relevé et abaissé ; bornes du seuil), `group.test.ts` et `notifications.test.ts` (contrat).

Serveur : `refundReminders.test.ts` sur la D1 de workerd, file simulée : journal sans nom ni montant, chaque cas de la décision, invité, préférences par téléphone et abonnement sans préférences, membre sans téléphone, groupe sans abonné, passe rejouée sans doublon, deux passes simultanées, file en échec en entier ou sur son second lot, tâche planifiée quand les rappels échouent ; `api-members.test.ts` : `PATCH` et lecture du seuil, refus ; `api-notifications.test.ts` : la tâche planifiée dans workerd jusqu'à l'état écrit et l'avis remis à l'envoi des notifications.

App : `notification.test.ts`, texte, toucher et étiquette des deux avis ; `refundThreshold.test.ts` (défaut, saisie au centime, refus) ; `Me.test.tsx` (ligne et feuille : enregistrement en centimes puis relecture, seuil du groupe affiché, refus sur le téléphone, échec du réseau puis nouvel essai, case marquée invalide, ligne grisée hors ligne ; feuille rouverte pendant un envoi, que sa réponse ne ferme pas) ; `client.test.ts` (`setRefundThreshold`).

Bout en bout : `members.spec.ts`, seuil changé dans un navigateur puis relu dans un autre, ligne grisée hors ligne. Captures : `moi-groupe`, `seuil-relance`.
