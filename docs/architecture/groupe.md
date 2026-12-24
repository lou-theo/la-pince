# Groupe et membres

## Contrat et serveur

Repères : `groupResponseSchema`.

Titre, icône (`icon`, absente tant que personne n'en choisit une) et membres dans leur ordre d'ajout ; les opérations arrivent par la lecture des changements.

Le serveur crée un groupe par `PUT /api/groups/:token`, sans secret, ouverte à quiconque atteint l'instance (décision [Plusieurs groupes par téléphone](../decisions/plusieurs-groupes.md), point e) : corps `newGroupSchema` strict (titre, icône facultative limitée à un emoji de Unicode, de 1 à `MAX_GROUP_MEMBERS` membres aux identifiants et aux noms distincts par `memberNameKey`, le premier étant le créateur), jeton de l'adresse contrôlé par `groupTokenSchema`, corps plafonné à 64 Kio ; réponse 201 et le groupe entier.

Le jeton du lien et les identifiants des membres sont ceux que le téléphone tire, l'identifiant du groupe est tiré par le serveur (`crypto.randomUUID()`) : une requête renvoyée après une réponse perdue trouve sous le haché du jeton un groupe qui contient son premier membre, et reçoit 200 avec ce groupe tel qu'il est, sans rien réécrire ; un groupe sous ce haché sans ce membre répond `token_in_use`.

La création (`apps/server/src/groups.ts`) écrit le groupe et ses membres en un seul batch D1, donc en une transaction : le groupe par `INSERT … ON CONFLICT DO NOTHING`, les membres par une seule instruction qui lit leur liste en JSON (`json_each`, D1 prenant au plus 100 paramètres par instruction), gardée par l'existence du groupe sous l'identifiant tiré et le haché du jeton ; deux requêtes identiques simultanées laissent un seul groupe.

La route d'administration (`PUT /api/admin/groups/:id`, `adminGroupSchema`, sous le secret `ADMIN_TOKEN`) reste pour l'import : elle crée ou met à jour le titre, le jeton du lien et les membres, sans jamais toucher à l'icône ; un membre absent du corps est gardé, et un jeton déjà pris par un autre groupe est refusé.

L'app édite le groupe sous le jeton du lien, chaque route répondant le groupe entier : titre, icône ou seuil de relance (`PATCH /api/groups/:token`, `groupUpdateSchema`, au moins un champ, `icon: null` retirant l'icône ; seuil : [relance-remboursements.md](relance-remboursements.md)), ajout d'un membre en fin de liste (`POST /api/groups/:token/members`, `newMemberSchema`, 201, plafonné à `MAX_GROUP_MEMBERS`), dont l'identifiant tiré par le téléphone rend la requête rejouable (200, membre inchangé), et champs d'un membre (`PATCH /api/groups/:token/members/:id`, `memberUpdateSchema`).

Les textes saisis perdent leurs espaces de bord et refusent les caractères de contrôle et exigent un caractère visible ; un nom déjà porté par un autre membre du groupe, comparé par `memberNameKey`, est refusé, ce que ni la route d'administration ni la lecture ne font.

Une édition de membre (`apps/server/src/members.ts`) juge sur une lecture des membres et n'écrit que si cette lecture tient encore au moment de l'écriture, sinon elle relit et rejuge (décision [Édition du groupe : serveur et contrat](../decisions/edition-du-groupe-contrat.md)).

Une instance qui garde des photos l'annonce par `photos: true` dans la réponse du groupe, et chaque membre qui en a une y porte la version de sa photo (`photo`), et le groupe ses emoji (`emoji`, absent s'il n'en a aucun) ; la route d'administration refuse ces champs.

Erreurs propres au groupe (`apiErrorSchema`) : `unauthorized` pour la route d'administration, `token_in_use` pour elle et pour la création, `member_not_found` pour toute route d'un membre, celles de sa photo comprises, `too_many_members`, `member_name_taken` et `settles_with_refused` pour l'édition du groupe.

Tables D1 (`apps/server/src/schema.ts`) :

