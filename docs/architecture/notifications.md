# Notifications

Une version écrite notifie, sur chacun de leurs téléphones abonnés, les membres qu'elle concerne avant ou après elle, sauf son auteur, et les autres membres dont un téléphone le demande, chaque téléphone ne recevant que ce que ses préférences laissent passer (section Préférences) ; une version sans auteur, qui ne vient que d'un import, ne notifie personne.

Un envoi de plusieurs versions fait une seule notification par téléphone, qui porte les premiers avis et leur nombre, un par opération : chaque membre est averti de ce qui a changé pour lui entre la version d'avant l'envoi et la dernière, pas des versions intermédiaires ; une opération ajoutée puis supprimée dans un même envoi (un remboursement enregistré par « C'est payé » puis annulé avant de quitter le téléphone) n'en donne aucun, alors qu'en deux envois elle donne « ajouté » puis « supprimé ».

## Serveur

### Destinataires dans le cœur

`noticesByMember` (`packages/core`) calcule les avis de chaque membre depuis l'effet de la version d'avant l'envoi et de la dernière, pure et couverte à 100 %.

Une dépense à compléter a ses propres règles : `depense-a-completer.md`, section Serveur et avis.

Chaque avis porte le réglage dont il dépend (`setting`) : les dépenses qui concernent le membre (`concerning_added`, `concerning_changed`) ou les autres (`others_added`, `others_changed`), puis `toComplete` et `completed`. Une suppression est une modification, et une restauration aussi, bien qu'elle s'annonce comme un ajout (`added`).

Un membre que l'opération ne touche ni avant ni après l'envoi reçoit, s'il fait partie des membres passés à `noticesByMember` (le serveur y passe ceux qui ont un téléphone abonné), un avis d'autre membre : ajoutée, modifiée ou supprimée, sans les cas propres aux dépenses à compléter. Un membre qu'elle touche n'en reçoit jamais : quand `kindOf` le laisse sans avis (une réponse d'un autre à une dépense à compléter), il ne reçoit rien.

### Préférences

Colonne `subscriptions.preferences`, en JSON (`notificationPreferencesSchema`), vide pour un téléphone qui n'en a jamais donné. Une clé absente vaut sa valeur par défaut (`DEFAULT_NOTIFICATION_PREFERENCES`, lue par `allows`) : un réglage ajouté plus tard part à sa valeur par défaut chez tous, sans migration.

Valeurs par défaut : `concerning` à `added_and_changed`, `others` à `none`, et `true` pour `toComplete`, `completed`, `reminders`, `belowThreshold`, `weeklyBelowThreshold` et `refundRequests`. C'est l'envoi d'avant les réglages, et un abonné reçoit sans rien cocher les avis ajoutés ensuite.

`refundRequests` laisse passer ou non les demandes de remboursement ([demande-de-remboursement.md](demande-de-remboursement.md)) ; `belowThreshold` laisse passer l'avis de dette au-dessus du seuil et `weeklyBelowThreshold` son rappel de la semaine ([relance-remboursements.md](relance-remboursements.md)).

Une écriture lit tous les abonnements du groupe (200 au plus), avant de calculer les avis : les autres dépenses du groupe se décident par téléphone ; sans abonnement, rien n'est calculé.

Un abonnement renvoyé avec des préférences remplace les précédentes, en entier ; renvoyé sans, il les garde, ce que fait un téléphone d'avant les réglages.

`queueNotifications` filtre les avis téléphone par téléphone : deux téléphones d'un même membre reçoivent chacun ce qu'ils ont choisi, et `count` ne compte que les avis gardés ; un téléphone à qui il n'en reste aucun ne reçoit rien.

Les préférences gardées se relisent clé par clé (`preferencesOf`) : une clé que la version du serveur ne connaît pas, ou une valeur qu'elle ne sait pas lire d'une clé connue (l'une et l'autre écrites par une version plus récente, puis revenue en arrière), est ignorée et prend sa valeur par défaut, les autres gardant leur choix ; une colonne qui n'est pas un objet JSON vaut les préférences par défaut, si bien qu'un envoi n'échoue jamais sur elles.

Un téléphone qui a coupé `reminders` ne reçoit aucun rappel, ni du bouton « Relancer » ni de la tâche planifiée ([depense-a-completer.md](depense-a-completer.md), section Rappels).

### Versions d'une autre requête

`queueNotifications` s'appelle une fois par requête, avec toutes les versions qu'elle a écrites : appelée à chaque transaction d'un envoi qui en demanderait plusieurs, elle ferait recevoir à un téléphone plusieurs notifications.

Si une autre requête a écrit une version d'une opération entre deux de celles-là, la comparaison part de cette version-là : ce qui la précède est laissé de côté. Une dépense complétée par l'autre n'est ainsi pas dite complète une seconde fois. En échange, ce que l'envoi a changé avant cette version ne s'annonce pas, une création à compléter comprise.

### Envoi par une file

File : Cloudflare Queues.

La requête qui écrit répond d'abord, puis relit les versions écrites et leurs précédentes et dépose un message par téléphone dans la file ; le consommateur lit un message par invocation, le chiffre (RFC 8291) et l'envoie au service de notifications du téléphone, signé par les clés VAPID de l'instance (RFC 8292).

Le message porte les `MAX_PUSH_NOTICES` (5) premiers avis, leur nombre et le nom de l'auteur de chacun qui en a un, le service worker n'ayant pas la liste des membres ; le service de notifications le garde un jour (`ttl`).

Le chiffrement d'un message coûte environ 0,6 ms de CPU sur Workers : tous les envois dans une seule invocation dépasseraient régulièrement les 10 ms de l'offre gratuite dès une dizaine de destinataires, ce qu'une invocation par message évite (mesures : décision [Notifications](../decisions/notifications.md)).

L'écriture d'une version ne dépend jamais de l'envoi.

Les rappels d'une dépense à compléter passent par la même file, déposés par leur route ou par une tâche planifiée ([depense-a-completer.md](depense-a-completer.md), section Rappels).

La file porte aussi la passe quotidienne de la relance des remboursements, un message par groupe que le consommateur calcule au lieu de l'envoyer ([relance-remboursements.md](relance-remboursements.md)).

### Rappel remplacé par le suivant

Un rappel compte toutes les dépenses qui attendent la personne : le suivant du même groupe rend le précédent périmé. Aucun autre avis ne porte d'en-tête `Topic` ; la demande de remboursement et la relance des remboursements se remplacent seulement à l'affichage, par leur étiquette.

En attente chez le service de notifications, par l'en-tête `Topic` (RFC 8030, section 5.4 ; `topicOf`, `apps/server/src/notifications.ts`) : 32 caractères au plus, de l'alphabet base64 pour URL. C'est une empreinte du groupe et d'un secret du téléphone (`auth`), que le service de notifications n'a pas : il ne peut en tirer ni le groupe, ni que deux téléphones en partagent un.

Sa présence dit tout de même au service de notifications qu'il s'agit d'un rappel.

La doc d'Apple décrit cet en-tête avec les mêmes limites ; celle de Google (FCM) garde au plus quatre sujets par téléphone et n'assure pas lesquels au-delà, donc un téléphone éteint abonné à plus de quatre groupes peut en perdre ; le code de Mozilla applique les limites de la norme (lus le 17/12/2026, sans essai sur un téléphone). Rien trouvé chez Microsoft : un refus se lirait `refused` dans le journal.

Déjà affiché, par une étiquette propre au groupe (`tag`, `notificationOf`). Le service worker ferme d'abord le précédent : Safari sur iPhone ne remplace pas une notification de même étiquette (bug WebKit 258922), et une notification remplacée sur place n'émet aucun son. La fermeture n'est pas vérifiée sur un iPhone ; sans effet, les deux rappels resteraient affichés.

### Chiffrement et clés

Par `@block65/webcrypto-web-push` (essayée le 16/11/2026), qui s'appuie sur Web Crypto, une seule dépendance (`web-push` dépend de Node) ; clés VAPID générées par `apps/server/scripts/vapid-keys.ts` (`docs/auto-hebergement.md`, Clés des notifications) ; l'adresse de l'instance sert de contact VAPID, si bien que la config ne demande aucune adresse e-mail.

### Taille des messages

Chaque message est complété d'espaces jusqu'à 2 800 octets avant chiffrement (`MAX_PUSH_BYTES`), pour que sa longueur ne dise rien de son contenu au service de notifications, et réduit à ses premiers avis s'il dépasse cette taille (un avis tient toujours, `count` gardant le nombre).

La taille est choisie sous ce que porte le service de Firefox sur Android : il relaie le message chiffré à FCM en base64, avec ses propres champs, dans 4 096 octets (son serveur, autopush-rs), soit 2 913 octets de message au plus, et refuse par un 413 un message chiffré de 4 096 octets, taille à laquelle la bibliothèque complète chaque message par défaut (constaté le 23/11/2026 sur un téléphone Android : reçu dans Chrome, refusé pour Firefox).

### Abonnements

Table `subscriptions` (groupe, adresse du téléphone chez son service de notifications, membre, clés), 200 au plus par groupe ; seuls les services de notifications des navigateurs sont acceptés comme adresse, pour que le lien d'un groupe ne fasse pas envoyer des requêtes ailleurs.

`subscriptions.origin` garde l'adresse de l'instance où le téléphone s'est abonné, réécrite à chaque renvoi de l'abonnement : le contact VAPID d'un message qu'aucune requête ne demande. Elle est vide pour un abonnement d'avant la colonne, jusqu'à la prochaine ouverture du groupe.

Un abonnement que son service dit disparu (404 ou 410) est oublié dans tous les groupes ; un service injoignable ou saturé fait réessayer le message 30 s plus tard, 3 réessais au plus (`max_retries` de la file) avant abandon, chaque essai journalisé avec son numéro.

### Instance sans notifications

Sans la file ou sans les clés, l'instance tourne comme avant, et la route de la clé publique répond `notifications_disabled`.

## Contrat

Repères : `packages/core/src/notifications.ts`.

- Clé publique de l'instance (`GET /api/notifications/key`, `pushKeyResponseSchema`), que le téléphone donne à son service de notifications.
- Abonnement d'un téléphone sous un membre, avec ses préférences (`preferences`, facultatives, chaque clé aussi) (`PUT /api/groups/:token/subscription`, `subscribeRequestSchema`, réponse `subscribeResponseSchema` qui donne l'identifiant du groupe, seul nom du groupe dans un message reçu) et arrêt (`DELETE`, `endpointRequestSchema`, 204).
- Message reçu par le téléphone (`pushMessageSchema`), demande de remboursement ([demande-de-remboursement.md](demande-de-remboursement.md)) et relance des remboursements ([relance-remboursements.md](relance-remboursements.md)) comprises.

Erreurs propres aux notifications (`apiErrorSchema`) : `notifications_disabled`, `too_many_subscriptions`.

## App

Repères : `src/screens/Notifications.tsx`, `src/screens/NotificationsStep.tsx`, `src/screens/useGroupNotifications.ts`, `src/sync/groupNotifications.ts`, `src/model/notificationSettings.ts`, PR #31.

### Ligne de Moi et écran des réglages

Le bloc « Sur ce téléphone » de l'onglet Moi (`/moi`) porte une ligne « Notifications » (`NotificationsLine`) qui dit où elles en sont pour le groupe sur ce téléphone, « activées », « désactivées » ou « bloquées », et ouvre leur écran (`/moi/notifications`, `Notifications`). Elle n'apparaît pas sur une instance sans notifications ni dans un navigateur sans Push API, sauf sur iPhone, où elle dit « désactivées ».

L'écran (décision [Notifications](../decisions/notifications.md), points b et c) s'ouvre sur l'interrupteur « Recevoir les notifications » (`Switch`, une case à cocher de rôle `switch`), qui active les notifications du groupe pour « qui je suis » ou les arrête ; arrêtées, il est seul.

Activées, les réglages suivent, en cases (`Checkbox`), chacune enregistrée à son toucher : Dépenses (« Qui me concernent » et « Les autres », en tableau, une colonne « Ajouts » et une « Modifications », chaque case nommée par sa colonne dans le groupe de sa ligne) et Dépenses à compléter (« Ma part à choisir », « Dépense complète », « Rappels »). Les deux cases d'une ligne de dépenses disent les trois choix du contrat (`expenseBoxes`) : décocher « Ajouts » décoche et grise « Modifications », qui reste décochée quand « Ajouts » revient.

La section Remboursements suit : « Je dois plus de 50,00 € » (`belowThreshold`), « Rappel chaque semaine » (`weeklyBelowThreshold`) et « Demandes reçues » (`refundRequests`), puis la note « Seuil de 50,00 € réglé dans Le groupe. » ; le montant de la première case et de la note est le seuil de relance du groupe, formaté comme tout montant (`formatCents`), qui se change depuis Le groupe ([relance-remboursements.md](relance-remboursements.md), section App).

Bloquées dans le navigateur, l'écran le dit à la place de l'interrupteur, même quand le téléphone garde un abonnement du groupe ; sur iPhone hors de l'app de l'écran d'accueil, il dit d'ajouter d'abord l'app à l'écran d'accueil et ouvre le guide d'installation de son navigateur (`InstallGuideLink`).

Le cadre de l'écran est celui des écrans ouverts depuis Moi (`chromeOf`, section `members`) : le bloc « Sur ce téléphone », propre à l'onglet Moi, ne s'affiche pas dessous.

### Préférences sur le téléphone

Les préférences du groupe sont gardées dans son entrée du téléphone (`preferences`, toutes les clés), et envoyées en entier à chaque enregistrement de l'abonnement : activation, réglage changé, renvoi d'une ouverture. Une entrée d'avant les réglages n'en a pas et vaut les valeurs par défaut (`chosenPreferences`).

Un réglage changé est gardé dans l'entrée avant que le serveur soit appelé, dans la file d'écritures : si l'envoi échoue faute de réseau ou de serveur, l'écran dit « Réglage gardé sur ce téléphone : il sera enregistré à la prochaine ouverture de l'app. », et le renvoi de l'ouverture suivante l'emporte, les préférences étant lues dans l'entrée à son tour dans la file.

Arrêter puis réactiver les notifications repart des valeurs par défaut, l'activation les envoyant telles quelles ; « Activer » de l'arrivée aussi.

Sans réseau, la clé publique de l'instance ne se lit pas : la ligne et l'écran disent ce que le téléphone sait (son entrée et ses préférences), rien n'est renvoyé, et activer redemande la clé, puis dit que le serveur ne répond pas tant qu'elle manque ; l'étape de l'arrivée, elle, ne vient pas.

Une vérification relancée pendant que des réglages attendent leur tour (groupe renommé par une synchronisation) montre les préférences de l'entrée relue après son renvoi, pas celles lues avant, et un réglage choisi après son départ garde l'écran ; seul le dernier réglage choisi dit son échec, chacun portant tous les précédents.

« Recevoir les notifications ? » (`NotificationsStep`) est la dernière étape de l'arrivée dans un groupe, et la première après sa création, avant « Invite les autres » (décision [Plusieurs groupes par téléphone](../decisions/plusieurs-groupes.md), point m) : une cloche, « Quand quelqu'un ajoute, modifie ou supprime une dépense qui me concerne dans ce groupe. », « Activer » et « Plus tard ». Son déroulé dans l'arrivée et ses points de progression : `groupe.md`, sections Arrivée et Création.

L'étape ne vient que dans l'app installée et dans un navigateur d'Android (`asksNotificationsAtArrival`), avec la Push API, une autorisation non refusée, la clé publique de l'instance obtenue et aucun abonnement noté pour ce groupe ; ailleurs, l'entrée de Moi reste seule. La vérification part à chaque ouverture de l'écran du groupe, pendant sa lecture, une arrivée ne se sachant qu'une fois le groupe lu, et sa réponse reste fixée pour l'arrivée.

Une vérification qui échoue (base du téléphone ou navigateur sans réponse) ne propose rien, plutôt que de retenir l'arrivée.

« Activer » demande l'autorisation du navigateur la première fois seulement, abonne le navigateur puis enregistre l'abonnement comme « qui je suis » ; un refus dans l'invite ouvre la suite (le groupe, ou « Invite les autres » après une création), une invite écartée ou un abonnement qui échoue laisse l'écran, avec le message de l'échec, et « Plus tard » ouvre toujours la suite.

« Plus tard » reste ouvert pendant une activation : si un autre membre est choisi depuis Moi avant que l'abonnement parte, il n'est pas enregistré.

La ligne, l'écran et l'étape partagent `useGroupNotifications` (vérification, activation, réglages, arrêt), en deux instances : celle de l'arrivée (`GroupScreen`), qui n'enregistre rien tant que « qui je suis » n'est pas connu, et celle de `GroupHome` pour la ligne et l'écran, qui ne vérifie qu'une fois le groupe affiché, après les étapes de l'arrivée, pour qu'une activation faite à l'étape se lise sur la ligne. Une activation, un arrêt ou un réglage en cours retient la mise à jour de l'app.

Un navigateur n'a qu'un abonnement push, partagé par ses groupes : chaque groupe abonné est noté sur le téléphone sous l'identifiant que le serveur renvoie à l'abonnement (`src/storage/notificationDb.ts`, une base pour tout le téléphone), avec le jeton du lien, le titre, l'adresse de l'abonnement, le membre et les préférences ; l'abonnement du navigateur n'est retiré qu'avec le dernier groupe.

À chaque ouverture du groupe et à chaque changement de « qui je suis », l'abonnement est renvoyé au serveur (membre, adresse et préférences du moment, ce qui le rétablit aussi sur une base restaurée), un envoi à la fois pour tout le téléphone ; un abonnement que le navigateur a perdu, ou fait avec d'autres clés que celles de l'instance, est oublié.

Un groupe retiré du téléphone passe, dans la même base, des groupes abonnés au magasin `leaving` (version 2 de la base), hors de ce que lit le service worker : l'arrêt de son abonnement (`DELETE`) part aussitôt ou, sans réseau, au démarrage suivant, au retour du réseau et au retour au premier plan (`src/sync/groupNotifications.ts`) ; une réponse autre qu'un échec du réseau ou du serveur, `group_not_found` comprise, compte comme arrêté.

L'arrêt en attente d'un groupe part avant tout nouvel abonnement du même groupe, dans la même file d'écritures, sinon il effacerait l'abonnement repris ; un arrêt qui échoue fait échouer cet abonnement, redemandé à l'ouverture suivante.

La file d'écritures vaut pour tout le téléphone, toutes fenêtres comprises (verrou `la-pince-notification-writes`), retrait compris : un groupe retiré pendant que son abonnement part attend la réponse, puis passe en attente d'arrêt, et l'arrêt d'une fenêtre ne passe pas après l'abonnement repris dans une autre.

L'arrêt depuis l'écran des notifications passe par la même file (`stopNotifications`) : un abonnement en cours dans une autre fenêtre part avant elle et ne revient pas après.

Le renvoi d'une ouverture vérifie à son tour que l'entrée du groupe existe encore : un arrêt fait dans une autre fenêtre pendant la lecture du navigateur n'est pas défait.

Un abonnement dont le tour vient alors que le groupe n'est plus dans la liste du téléphone n'est pas enregistré, et l'écran repropose l'activation : une fenêtre restée sur l'invite d'autorisation pendant qu'une autre retirait le groupe ne le réabonne pas, le retrait l'ôtant aussitôt de la liste. Un groupe revenu dans la liste a été rouvert, ce qui met fin à son retrait : il s'abonne, même si son retrait attend encore au journal.

Entre le retrait hors ligne et le retour du réseau, une dépense qui concerne le membre donne la notification générique d'un groupe inconnu de la base, dont l'appui ouvre le dernier groupe ouvert.

Une app d'avant restée ouverte, ou son service worker, n'ouvre plus la base passée en version 2 jusqu'à son rechargement : ses notifications s'affichent sans le nom du groupe.

Un rappel de plusieurs dépenses s'affiche par leur nombre (« 3 dépenses à compléter »), sans titre, et son toucher ouvre le groupe (`notificationOf`, `src/model/notification.ts`). Son message porte un seul avis et le nombre : un service worker qui lit `reminder` sans connaître ce texte montre « « Pizzas » attend que je la complète » puis « Et 2 de plus », et celui qui ne lit pas `reminder`, la notification générique.

Une notification s'affiche même quand le téléphone ne peut pas lire sa base : Safari retire l'abonnement d'un site dont les messages n'affichent rien. Le service worker lit cette base pour titrer la notification du nom du groupe et ouvrir, au toucher, l'opération, le groupe, ou ma feuille à payer pour une demande de remboursement (`src/model/notification.ts`, [demande-de-remboursement.md](demande-de-remboursement.md)).

Le toucher d'une notification d'une seule opération ouvre son détail, suppression comprise : le détail d'une supprimée propose de la restaurer ([detail.md](detail.md)) ; une notification de plusieurs opérations ouvre le groupe.

Le toucher ouvre l'adresse dans une fenêtre de l'app installée plutôt que dans un onglet du navigateur resté ouvert sur le site (`notificationWindow`, `src/model/notification.ts`).

Le service worker ne connaît pas le mode d'affichage d'une fenêtre, que `WindowClient` ne donne pas : chaque page de l'app installée (`display-mode: standalone`, ou `navigator.standalone` sur iPhone) l'annonce au service worker à son démarrage (`src/install/appWindow.ts`), qui note son identifiant de client et oublie les fenêtres fermées (`src/storage/appWindows.ts`).

L'onglet d'où l'app est installée l'annonce aussi (`appinstalled`), l'app pouvant ne pas encore avoir été ouverte quand une notification arrive.

Ces annonces sont notées dans une base, le service worker s'arrêtant entre deux événements, et une fenêtre en arrière-plan, gelée, ne répondant pas à une question posée au toucher.

Cette base est à part de celle des notifications, dont une nouvelle version serait refusée par une app d'avant restée ouverte.

Une fenêtre de l'app ouverte passe la première : focalisée, puis menée à l'adresse.

Dans Chrome sur Android, l'app installée sans fenêtre ouverte, le toucher ouvre une nouvelle fenêtre (`clients.openWindow`), que Chrome ouvre dans l'app quand l'adresse est dans sa portée (`ServiceTabLauncher.java` de Chromium, qui lance la WebAPK) ; le navigateur est reconnu à son agent utilisateur (`opensInstalledApp`).

Firefox sur Android ouvrant un onglet par `clients.openWindow`, le toucher y reprend l'onglet ouvert.

Les autres navigateurs bâtis sur Chromium ont le même agent utilisateur que Chrome sans qu'on ait vérifié qu'ils ouvrent l'app : l'un d'eux qui ne le ferait pas ouvrirait un nouvel onglet à chaque toucher.

Sinon, la fenêtre focalisée en dernier, première de `clients.matchAll`, ou une nouvelle fenêtre s'il n'y en a aucune.

Une base illisible mène au même choix, sur toute plateforme.

Sur iPhone, l'app de l'écran d'accueil a ses données à part de Safari : les fenêtres de son service worker sont en principe toutes celles de l'app (déduit, non vérifié sur un iPhone).

Une app désinstallée d'Android, ou installée par Chrome en simple raccourci faute de WebAPK, reste notée comme installée : le toucher ouvre alors un nouvel onglet plutôt que de reprendre celui qui est ouvert.

Le téléphone apprend l'identifiant du groupe par la réponse à l'abonnement plutôt que par celle du groupe, que le contrat ne change pas.

Limites assumées : `pushsubscriptionchange` n'est pas traité (un abonnement renouvelé par le navigateur ne reçoit plus rien jusqu'à la prochaine ouverture du groupe), un groupe renommé garde son ancien titre dans la notification jusque-là, et après un nouveau lien du groupe le toucher ouvre l'ancien lien, invalide, l'écran du nouveau lien proposant de réactiver, ce qui répare.

