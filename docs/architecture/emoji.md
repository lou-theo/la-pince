# Emoji des dépenses et du groupe

## Contrat

Un emoji (`emojiSchema`, emoji de Unicode ou emoji du groupe par son identifiant), à la racine d'une version de dépense comme icône du groupe, est lu par `readEmojiSchema`, par l'app comme par le serveur qui relit l'icône : une sorte d'emoji inconnue est retirée au lieu de faire refuser la page ou le groupe ; le serveur accepte un emoji de Unicode par les propriétés de ses caractères, pas par la liste des emoji, pour qu'un emoji plus récent que lui ne fasse pas refuser une dépense, et ne contrôle jamais qu'un emoji du groupe existe.

## Suggestion d'emoji

Repères : `suggestEmoji`, `packages/core/src/emojiSuggestion.ts`, `packages/core/src/titleMatch.ts` (comparaison des titres, partagée avec la [proposition des étiquettes](etiquettes.md#moteur-de-proposition)).

Depuis le titre d'une opération, les emoji à proposer, meilleur d'abord, chacun une fois : ceux des opérations passées du groupe dont le titre contient tous les mots tapés (le plus utilisé d'abord, puis le plus récent), puis les emoji vivants du groupe par leur nom et leurs mots-clés, puis une liste maison de mots de dépense que Unicode rate ou trompe (« resto », « loyer », « courses »), puis les noms et mots-clés de Unicode en français et en anglais ; à rang égal, d'abord ce qui rencontre le plus de mots entiers.

Les mots se comparent sans casse, accents, caractères invisibles ni pluriel (s ou x final, « -aux » pour « -al »), ligatures écrites à part (« œ » en « oe »), un mot maison étant un seul mot de recherche, les mots de liaison (« de », « la », « et ») mis de côté ; pendant la frappe, le dernier mot vaut pour un début de mot. Un titre vide donne les emoji que le groupe utilise le plus. Un emoji du groupe supprimé suit son remplaçant (`resolveEmoji`).

Le catalogue de Unicode n'est pas dans le code : `pnpm generate` l'écrit depuis emojibase (`packages/core/scripts/emoji-catalog.ts`, licence MIT) dans `packages/core/generated/emoji-catalog.json`, ignoré par git, sans les teintes de peau, passé au moteur par qui l'appelle (l'import et l'app) ; sans lui, le moteur répond par les autres sources.

## Choix de l'emoji d'une dépense

Repères : `apps/app/src/screens/EmojiPicker.tsx`, `apps/app/src/model/emojiPicker.ts`, `apps/app/src/screens/useEmojiCatalog.ts`, décision [Emoji des dépenses et du groupe](../decisions/emoji.md), points 3 et 4.

L'app sert le catalogue comme un fichier à part (`assets/emoji-catalog-<empreinte>.json`, importé par `?url` dans `src/sync/client.ts`), hors du JS de la coquille, lu à l'ouverture du premier formulaire de la session ; le service worker le garde à la première lecture (`src/storage/emojiCatalogCache.ts`, cache `la-pince-emoji`, seule une réponse JSON y entrant et seule la version de l'app en cours y restant) pour que la suggestion et le sélecteur marchent ensuite hors ligne ; il est passé au moteur ; sa taille compressée a son budget de performance (`tools/e2e/tests/budgets.spec.ts`).

Tant que le catalogue se charge, la rangée d'emoji de la saisie est dite occupée (`aria-busy`). Les tests de bout en bout attendent la fin de ce chargement avant de taper le titre (`fillTitle`, `tools/e2e/tests/app.ts`) : sous WebKit, un rendu qui tombe pendant le `fill` de Playwright peut remettre le champ à vide. La cause n'est pas établie, et l'attente ne couvre que le rendu dû à l'arrivée du catalogue.

Le téléphone écarte du catalogue les emoji plus récents que sa police (`drawnCatalog`) : pour chaque version d'Unicode, un emoji d'un seul caractère est dessiné sur un canevas, une police qui ne l'a pas le dessinant d'une seule couleur ; les emoji des versions après la plus récente dessinée en couleur sont retirés, pour qu'aucune case vide ne s'affiche.

Une version faite seulement de séquences (12.1, 13.1, 15.1), sans emoji d'un seul caractère à dessiner, suit la précédente : sur un téléphone dont la police s'arrête à cette version précédente, ses séquences s'affichent en morceaux plutôt que d'être retirées à tort d'un téléphone qui les dessine.

Sous le titre de la saisie, une rangée courte d'emoji (`emojiRows`, `ROW_SIZE`) : ceux que le titre suggère, puis ceux que le groupe utilise le plus, pour qu'elle garde sa taille ; celui choisi garde sa place s'il y est, sinon passe en tête ; titre vide et rien de choisi, la rangée est estompée. Le premier suggéré est sélectionné et enregistré avec la dépense tant qu'aucun n'est choisi (`useOperationForm`, option `savedEmoji`), une dépense rouverte sans emoji comprise ; un titre qui n'en suggère aucun enregistre la dépense sans emoji, l'emoji par défaut se calculant à l'affichage.

Un emoji choisi d'une touche, dans la rangée ou le sélecteur, reste choisi quoi qu'on tape ensuite ; une dépense rouverte s'ouvre sur le sien, gardé de même, faute de savoir s'il avait été choisi ou proposé.

L'historique que lit la suggestion est celui des dépenses du groupe, remboursements et revenus exclus (`historyOf`) : leur 🤝 et leur 💰 ne remontent ni dans les fréquents ni dans les suggestions.

Le sélecteur est une feuille (`<dialog>` modal) dont le contenu n'est construit qu'ouverte : recherche en tête, sections l'une après l'autre (« Pour « titre » », « Fréquents », « Emoji du groupe » vivants, puis les sections d'Unicode, dont les hors de vue ne sont mises en page qu'en approchant, `content-visibility`), barre d'une icône par section en bas, les personnes partageant celle des smileys comme sur un clavier de téléphone. Une recherche montre à part les emoji du groupe et ceux d'Unicode qu'elle trouve, par le même moteur que la suggestion, sans l'historique.

## Emoji affichés

Repères : `apps/app/src/model/emojiDisplay.ts`, `apps/app/src/screens/EmojiGlyph.tsx`, décision [Emoji des dépenses et du groupe](../decisions/emoji.md), points 7 à 9.

Chaque ligne de la liste des dépenses et le détail d'une opération montrent son emoji devant le titre (`shownEmoji`) : 🤝 pour un remboursement et 💰 pour un revenu, quoi qu'ils portent, sans que l'app l'écrive ; sinon l'emoji enregistré, un emoji du groupe supprimé montrant son remplaçant ; sinon l'emoji par défaut, plus petit, gris et à 35 % d'opacité : l'icône du groupe, ou la mascotte (`public/logo.svg`, sans son carré) pour un groupe sans icône.

La liste ne lit jamais le moteur de suggestion : chaque emoji est résolu une fois par liste des emoji du groupe (`resolvedEmoji`, `resolveEmoji` gardé dans une table par tableau, que le groupe ne remplace qu'à sa relecture), et l'emoji par défaut une fois par rendu de la liste ; l'ouverture hors ligne jusqu'à la liste a sa mesure (`tools/e2e/tests/budgets.spec.ts`).

Un emoji de Unicode plus récent que la police du téléphone s'affiche tel quel sur la liste, en case vide ou en morceaux : seul le sélecteur écarte ces emoji (`drawnCatalog`).

Le bandeau d'un groupe montre son icône seule devant son nom (prop `icon` de `Layout`), le logo de l'app pour un groupe sans icône ; les écrans sans groupe gardent le logo et le nom de l'app ; « Qui es-tu ? » montre l'icône et le nom du groupe.

`EmojiGlyph` prend sa taille de `--emoji-size`, posée par sa place. L'image d'un emoji du groupe pas encore chargée laisse voir son repli (sur une ligne, l'emoji par défaut ; dans le bandeau, le logo), puis le remplace une fois chargée ; une image qui échoue garde le repli jusqu'à la fin d'une lecture suivante du groupe, comme la photo d'un membre (`Avatar`), et une image chargée une fois s'affiche ensuite sans repli tant que la page reste ouverte.

## Icône du groupe

Repères : `IconChoice` dans `apps/app/src/screens/Me.tsx`, `EmojiSheet` dans `apps/app/src/screens/EmojiPicker.tsx`, `setIcon` dans `apps/app/src/sync/client.ts`.

La ligne « Icône du groupe » de l'onglet Le groupe ouvre directement la feuille du sélecteur, sans section « Pour » (le moteur, fait pour des titres de dépense, propose les groupes sanguins pour un nom qui contient « groupe »), une case « Aucune icône » en tête quand une icône s'affiche, l'icône marquée étant celle affichée (`iconOf`), le remplaçant d'un emoji du groupe supprimé ; une touche envoie l'icône aussitôt (`PATCH` du groupe, `null` la retirant), comme un renommage, réseau requis.

Le catalogue n'est lu qu'à la première ouverture de la feuille (`useEmojiCatalog`, argument `active`), jamais au montage de l'onglet, où l'on renomme le groupe : un rendu pendant une saisie peut vider le champ sous WebKit. La liste de la feuille est dite occupée (`aria-busy`) tant que le catalogue se charge, et les tests de bout en bout attendent la fin avant de taper une recherche (`searchEmoji`, `tools/e2e/tests/app.ts`).

Le choix « aucun » de `EmojiSheet` a un libellé libre (`none`) et ne se montre qu'hors recherche ; un emoji peut aussi être retiré de toutes ses sections (`excluded`), ce que la ligne de l'icône n'utilise pas.

Les tests de bout en bout posent un emoji du groupe en icône depuis Le groupe, le retrouvent dans le bandeau et en emoji par défaut estompé d'une dépense sans emoji, puis dans le bandeau après un rechargement hors ligne et dans un second navigateur.

## Emoji du groupe

Repères : `packages/core/src/groupEmoji.ts`, `apps/server/src/emoji.ts`, `apps/app/src/storage/groupEmojiCache.ts`, décision [Emoji des dépenses et du groupe](../decisions/emoji.md), points 12, 14 et 19.

Images PNG dans le même espace KV que les photos, sous la clé `emoji/<groupe>/<emoji>/<version>`, version tirée au hasard par le serveur à chaque image envoyée, même identique à une précédente, pour qu'une clé quittée ne soit jamais redésignée et que l'effacement d'après la réponse ne vise jamais une image en place ; nom, mots-clés, version de l'image, marque de suppression et remplaçant dans D1 (table `group_emoji`).

La réponse du groupe les liste tous, vivants avec leur image, supprimés sans image et avec leur remplaçant éventuel (`groupEmojiSchema`) ; chaque emoji est lu à part, par l'app comme par le serveur, et un emoji qu'une version ne sait pas lire est retiré de la liste (journalisé par le serveur) au lieu de faire refuser le groupe, une dépense qui le désigne montrant l'emoji par défaut.

Routes sous le jeton du lien, réponses en écriture = le groupe entier, sous les mêmes règles que les routes photo (`no-store`, `404 photos_disabled` sans liaison, `503 photos_unavailable` sur une écriture refusée par KV) :

- Import (`POST …/emoji`, formulaire multipart aux champs `id`, `name`, `keywords` en JSON et `image` en `image/png`, `newGroupEmojiSchema`, 201, l'identifiant tiré par le téléphone rendant la requête rejouable, 200).
- Remplacement de l'image (`PUT …/emoji/:id/image`, corps `image/png` brut).
- Nom et mots-clés (`PATCH …/emoji/:id`, `groupEmojiUpdateSchema`).
- Suppression (`DELETE …/emoji/:id`, `groupEmojiDeletionSchema`, remplaçant ou `null`).
- Lecture de l'image (`GET …/emoji/:id/images/:version`, en cache un an comme une photo).

Un import ou un remplacement qui écrit une image la nomme dans l'en-tête `Emoji-Image-Version` de sa réponse (`EMOJI_IMAGE_VERSION_HEADER`), absent d'un rejeu : le groupe répondu, lu après l'écriture, peut déjà montrer l'image qu'un autre téléphone a envoyée entre-temps, et seul cet en-tête dit sous quelle version sont les octets envoyés.

Une image est refusée au-delà de 300 Ko ou de 256 px de côté, ou sans signature, en-tête et fin PNG lisibles (`pngSize`).

Le nom (50 caractères au plus) est unique parmi les emoji vivants (`memberNameKey`, index unique partiel de D1), les mots-clés sont 20 au plus de 30 caractères, et le nombre d'emoji vivants est plafonné à `MAX_GROUP_EMOJI`, tous deux contrôlés par l'insertion même, pour que deux imports simultanés ne passent jamais tous les deux.

Un identifiant déjà présent, vivant ou supprimé, est un rejeu : le téléphone tire un identifiant neuf à chaque import.

Les octets s'écrivent avant la ligne et ceux qu'aucune ligne ne désigne plus (image remplacée ou supprimée, import refusé) s'effacent après la réponse, sans annulation ; une requête interrompue entre KV et D1 laisse des octets que rien ne lit.

La suppression garde la ligne, qui désigne son remplaçant, et reporte sur lui, dans le même lot, les lignes des emoji supprimés avant qui désignaient celui-ci ; un remplaçant du groupe doit être un autre emoji vivant, contrôlé par ce lot. Une suppression renvoyée est un rejeu, quel que soit le remplaçant demandé, le groupe répondu montrant celui gardé ; les lignes supprimées restent, sans plafond. Ni les opérations ni l'icône ne sont réécrites : l'app suit le remplaçant.

Erreurs propres aux emoji du groupe (`apiErrorSchema`) : `emoji_not_found`, `emoji_name_taken`, `too_many_emoji`, `replacement_unavailable`.

Le cache `la-pince-group-emoji` garde les images : le service worker y sert une image d'abord et n'y range qu'une réponse 200 en `image/png`, jamais une 404, une image tout juste envoyée d'un autre téléphone pouvant manquer une minute au KV ; hors ligne et sans copie, il répond une erreur réseau, comme pour une photo.

Après chaque lecture du groupe, la page y charge, une à la fois, les images des emoji vivants qui lui manquent (`groupEmojiPreloader`), pour les montrer hors ligne, sans toucher l'état de React, donc sans rendu pendant une saisie.

Une seule liste des clés du cache dit à chaque lecture quelles images manquent, sans recherche image par image : une image perdue depuis (échec, éviction par le navigateur, rangement refusé) est redemandée à la lecture suivante.

Un préchargement à la fois : une liste reçue pendant un préchargement attend sa fin, seule la dernière étant chargée.

Chaque préchargement retire d'abord du cache les images de son groupe que la liste ne nomme plus (image remplacée, emoji supprimé), sans toucher les autres groupes.

Le plafond de 1 000 images, les plus anciennes retirées (`MAX_GROUP_EMOJI_IMAGES`), n'est qu'une sécurité : laissé seul à l'éviction, les images quittées s'y accumuleraient jusqu'à ce que les groupes se chassent l'un l'autre, leurs images retéléchargées à chaque lecture.

`keepSentEmoji` range l'image que la page vient d'envoyer sous l'adresse de la version que nomme l'en-tête de la réponse, et seulement quand il est là, pour que celui qui importe ou remplace la voie sans attendre KV ; l'élagage l'épargne tant qu'aucune liste du groupe ne l'a nommée, une liste lue avant l'import pouvant arriver après.

Les tests de bout en bout créent un emoji du groupe par l'API (`createGroupEmoji`, `tools/e2e/src/groupEmoji.ts`, PNG d'aplats dessiné par le test, jamais une image réelle) et vérifient que son image, jamais affichée avant, se montre hors ligne dans le sélecteur après un rechargement, le cache HTTP de Chromium vidé avant pour que seule la copie du service worker puisse la montrer.

Table D1 (`apps/server/src/schema.ts`) :

- `group_emoji` : emoji du groupe, vivants et supprimés, avec leur nom, la clé qui le compare, leurs mots-clés et la version de leur image ou leur remplaçant (emoji en JSON).

## Écran Emoji du groupe

Repères : `GroupEmojiLine` dans `apps/app/src/screens/Me.tsx`, `apps/app/src/screens/GroupEmojiList.tsx`, `apps/app/src/screens/GroupEmojiImport.tsx`, `apps/app/src/screens/GroupEmojiDetail.tsx`, `apps/app/src/screens/GroupEmojiDelete.tsx`, `apps/app/src/screens/KeywordTags.tsx`, `apps/app/src/model/keywords.ts`, `apps/app/src/model/groupEmoji.ts`, `apps/app/src/screens/reduceEmoji.ts`, décision [Emoji des dépenses et du groupe](../decisions/emoji.md), points 10 à 12 et 20.

La ligne « Emoji du groupe · N » de l'onglet Le groupe, N le nombre d'emoji vivants, montre les quatre premières images dans l'ordre des noms et ouvre l'écran `/moi/groupe/emoji` ; ligne et routes n'existent que sur une instance qui garde des images (`photos` de la réponse du groupe).

L'écran liste les emoji vivants dans l'ordre de leur nom, sans casse ni accents (`aliveByName`), chacun sur une ligne qui ouvre l'emoji, avec son image, son nom entier et son usage : « 1 dépense », « N dépenses », rien quand il n'a pas servi, complété de « icône du groupe » quand il l'est (`describeUse`).

L'usage compte les dépenses qui affichent l'emoji (`emojiUses`, par `shownEmoji`) : celles qui désignent un emoji supprimé comptent pour son remplaçant, les dépenses en attente d'envoi ou à compléter comptent, les remboursements et les revenus jamais ; le calcul est gardé par tableau d'opérations, de liste des emoji et d'icône.

La recherche garde un emoji dont chaque mot cherché commence un mot de son nom ou de ses mots-clés, sans casse ni accents (`searchGroupEmoji`) ; le titre de la liste dit le nombre trouvé.

Le + de l'en-tête ouvre l'import `/moi/groupe/emoji/nouveau` ; hors ligne ou à `MAX_GROUP_EMOJI` emoji vivants, il est grisé et l'écran dit pourquoi, la liste restant lisible.

L'import réduit l'image dès son choix (`reduceEmoji`) : décodée comme une photo (`decode` de `reducePhoto.ts`, première image d'un GIF animé), réduite par moitiés tant qu'elle dépasse deux fois la cible (`reductionSides`), puis dessinée une fois entière au milieu d'un carré transparent de `MAX_EMOJI_IMAGE_SIDE` au plus (`fitInSquare`), jamais agrandie, et encodée en PNG.

Une image dont au moins 90 % des pixels du bord dessiné ont un alpha de 250 ou plus déclenche l'avertissement « fond non transparent » (`hasOpaqueEdges`), qui ne bloque pas « Ajouter » ; « Garder quand même » le replie, « Choisir une autre image » rouvre le choix.

Deux aperçus montrent l'image à sa taille sur une ligne et dans le sélecteur, sur les surfaces des thèmes clair et sombre.

Un nom qu'un autre emoji vivant porte, sans casse ni accents, est refusé avant l'envoi par « Déjà pris par « X » » (`nameTakenBy`) ; un `emoji_name_taken` du serveur, le groupe relu, se dit par ce même message.

Les mots-clés se saisissent en étiquettes (`KeywordTags`) : Entrée ou une virgule ajoute le mot tapé, une croix le retire ; 20 au plus de 30 caractères, sans doublon sans casse ni accents (`addKeyword`), le mot tapé et pas encore ajouté partant avec l'import.

L'identifiant de l'emoji est tiré à l'ouverture de l'écran et renvoyé à chaque essai, pour qu'un envoi dont la réponse s'est perdue retrouve l'emoji qu'il a créé ; une autre image choisie en tire un neuf, le rejeu d'un premier import répondant avec sa propre image.

Un import dont la réponse s'est perdue a pu aboutir : dès que le groupe relu montre un emoji vivant sous l'un des identifiants envoyés depuis l'écran, l'import est tenu pour fait et l'écran revient à la liste, au lieu de dire « déjà pris » de son propre emoji.

Après un import réussi, l'image envoyée est rangée dans le cache avant que le groupe répondu ne s'applique (`keepSentEmoji`), puis l'écran revient à la liste ; un refus (`too_many_emoji`, `photos_unavailable`, `emoji_name_taken`) est dit sous le formulaire, ce qui est saisi restant en place.

Une nouvelle version de l'app attend tant qu'une image est choisie, même en cours de réduction, ou qu'un texte est tapé (`useHoldUpdate`), et pendant l'envoi ; quitter l'écran dans cet état demande confirmation.

Les tests de bout en bout (`tools/e2e/tests/emoji-du-groupe.spec.ts`) importent des images dessinées par le test (`drawnPng`, `twoImageGif`) : un disque transparent de 600 × 300 relu en 256 × 256 aux marges transparentes et vu d'un second navigateur, dans la liste, par sa recherche et dans le sélecteur ; une image opaque avertie sans blocage ; la première image d'un GIF animé ; un nom déjà pris sans accents refusé avant l'envoi, puis le + grisé hors ligne.

### Emoji ouvert

Une ligne de la liste ouvre `/moi/groupe/emoji/:id` (`GroupEmojiDetail`), sous la même barre d'écran que la liste, sans barre d'onglets, son retour menant à la liste : le nom dans le bandeau, renommé par le crayon (`BandRename`, le message « Déjà pris par « X » » donné par l'écran), l'image à 72 px et, à côté, l'usage (« Pas encore utilisé », « Utilisé par N dépenses », « et comme icône du groupe », `describeOpenUse`), les mots-clés, puis « Remplacer l'image », qui montre l'image choisie à ses tailles réelles, et « Supprimer l'emoji ».

Chaque mot-clé ajouté ou retiré part aussitôt (`SavedKeywords`, que la fiche d'une étiquette reprend), la liste entière (`PATCH`), une requête à la fois : un changement fait pendant un envoi attend sa fin, seul le dernier partant ; la liste est dite occupée (`aria-busy`) jusqu'à la réponse, et un échec remet les mots-clés du groupe et dit pourquoi.

Un changement qui attend encore son tour quand on quitte l'écran est abandonné : parti plus tard, il déferait les mots-clés enregistrés entre-temps par l'écran rouvert.

« Remplacer l'image » ouvre le choix du téléphone, réduit l'image comme l'import (`reduceEmoji`), avertit d'un fond non transparent sans bloquer, montre les deux aperçus, puis « Remplacer » l'envoie (`PUT`), sans effet, comme « Annuler », pendant la réduction d'une autre image ; les dépenses gardent l'emoji, qui montre sa nouvelle image partout, et une nouvelle version de l'app attend tant qu'une image est choisie.

Un emoji inconnu ou supprimé, par un autre téléphone pendant qu'il est ouvert ou d'ici avec un autre remplaçant que celui demandé, montre « Cet emoji a été supprimé », le remplaçant que ses dépenses affichent (ou l'emoji par défaut) et un lien vers la liste ; supprimé d'ici comme demandé, l'écran revient à la liste.

### Suppression d'un emoji du groupe

« Supprimer l'emoji » ouvre une feuille du bas (`GroupEmojiDelete`, sur `ConfirmSheet`, l'emoji devant le titre) : une simple confirmation pour un emoji qu'aucune dépense ni l'icône n'utilise, la suppression partant sans remplaçant ; sinon, ce que ses dépenses et l'icône afficheront à sa place.

Les remplaçants proposés (`replacementChoices`, cinq au plus) sont les emoji que suggèrent son nom puis chacun de ses mots-clés, puis les emoji les plus utilisés du groupe, l'emoji supprimé toujours écarté ; « Aucun emoji » suit, et « Chercher un autre emoji » ouvre le sélecteur entier sans l'emoji supprimé (`excluded`), le choix fait par le sélecteur prenant la première case de la rangée.

Rien n'est choisi d'avance : le bouton reste grisé (`aria-disabled`) et l'écran dit de choisir ; il devient « Supprimer et remplacer par 🍻 », « Supprimer et remplacer par « Nom » » ou « Supprimer » pour « Aucun emoji ».

Une icône qui était l'emoji supprimé suit son remplaçant, et « Aucun emoji » la ramène à la mascotte, par la seule lecture du remplaçant, comme les dépenses.

Un emoji du groupe choisi puis supprimé par un autre téléphone n'est plus un choix ; un `replacement_unavailable` du serveur, le groupe relu, est dit et le choix est à refaire.

Une suppression déjà faite par un autre téléphone est un rejeu qui garde le premier remplaçant : quand il diffère de celui demandé, l'écran le dit (« Cet emoji a été supprimé » et ce remplaçant) au lieu de revenir à la liste.

Une suppression dont la réponse s'est perdue (`network`, `unexpected`) a pu aboutir : le groupe relu qui la montre faite avec le remplaçant demandé ramène à la liste, comme une réponse reçue.

La fenêtre reste ouverte pendant l'envoi, Échap et le fond sans effet, pour qu'un refus s'y dise ; un emoji qui n'est plus utilisé, par un changement d'un autre téléphone, part sans remplaçant et le bouton dit « Supprimer ».

Les tests de bout en bout (`tools/e2e/tests/emoji-ouvert.spec.ts`, deux navigateurs) renomment un emoji, lui ajoutent un mot-clé et remplacent son image, vue d'un second navigateur par sa recherche ; suppriment un emoji d'une dépense pour 🍻, vu sur la ligne de la dépense dans le second navigateur ; puis suppriment A pour B par la recherche du sélecteur, et B sans remplaçant, la dépense de A montrant l'emoji par défaut.
