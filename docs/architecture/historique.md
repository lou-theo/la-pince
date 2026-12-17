# Historique

Historique des modifications d'une opération : ce que chaque version a changé, résumé en libellés, avec la part du membre « qui je suis » avant et après (décision [Détail et historique](../decisions/detail-et-historique.md)). Le téléphone garde toutes les versions de chaque opération (`synchronisation.md`, `telephone.md`) ; l'historique les compare sans rien calculer de neuf : le calcul des parts reste celui de l'effet (`calcul.md`).

## Différence entre deux versions, dans le cœur

`compareRevisions` (`packages/core/src/revisionDiff.ts`) compare deux versions d'une opération pour un membre ; pure, couverte à 100 %.

Elle rend la sorte de la version (`added` pour la première, `changed`, `deleted` pour une suppression, `undeleted` pour une version vivante qui suit une suppression), les libellés qui ont changé, dans l'ordre du résumé (`SUMMARY_ORDER` : titre, emoji, date, étiquettes, montant, qui a payé, répartition, captures), la part du membre (`myShare`) et ce qu'il a payé (`myPayment`), chacun avant et après, 0 sans version, sans part ou sur une suppression.

Une version vivante qui suit une suppression ne rend ici aucun libellé, faute de version vivante juste avant elle : `revisionHistory` la compare à la dernière.

