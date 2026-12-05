# Historique

Historique des modifications d'une opération : ce que chaque version a changé, résumé en libellés, avec la part du membre « qui je suis » avant et après (décision [Détail et historique](../decisions/detail-et-historique.md)). Le téléphone garde toutes les versions de chaque opération (`synchronisation.md`, `telephone.md`) ; l'historique les compare sans rien calculer de neuf : le calcul des parts reste celui de l'effet (`calcul.md`).

## Différence entre deux versions, dans le cœur

`compareRevisions` (`packages/core/src/revisionDiff.ts`) compare deux versions d'une opération pour un membre ; pure, couverte à 100 %.

Elle rend la sorte de la version (`added` pour la première, `changed`, `deleted` pour une suppression, `undeleted` pour une version vivante qui suit une suppression), les libellés qui ont changé, dans l'ordre du résumé (`SUMMARY_ORDER` : titre, emoji, date, montant, qui a payé, répartition), la part du membre (`myShare`) et ce qu'il a payé (`myPayment`), chacun avant et après, 0 sans version, sans part ou sur une suppression.

Une version vivante qui suit une suppression ne rend ici aucun libellé, faute de version vivante juste avant elle : `revisionHistory` la compare à la dernière.

Titre et date se comparent comme textes, l'emoji par son JSON aux clés triées (`canonicalJson`), le montant par le total de l'effet. L'emoji se compare tel que la version le porte : remplacer l'emoji d'un emoji du groupe supprimé par son remplaçant revient à l'appelant (l'écran le fait, section Écran).

Qui a payé et la répartition se comparent sur les montants calculés par membre, jamais sur la forme de la saisie : passer de parts égales aux montants qu'elles donnaient, de poids entiers aux mêmes poids en centièmes, ou de poids 1, 1 à 2, 2 ne change rien. La rotation du centime restant ne fait pas de fausse différence, sa graine étant l'identifiant de l'opération, le même dans toutes ses versions.

Un montant changé seul ne dit que « le montant » : la version d'avant est d'abord remise au nouveau total, sa façon de répartir gardée, puis comparée à la nouvelle. Une saisie en montants seuls, sans montant à part, qu'un partage égal de son total redonne au centime (une dépense importée, ou une seule ligne, comme un remboursement) est remise au nouveau total à parts égales : c'est la forme sous laquelle le formulaire de modification rouvre une telle dépense (`editForm`), et donc celle qu'il écrit quand seul le montant change ; pour une seule ligne, cela revient à lui donner tout le nouveau total, ce que le formulaire écrit pour un remboursement. Toute autre saisie ne change que son total, les poids se partageant le reste ; le payeur paie ce que les co-payeurs laissent du nouveau total.

Une saisie que le nouveau total rendrait invalide (des montants qui ne s'additionnent plus au total, des poids à qui il ne reste rien) se compare telle quelle, et la répartition change alors .

Limite connue : quand seul le montant change et qu'un reste à partager apparaît ou disparaît à côté des montants à part (montant porté au-delà des montants à part qui le couvraient, ou ramené à leur somme), le formulaire ajoute ou retire des lignes à poids et l'historique dit « la répartition » en plus du montant ; aucun montant n'est faux, et la fréquence de ce cas n'est pas mesurée.

La répartition change aussi quand un montant à part est ajouté, retiré, renommé ou donné à d'autres membres, même sans effet sur les parts ; les montants à part se comparent par leur nom, leur montant et leurs membres triés, chacun apparié une seule fois. Un centime restant qui passe d'un membre à un autre change la répartition, les soldes bougeant.

Le détail de chaque libellé reste brut : paiements ou parts de la version d'avant contre ceux de la nouvelle, seulement les membres dont le montant bouge, triés par identifiant ; pour la répartition, les montants à part ajoutés et retirés, dans l'ordre de leur saisie, un montant à part modifié comptant pour un retiré et un ajouté.

La nature de l'opération (dépense ou remboursement) ne se compare pas : seul un import peut la changer. Deux versions sans aucune différence rendent une liste vide, ce qu'un enregistrement sans modification produit.

`revisionHistory` rend la différence de chaque version d'une opération à la précédente ; une version vivante qui suit une suppression compare ses libellés à la dernière version vivante d'avant la suppression, sa part et son paiement partant de 0. Comparer une version à restaurer à la version courante, supprimée ou non, revient à prendre la dernière différence de l'historique suivi de cette version.

`sameContent` dit si deux versions ont le même contenu (titre, jour, emoji et saisie, ou deux suppressions de même titre et de même jour), quels qu'en soient l'auteur, l'identifiant, l'heure et la version restaurée : restaurer une version égale à la courante ne changerait rien. Une restauration se reconnaît à son champ `restoredFrom`, jamais à l'égalité de contenu, qu'une modification faite à la main peut aussi retrouver.

## Écran

Repères : `src/screens/OperationHistory.tsx`, `OperationHistory.module.css`, `src/model/history.ts`.

Route `/operations/:id/historique` sous `/g/:token`, ouverte par la ligne « Ajoutée par » ou « Modifiée par » du détail ([detail.md](detail.md)). L'écran prend tout l'écran, sans menu du bas (`chromeOf`) : sa barre « Historique » ramène au détail (« Retour à la dépense », « Retour au remboursement »).

`operationHistory` (modèle, couvert à 100 %) range par `versionsOf` les versions que le serveur a envoyées (`GroupState.history`, par `seq` croissant) puis celles de la file d'envoi qui ne sont pas encore sur le serveur, comme les écrans les montrent par-dessus la copie du serveur ; une version de la file que le serveur a déjà n'est comptée qu'une fois. Chaque version reçoit son numéro, à partir de 1, une suppression comptant pour une version, et sa différence à la précédente par `revisionHistory`, vue par qui je suis.

Les emoji se comparent tels qu'affichés (`shownEmoji`) : avant `revisionHistory`, l'emoji d'un emoji du groupe supprimé devient son remplaçant, ou rien quand il a été supprimé pour l'emoji par défaut, et un remboursement porte toujours 🤝 ; un emoji du groupe remplacé par le même emoji de Unicode, ou le 🤝 qu'un ré-import pose sur un remboursement, ne fait pas de différence.

En tête, « titre · montant · version N » : le titre de la dernière version (celui qu'une suppression a gardé), le montant de la dernière version qui a une saisie, le numéro de la dernière version.

Le fil va de la plus récente à la plus ancienne. Chaque carte porte l'avatar de l'auteur, ou la mascotte de l'app (`public/icon.svg`) pour une version sans auteur, de l'import Tricount ; puis « Moi » ou le prénom de l'auteur, ou « Tricount », suivi de ce que la version a fait : « a ajouté la dépense », « a supprimé la dépense », « a restauré la dépense » (version vivante qui suit une suppression), ou « · » et les libellés du résumé dans l'ordre du cœur, « aucun changement » quand il n'y en a pas ; au masculin pour un remboursement.

Une version que j'ai ajoutée, supprimée ou restaurée se dit à la première personne, comme le reste de l'app : « J'ai ajouté la dépense », « J'ai supprimé la dépense », « J'ai restauré la dépense » ; une version où j'ai changé des champs garde « Moi · le titre ».

Sous ce texte, « Version N », l'heure d'enregistrement quand la version en a une (`formatRecorded`, « dim. 22 nov. à 18:30 »), le montant sur la version qui a ajouté l'opération, et « en attente d'envoi » pour une version de la file.

Un remboursement dit « qui rembourse » pour qui a payé et « qui reçoit » pour la répartition.

Chaque carte suit la nature de sa version, une suppression celle de la version qu'elle supprime : un ré-import qui change une dépense en remboursement laisse « a ajouté la dépense » et « Ma part » sur les versions d'avant.

La puce sous l'en-tête d'une carte dit ce que la version a changé pour moi (`shareBadges`) : sur une dépense, « Ma part » avant → après, seulement quand elle bouge (jamais 0 → 0), sa seule valeur sur la version qui a ajouté l'opération ; sur un remboursement, « Envoyé » (ce que j'ai payé) et « Reçu » (ma part), chacun quand il bouge.

Chaque carte se déplie, par un bouton sur son en-tête (`aria-expanded`, chevron vers le bas puis vers le haut) ; plusieurs cartes peuvent être dépliées à la fois, et rien ne reste déplié en quittant l'écran.

Dépliée, une carte finit par « Voir » (« Voir la version N » pour un lecteur d'écran), un lien vers l'écran de sa version ; une carte sans libellé (ajout, suppression, aucun changement) ne montre que lui. « Voir » prend toute la largeur de la carte.

Une suppression écrite avant toute version vivante, que le serveur accepte, n'a rien à montrer : sa carte ne se déplie pas (`HistoryEntry.viewable`).

Dépliée, une carte donne chaque libellé : le titre, l'emoji, la date ou le montant d'avant barré, une flèche, le nouveau en gras ; pour qui a payé et la répartition, une ligne par membre dont le montant bouge, moi en premier et ma ligne surlignée, ancien montant barré et nouveau ; puis les montants à part ajoutés (« + ») et retirés (« − »), « « nom », montant » (« Sans nom » sans nom) et les avatars de leurs membres. Un lecteur d'écran entend « 84,01 € devient 90,01 € », l'emoji lui-même ou le nom d'un emoji du groupe (« emoji par défaut » sans emoji), et les prénoms des membres d'un montant à part.

Les pastilles du fil sont grises, vertes sur la version qui a ajouté l'opération, brunes sur une carte dépliée, comme la maquette de l'historique.

Tant que le téléphone n'a pas lu toutes les versions (`historyComplete` faux : copie du téléphone affichée avant la lecture de ses versions, ou copie d'un format antérieur jusqu'à la prochaine lecture depuis le début), l'écran dit que l'historique arrive à la prochaine synchronisation, au lieu de numéroter la seule version courante comme la première.

Une opération que le téléphone ne connaît pas, ou une adresse qui ne nomme aucune opération, affiche « Cette dépense n'existe pas, ou elle a été supprimée. » sous la même barre.

## Écran d'une version

Repères : `src/screens/OperationVersion.tsx`, `OperationVersion.module.css`, `operationVersion` de `src/model/history.ts`.

Route `/operations/:id/versions/:number` sous `/g/:token`, ouverte par « Voir » ; sans menu du bas (`chromeOf`). Elle lit les versions du téléphone et marche hors ligne.

`operationVersion` (modèle, couvert à 100 %) rend la version de ce numéro, numérotée comme dans l'historique (`versionsOf`, commun aux deux), avec le nombre de versions, suppressions comprises, son auteur, son heure, et l'opération telle que cette version l'a laissée (`OperationView`, effet calculé par le cœur), en attente d'envoi pour une version de la file.

La barre : une croix qui revient à l'historique (« Retour à l'historique »), puis au milieu « ‹ Version N / M › » et dessous l'auteur (« Moi », le prénom, ou la mascotte et « Dans Tricount » pour une version de l'import) et l'heure courte (`formatRecordedShort`, « 21 nov. 23:12 »), sans heure quand la version n'en a pas. Chaque flèche mène à la version voisine en remplaçant l'entrée de l'historique du navigateur, pour que le retour revienne à l'historique en un pas ; aux bouts, la flèche est un bouton désactivé, grisé, et « Version précédente » l'est aussi devant une suppression écrite avant toute version vivante (`first`), qui n'a rien à montrer.

Le corps est celui du détail (`OperationBody`, [detail.md](detail.md)) : haut, paiements et répartition de la version, sans ligne « Modifiée par », sans « Modifier » ni suppression. L'emoji passe par `shownEmoji`, comme partout : un emoji du groupe supprimé depuis s'affiche par son remplaçant.

Une version de suppression montre la dernière version vivante d'avant elle, titre et montant barrés et grisés, emoji estompé, sous une ligne rouge « Supprimée par X · dim. 29 nov. à 18:40 » (« Supprimé » pour un remboursement, « dans Tricount » sans auteur).

Limite connue : l'adresse nomme la version par son numéro. Une version de la file d'envoi est numérotée après celles du serveur ; si une modification d'un autre téléphone arrive avant son envoi, la même adresse montre alors cette modification, la barre disant son numéro et son auteur. Rien ne s'écrit, et le cas demande une modification hors ligne de la même opération pendant qu'un autre la modifie.

Tant que le téléphone n'a pas lu toutes les versions, l'écran le dit comme l'historique ; un numéro que l'opération n'a pas, ou une opération inconnue, affiche « Cette version n'existe pas. ».

## Tests

`revisionDiff.test.ts` : un cas par règle, le dîner des maquettes au centime, le corpus anonymisé (chaque opération comparée à elle-même, puis réécrite à parts égales, sans libellé quand elle redonne ses parts et avec la seule répartition sinon, et réécrite à parts égales à un autre montant, avec le seul montant dans le premier cas), et des propriétés (fast-check) sur des saisies tirées au hasard.

`history.test.ts` : le dîner des maquettes (numéros, auteurs, heures, libellés, Ma part), la file d'envoi après le serveur et sans double, une opération de la file seule, une suppression puis une restauration, une opération sans version vivante, les emoji comparés tels qu'affichés (remboursement compris), la nature de chaque version et si elle a de quoi se voir ; les puces d'une dépense et d'un remboursement ; la vue d'une version : chaque version du dîner, une suppression, la file d'envoi, un numéro hors limites.

`OperationHistory.test.tsx` : le fil du dîner des maquettes, la carte dépliée (montant barré, parts de chacun, montant à part ajouté, pastilles, « Voir »), la version d'ajout, une suppression et « aucun changement » dépliées sur « Voir », une suppression d'avant toute saisie qui ne se déplie pas, les versions de l'import, un remboursement, l'aller et retour depuis le détail, l'historique pas encore lu, une opération inconnue.

`OperationVersion.test.tsx` : la version 1 et la version courante du dîner, flèches grisées aux bouts et passage de l'une à l'autre, croix vers l'historique, une suppression barrée, l'import et un remboursement supprimé, un emoji du groupe supprimé, un numéro inconnu, l'historique pas encore lu.

Bout en bout (`historique.spec.ts`) : une dépense modifiée dans un second navigateur ; le premier, passé hors ligne après sa lecture, lit son historique (« Basile · le titre », « Version 2 », la puce Ma part de la version 1, le titre d'avant dans la carte dépliée), puis modifie la dépense hors ligne et voit la version 3 « en attente d'envoi ».

Bout en bout (`version.spec.ts`) : une dépense modifiée (titre et montant) dans un second navigateur ; le premier, hors ligne, voit la version 1 depuis l'historique, ancien titre et ancien montant, puis la version 2 par la flèche.

Captures : `historique` (trois versions, la deuxième dépliée), `historique-sombre`, `historique-import`, `version` (version 1 / 3 du dîner), `version-sombre`, `version-supprimee` (suppression du dîner, version 4 / 4).
