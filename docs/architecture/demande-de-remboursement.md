# Demande de remboursement

Un membre à qui un autre doit de l'argent selon les remboursements suggérés lui demande de le rembourser : le débiteur reçoit une notification qui dit qui demande et combien, au plus une fois par jour pour chaque couple créancier et débiteur (décision [Demande de remboursement](../decisions/demande-de-remboursement.md)).

## Ce qui compte dans les soldes

Repères : `packages/core/src/counted.ts`.

La règle de ce qui compte dans les soldes vit dans le cœur : `balanceStandings` classe la version courante d'une opération parmi celles de tout le groupe, appelé par le téléphone (`splitOperations`) et par le serveur, où `countedEffects` en tire les effets que lisent `computeBalances` et `suggestTransfers`.

Ne comptent pas : une opération supprimée, une dépense à compléter, un revenu dont la dépense d'origine (`refundOf`) est supprimée, parti avec elle, ou à compléter, qui l'attend (`awaiting`). Un revenu dont la dépense d'origine manque à la copie compte.

Le téléphone l'applique à sa copie, file d'envoi comprise (`apps/app/src/model/group.ts`), le serveur à la sienne.

## Montant demandé

Repères : `requestedRefunds`, `packages/core/src/refundRequest.ts`.

Pour un créancier, le montant demandé à chaque débiteur est celui de son remboursement suggéré vers lui, en centimes : soldes de `countedEffects`, puis `suggestTransfers` avec les invités tels que `honouredReferents` les lit. Un membre qui ne doit rien au créancier selon les suggestions n'est pas un débiteur, même s'il doit au groupe.

Un invité qui règle avec un membre ne doit qu'à ce membre, seul à pouvoir lui demander de rembourser ; le membre porte sa dette envers les autres.

Le montant calculé par le serveur fait foi : il ne voit pas la file d'envoi du téléphone, qui peut afficher un autre montant le temps d'une synchronisation.

## Contrat

Repères : `packages/core/src/refundRequest.ts`, `pushMessageSchema` (`packages/core/src/notifications.ts`).

- `GET /api/groups/:token/refund-requests?member=<créancier>` (`refundRequestsQuerySchema`) : `{ debtors }` (`refundRequestsResponseSchema`), une ligne par débiteur du créancier dans l'ordre des remboursements suggérés, vide quand personne ne lui doit rien.
- `POST /api/groups/:token/refund-requests`, corps `{ creditor, debtor }` (`refundRequestSchema`, créancier et débiteur distincts) : la ligne du débiteur après la demande, avec `sent` (`refundRequestedResponseSchema`).

Une ligne (`DebtorRequest`) porte `debtor`, `amount` (centimes entiers positifs), `reachable`, `requestedToday` (une demande est partie ce jour UTC) et `lastRequestedAt` (instant ISO de la dernière demande, absent s'il n'y en a jamais eu).

`lastRequestedAt` est rendu après le jour même, pour qu'un écran puisse dire la date d'une demande plus ancienne.

`reachable` est faux sans téléphone abonné comme quand chaque téléphone du débiteur a coupé `refundRequests`, sans distinguer les deux.

`sent` est faux, sans erreur (200), quand une demande est déjà partie aujourd'hui, par ce créancier ou par une autre requête au même instant, et quand le débiteur n'est pas joignable.

`sent` est aussi faux, `requestedToday` restant faux et `reachable` vrai, quand une requête simultanée a écrit puis retiré sa ligne sur un échec de la file : l'essai suivant envoie.

Erreurs : `invalid_request` (400) pour un corps illisible, une demande à soi-même ou un membre que le groupe n'a pas ; `refund_not_owed` (409) quand le débiteur ne doit rien au créancier selon les suggestions du serveur ; `notifications_disabled` (404) sur une instance sans notifications ; `notifications_unavailable` (503) quand la file n'a pris aucun message.