- `groups` : identifiant, titre, icône (emoji en JSON, nulle tant que personne n'en choisit une) et SHA-256 du jeton du lien, pour que la base lue ne donne accès à aucun groupe.
- `members` : membres de chaque groupe, avec leur ordre d'ajout et les versions de leur photo et de la précédente.
- `members` porte aussi les moyens de remboursement (`payment_methods`, liste en JSON, nulle s'il n'y en a aucun) et le « Règle avec » (`settles_with`, identifiant, nul pour « Le groupe »).

### Moyens de remboursement et « Règle avec »

Repères : `packages/core/src/paymentMethod.ts`, `guests.ts`.

Chaque membre porte aussi ses moyens de remboursement (`paymentMethods`, liste ordonnée par préférence) et le membre avec qui il règle (`settlesWith`, identifiant), chacun absent de la réponse quand il n'y en a pas (décision [Moyens de remboursement et invités](../decisions/moyens-de-remboursement.md)).

À la lecture (`readPaymentMethodsSchema`), chaque moyen est jugé seul, sur sa forme et sans les clés de l'IBAN ni du RIB, qu'`ibantools` calcule : un moyen illisible (type ajouté par une version plus récente, champ mal formé) est retiré seul, une valeur qui n'est pas une liste se lit comme aucun moyen, un `settlesWith` qui n'est pas un identifiant comme « Le groupe », pour que la copie du téléphone, qui repasse par ces schémas, ne soit jamais effacée pour eux.

Un lien (Lydia, Revolut) ne se lit qu'en `https:`, quel que soit son hôte, parce que l'app l'ouvre.

Une copie gardée sans ces champs se lit telle quelle, et le groupe se relit en entier à chaque lecture : ces champs ne demandent pas de nouveau `FORMAT` de la copie du téléphone.

À l'écriture (`paymentMethodsSchema`, un schéma par type exporté pour les champs de l'app), le discriminant `type` vaut `wero` (téléphone), `paypal` (`via` `paypalMe` et son nom, `email` ou `phone`), `lydia` (`via` `phone`, `email` ou `link`), `revolut` (`via` `revtag` ou `link`), `bankTransfer` (titulaire, IBAN, BIC facultatif) ou `other` (nom et détail sur une ligne) ; `MAX_PAYMENT_METHODS` (10) au plus, chaque type une fois sauf `other`, bornes des champs exportées (`MAX_…_LENGTH`).

Chaque refus porte sa cause au chemin de son champ, pour que l'app l'affiche dessous : `invalid_phone`, `phone_too_short`, `phone_too_long`, `invalid_email`, `invalid_paypal_me`, `invalid_revtag`, `invalid_link`, `invalid_iban`, `invalid_bic`, `bic_country_mismatch`, `duplicate_payment_method` (au second du même type), `too_many_payment_methods` ; chaque champ, texte saisi, garde aussi les causes d'`enteredTextSchema` et les codes de zod pour une longueur hors bornes (`too_small`, `too_big`).

Le serveur répond `invalid_request` pour tout moyen refusé.

Un numéro de téléphone se garde tel que saisi, espaces de bord retirés : un `+` en tête facultatif, 8 à 15 chiffres, espaces, points, tirets et parenthèses admis ; `phoneForCopy` en donne la forme à copier, chiffres et `+` seuls, sans le `(0)` qui suit un indicatif (`+33 (0)6…`, `0033 (0)6…`).