Le toucher d'une notification n'a pas de test automatique (le protocole DevTools n'offre pas de clic sur une notification) : le choix de la fenêtre se teste seul (`notificationWindow`), le toucher lui-même se vérifie sur un téléphone.

### Petite icône de la barre d'état

Sans `badge` dans `showNotification`, Android montre celle du navigateur, `icon` ne donnant que la grande icône à côté du texte ; Android n'en garde que la transparence, d'où une silhouette blanche sur fond transparent (`public/badge.svg`, `badge-96.png` tiré par `rsvg-convert -w 96`, 24 dp à la plus forte densité).

Firefox sur Android ignore `badge`, et le toucher d'une notification y ouvre Firefox plutôt que l'app installée.

## Tests

### Bout en bout

Abonnement aux notifications puis message reçu par le service worker, affiché titré du groupe (Chromium seul : l'abonnement est celui qu'un téléphone donnerait, aucun service de notifications n'étant joignable sans écran, un rappel y remplace le précédent sans toucher à l'autre notification, et le message arrive par le protocole DevTools, non chiffré, comme le navigateur le passe au service worker une fois déchiffré ; le mode sans écran récent de Chromium, le mode par défaut refusant toute notification).

Chaque message attend que DevTools enregistre l'affichage de sa notification (service `notifications` du domaine `BackgroundService`) avant toute lecture : dans Chromium, `getNotifications` supprime pour de bon les notifications créées avant elle que le navigateur n'affiche pas encore.

Installation annoncée depuis un onglet, puis fenêtre de l'app installée (mode d'affichage simulé) notée par le service worker sous son identifiant de client, un onglet du navigateur non (même projet).