Message reçu : `{ type: 'refund_request', groupId, creditor, creditorName, amount }`, le nom du créancier au moment de l'envoi.

## Serveur

Repères : `apps/server/src/refundRequests.ts`.

Une demande lit en un appel à la base les opérations courantes du groupe, ses membres, ses abonnements et les dernières demandes du créancier, puis calcule les montants par `requestedRefunds`.

### Une par jour

La table `refund_requests` garde une ligne par groupe, créancier et débiteur : jour UTC compté depuis 1970 et instant de la dernière demande. L'écriture ne passe que si le jour de la ligne est antérieur : de deux demandes simultanées, une seule écrit et envoie.

La ligne s'écrit avant l'envoi et garde la demande qu'elle remplace (`previous_day`, `previous_requested_at`). Si la file ne prend aucun message, la ligne reprend cette demande, ou disparaît s'il n'y en avait pas, et la route répond 503 ; l'essai suivant envoie. Si elle en a pris une partie (plus de 100 téléphones), la demande compte comme partie.

La demande remise est celle que l'écriture a remplacée, pas celle lue au début de la requête : autour de minuit UTC, une demande de la veille partie entre la lecture et l'écriture d'une autre reste gardée quand la file de cette autre échoue.

Si la base échoue aussi pendant ce retour, la route répond 500 et la demande du jour est perdue, journalisée (`not_queued`).

Un débiteur injoignable n'a pas de ligne écrite : la demande part dès qu'il s'abonne ou rallume le réglage, le jour même compris.

La journée change à 00:00 UTC, soit 1 h ou 2 h à Paris, comme pour les rappels des dépenses à compléter.

### Envoi

Un message par téléphone du débiteur dont les préférences laissent passer `refundRequests`, par la file des notifications ; un invité les reçoit sur ses propres téléphones, jamais sur ceux du membre avec qui il règle. Aucun en-tête `Topic` : chaque demande garde son montant.

### Coût

Le calcul d'une demande (lecture des opérations en JSON, `countedEffects`, soldes, suggestions) prend 0,4 ms par appel répété et 1,3 ms au premier appel d'un processus, sur le corpus (266 opérations, 14 membres), mesuré sous Node 24 sur un ordinateur portable, sans D1 ; l'offre gratuite donne 10 ms de CPU par requête.

## App

Repères : `src/screens/MemberBalance.tsx` (`AskButton`), `src/screens/useRefundRequests.ts`, `src/model/refundRequests.ts`, `src/model/notification.ts`, `src/model/back.ts` (`payHref`).

### « Demander » dans « Me doivent »

Sur ma fiche, sous chaque ligne à recevoir de « Me doivent », à gauche de « C'est payé », `requestLink` dit quoi montrer d'après la ligne du débiteur rendue par le serveur : « Demander », un bouton ; « Demandé aujourd'hui » quand une demande est partie ce jour UTC, même vers un débiteur qui a coupé les demandes depuis ; « Pas de notifications », texte grisé, pour un débiteur injoignable ; « Réessayer » après une demande non confirmée (réseau, `notifications_unavailable`). Le lendemain d'une demande, la ligne repasse à « Demander », sans date.

Rien ne s'affiche à cette place, et « C'est payé » reste sur la ligne du nom, tant que le serveur n'a pas nommé le débiteur : avant sa première réponse, ma fiche ouverte hors ligne comprise, sur une instance sans notifications (`notifications_disabled`), pour un débiteur que la copie du téléphone voit et pas le serveur, et sur une ligne déjà payée sur l'écran.

Hors ligne, après une lecture, « Demander » reste à sa place, grisé (`aria-disabled`, pour que le focus ne tombe pas sur la page), sans autre message : le bandeau hors ligne de la fiche le dit déjà. « C'est payé » reste en un toucher sur la même ligne.