L'IBAN se garde en forme électronique (`electronicFormatIBAN` d'`ibantools`, sans espaces ni tirets, en capitales) et doit passer `isValidIBAN` (longueur du pays, clé IBAN, clé RIB d'un compte français) ; le BIC, mis en capitales sans espaces, doit passer `isValidBIC` et être du pays de l'IBAN, un IBAN `FR` acceptant aussi le BIC des douze territoires d'outre-mer dont les banques ont des IBAN `FR` (GF, GP, MQ, RE, YT, NC, PF, PM, MF, WF, TF, BL).

Un lien collé dans le champ du nom PayPal.Me ou du Revtag se réduit au nom (`paypal.me/<nom>/25EUR` donne `<nom>`, `@` du Revtag retiré) ; un lien Lydia ou Revolut doit être en `https:` (supposé quand il est saisi sans), sans identifiants, vers une page de l'un des hôtes du moyen (`LYDIA_LINK_HOSTS`, `REVOLUT_LINK_HOSTS`) sur son port par défaut, et se garde sous sa forme normalisée, bornée à `MAX_LINK_LENGTH` une fois les caractères encodés, pour que la lecture la reprenne.

La règle du « Règle avec » a une seule source dans le cœur : `settlesWithRefusal` juge une écriture, `honouredReferents` dit ce que les remboursements suggérés en retiennent, sur la même condition : un membre ne règle qu'avec un membre connu, autre que lui, qui règle lui-même avec le groupe.

À l'écriture s'y ajoute qu'un membre avec qui un autre règle ne peut pas régler avec quelqu'un ; `null` (« Le groupe ») et la valeur déjà enregistrée passent toujours, pour qu'une requête rejouée reçoive la même réponse.

À la lecture, un « Règle avec » vers un membre inconnu, soi-même ou un invité, que deux éditions concurrentes ou une colonne abîmée peuvent laisser, est ignoré : en chaîne A, B, C, A règle avec le groupe et B garde C ; le serveur le renvoie tel qu'il est enregistré quand c'est un identifiant, et l'omet sinon.

`PATCH /api/groups/:token/members/:id` accepte `paymentMethods`, qui remplace toute la liste (`[]` la vide), et `settlesWith` (`null` pour « Le groupe »), à côté du nom, corps plafonné à 32 Kio.

Un « Règle avec » vers soi-même répond `400 invalid_request`, vers un membre inconnu ou invité, ou posé sur un membre avec qui un autre règle, `409 settles_with_refused`, sans rien écrire de la requête.

La garde de concurrence de `members.ts` compare aussi le « Règle avec » de chaque membre : deux éditions simultanées qui formeraient une chaîne d'invités voient la seconde rejugée sur une relecture, et refusée.

La route d'administration refuse ces deux champs, et un ré-import, qui ne réécrit que le nom, garde ceux posés dans l'app.

## App

Routes sous `/g/:token` : `/membres/:id` (fiche d'un membre, `?retour=` l'écran où sa flèche ramène, contrôlé par `backOf` contre une liste blanche, `/soldes` par défaut ; l'ancienne `/soldes/membres/:id` y redirige) et `/moi` (onglet Moi : ma fiche, puis ce qui est propre au téléphone) avec `/moi/groupe` (onglet Le groupe : son nom, ses membres, l'ajout d'un membre), deux liens de l'adresse présentés en contrôle segmenté, sans menu du bas comme la fiche.

### Édition du groupe

Repères : `src/screens/Me.tsx`, `RenameField.tsx`, `AddMember.tsx`.

En ligne seulement, hors de la file d'envoi : renommer le groupe ou un membre, ajouter un membre, chacun par une requête à l'API dont la réponse est le groupe à jour.

Les commandes sont grisées, avec un message, quand l'app n'a pas de réseau (`useOnline`) ou que la dernière lecture a échoué faute de réseau ; une erreur réseau à l'envoi garde la saisie.

`useOnline` ne croit pas seul un navigateur qui se dit hors ligne, ce que Chrome sur macOS peut dire avec le réseau qui marche : il demande alors au serveur (`reachable`, sur `/api/notifications/key`, route sans base), et toute réponse, une erreur comprise, rend les commandes.

Tant que le navigateur se dit hors ligne, `useOnline` redemande au serveur toutes les 30 s ; une réponse arrivée après le retour en ligne du navigateur est ignorée, et chaque nouvelle annonce hors ligne repart de « hors ligne » jusqu'à la réponse suivante.

Un nom déjà pris est grisé avant l'envoi par `memberNameKey`, et refusé par le serveur sinon. Une édition refusée ou restée sans réponse relance une lecture du groupe.

Le renommage en place (`RenameField`, aussi sur les étiquettes, les types et les emoji) rend le focus au crayon une fois fermé, sauf si la personne l'a posé ailleurs pendant l'envoi : sa frappe dans un autre champ n'est pas détournée vers le crayon.

L'ajout tire l'identifiant du membre à l'ouverture de la feuille et le renvoie à chaque essai, pour qu'une réponse perdue retrouve le membre créé.

### Tête de la fiche

Repères : `src/screens/MemberBalance.tsx`, `MemberPhoto.tsx`.

La fiche s'ouvre sans carte sur l'avatar et sa pastille photo, le prénom, « invité » s'il l'est, son crayon et le solde : « Je dois », « On me doit » ou « Je suis à jour » sur la mienne, « doit », « en positif de » ou « à jour » sur celle d'un autre.

### Moyens de remboursement

Repères : `src/screens/MemberMethods.tsx`, `MethodSheet.tsx`, `PayerMethods.tsx`, `PaySheet.tsx`, `PaymentLogo.tsx`, `useMethodsEdit.ts`, `Transfers.tsx` (`TransferLine`) ; `src/model/paymentMethods.ts`.

La fiche de tout membre du groupe porte, sous ses remboursements, « Pour me rembourser » sur la mienne et « Pour rembourser Gaspard » sur celle d'un autre : la mienne toujours en liste à modifier, celle d'un autre dans la vue du payeur, que « Modifier », en dernière ligne de la liste, passe en liste à modifier et « Terminé », à la même place, ramène (décision [Moyens de remboursement et invités](../decisions/moyens-de-remboursement.md), points 8 et 16).

La liste à modifier montre chaque moyen avec son logo, « Préféré » sur le premier, et l'IBAN en groupes de quatre sur la fiche de son titulaire seulement, un autre membre ne le lisant que dans le formulaire qui le modifie ; toucher un moyen ouvre son formulaire, sa poignée le déplace au doigt (une seule requête au lâcher) ou par les flèches du clavier (une requête par déplacement, la position dite à un lecteur d'écran).

Chaque changement envoie toute la liste par `updateMember`, que le serveur remplace : en ligne seulement, comme le nom, sans passer par la file d'envoi ; les ordres demandés pendant un envoi n'envoient ensuite que le dernier.

Pendant un envoi, l'ajout et l'ouverture d'un moyen sont grisés, un glisser ne commence pas, et un déplacement au clavier demandé pendant un autre changement est ignoré, son aperçu retiré et sa position tue : la liste envoyée ensuite, bâtie sur l'ancienne, déferait celui en cours.

Le formulaire retrouve le moyen modifié ou retiré par sa valeur (`findMethod`), un autre téléphone ayant pu le déplacer depuis l'ouverture ; disparu, « Enregistrer » ou « Retirer » ne change rien et dit le message du refus du serveur.

Le formulaire relit la saisie par `paymentMethodSchema` du cœur (`readDraft`) et montre l'erreur de chaque champ après le premier « Ajouter », puis à la frappe ; le serveur ne disant que `invalid_request`, ce contrôle dans l'app est le seul à nommer le champ fautif.

Un type déjà donné est grisé à l'ajout, sauf « Autre » ; l'ajout s'arrête à 10 moyens, `MAX_PAYMENT_METHODS` du cœur.

Retirer un moyen ouvre le bandeau « PayPal retiré » avec « Annuler », qui remet le moyen à sa place dans la liste du moment, sans défaire ce qui a changé depuis ; sur la fiche, il prend la place du bandeau d'un paiement ou d'une photo, le dernier posé restant devant.

Le payeur ne lit jamais l'IBAN : un virement donne trois boutons de copie, Nom, IBAN et BIC ; les autres moyens donnent leur identifiant et « Copier », un numéro copié sans ses espaces, et un presse-papiers refusé laisse le texte sélectionné dans un champ.

PayPal.Me, quand je dois au membre un remboursement suggéré, devient « Payer 91,31 € avec PayPal », lien `https://paypal.me/<nom>/91.31EUR` ouvert dans un nouvel onglet (`paypalMeLink`, montant en centimes entiers) ; un lien Lydia ou Revolut ne s'ouvre que vers un hôte des listes du cœur.

Sous chacune de mes lignes à payer, sur les remboursements suggérés et dans « Mes remboursements à faire » de ma fiche, les pastilles de 24 px des moyens du créancier, trois au plus puis « +2 » (`badgesOf`), disent que la ligne s'ouvre (décision [Moyens de remboursement et invités](../decisions/moyens-de-remboursement.md), point 14) ; une ligne d'un autre, une ligne déjà payée, celle vers un créancier sans moyen ou parti du groupe, et les lignes de la fiche d'un autre restent sans pastille ni feuille.

La ligne est alors un bouton sur le nom, les pastilles et le montant, au nom « Rembourser Gaspard, 91,31 €, PayPal, Wero, Virement » qui cite tous les moyens, pastilles cachées aux lecteurs d'écran ; « C'est payé » reste à côté, bouton frère.

Toucher la ligne ouvre la feuille « Rembourser Gaspard » (`PaySheet`, sans entrée d'historique comme les autres feuilles) : « Je dois 91,31 € », un bouton qui copie « 91,31 » (`centsToInput`, sans « € », comme une app bancaire le prend), la vue du payeur de la fiche au montant de la ligne, puis « C'est payé », qui ferme la feuille et enregistre le remboursement comme la ligne, bandeau « Annuler » compris.

La feuille lit la copie du groupe sur le téléphone et marche hors ligne ; elle garde le montant de son ouverture, peut-être déjà payé dehors, et c'est lui que « C'est payé » enregistre si une synchronisation change le remboursement suggéré entre-temps, le reste s'affichant ensuite sur la ligne.

La feuille retient la mise à jour de l'app tant qu'elle est ouverte, pour qu'une nouvelle version ne recharge pas la page au retour de l'app du paiement ; elle se ferme si le créancier n'a plus de moyen et ne se rouvre pas seule.

Les logos sont dessinés dans la page, pour s'afficher hors ligne : badge officiel de Wero, monogramme officiel de PayPal, Revolut en noir, Lydia par simple-icons (décision [Moyens de remboursement et invités](../decisions/moyens-de-remboursement.md), point 18).

La table des pays d'`ibantools`, que le cœur appelle pour contrôler l'IBAN et le BIC, pèse environ 3,5 Ko gzip de la coquille.

Tests : `paymentMethods.test.ts` (couverture 100 %), `MemberMethods.test.tsx` (ajout avec erreur puis correction, types grisés, IBAN et BIC refusés, modification, déplacement au clavier et au doigt, retrait annulé, hors ligne, vue du payeur, copie et son repli, fiche d'un autre modifiée) ; bout en bout `payment-methods.spec.ts` (moyens saisis par leur titulaire, lus et corrigés dans un autre navigateur, lien PayPal.Me au montant dû, lecture hors ligne après redémarrage) ; captures `moi-moyens-vide`, `moyens-ajout`, `moyens-wero`, `moyens-paypal`, `moyens-virement-erreur`, `moi-moyens`, `moi-moyens-sombre`, `fiche-crediteur-moyens`, `fiche-crediteur-moyens-modifier`.

Tests des pastilles et de la feuille : `PaySheet.test.tsx` (pastilles sous mes seules lignes, « +2 », feuille ouverte et fermée, copie du montant et son repli, « C'est payé » depuis la feuille, hors ligne, créancier sans moyen, ma fiche) ; bout en bout `payment-methods.spec.ts` (feuille ouverte depuis ma ligne, lien PayPal.Me au montant de la ligne, « C'est payé » relu au centime dans un autre navigateur) ; captures `remboursements-suggeres-moyens`, `rembourser-feuille`, `rembourser-feuille-sombre`, `moi-a-rembourser-moyens`.

### « Règle avec »

Repères : `src/screens/SettlesWith.tsx` ; `src/model/guests.ts`.

La fiche de tout membre du groupe porte, après ses moyens de remboursement, la section « Règle avec » : « Le groupe » ou l'avatar du membre choisi, qui ouvre la feuille « Isidore règle avec » (« Je règle avec » sur la mienne), en ligne seulement comme le nom (décision [Moyens de remboursement et invités](../decisions/moyens-de-remboursement.md), points 16 et 17).

La fiche d'un invité, un membre qui règle avec un autre tel que `honouredReferents` le retient, porte « invité » à côté de son nom.

La feuille est une grille à choix unique (`radiogroup`) : « Le groupe », puis les autres membres, moi en tête ; un membre que le serveur refuserait (`settlesWithChoices`, jugé par `settlesWithRefusal` du cœur) reste grisé et sans effet, « invité » sous l'avatar quand il règle lui-même avec un autre.

Le choix part au toucher, sans « Valider », et ferme la feuille ; toucher le choix déjà fait la ferme sans requête ; un échec la garde ouverte avec son message.

L'envoi vit dans la section, pas dans la feuille : fermée puis rouvrue avant la réponse, la grille reste grisée (`aria-disabled`) jusqu'à elle, au lieu de prendre l'ancien choix pour l'actuel ; il retient la mise à jour de l'app (`holdUpdate`) jusqu'à la réponse du serveur.

Au clavier, les flèches déplacent le focus d'une case à l'autre sans choisir, un choix partant aussitôt au serveur ; Espace ou Entrée choisit.

Sur la fiche d'un membre avec qui d'autres règlent, la section reste à sa place, figée : une carte de deux rangées, « Le groupe » puis les avatars de ceux qui règlent avec lui et qui ils sont, « Isidore règle avec moi », « Isidore et Joséphine règlent avec Agathe », « Je règle avec Agathe » ; parmi plusieurs, moi en dernier, « moi » avec un verbe à moi (« Joséphine et moi réglons avec Agathe »), jamais « Agathe (moi) », de même dans les refus (« Je règle déjà avec Denis »).

Un refus `409 settles_with_refused`, venu d'une édition concurrente, relit le groupe avant de répondre (`updateMember` de `GroupScreen.tsx`), et la feuille dit pourquoi d'après le groupe relu (`settlesWithConflict`) : « Basile règle déjà avec Capucine : choisis quelqu'un d'autre » ou « Joséphine règle déjà avec Isidore : Isidore reste avec le groupe », la grille à jour ; le message d'`editErrorMessage` quand le groupe relu ne dit plus pourquoi.

Le faux serveur des tests (`fake-server.ts`) juge le « Règle avec » par `settlesWithRefusal`, comme le serveur.

Tests : `guests.test.ts` (couverture 100 %), `SettlesWith.test.tsx` (choix au toucher et retour au groupe, invité grisé sans effet, flèches et Entrée, fiche figée sur la mienne et celle d'un autre, deux refus 409 et leur message, refus que le groupe relu n'explique plus, échec réseau, feuille rouverte pendant l'envoi, hors ligne) ; bout en bout `invites.spec.ts` (« Règle avec » posé depuis la fiche, deux refus 409 joués par deux navigateurs, grille relue) ; captures `fiche-regle-avec`, `regle-avec-feuille`, `fiche-invite`, `moi-regle-avec-designe`.

### Arrivée

Repères : `src/screens/Arrival.tsx`, `src/screens/JoinProfile.tsx`, `src/screens/NotificationsStep.tsx`, `src/screens/Steps.tsx`.

Tant que le téléphone ne sait pas « qui je suis » dans le groupe (première ouverture, membre retenu parti du groupe, « Ce n'est pas moi » de Moi), l'écran du groupe montre « Qui es-tu ? » (décision [Plusieurs groupes par téléphone](../decisions/plusieurs-groupes.md), point k) : le bandeau au titre et à l'icône du groupe, sans ses actions ni la feuille « Mes groupes », « Ton choix reste sur ce téléphone. », puis une grille d'avatars dans l'ordre d'ajout des membres, le prénom sous chacun, coupé s'il est long et entier dans le nom du bouton.

Avant le choix, aucun avatar n'a la couleur de « qui je suis » (`avatarOf` sans membre) ; redemandé depuis Moi, le membre retenu jusque-là porte un anneau.

Sous la grille, « Je ne suis pas dans la liste », proposé hors ligne aussi, ouvre « Ajoute-toi au groupe » (`JoinGroup`) : la flèche du bandeau revient à la grille ; un rond photo pointillé, « Photo facultative », sur une instance qui garde des photos seulement ; « Prénom » ; « Rejoindre le groupe », qui ajoute le membre par la route d'ajout d'un membre puis le prend comme « qui je suis ». Comme la feuille d'ajout d'un membre, l'identifiant est tiré à l'ouverture de l'écran et renvoyé à chaque essai, et la photo part une fois le membre créé ; si elle échoue, le membre reste ajouté, l'écran le dit et « Continuer » ouvre le groupe.

Hors ligne, « Ajoute-toi au groupe » dit le message d'édition hors ligne, grise « Rejoindre le groupe » et garde le prénom tapé jusqu'au retour du réseau ; un prénom déjà dans la liste (au sens de `memberNameKey`) grise le bouton et dit « <prénom> est déjà dans la liste : choisis ce prénom. ».

À l'arrivée seulement, le choix dans la grille d'un membre au profil vierge (`isBlankProfile` : ni photo, ni moyen de remboursement), sur une instance qui garde des photos, ouvre « Salut <prénom> ! » (`BlankProfile`) : l'avatar et sa pastille, qui envoie la photo aussitôt (`usePhotoEdit`, bande du changement), et le prénom prérempli ; « Continuer » renomme le membre si le prénom a changé (grisé hors ligne dans ce seul cas), « Plus tard » ouvre le groupe tel quel, et la flèche revient à la grille, le membre choisi marqué.

« Salut <prénom> ! » ne s'ouvre ni après « Ce n'est pas moi », ni aux ouvertures suivantes : l'étape ne vit que dans l'état de l'écran, et un rechargement ouvre le groupe.

Après la grille, « Salut <prénom> ! » ou « Ajoute-toi au groupe », l'arrivée finit par « Recevoir les notifications ? » là où l'étape vient (conditions : `notifications.md`, section App), puis ouvre le groupe ; ni après « Ce n'est pas moi », ni aux ouvertures suivantes.

Si la vérification de l'étape n'a pas encore répondu quand les écrans d'avant sont faits, le dernier reste affiché (la grille, le membre choisi marqué) jusqu'à la réponse, puis vient l'étape ou le groupe, sans que le groupe passe à l'écran entre les deux.

« Je ne suis pas dans la liste » reste possible pendant cette attente, et « Ajoute-toi au groupe » ouvert ainsi n'est pas remplacé par la réponse.

Les points de progression (`Steps`) comptent les écrans de l'arrivée : la grille, puis « Salut <prénom> ! » ou « Ajoute-toi au groupe » (`ARRIVAL_STEPS`, 2), puis l'étape des notifications. Le compte est fixé au premier écran et ne change plus : le second écran n'étant pas connu quand la grille s'affiche, son point compte toujours ; l'étape des notifications compte tant que la vérification n'a pas dit non, un non arrivé après laissant son point non atteint plutôt qu'un point qui disparaîtrait en route. La vérification partant à l'ouverture du groupe, elle a d'ordinaire répondu quand la grille s'affiche. La proposition d'installer l'app, feuille par-dessus ces écrans, n'en est pas un. Redemandée depuis Moi, la grille n'a pas de points.

Un groupe dont le téléphone connaît déjà « qui je suis » s'ouvre directement, sans la grille, par son lien comme depuis « Mes groupes ».

Tests : `App.test.tsx` (bandeau, grille, aucune couleur de « qui je suis », points de l'arrivée, choix retenu, choix redemandé depuis Moi sans points, membre parti redemandé), `JoinProfile.test.tsx` (ajout avec et sans photo, hors ligne, prénom pris, réponse perdue, photo refusée ; profil vierge une fois, sauté pour un membre avec photo, sans photos sur l'instance et après « Ce n'est pas moi », renommage, photo, hors ligne, retour), `Steps.test.tsx`, `avatar.test.ts`, `members.test.ts` ; bout en bout `arrivee.spec.ts` (ajout avec photo vu d'un autre navigateur, profil vierge), les autres passant le profil vierge par `chooseMember` ; captures `qui-je-suis`, `qui-je-suis-sombre`, `ajoute-toi`, `ajoute-toi-sombre`, `profil-vierge` ; étape des notifications : `notifications.md`, section Tests.

### Création

Repères : `src/screens/NewGroup.tsx`, `src/model/newGroup.ts`, `src/screens/arrivals.ts`, `src/screens/InviteSheet.tsx` ; `drawGroupToken` du cœur.

L'app crée un groupe depuis « Nouveau groupe » (`/nouveau-groupe`, ouvert par « Créer un groupe » de la page de base) : bouton d'icône à gauche du nom, à sa hauteur et sans libellé, qui ouvre la feuille d'emoji sur les seuls emoji de Unicode ; « Nom du groupe », « Ton prénom », puis « Avec qui ? », un prénom par étiquette, ajouté par « + » ou Entrée, retiré par sa croix (décision [Plusieurs groupes par téléphone](../decisions/plusieurs-groupes.md), point j).

Un prénom tapé dans « Avec qui ? » sans « + » compte à la création. « Créer le groupe » reste grisé tant que le nom ou mon prénom manque ; `newGroupOf` refuse avant l'envoi deux prénoms égaux par `memberNameKey`, le mien compris, plus de `MAX_GROUP_MEMBERS` membres et tout texte que `newGroupSchema` refuse, le message sous le formulaire.

Le jeton du lien (`drawGroupToken` : 32 octets de `crypto.getRandomValues` en base64url, 43 caractères, tirage partagé avec l'import) et l'identifiant de chaque prénom sont tirés à l'ouverture de l'écran ou à la saisie du prénom, et renvoyés à chaque essai : une réponse perdue retrouve le groupe créé (200) au lieu d'en faire un second. Sur `token_in_use`, l'app tire un nouveau jeton et réessaie une fois, sans rien dire.

Une saisie modifiée entre deux essais, après une réponse perdue, n'est pas reprise, sans avertissement : le serveur reconnaît le rejeu au créateur, et le groupe créé au premier essai est celui qui s'ouvre, à corriger depuis le groupe. Un écran quitté pendant l'envoi dont la réponse se perd laisse sur le serveur un groupe dont le téléphone n'a pas le lien.

Hors ligne (`useOnline`), « Créer le groupe » est grisé avec « Pas de réseau : la création demande une connexion. » ; la saisie reste tant qu'on reste sur l'écran, perdue si on le quitte, et retient la mise à jour de l'app ; le bouton revient avec le réseau. Une erreur à l'envoi garde la saisie.

Le client (`createGroup`) refuse comme hors contrat une réponse dont les membres ne contiennent pas le créateur. Créé, le groupe entre dans la liste du téléphone (`recordOpening`), même si l'écran a été quitté pendant l'envoi, puis l'app remplace « Nouveau groupe » par `/g/<jeton>` dans l'historique, pour que le retour arrière ne propose pas de le recréer.

Créé, le groupe garde le créateur comme « qui je suis » dans la copie du téléphone, même si l'écran a été quitté pendant l'envoi. Il passe aussi à l'écran du groupe par une mémoire de la page (`arrive`, `useArrival`), ce qui marche en navigation privée : l'écran le règle comme « qui je suis » avant toute lecture (le magasin garde un choix fait avant la lecture de sa copie), puis ouvre la feuille « Invite les autres » (« Partager le lien », « Plus tard »), qui partage le lien comme le bouton du bandeau ; la proposition d'installation attend qu'elle soit fermée. Un rechargement ouvre le groupe sans la feuille.

Là où l'étape des notifications vient, « Recevoir les notifications ? » s'ouvre avant la feuille, sans points (seul écran de cette arrivée) ; le chargement du groupe reste affiché jusqu'à la réponse de sa vérification, pour que le groupe ne passe pas à l'écran avant l'étape.

La création retient la mise à jour de l'app de l'envoi à la fermeture de la feuille (ou à la sortie du groupe), pour qu'un rechargement ne la fasse pas perdre.

Un groupe sans dépense dit « Aucune dépense pour l'instant. » puis « Ajoute la première avec le bouton Ajouter. ».

Tests : `newGroup.test.ts` (validation), `NewGroup.test.tsx` (accès depuis la page de base, étiquettes, prénom tapé sans « + », doublon, erreur réseau puis nouvel essai au même jeton et au même corps, jeton pris puis nouveau jeton, jeton pris deux fois, hors ligne, icône, groupe ouvert en tant que le créateur avec la feuille et la liste du téléphone, réponse arrivée après la sortie de l'écran, feuille absente à la réouverture), `groupStore.test.ts` (choix avant la copie).

Bout en bout `creation.spec.ts` : création depuis la page de base, feuille, un second navigateur qui voit tous les prénoms, le groupe dans « Mes groupes » à côté d'un groupe du corpus, réponse perdue puis un seul groupe, hors ligne ; captures `nouveau-groupe`, `nouveau-groupe-rempli`, `nouveau-groupe-sombre`, `groupe-cree-invite`.

### Partage du lien

Repères : `src/screens/ShareLink.tsx` (`useShareLink`, partagé avec la feuille « Invite les autres »).

Le bouton de l'en-tête du groupe rebâtit le lien sur l'origine du site (`groupLink`), jamais sur l'adresse de la page, qui peut être une sous-page ; feuille de partage du navigateur, sinon presse-papiers, sinon champ à copier à la main (décision [Partage du lien du groupe](../decisions/partage-du-lien.md)).

Le serveur ne gardant que le SHA-256 du jeton, ce sont les membres qui redonnent le lien.