Réglage d'un groupe (même projet) : un navigateur abonné à deux groupes, « Les autres · Ajouts » coché dans l'un, puis une dépense qui ne concerne pas ce membre dans chacun : le serveur envoie au téléphone pour le premier seulement. L'envoi se lit dans les journaux du Worker (`GET /logs` du petit serveur de `tools/e2e/src/restore.ts`, à côté de la remise de la base, ligne que le consommateur de la file écrit pour chaque message) : la clé de l'abonnement n'étant pas un point de P-256, le consommateur s'arrête au chiffrement, sans requête vers un service de notifications.

Étape de l'arrivée sur un téléphone Android (même projet, agent utilisateur d'un Pixel) : « Plus tard » sur la proposition d'installation, choix du membre, « Plus tard » sur son profil vierge, « Activer », abonnement enregistré comme ce membre, puis un second groupe qui repose la question ; à la création, l'étape sans points puis « Invite les autres ». Sur ordinateur, l'arrivée s'arrête au choix du membre.

### Unitaires

`notification.test.ts` : choix de la fenêtre au toucher (fenêtre de l'app avant un onglet focalisé après elle, nouvelle fenêtre dans Chrome sur Android l'app installée mais fermée, fenêtre focalisée en dernier sinon) ; `appWindows.test.ts` : fenêtres notées et oubliées, deux annonces simultanées, installation notée sans fenêtre ; `appWindow.test.ts` : annonce de la fenêtre par l'app installée seule, de l'installation par l'onglet.