Titre et date se comparent comme textes, l'emoji par son JSON aux clés triées (`canonicalJson`), le montant par le montant saisi, avant remise (le total de la saisie en version 2, celui de l'effet en version 1). L'emoji se compare tel que la version le porte : remplacer l'emoji d'un emoji du groupe supprimé par son remplaçant revient à l'appelant (l'écran le fait, section Écran).

Qui a payé et la répartition se comparent sur les montants calculés par membre, jamais sur la forme de la saisie : passer de parts égales aux montants qu'elles donnaient, de poids entiers aux mêmes poids en centièmes, ou de poids 1, 1 à 2, 2 ne change rien. La rotation du centime restant ne fait pas de fausse différence, sa graine étant l'identifiant de l'opération, le même dans toutes ses versions.

Entre deux versions dont l'une est à compléter, la répartition se compare telle que saisie ([depense-a-completer.md](depense-a-completer.md)).

Un montant changé seul ne dit que « le montant » : la version d'avant est d'abord remise au nouveau total, sa façon de répartir gardée, puis comparée à la nouvelle. Une saisie en montants seuls, sans montant à part, qu'un partage égal de son total redonne au centime (une dépense importée, ou une seule ligne, comme un remboursement) est remise au nouveau total à parts égales : c'est la forme sous laquelle le formulaire de modification rouvre une telle dépense (`editForm`), et donc celle qu'il écrit quand seul le montant change ; pour une seule ligne, cela revient à lui donner tout le nouveau total, ce que le formulaire écrit pour un remboursement.

Toute autre saisie ne change que son total, ses remises gardées, les poids se partageant le reste ; le payeur paie ce que les co-payeurs laissent du nouveau montant payé.

Une remise ajoutée ou retirée seule ne dit que « la répartition » : le paiement du payeur suit le montant payé comme il suit un nouveau montant, sans changer qui a payé.

Une saisie que le nouveau total rendrait invalide (des montants qui ne s'additionnent plus au total, des poids à qui il ne reste rien, des remises qui l'atteignent) se compare telle quelle, et la répartition change alors .

Limite connue : quand seul le montant change et qu'un reste à partager apparaît ou disparaît à côté des montants à part (montant porté au-delà des montants à part qui le couvraient, ou ramené à leur somme), le formulaire ajoute ou retire des lignes à poids et l'historique dit « la répartition » en plus du montant ; aucun montant n'est faux, et la fréquence de ce cas n'est pas mesurée.

La répartition change aussi quand un montant à part est ajouté, retiré, renommé ou donné à d'autres membres, même sans effet sur les parts ; les montants à part se comparent par tous leurs champs (nom, description, montant) et leurs membres triés, chacun apparié une seule fois. Un centime restant qui passe d'un membre à un autre change la répartition, les soldes bougeant.

Le détail de chaque libellé reste brut : paiements ou parts de la version d'avant contre ceux de la nouvelle, seulement les membres dont le montant bouge, triés par identifiant ; pour la répartition, les montants à part ajoutés et retirés, dans l'ordre de leur saisie, un montant à part modifié comptant pour un retiré et un ajouté.

Les captures du ticket se comparent par leur version, sans lire leurs octets : le libellé `captures` donne celles que la nouvelle version cite et pas l'ancienne (`added`), puis l'inverse (`removed`), chacune dans l'ordre de sa version ; les mêmes captures dans un autre ordre ne changent rien, l'app n'en réordonnant aucune sans en retirer une.

Une version qui ne change que ses captures ne change ni la part ni le paiement de personne, et sa notification est celle de toute modification (`notifications.md`).

Les étiquettes se comparent par leur JSON aux clés triées, un champ absent valant `{}` : le libellé `tags` donne les étiquettes des deux versions entières (`before`, `after`), telles qu'on les lui passe ; le cœur ne connaît pas le groupe, et c'est l'app qui retire avant la comparaison les étiquettes qu'il n'a plus (section Écran).

La nature de l'opération ne se compare pas : seul un import peut la changer. Deux versions sans aucune différence rendent une liste vide, ce qu'un enregistrement sans modification produit.

La dépense d'origine d'un revenu se compare par son identifiant (`refundOf`), « la dépense d'origine » à l'écran ; dépliée, elle se dit par son titre actuel, « aucune » sans lien, « dépense introuvable » pour une dépense que le téléphone ne connaît pas.

`revisionHistory` rend la différence de chaque version d'une opération à la précédente ; une version vivante qui suit une suppression compare ses libellés à la dernière version vivante d'avant la suppression, sa part et son paiement partant de 0. Comparer une version à restaurer à la version courante, supprimée ou non, revient à prendre la dernière différence de l'historique suivi de cette version.

`sameContent` dit si deux versions ont le même contenu (titre, jour, emoji, saisie, étiquettes et captures prises comme un ensemble, ou deux suppressions de même titre et de même jour), quels qu'en soient l'auteur, l'identifiant, l'heure et la version restaurée : restaurer une version égale à la courante ne changerait rien. Une restauration se reconnaît à son champ `restoredFrom`, jamais à l'égalité de contenu, qu'une modification faite à la main peut aussi retrouver.

## Écran

Repères : `src/screens/OperationHistory.tsx`, `OperationHistory.module.css`, `src/model/history.ts`.

Route `/operations/:id/historique` sous `/g/:token`, ouverte par la ligne « Ajoutée par » ou « Modifiée par » du détail ([detail.md](detail.md)). L'écran prend tout l'écran, sans menu du bas (`chromeOf`) : sa barre « Historique » ramène au détail (« Retour à la dépense », « Retour au remboursement »).

`operationHistory` (modèle, couvert à 100 %) range par `versionsOf` les versions que le serveur a envoyées (`GroupState.history`, par `seq` croissant) puis celles de la file d'envoi qui ne sont pas encore sur le serveur, comme les écrans les montrent par-dessus la copie du serveur ; une version de la file que le serveur a déjà n'est comptée qu'une fois. Chaque version reçoit son numéro, à partir de 1, une suppression comptant pour une version, et sa différence à la précédente par `revisionHistory`, vue par qui je suis.

Les emoji se comparent tels qu'affichés (`shownEmoji`) : avant `revisionHistory`, l'emoji d'un emoji du groupe supprimé devient son remplaçant, ou rien quand il a été supprimé pour l'emoji par défaut, et un remboursement porte toujours 🤝 ; un emoji du groupe remplacé par le même emoji de Unicode, ou le 🤝 qu'un ré-import pose sur un remboursement, ne fait pas de différence.

Les étiquettes se comparent de même telles qu'affichées (`knownTags`, avec les types et étiquettes du groupe passés à `operationHistory`, `restoration` et `undoOf`) : une étiquette ou un type que le groupe n'a plus ne compte pas, et une version qui n'a changé qu'eux dit « aucun changement » et ne se restaure pas ; sans les étiquettes du groupe, aucune ne compte.

En tête, « titre · montant · version N » : le titre de la dernière version (celui qu'une suppression a gardé), le montant saisi, avant remise, de la dernière version qui a une saisie, le numéro de la dernière version.

Le fil va de la plus récente à la plus ancienne. Chaque carte porte l'avatar de l'auteur, ou la mascotte de l'app (`public/icon.svg`) pour une version sans auteur, de l'import Tricount ; puis « Moi » ou le prénom de l'auteur, ou « Tricount », suivi de ce que la version a fait : « a ajouté la dépense », « a supprimé la dépense », « a restauré la dépense » (version vivante qui suit une suppression), ou « · » et les libellés du résumé dans l'ordre du cœur, « aucun changement » quand il n'y en a pas ; au masculin pour un remboursement.

Une version que j'ai ajoutée, supprimée ou restaurée se dit à la première personne, comme le reste de l'app : « J'ai ajouté la dépense », « J'ai supprimé la dépense », « J'ai restauré la dépense » ; une version où j'ai changé des champs garde « Moi · le titre ».

Une restauration (`restoredFrom`, `HistoryEntry.restoredFrom` donnant le numéro de la version qu'elle recopie) se dit « J'ai restauré la version 1 », ou « Basile a restauré la version 1 », ses libellés passant sur la ligne du dessous, après l'heure ; une restauration qui nomme une version que le téléphone n'a pas se dit comme une modification, et une version vivante qui suit une suppression garde « a restauré la dépense ».

Sous ce texte, « Version N », l'heure d'enregistrement quand la version en a une (`formatRecorded`, « dim. 22 nov. à 18:30 »), le montant saisi sur la version qui a ajouté l'opération, et « en attente d'envoi » pour une version de la file.

Un remboursement dit « qui rembourse » pour qui a payé et « qui reçoit » pour la répartition.

Un revenu dit « qui a reçu » pour les payeurs.

Chaque carte suit la nature de sa version, une suppression celle de la version qu'elle supprime : un ré-import qui change une dépense en remboursement laisse « a ajouté la dépense » et « Ma part » sur les versions d'avant.

La puce sous l'en-tête d'une carte dit ce que la version a changé pour moi (`shareBadges`) : sur une dépense, « Ma part » avant → après, seulement quand elle bouge (jamais 0 → 0), sa seule valeur sur la version qui a ajouté l'opération ; sur un remboursement, « Envoyé » (ce que j'ai payé) et « Reçu » (ma part), chacun quand il bouge.

Sur un revenu, les puces sont « Reçu » (ce que j'ai touché) et « Ma part », chacune quand elle bouge.

Chaque carte se déplie, par un bouton sur son en-tête (`aria-expanded`, chevron vers le bas puis vers le haut) ; plusieurs cartes peuvent être dépliées à la fois, et rien ne reste déplié en quittant l'écran.

Dépliée, une carte finit par « Voir » (« Voir la version N » pour un lecteur d'écran), un lien vers l'écran de sa version adressé par l'identifiant de la version, puis « Restaurer » (« Restaurer la version N ») quand la version se restaure (`HistoryEntry.restorable`, section Restaurer une version) ; seul, « Voir » prend toute la largeur de la carte, sinon les deux se la partagent.

Une suppression écrite avant toute version vivante, que le serveur accepte, n'a rien à montrer : sa carte ne se déplie pas (`HistoryEntry.viewable`).

Dépliée, une carte donne chaque libellé : le titre, l'emoji, la date ou le montant d'avant barré, une flèche, le nouveau en gras ; pour qui a payé et la répartition, une ligne par membre dont le montant bouge, moi en premier et ma ligne surlignée, ancien montant barré et nouveau ; puis les montants à part ajoutés (« + ») et retirés (« − »), « « nom », montant » (« Sans nom » sans nom) et les avatars de leurs membres ; pour les captures, « 2 captures ajoutées », puis « 1 capture retirée », chacune sur sa ligne. Un lecteur d'écran entend « 84,01 € devient 90,01 € », l'emoji lui-même ou le nom d'un emoji du groupe (« emoji par défaut » sans emoji), et les prénoms des membres d'un montant à part.

Sous chaque ligne « + » ou « − » d'un montant à part, sa description, en petit et en gris : une description changée seule donne un retiré et un ajouté de même nom et même montant, que seule la description distingue, sans appariement en une ligne « description modifiée ».

Les étiquettes s'y déplient en une ligne par type dont l'étiquette change, dans l'ordre des types du groupe ([etiquettes.md](etiquettes.md), section App : détail et historique).

Une remise ajoutée ou retirée s'y lit « « Code promo », remise de 5,00 € », sans signe moins, et un lecteur d'écran entend « Remise ajoutée » ou « Remise retirée » avant elle.

Les pastilles du fil sont grises, vertes sur la version qui a ajouté l'opération et sur une restauration, brunes sur une carte dépliée, comme la maquette de l'historique.

Tant que le téléphone n'a pas lu toutes les versions (`historyComplete` faux : copie du téléphone affichée avant la lecture de ses versions, ou copie d'un format antérieur jusqu'à la prochaine lecture depuis le début), l'écran dit que l'historique arrive à la prochaine synchronisation, au lieu de numéroter la seule version courante comme la première.

Une opération que le téléphone ne connaît pas, ou une adresse qui ne nomme aucune opération, affiche sous la même barre le message du détail ([detail.md](detail.md)).

## Écran d'une version

Repères : `src/screens/OperationVersion.tsx`, `OperationVersion.module.css`, `operationVersion` de `src/model/history.ts`.

Route `/operations/:id/versions/:revision` sous `/g/:token`, ouverte par « Voir » ; sans menu du bas (`chromeOf`). Elle lit les versions du téléphone et marche hors ligne.

L'adresse nomme la version par son identifiant (`revisionId`), jamais par son numéro : une version de la file d'envoi est numérotée après celles du serveur, et une modification d'un autre téléphone lue avant son envoi lui prend son numéro ; l'écran montre, et restaure, toujours la même version, son numéro suivant.

`operationVersion` (modèle, couvert à 100 %) rend la version de cet identifiant, numérotée comme dans l'historique (`versionsOf`, commun aux deux), avec le nombre de versions, suppressions comprises, les identifiants de ses voisines, son auteur, son heure, si elle se restaure, et l'opération telle que cette version l'a laissée (`OperationView`, effet calculé par le cœur), en attente d'envoi pour une version de la file.

La barre : une croix qui revient à l'historique (« Retour à l'historique »), puis au milieu « ‹ Version N / M › » et dessous l'auteur (« Moi », le prénom, ou la mascotte et « Dans Tricount » pour une version de l'import) et l'heure courte (`formatRecordedShort`, « 21 nov. 23:12 »), sans heure quand la version n'en a pas. Chaque flèche mène à la version voisine en remplaçant l'entrée de l'historique du navigateur, pour que le retour revienne à l'historique en un pas ; aux bouts, la flèche est un bouton désactivé, grisé, et « Version précédente » l'est aussi devant une suppression écrite avant toute version vivante (`previous` absent), qui n'a rien à montrer.

Le corps est celui du détail (`OperationBody`, [detail.md](detail.md)) : haut, paiements et répartition de la version, sans ligne « Modifiée par », sans « Modifier » ni suppression ; dessous, « Restaurer cette version » quand elle se restaure. L'emoji passe par `shownEmoji`, comme partout : un emoji du groupe supprimé depuis s'affiche par son remplaçant.

Une version de suppression montre la dernière version vivante d'avant elle, titre et montant barrés et grisés, emoji estompé et grisé, sous une ligne rouge (`DeletionLine`, partagée avec le détail d'une supprimée) « Supprimée par X · dim. 29 nov. à 18:40 » (« Supprimé » pour un remboursement, « dans Tricount » sans auteur).

Tant que le téléphone n'a pas lu toutes les versions, l'écran le dit comme l'historique ; un identifiant que l'opération n'a pas (une ancienne adresse par numéro comprise), ou une opération inconnue, affiche « Cette version n'existe pas. ».

## Restaurer une version

Repères : `src/screens/RestoreSheet.tsx`, `RestoreSheet.module.css`, `restoration` et `restorationOf` de `src/model/history.ts`, `src/screens/VersionDiff.tsx` (libellés dépliés et puces, communs à l'historique et à la feuille).

Restaurer écrit une version nouvelle qui recopie l'ancienne, mise en file d'envoi comme une modification (décision [Détail et historique](../decisions/detail-et-historique.md), point 7) ; rien ne s'efface, et le calcul des parts n'en sait rien.

Une version se restaure quand elle a une saisie et que son contenu, emoji pris tels qu'affichés, diffère de la version courante (`sameContent`) : ni la version courante, ni une suppression, ni une version égale à la courante, qui ne changerait rien. Sur une opération supprimée, chaque version vivante se restaure, depuis l'historique ou l'écran de la version, et la ramène (décision [Détail et historique](../decisions/detail-et-historique.md), point 11).

`restoration` rend, pour une version qui se restaure, son numéro, son auteur et son heure, la différence de la version courante à elle, vue par qui je suis et emoji comparés tels qu'affichés, la version telle qu'écrite, son montant, et l'identifiant de la version courante, que l'annulation restaurera.

Sur une opération supprimée, `restoration` dit aussi qui l'a supprimée (`deletion`) et si la version est la dernière vivante (`latest`) ; sa différence compare les libellés à la dernière version vivante, comme l'historique compare une version qui suit une suppression, Ma part partant de 0.

`restorationOf` écrit la restauration : titre, jour, emoji et étiquettes tels qu'écrits (un emoji du groupe supprimé depuis reste lui-même, une étiquette que le groupe n'a plus aussi), captures et saisie de la version, l'auteur « qui je suis » et `restoredFrom`, l'identifiant de la version recopiée ; la file d'envoi y pose l'heure du téléphone, comme sur toute version.

La feuille « Restaurer la version N ? », un `dialog` modal du bas ouvert par « Restaurer » ou « Restaurer cette version », dit qui a saisi la version et quand (« La dépense redevient celle saisie par Basile le sam. 21 nov. à 23:12. Ce qui change : », « celle que j'ai saisie », « celle saisie dans Tricount », au masculin pour un remboursement), puis les libellés qui changent, dépliés comme dans l'historique, les puces de Ma part (ou Envoyé et Reçu), « Tout le groupe verra la modification ; elle s'ajoute à l'historique, rien n'est effacé. », Restaurer et Annuler.

Sur une supprimée, la notice dit « Tout le groupe verra la dépense revenir ; elle s'ajoute à l'historique, rien n'est effacé. », et pour un remboursement « Tout le groupe verra le remboursement revenir ; la restauration s'ajoute à l'historique, rien n'est effacé. ».

La dernière version vivante d'une supprimée, depuis la barre de son détail ou l'historique, demande « Restaurer « Pizzas » ? », sans libellés : « La dépense revient telle que Basile l'avait laissée avant de la supprimer (version 2, 38,50 €), et compte de nouveau dans les soldes. », « avant de la supprimer » seulement quand l'auteur de cette version est aussi celui de la suppression, « telle que je l'avais laissée », « telle que saisie dans Tricount », « qu' » élidé devant un prénom à voyelle, au masculin pour un remboursement ; puis la puce Ma part, 0,00 € → la part.

Sur une dépense dont des revenus ont disparu avec elle, la feuille ajoute « Les 40,00 € rendus reviennent aussi. » (`refundsOfDeleted`) ; un revenu supprimé seul reste supprimé et n'y compte pas.

Aucune version d'un revenu liée à une dépense supprimée ne se restaure, ni de la carte, ni de son écran, ni de la feuille : le revenu resterait supprimé avec elle. Une version sans lien, ou liée à une autre dépense, se restaure. `deletionsIn` donne ces suppressions à `operationHistory`, `operationVersion`, `deletedOperation` et `restoration`.

La feuille suit les versions qui arrivent pendant qu'elle est ouverte, et se ferme quand la version ne se restaure plus ; pendant la mise en file, elle garde ce qu'elle montrait, ses boutons désactivés, Échap et l'arrière-plan sans effet. Une erreur de mise en file (`queueErrorMessage`) s'affiche dans la feuille, qui reste ouverte.

Restaurée depuis l'historique, la feuille se ferme sur l'historique ; depuis l'écran d'une version, l'app revient à l'historique en remplaçant l'entrée de l'historique du navigateur, sauf si la personne a déjà quitté l'écran, la restauration passant à l'historique par une référence que tient `GroupHome`, lue une fois à l'ouverture de l'historique.

L'historique montre alors en bas le bandeau de l'app (`Band`, [interface.md](interface.md)) « Version N restaurée », 15 secondes, parti quand on quitte l'écran, avec « Annuler » tant que la restauration est la version courante et suit encore la version d'où elle est partie : une autre version arrivée depuis, après elle ou classée avant elle par le serveur pendant qu'elle attendait dans la file d'envoi, l'annulation la défairait aussi.

« Annuler » restaure de même la version que la restauration suivait, une version nouvelle de plus, ou, quand elle suivait une suppression, supprime de nouveau l'opération (`undoOf`, modèle, qui porte aussi la règle d'« Annuler » ; `RestoredBand`, commun à l'historique et au détail d'une supprimée) ; le bandeau part une fois l'annulation en file, et garde « Annuler » avec l'erreur quand la file la refuse.

Une restauration est notifiée comme une modification, par le serveur, sans rien de propre.

## Tests

`revisionDiff.test.ts` : un cas par règle (captures ajoutées, retirées, remplacées ou réordonnées comprises), le dîner des maquettes au centime, le corpus anonymisé (chaque opération comparée à elle-même, puis réécrite à parts égales, sans libellé quand elle redonne ses parts et avec la seule répartition sinon, et réécrite à parts égales à un autre montant, avec le seul montant dans le premier cas), et des propriétés (fast-check) sur des saisies tirées au hasard.

`history.test.ts` : le dîner des maquettes (numéros, auteurs, heures, libellés, Ma part), la file d'envoi après le serveur et sans double, une opération de la file seule, une suppression puis une restauration, une opération sans version vivante, les emoji comparés tels qu'affichés (remboursement compris), la nature de chaque version et si elle a de quoi se voir ; les puces d'une dépense et d'un remboursement ; la vue d'une version par son identifiant : chaque version du dîner et ses voisines, une suppression, la file d'envoi, la même version quand une version d'un autre téléphone lui prend son numéro, un identifiant inconnu.

`history.test.ts`, la restauration : les versions qui se restaurent, les emoji tels qu'affichés, la différence au dîner des maquettes, la version courante de la file, la version écrite, le numéro de la version restaurée ; une supprimée vue par sa dernière version vivante, ramenée par elle ou par une plus ancienne ; l'annulation d'une restauration, qui restaure ou supprime de nouveau, et rien quand une autre version est arrivée.

`OperationHistory.test.tsx` : le fil du dîner des maquettes, la carte dépliée (montant barré, parts de chacun, montant à part ajouté, pastilles, « Voir »), la version d'ajout, une suppression et « aucun changement » dépliées sur « Voir », une suppression d'avant toute saisie qui ne se déplie pas, une version qui ne change que ses captures (carte, dépli, feuille de restauration), les versions de l'import, un remboursement, l'aller et retour depuis le détail, l'historique pas encore lu, une opération inconnue (« Cette dépense n'existe pas. »).