L'état se lit (`GET`) à l'ouverture de ma fiche, quand l'ensemble des débiteurs change, au retour du réseau et au retour au premier plan ; une lecture qui tombe pendant une demande attend sa fin, et une lecture partie avant une demande est ignorée. Il est gardé par débiteur et oublié au changement de jour UTC, jusqu'à la lecture suivante : un débiteur payé ou des montants qui changent d'ordre ne font pas disparaître ce qui est dit des autres.

La réponse à une demande remplace la ligne du débiteur ; `sent` n'est pas lu, la ligne disant seule si une demande est partie aujourd'hui. `refund_not_owed` relit le groupe et les demandes, sans message (`GroupScreen`) : le débiteur quitte « Me doivent » si le serveur a raison.

### Notification reçue

`notificationOf` affiche « Gaspard demande ses 91,31 € », titré du nom du groupe. L'étiquette (`tag`) est propre au groupe et au créancier : une demande suivante du même créancier remplace celle encore affichée.

Son toucher ouvre ma page à `/moi?rembourser=<créancier>` (`payHref`) : la feuille « Rembourser Gaspard » de ma ligne vers lui s'ouvre par-dessus, avec ses moyens de remboursement et « C'est payé », et l'adresse revient à `/moi` quand elle se ferme.

Si la copie du téléphone ne connaît pas encore les moyens du créancier, la feuille attend la relecture du groupe ; sans moyen, ou sans ligne vers lui (plus rien à lui devoir, autre membre choisi sur ce téléphone), ma page s'ouvre seule, la ligne et son « C'est payé » dans « Mes remboursements à faire ». Sans ligne vers lui ou sans moyen une fois le groupe relu, l'adresse revient à `/moi`, pour qu'une dette ou un moyen apparus plus tard n'ouvrent pas la feuille d'eux-mêmes.

### Réglage

« Demandes reçues », dernière case de la section Remboursements de l'écran des notifications, laisse passer ou non `refundRequests` ([notifications.md](notifications.md)).

## Tests

Cœur : `counted.test.ts` (chaque cas de la règle), `refundRequest.test.ts` (montants au centime, invités, montant impair, opérations qui ne comptent pas, corpus, contrat).

Serveur : `refundRequests.test.ts` sur la D1 de workerd, file simulée : une demande par jour et par débiteur, un autre débiteur le même jour, le jour UTC suivant, deux demandes simultanées, file en échec, préférence coupée sur un téléphone sur deux, invité, débiteur injoignable. `api-notifications.test.ts` : les routes, leurs refus et `refund_not_owed`.

App : `group.test.ts` garde la séparation de `splitOperations`, `notification.test.ts` le texte, l'étiquette et le chemin de la notification, `refundRequests.test.ts` chaque état du lien, `back.test.ts` l'adresse de la feuille à payer.

Écrans : `AskRefund.test.tsx` sur le faux serveur, qui sert la route comme le serveur : demande puis « Demandé aujourd'hui », état lu à l'ouverture et au retour au premier plan, « Pas de notifications », « Demander » le jour UTC suivant, `refund_not_owed` sans message, « Réessayer » après un 503, hors ligne grisé, instance sans notifications ; double toucher, lecture pendant une demande, débiteur payé hors ligne ; toucher de la notification qui ouvre la feuille, attend les moyens relus, ou ouvre ma page seule et rend l'adresse une fois le groupe relu. `Notifications.test.tsx` : « Demandes reçues » cochée par défaut et envoyée décochée.

Bout en bout (`notifications.spec.ts`, Chromium) : un créancier touche « Demander » dans un autre navigateur, le journal du Worker montre le message mis en file pour le débiteur, le même message arrive par le protocole DevTools et s'affiche, puis la page va au chemin de la notification, un toucher ne se simulant pas, et montre « Rembourser » avec « C'est payé ».

Captures `moi-me-doivent` (demandes lues modifiées en route, jamais écrites), `notifications-activees`, `demande-touchee`.