### Écrans

`NotificationsStep.test.tsx` (navigateur simulé : Push API, autorisation, service de notifications) : étape en dernier avec trois points, « Activer » qui abonne, « Plus tard », refus, invite écartée, échec du navigateur ou du serveur, étape sautée sur ordinateur, autorisation refusée, instance sans notifications et groupe déjà abonné, grille gardée pendant la vérification, groupe ouvert quand elle échoue, « Ajoute-toi au groupe » ouvert depuis elle et gardé, point laissé non atteint, activation sans enregistrement après un autre membre choisi depuis Moi, rien après « Ce n'est pas moi », création (étape puis feuille, ou feuille seule).

`Notifications.test.tsx` (la ligne et l'écran sur une même vérification) : activation aux valeurs par défaut et arrêt, cases enregistrées au toucher et « Modifications » grisée sans « Ajouts », réglage gardé après un envoi en échec puis renvoyé à l'ouverture suivante, retour aux valeurs par défaut après un arrêt, lecture sans réseau, bloquées malgré un abonnement gardé.

Ses cases de Remboursements : le seuil du groupe dans leur libellé et dans la note, suivi quand il change, et leur enregistrement au toucher.

Le même fichier teste aussi la file d'écritures : arrêt dans la file après un abonnement d'une autre fenêtre, renvoi d'ouverture sauté après un arrêt d'une autre fenêtre, groupe retiré pendant l'invite, groupe rouvert dont le retrait attend au journal ; `notificationSettings.test.ts` : correspondance des deux cases et des trois choix ; `install.test.ts` : contextes qui demandent l'étape ; captures `arrivee-notifications`, `notifications-desactivees`, `notifications-activees`, `notifications-activees-fin` (section Remboursements), `notifications-bloquees`, `notifications-iphone`.