`OperationVersion.test.tsx` : la version 1 et la version courante du dîner, flèches grisées aux bouts et passage de l'une à l'autre, croix vers l'historique, une suppression barrée, l'import et un remboursement supprimé, un emoji du groupe supprimé, une ancienne adresse par numéro, l'historique pas encore lu.

`RestoreSheet.test.tsx` : la feuille sur les chiffres de la maquette, ce qui est envoyé à la restauration et à l'annulation, la carte et le bandeau après, la restauration hors ligne, le refus de la file dans la feuille et dans le bandeau, la restauration depuis l'écran d'une version et le retour à l'historique, aucune restauration sur la version courante, une suppression ou une version égale à la courante, un remboursement de l'import ; le bandeau avec et sans « Annuler » selon la version courante et celle d'avant ; une supprimée restaurée depuis son historique, par sa version la plus ancienne (libellés, Ma part de 0, suppression envoyée par « Annuler ») ou sa dernière (« Restaurer « Pizzas » ? »).

Bout en bout (`historique.spec.ts`) : une dépense modifiée dans un second navigateur ; le premier, passé hors ligne après sa lecture, lit son historique (« Basile · le titre », « Version 2 », la puce Ma part de la version 1, le titre d'avant dans la carte dépliée), puis modifie la dépense hors ligne et voit la version 3 « en attente d'envoi ».

Bout en bout aussi (`historique.spec.ts`) : une dépense dont la seconde version, posée par l'API, ne cite que deux captures dont les octets n'ont jamais été envoyés, le serveur gardant les références seules ; l'historique dit « Basile · les captures », la déplie en « 2 captures ajoutées », et la version 1 se restaure, sa feuille disant « 2 captures retirées ».

Bout en bout (`version.spec.ts`) : une dépense modifiée (titre et montant) dans un second navigateur ; le premier, hors ligne, voit la version 1 depuis l'historique, ancien titre et ancien montant, puis la version 2 par la flèche.

Bout en bout (`restauration.spec.ts`) : une dépense modifiée dans un second navigateur ; le premier, hors ligne, restaure la version 1 depuis l'historique, puis le réseau revient ; le serveur a la copie de la version 1, et un troisième navigateur la voit, ses soldes égaux au centime à ceux que le cœur calcule hors de l'app avec la version 1.

Bout en bout (`restauration.spec.ts`, aller et retour entre deux téléphones) : une dépense à deux payeurs avec un montant à part et un centime restant dans la répartition ; le premier téléphone, hors ligne, la modifie (montant et parts), puis restaure la version 1 depuis l'historique ; le second la supprime, et le premier, hors ligne, l'ouvre depuis la liste réglée sur « Supprimées : Avec » et la restaure.

À chaque retour du réseau, le second téléphone lit la nouvelle version (« Modifiée par Agathe », « Agathe a restauré la version 1 », « Agathe a restauré la dépense »), et sur les deux, les soldes, l'en-tête de la liste (« Total, hors supprimées » pendant la suppression) et les chiffres clés des Stats (hors pourcentage) égalent au centime une référence tenue hors de l'app : pour les soldes, ceux du corpus calculés par le cœur (`balancesByName`), pour l'en-tête et les Stats, le calcul indépendant de `reference.ts`, chacun avec les paiements et les parts de la dépense, écrits à la main pour la version modifiée, lus dans le cœur pour celle d'origine et contrôlés contre ses parts écrites sans le centime restant ; après chaque restauration, ceux d'avant la modification.

Captures : `historique` (trois versions, la deuxième dépliée), `historique-sombre`, `historique-import`, `version` (version 1 / 3 du dîner), `version-sombre`, `version-supprimee` (suppression du dîner, version 4 / 4), `restaurer-confirmer` et `restaurer-confirmer-sombre` (la feuille sur la version 1), `restauree` et `restauree-sombre` (l'historique après la restauration, avec son bandeau), `historique-captures` (une version qui n'ajoute que deux captures, dépliée, la version 1 restaurable) et `restaurer-captures` (sa feuille de restauration).
