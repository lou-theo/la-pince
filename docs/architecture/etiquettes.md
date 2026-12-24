# Étiquettes des dépenses

## Contrat et serveur

Repères : `packages/core/src/tags.ts`, `apps/server/src/tags.ts`, décision [Étiquettes des dépenses](../decisions/etiquettes.md).

Un type d'étiquette (`tagTypeSchema`) porte un identifiant tiré par le téléphone, un nom de 50 caractères au plus et une teinte (`hue`), entier de 0 à 359 dont l'app tire ses couleurs.

Une étiquette (`tagSchema`) porte un identifiant tiré par le téléphone, son type (`type`), qui ne change jamais, un nom de 50 caractères au plus, ses mots-clés (`keywords`, 20 au plus de 30 caractères, toujours présents, liste vide comprise) et son archivage (`archived`, booléen toujours présent).

Les plafonds de longueur et de mots-clés sont ceux des emoji du groupe (`MAX_TAG_NAME_LENGTH`, `MAX_TAG_KEYWORDS`, `MAX_TAG_KEYWORD_LENGTH`), pour que l'app édite les deux par les mêmes champs.

La réponse du groupe donne toujours `tagTypes`, les types vivants dans leur ordre de création, et `tags`, les étiquettes vivantes, archivées comprises, dans l'ordre de leurs identifiants, l'app les ordonnant elle-même ; un élément supprimé n'y figure pas. Les deux listes sont données même vides, mais restent facultatives à la lecture, pour qu'une copie du groupe gardée sur le téléphone avant elles se lise encore.

Chaque élément est lu à part, par l'app comme par le serveur (`readTagTypesSchema`, `readTagsSchema`) : un élément qu'une version ne sait pas lire est retiré de la liste (journalisé par le serveur) au lieu de faire refuser le groupe ; un élément présent deux fois fait refuser le groupe, comme un emoji du groupe.

Routes sous le jeton du lien, réponses en écriture = le groupe entier, 201 à une création et 200 sinon ; elles marchent sur une instance sans photos, tout tenant dans D1 :

- Création d'un type (`POST …/tag-types`, `newTagTypeSchema` : identifiant, nom, teinte), à la suite des autres.
- Nom ou teinte d'un type (`PATCH …/tag-types/:id`, `tagTypeUpdateSchema`, au moins un des deux).
- Suppression d'un type (`DELETE …/tag-types/:id`), qui emporte toutes ses étiquettes, archivées comprises.
- Création d'une étiquette (`POST …/tags`, `newTagSchema` : identifiant, type, nom, mots-clés facultatifs, aucun si absents).
- Nom, mots-clés ou archivage d'une étiquette (`PATCH …/tags/:id`, `tagUpdateSchema`, au moins un ; les mots-clés remplacent la liste entière ; un `type` est refusé en `invalid_request`).
- Suppression d'une étiquette (`DELETE …/tags/:id`).

Un identifiant déjà présent, vivant ou supprimé, est un rejeu, répondu 200 sans rien changer, quel que soit le contenu : le téléphone tire un identifiant neuf à chaque création. Une suppression renvoyée est aussi un rejeu ; une modification d'un élément supprimé reçoit 404.

Un nom de type est unique parmi les types vivants du groupe, un nom d'étiquette parmi les étiquettes vivantes de son type, une archivée gardant son nom pris, sans casse ni accents (`memberNameKey`) ; le même nom reste permis dans deux types.

Le groupe tient au plus 10 types vivants (`MAX_TAG_TYPES`, « Catégorie » compris) et 500 étiquettes vivantes, archivées comprises (`MAX_TAGS`) ; les éléments supprimés ne comptent pas et ne sont pas plafonnés.

Le nom unique, le plafond et, pour une étiquette, l'existence de son type vivant sont contrôlés par l'insertion même, pour que deux créations simultanées du même nom ne passent jamais toutes les deux, et qu'aucune étiquette ne naisse dans un type supprimé au même moment.

La suppression marque la ligne (`deleted`), sans écrire de version des opérations qui la citent ni notifier personne ; celle d'un type marque le type puis ses étiquettes dans un seul lot D1. Aucun changement des types ou des étiquettes ne notifie.

Erreurs propres aux étiquettes (`apiErrorSchema`) : `tag_type_not_found` et `tag_not_found` (404), `tag_type_name_taken`, `tag_name_taken`, `tag_type_unavailable` (type d'une nouvelle étiquette inconnu ou supprimé), `too_many_tag_types` et `too_many_tags` (409).

### Type « Catégorie »

Tout groupe reçoit le type « Catégorie » (`DEFAULT_TAG_TYPE`, identifiant fixe `category`, teinte 215, un bleu), créé par le serveur à la lecture du groupe quand le groupe n'a aucune ligne sous cet identifiant, puis relu.

Cette lecture couvre les groupes d'avant les étiquettes (une écriture à leur première lecture), la création depuis l'app et l'import, qui répondent tous deux par la lecture du groupe, sans toucher l'outil d'import ; les créations d'un type ou d'une étiquette la font aussi avant d'écrire, un téléphone pouvant les envoyer avant de lire.

L'identifiant fixe rend la création rejouable : deux lectures simultanées n'écrivent qu'une ligne. Un « Catégorie » renommé ou supprimé garde sa ligne et n'est jamais recréé, ni par une lecture ni par un nouvel import.

Une migration de données a été écartée : elle s'écrirait à la main, contre la règle des migrations générées, et manquerait les groupes créés par l'ancien Worker pendant le déploiement.

### Étiquettes d'une dépense

Les étiquettes d'une version de dépense (`tags`, `revisionTagsSchema`) sont un objet de l'identifiant du type vers l'identifiant de l'étiquette, à la racine de la version, à côté des captures : un type n'y porte qu'une étiquette par construction.

Au moins une entrée, le champ étant absent sans étiquette, et au plus 50 (`MAX_REVISION_TAGS`), bien au-dessus des 10 types vivants possibles, une version pouvant citer des types supprimés depuis ; refusé sur un remboursement, sur un revenu et sur une suppression (`invalid_operation`).

Le serveur ne vérifie jamais que les étiquettes ou les types existent : une dépense saisie hors ligne avant une suppression ne doit pas être perdue.

La version s'écrit en JSON aux clés triées : les mêmes étiquettes renvoyées dans un autre ordre de clés sont un rejeu (`duplicate`).

Ni un type ni une étiquette ne s'appellent `__proto__` (`tagTypeIdSchema`, `tagIdSchema`, refusés à leur création) : zod retire cette clé de l'objet des étiquettes d'une version, et un objet compté par étiquette en ferait son prototype.

À la lecture des changements (`changeSchema`), des étiquettes mal formées sont retirées sans refuser la version, comme celles d'un remboursement ou d'un revenu, comme les captures.

`knownTags(tags, group)` donne les étiquettes d'une version que le groupe a encore : une étiquette vivante, archivée ou non, rangée sous son propre type, lui-même vivant ; tout le reste (étiquette ou type inconnu ou supprimé, étiquette rangée sous un autre type) est retiré, l'app ne le montrant nulle part. Elle lit les seuls champs propres de l'objet, quel que soit leur nom.

Une app d'avant les étiquettes qui modifie une dépense étiquetée retire ses étiquettes, son schéma de lecture ne connaissant pas le champ ; un nouvel import Tricount réécrit les versions et retire de même les étiquettes posées dans l'app.

Tables D1 (`apps/server/src/schema.ts`) :

- `tag_types` : types du groupe, vivants et supprimés, avec leur nom, la clé qui le compare, leur teinte et leur position (0 pour « Catégorie », à partir de 1 pour les autres) ; index unique partiel sur le groupe et la clé du nom des types vivants.
- `tags` : étiquettes du groupe, vivantes et supprimées, avec leur type, leur nom, la clé qui le compare, leurs mots-clés en JSON et leur archivage ; index unique partiel sur le groupe, le type et la clé du nom des étiquettes vivantes.

Tests : `apps/server/src/tags.test.ts` (instructions et leurs gardes contre la D1 locale, 100 %), `api-tags.test.ts` (routes, « Catégorie » à la création, à l'import et à la première lecture d'un groupe ancien), `api.test.ts` (étiquettes d'une version), `packages/core/src/tags.test.ts` (schémas, lecture tolérante, `knownTags`).

## Moteur de proposition

Repères : `tagSuggester`, `packages/core/src/tagSuggestion.ts`, décision [Étiquettes des dépenses](../decisions/etiquettes.md), points 8 à 10.

`tagSuggester({ history, tagTypes, tags })` lit une fois les mots de chaque dépense passée et ceux de chaque étiquette, et rend une fonction appelée à chaque changement du titre, de l'emoji ou de la date de la saisie (`{ title, date, emoji, fromReceipt }`), qui donne au plus une étiquette par type vivant, dans l'ordre des types : `{ type, tag, preselected }`.

`history` va de la plus ancienne à la plus récente ; chaque dépense passée y porte son titre, sa date, son emoji, ses étiquettes brutes et `fromReceipt`, vrai quand sa version porte des captures. L'appelant en retire les remboursements, les opérations supprimées et la dépense en cours de modification, et passe l'emoji résolu (`resolveEmoji`) ; le moteur retire lui-même, par `knownTags`, les étiquettes et les types que le groupe n'a plus.

Les dépenses du titre sont les dépenses passées dont le titre contient tous les mots tapés, comparés comme pour l'emoji ([Suggestion d'emoji](emoji.md#suggestion-demoji)), le dernier mot valant pour un début de mot pendant la frappe. Un titre sans mot ne donne rien.

Présélection : parmi les dépenses du titre qui portent une étiquette du type, archivée comprise, une étiquette non archivée qui en porte au moins 2 (`PRESELECTION_MIN_EXPENSES`) et au moins 75 % (`PRESELECTION_SHARE`) est présélectionnée. Une archivée compte ainsi contre les autres sans jamais être proposée.

Sinon, chaque étiquette non archivée du type reçoit un score, et la meilleure est proposée sans être présélectionnée : chaque dépense du titre qui la porte vote 1, plus 0,5 si elle a le même emoji que la saisie, 0,5 si leurs dates sont à 3 jours ou moins (`NEARBY_DAYS`), 0,25 si elles tombent le même jour de la semaine, 0,25 si les deux viennent d'un ticket ; un mot-clé ou le nom de l'étiquette retrouvé dans le titre ajoute 1. Poids au jugé, constantes du code.

Un nom ou un mot-clé de plusieurs mots (« Week-end ») est retrouvé dès qu'un seul de ses mots est dans le titre, comme le nom d'un emoji du groupe : il ne fait que proposer.

L'emoji, la date, le jour et le ticket ne pondèrent qu'une dépense déjà retenue par le titre : seuls, ils ne proposent jamais rien. Un mot-clé ou le nom propose sans présélectionner, même sans dépense passée.

À score égal, l'étiquette posée le plus récemment dans tout l'historique passe d'abord, puis l'ordre des noms.

Tests : `packages/core/src/tagSuggestion.test.ts` (seuils, archivée au dénominateur, mots-clés et nom, chaque appoint, appoints seuls sans effet, ordre des types, propriété d'une proposition par type et d'une présélection fondée sur deux dépenses du titre au moins), `titleMatch.test.ts` (comparaison des titres), 100 %.

## App : client, lecture et faux serveur

Repères : `apps/app/src/sync/client.ts`, `apps/app/src/model/group.ts`, `apps/app/src/screens/view.ts`, `apps/app/src/testing/fake-server.ts`.

Le client a une méthode par route (`createTagType`, `updateTagType`, `deleteTagType`, `createTag`, `updateTag`, `deleteTag`), chacune répondue par le groupe entier ; une suppression part sans corps.

Leurs erreurs (`TagError`) sont les sept des étiquettes, `invalid_request`, `group_not_found`, `network` et `unexpected`, tout autre code étant hors contrat ; `tagErrorMessage` (`apps/app/src/i18n/errors.ts`) dit chacune, les plafonds tirés de `MAX_TAG_TYPES` et `MAX_TAGS`.

Les écrans passent par `view.edit` (`GroupEdit`), qui porte les six écritures : en ligne seulement, comme l'édition du groupe, la réponse publiée par `applyGroup`, un refus ou une réponse perdue relisant le groupe ; ni la file d'envoi ni le magasin du groupe ne les connaissent.

Ces six écritures partent une à la fois (`GroupScreen.tsx`), chaque réponse publiée avant l'envoi de la suivante : deux changements d'une même étiquette (archivée pendant qu'un mot-clé s'enregistre) répondraient sinon dans n'importe quel ordre, le groupe le plus ancien défaisant à l'écran le plus récent, et la liste de mots-clés envoyée ensuite perdrait celui enregistré entre-temps.

Une création d'étiquette refusée pour un nom pris (`tag_name_taken`) ou un type supprimé (`tag_type_unavailable`) ne répond qu'une fois le groupe relu, pour que l'écran juge le refus sur le groupe tel qu'il est : la feuille de la saisie y retrouve l'étiquette qui porte le nom.

La vue du groupe (`GroupView`) donne `tagTypes` et `tags` dans l'ordre du serveur, chaque écran ordonnant les étiquettes lui-même ; une copie gardée avant les étiquettes les donne vides jusqu'à la lecture suivante.

Chaque opération de la vue porte `tags` (`OperationView`) : les étiquettes de sa version courante que le groupe a encore (`knownTags`), archivées comprises, un objet vide sans étiquette ; c'est ce que les écrans montrent et comptent, et une version écrite depuis cet objet omet le champ quand il est vide, le schéma refusant un objet vide.

Ces étiquettes sont lues contre les types et étiquettes du groupe passés à `groupTotals`, et de même pour une version (`operationVersion`) et les opérations supprimées (`deletedOperation`, `deletedOperations`) ; sans eux, une opération n'en montre aucune.

Le faux serveur des tests sert les six routes comme le serveur : mêmes erreurs et mêmes statuts, rejeu d'un identifiant vivant ou supprimé, suppression d'un type qui emporte ses étiquettes, étiquettes dans l'ordre de leurs identifiants.

Il donne « Catégorie » à la création d'un groupe (`fakeInstance`) et à la première écriture d'étiquettes dans un groupe servi sans les listes ; un groupe servi avec elles est pris tel quel, sans « Catégorie » ajouté à la lecture.

Constructeurs des tests (`apps/app/src/testing/group.ts`) : `tagType` et `tag` font un type ou une étiquette comme le serveur les donne, `testTaggedGroup` le groupe des tests avec « Catégorie », le type « Lieu » et quatre étiquettes dont une archivée ; `change({ tags })` (`fake-server.ts`) fait une version étiquetée.

Tests : `apps/app/src/sync/client.test.ts` (routes, corps envoyés, rejeux, erreurs et plafonds contre le faux serveur), `i18n/errors.test.ts`, `model/group.test.ts` et `model/history.test.ts` (étiquettes lues contre le groupe, restauration).

## App : étiquettes du groupe

Repères : `apps/app/src/model/tagColors.ts`, `apps/app/src/model/tags.ts`, `apps/app/src/screens/TagChip.tsx`, `apps/app/src/screens/GroupTags.tsx`, `apps/app/src/screens/GroupTagDetail.tsx`, `apps/app/src/model/tagTypes.ts`, `apps/app/src/screens/GroupTagType.tsx`, `apps/app/src/screens/DeleteQuestion.tsx`, `apps/app/src/screens/useCreateTag.ts`, `GroupTagsLine` dans `apps/app/src/screens/Me.tsx`, décision [Étiquettes des dépenses](../decisions/etiquettes.md), points 5, 11, 17 et 18.

### Couleurs d'un type

`tagPalettes(hue)` tire de la teinte d'un type, pour chaque thème, une teinte de fond (`tint`) et une couleur forte (`strong`), calculées une fois par teinte.

Thème clair : teinte HSL(h, 75 %, 92 %) ; couleur forte HSL(h, 62 %, L), L la plus claire, par pas de 0,1 %, qui garde 5:1 (`MIN_CONTRAST`) en texte sur la teinte, sur `--color-background` et `--color-surface` du thème, et sous le blanc d'une étiquette choisie.

Thème sombre, symétrique : teinte HSL(h, 45 %, 20 %) ; couleur forte HSL(h, 62 %, L), L la plus foncée qui garde 5:1 sur la teinte, sur les deux fonds sombres, et sous le texte foncé de l'app (`#1c1917`) d'une étiquette choisie.

La luminosité de la teinte sombre est réglée à l'œil sur les deux thèmes, la seule valeur du calcul qui ne vient pas du contraste.

Le contraste est celui de WCAG, calculé sur l'hexadécimal arrondi que l'écran affiche ; « Catégorie » (teinte 215) donne `#dbe8fa` et `#2960ae` en clair, `#1c2f4a` et `#75a1df` en sombre.

Les fonds de chaque thème et le texte d'une étiquette choisie sont recopiés dans `THEME_COLORS`, qu'un test relit contre `apps/app/src/styles/global.css` et `TagChip.module.css` : changer l'un sans l'autre fait échouer les tests.

Les écrans posent les couleurs des deux thèmes en propriétés CSS sur l'élément (`tagStyle` : `--tag-light-tint`, `--tag-light-strong`, `--tag-dark-tint`, `--tag-dark-strong`), et la classe `tagColors` de `TagChip.module.css` en tire `--tag-tint`, `--tag-strong` et `--tag-on-strong` selon `:root[data-theme='dark']`, sans nouveau rendu au changement de thème.

Les nuances d'un type dans les barres des Stats (`tagShades`) sont décrites dans [statistiques.md](statistiques.md), section Par étiquette.

### Étiquette et nom d'un type

`TagChip` est une étiquette en bouton de 34 px (`size="small"` pour une étiquette seulement lue), à quatre états : `preselected` (fond teinté, bord à 25 % de la couleur forte, étincelle et croix), `suggested` (bord en pointillés, « + »), `chosen` (fond de la couleur forte, coche), `plain` (fond de la surface, bord à 35 % de la couleur forte), pour une liste ou une recherche.

Il porte `aria-pressed` (vrai pour `preselected` et `chosen`) et un libellé qui dit le geste après le nom (« Transport, choisie par l'app, toucher pour retirer ») ; `archived` ajoute une boîte et « archivée », dits aussi au lecteur d'écran.

`TagTypeName` dit le nom d'un type après une pastille, tous deux dans sa couleur forte, en tête de chaque section d'un type.

### Modèle

`liveTagsOf` et `archivedTagsOf` donnent les étiquettes d'un type, non archivées ou archivées, dans l'ordre de leurs noms (sans casse ni accents) ; `searchTags` retrouve une étiquette par le début des mots de son nom ou de ses mots-clés, archivées comprises, comme la recherche des emoji du groupe.

`tagUses(view.alive)` compte, pour chaque étiquette, les dépenses, à compléter comprises, qui la portent (`OperationView.tags`, donc sans étiquette ni type inconnus ou supprimés), en attente comprises, remboursements et revenus exclus, et la place de sa dernière utilisation ; calculé une fois par tableau d'opérations, comme les usages des emoji du groupe.

`byRecentUse` ordonne les dernières utilisées en tête, puis les jamais utilisées par nom.

`nameTakenBy` trouve l'étiquette du même type, archivée comprise, qui porte déjà un nom comparé comme le serveur (`memberNameKey`).

`cleanTagName` coupe un nom tapé à `MAX_TAG_NAME_LENGTH` caractères, que le champ ne laisse pas dépasser.

`lowerFirst` écrit le nom d'un type dans une phrase (« Sans catégorie ») : sa première lettre en minuscule, sauf quand son premier mot est un sigle, toutes ses lettres en capitales (« Sans SNCF », « Sans A7 »).

Le filtre par étiquette de la liste et des Stats, sa ligne et sa feuille de choix sont décrits dans [filtres.md](filtres.md), section Étiquettes.

### Création d'une étiquette

`useCreateTag(view, type)` crée une étiquette par son seul nom, en ligne seulement : chaque nom essayé garde l'identifiant de son premier envoi, renvoyé à chaque essai du même nom, pour qu'un essai dont la réponse s'est perdue retrouve l'étiquette créée.

Un autre nom reçoit un nouvel identifiant : le serveur répond à un identifiant connu comme à un rejeu, sans changer le nom, et l'app croirait créé un nom qu'il n'a pas. Tous sont tirés à nouveau après une création.

Un nom déjà pris dans le type, archivée comprise, se dit sous le champ avant tout envoi (« Déjà prise par « Cinéma », archivée ») et bloque l'envoi, l'étiquette du champ elle-même exceptée.

Un refus du serveur se dit par `tagErrorMessage`, le texte tapé restant ; un nom tapé retient la mise à jour de l'app.

### Onglet Le groupe et liste

La ligne « Étiquettes du groupe · N » de l'onglet Le groupe compte les étiquettes non archivées et nomme les types dans leur ordre (« Catégorie, Événement »), ou « Aucun type » ; elle existe sur toute instance, photos ou non, et mène à `/moi/groupe/etiquettes`, écran plein à sa propre barre (`chromeOf`).

L'écran porte une recherche, puis une section par type dans l'ordre des types, bordée à gauche de sa couleur forte : en tête `TagTypeName` et « · N » (étiquettes non archivées), qui plie ou déplie la section (`aria-expanded`).

Un seul type est déplié à la fois, gardé dans l'adresse (`?type=<id>`) pour le retour depuis une étiquette : sans paramètre ou un type que le groupe n'a plus, le premier type ; un paramètre vide, aucun.

Déplié, un type montre ses étiquettes non archivées par nom, chacune avec « N dépenses », rien quand elle n'a pas servi, puis « Ajouter une étiquette », puis « Archivées · N » quand il en a, qui montre ou cache ses archivées en dessous (« archivée · N dépenses ») ; un type vide montre « · 0 » et l'ajout seul.

Une recherche remplace les sections dépliables par les étiquettes trouvées, sous leur type, archivées marquées, ou « Aucune étiquette pour « … » ».

« Ajouter une étiquette » ouvre un champ à sa place, le nom seul, par `useCreateTag` ; Échap ou « Annuler » le ferment, une création aussi, le focus revenant au bouton ; grisé hors ligne sous le message `EditOffline`, qui nomme les étiquettes.

Chaque ligne d'étiquette, archivées et résultats d'une recherche compris, ouvre sa fiche.

L'en-tête d'un type porte « … » (« Réglages du type Catégorie »), un lien posé sur le bouton qui plie la section, entre le nom et la flèche, hors du titre, un bouton n'en contenant pas d'autre ; il mène aux réglages du type.

« Ajouter un type », sous les types et hors d'une recherche, ouvre les réglages d'un type neuf ; grisé hors ligne, et quand le groupe a ses 10 types (`MAX_TAG_TYPES`), le message du refus du serveur dit dessous. Un groupe sans type montre « Aucun type » et ce seul bouton.

### Fiche d'une étiquette

`/moi/groupe/etiquettes/:id` (`GroupTagDetail`), écran plein à sa propre barre comme la liste (`chromeOf`), dont le retour mène à la liste dépliée sur le type de l'étiquette (`?type=`), les archivées repliées.

Dans le bandeau, le nom renommé par le crayon (`BandRename`, qui pose `RenameField` dans la barre de l'écran, le champ ouvert sur une seconde ligne), un nom pris dans le type, archivée comprise, se disant sous le champ avant tout envoi par le message de l'ajout (`nameTakenBy`) ; un refus du serveur se dit au même endroit par `tagErrorMessage`, le texte tapé restant.

Dessous, le nom du type dans sa couleur forte, puis « · N dépenses » ou « · pas encore utilisée », précédé de « archivée » pour une archivée ; le compte est celui de la liste (`tagUses`).

Les mots-clés s'enregistrent un changement à la fois, comme ceux d'un emoji du groupe ([Emoji ouvert](emoji.md#emoji-ouvert)), par le même composant (`SavedKeywords`), avec l'aide « Un titre qui les contient la propose. ».

« Archiver l'étiquette » (« plus proposée ; ses dépenses la gardent ») devient « Désarchiver l'étiquette » (« de nouveau proposée à la saisie ») sur une archivée ; l'envoi part aussitôt, sans confirmation, et un refus se dit au-dessus des commandes.

« Supprimer l'étiquette » dit sous son titre combien de dépenses la perdront, puis ouvre une question : une simple confirmation pour une étiquette qu'aucune dépense ne porte ; sinon « Elle sera retirée de ces N dépenses. Les montants ne changent pas. » et ces dépenses par leur titre et leur jour, les plus récentes d'abord, comptées comme la liste.

La question reste ouverte pendant l'envoi, le fond et Échap ne la fermant pas, et y dit un refus ; un navigateur qui la ferme quand même (un second Échap sous Chromium) n'y laisse pas de refus pour sa prochaine ouverture.

Une fois l'étiquette partie du groupe, l'écran revient à la liste dépliée sur son type, y compris quand la réponse s'est perdue et que le groupe relu la montre supprimée tant que la question reste ouverte.

La question fermée sans envoi en cours, ou un envoi échoué une fois elle fermée, abandonne la suppression : une étiquette qui disparaît ensuite, supprimée d'ailleurs ou par une suppression d'ici dont la réponse s'est perdue, se dit « supprimée » au lieu de ramener à la liste.

Une étiquette absente du groupe, supprimée par un autre téléphone pendant qu'elle est ouverte, emportée avec son type, ou inconnue, montre « Cette étiquette a été supprimée. » et un lien vers la liste.

Hors ligne, le message `EditOffline` s'affiche au-dessus, et le crayon, les mots-clés et les deux commandes sont grisés.

### Réglages d'un type

`/moi/groupe/etiquettes/types/:id` (`GroupTagType`), écran plein à sa propre barre comme la liste (`chromeOf`), dont le retour mène à la liste dépliée sur le type (`typeAddress`).

Dans le bandeau, le nom du type se renomme par le crayon (`BandRename`), un nom d'un autre type vivant se disant sous le champ avant tout envoi (`typeNameTakenBy`, sans casse ni accents), un refus du serveur au même endroit.

La teinte se choisit sur un curseur natif (`input type="range"`, 0 à 359, nommé « Couleur »), dont le fond est le dégradé des couleurs fortes du thème tous les 15° (`hueGradient`), chaque couleur placée là où passe le milieu du curseur à sa teinte, et dont le curseur prend la couleur forte de la teinte montrée.

La teinte part au serveur quand le curseur est lâché, par l'événement `change` natif (à chaque pas d'une flèche du clavier), jamais à chaque mouvement ; un refus remet la teinte enregistrée et se dit sous le curseur.

Une réponse ne règle le curseur, teinte montrée et refus, que si le curseur n'a pas bougé depuis l'envoi : un geste repris pendant l'attente garde sa teinte, et la réponse du dernier envoi tranche.

Les autres types sont posés au-dessus de la barre, à leur teinte, par une petite étiquette à leur nom dans leurs couleurs, un trait la reliant à la barre : une étiquette va de son bord gauche à la teinte 0 à son bord droit à 359, sans jamais sortir de la barre, et monte d'un rang quand elle en chevaucherait une autre (`markRows`, largeurs estimées sur la barre d'un téléphone de 360 px et d'après la longueur du nom, 120 px au plus).

« Aperçu » montre une étiquette du type, la première de ses étiquettes non archivées ou son nom, dans ses trois états (`TagChip` : choisie d'office, proposée, choisie par moi), en lecture seule (`inert`).

« Supprimer le type » dit sous son titre ses étiquettes, archivées comprises, et les dépenses qui en portent une (`expensesOfType`, comptées comme `tagUses`) : « 4 étiquettes, 47 dépenses », « aucune étiquette, aucune dépense ».

Sa question nomme ce qui part : « Ses N étiquettes seront retirées des M dépenses. Les montants ne changent pas. », les variantes d'une étiquette, d'aucune dépense ou d'un type vide, puis les étiquettes par nom (`TagLabel`) ; pour le dernier type, elle ajoute « La section Étiquettes disparaît de la saisie. ».

La question est celle d'une étiquette (`DeleteQuestion`, feuille du bas sur `ConfirmSheet`) : ouverte pendant l'envoi, refus dit dedans ; une fois le type parti, l'écran revient à la liste, réponse perdue comprise ; un type supprimé ailleurs, ou inconnu, montre « Ce type a été supprimé. » et un lien vers la liste.

Hors ligne, le message `EditOffline` s'affiche au-dessus, et le crayon, le curseur et la suppression sont grisés.

### Nouveau type

`/moi/groupe/etiquettes/types/nouveau` (`NewTagType`), adresse qu'aucun type ne prend en pratique, l'app tirant leurs identifiants en UUID (celui de « Catégorie » est `category`) : « Nom du type », requis, le curseur et l'aperçu des réglages, puis « Créer le type ».

La teinte de départ (`startHue`) part de celle de « Catégorie » (215) et avance d'un angle d'or (137,508°) par type du groupe, puis d'un pas de plus tant qu'elle tombe à moins de 30° d'un type, dont la teinte a pu être déplacée à la main ; au-delà de 12 pas (`MAX_TAG_TYPES` et deux de plus), le pas le plus éloigné de tous. Le curseur reste libre.

La création suit `useCreateTag` (même hook générique) : identifiant tiré à l'ouverture et gardé par nom essayé, nom pris dit avant l'envoi, refus du serveur sous le champ, texte gardé ; en ligne seulement, « Créer le type » grisé hors ligne. Le type créé, l'écran est remplacé par la liste dépliée sur lui.

Pendant l'envoi, le nom et le curseur sont grisés : le type naît avec ce que montrait l'écran au toucher.

Un nouvel essai sous un identifiant déjà envoyé envoie ensuite la teinte montrée (`updateTagType`) : un essai dont la réponse s'est perdue a pu créer le type avec une autre teinte, et le serveur répond au rejeu sans rien changer.

Tests : `model/tagColors.test.ts` (toutes les teintes dans les deux thèmes, contrastes, un pas plus près de la teinte qui en casse un, fonds relus dans `global.css`, texte d'une étiquette choisie relu dans `TagChip.module.css`), `model/tags.test.ts`, `screens/TagChip.test.tsx`, `screens/GroupTags.test.tsx` (ligne de l'onglet, sections, adresse, recherche, ajout, nom pris, refus, réponse perdue, hors ligne), `screens/GroupTagDetail.test.tsx` (ouverture depuis la liste et retour sur le type, nom pris avant l'envoi et refusé, mots-clés, archivage et retour, mot-clé enregistré pendant un archivage, suppression simple ou qui nomme les dépenses, refus dans la question, réponse perdue, suppression perdue en route puis abandonnée, supprimée ailleurs, hors ligne).

Tests des types : `model/tagTypes.test.ts` (teinte de départ, nom pris, dépenses d'un type, dégradé, rangs des étiquettes du curseur), `screens/GroupTagType.test.tsx` (ouverture par « … » et retour, nom pris et renommage, teinte envoyée au lâcher et remise sur un refus, geste repris pendant un envoi, suppression et ses textes, dernier type, refus dans la question, réponse perdue, supprimé ailleurs, hors ligne, création, teinte d'un rejeu, champs grisés pendant l'envoi, refus, plafond).

Les tests de bout en bout sèment des types, des étiquettes, archivée comprise, et des dépenses étiquetées inventés par l'API (`seedTags`, `tools/e2e/src/tags.ts`, groupe `group-tags`), et vérifient comptes, pliage, ajout en place, sa lecture par un second navigateur, qui renomme l'étiquette, lui donne un mot-clé, l'archive puis la supprime, et la suppression lue par le premier (`tools/e2e/tests/etiquettes-du-groupe.spec.ts`).

Le même fichier crée un type avec sa teinte, change la teinte au clavier, la fait lire par un second navigateur qui supprime le type, et fait lire la suppression par le premier.

L'outil de captures sème de même des étiquettes inventées et des dépenses qui les portent dans le groupe de démo, retirées après chaque capture (`withTags`, `tools/captures/src/screens.ts`), sans toucher au corpus.

## App : saisie

Repères : `apps/app/src/model/tagForm.ts`, `apps/app/src/screens/TagRow.tsx` (`useTagForm`, `ExpenseTags`), `apps/app/src/screens/TagSheet.tsx`, décision [Étiquettes des dépenses](../decisions/etiquettes.md), points 11, 12, 22 et 23.

### Gestes et présélection

Le formulaire ne garde que mes gestes (`FormState.tags`, `TagChoices`) : par type, une étiquette choisie, ou `null` pour un type dont j'ai retiré l'étiquette ; un type sans entrée suit le moteur, dont la présélection n'est jamais gardée dans l'état, comme l'emoji suggéré.

Le moteur (`tagSuggestions`) est construit une fois par dépense ouverte et par liste d'opérations, de types, d'étiquettes et d'emoji du groupe, sur les dépenses du groupe sans les remboursements, les revenus ni la dépense modifiée, de la plus ancienne à la plus récente, emoji résolu, `fromReceipt` vrai pour une version qui porte des captures. Un groupe sans type ne lit rien.

Il garde son dernier résultat par titre, date, emoji et ticket, la saisie le lisant plusieurs fois par rendu.

La saisie lui passe son titre, sa date, l'emoji que la rangée enregistrerait, résolu, et `fromReceipt` vrai pendant un import de ticket ou sur une dépense qui garde des captures.

Chaque type montre au plus une étiquette (`tagSlots`), dans l'ordre des types : la choisie ; pour un type à `null` ou dont la choisie a été supprimée, la proposition du moteur en pointillés ; sinon la proposition, présélectionnée quand le moteur le dit sur une nouvelle dépense, en pointillés en modification.

Un toucher (`touchSlot`) retire une étiquette présélectionnée ou choisie (le type passe à `null`) et choisit une proposée ; dans la feuille (`touchTag`), toute autre étiquette du type prend la place de celle qu'il montre.

Une étiquette choisie puis supprimée ailleurs disparaît ; son type ne reçoit plus de présélection, la proposition du moteur restant en pointillés : rien ne prend sa place sans un toucher.

Une étiquette choisie puis archivée ailleurs reste choisie.

Une étiquette présélectionnée puis archivée ou supprimée ailleurs disparaît, le moteur ne proposant que des étiquettes vivantes non archivées.

### Enregistrement

Ce qui s'enregistre (`savedTags`, passé à `useOperationForm` comme l'emoji) se calcule sur l'état final : les étiquettes choisies que le groupe connaît, puis, sur une nouvelle dépense, les présélections du moteur pour les types sans entrée ; une présélection posée par une première lettre et perdue ensuite ne s'enregistre pas.

`readForm` écrit les entrées non nulles (`revisionTagsOf`) et omet le champ quand il n'en reste aucune ou sur une autre nature qu'une dépense, deux cas que le schéma refuse.

En modification, le formulaire part des étiquettes de la version courante telles qu'écrites (`OperationView.rawTags`), types et étiquettes inconnus compris, invisibles, et les réenregistre : une étiquette créée par un autre téléphone entre la lecture du groupe et celle des changements serait sinon effacée. Un choix fait dans le formulaire et supprimé depuis, lui, est retiré.

`hasChanged` compte un geste sur une étiquette, jamais une présélection.

### Rangée et feuille

La rangée (`ExpenseTags`) suit « Payé par » et « Quand », absente d'un groupe sans type ; les étiquettes passent à la ligne au besoin, le « + » restant au bout de la première ligne.

Sans étiquette montrée, un texte d'attente nomme les types, le premier tel quel et les suivants en minuscule initiale, un sigle gardé (`tagPlaceholder`, `lowerFirst`), et ouvre la feuille comme le « + ».

La feuille (`TagSheet`) applique chaque toucher tout de suite ; « OK », Échap et le fond la ferment.

Une section par type, « une au choix » : en tête l'étiquette que le type montre, archivée comprise, puis la proposition quand une autre est choisie, puis les non archivées, dernières utilisées en tête et jamais utilisées par nom (`sheetOrder`) ; un type vide dit « aucune étiquette ».

L'ordre est figé à l'ouverture (`keptOrder`), pour qu'un toucher ne déplace rien sous le doigt : une archivée retirée reste à sa place, à choisir de nouveau.

### Recherche et création

Le champ « Chercher ou créer » de la feuille remplace, dès qu'il porte un mot, les sections par les étiquettes trouvées (`sheetSearch`, par `searchTags`), archivées comprises et marquées, sous leur type : les non archivées d'abord, dernières utilisées en tête, puis les archivées par nom ; un type sans résultat n'apparaît pas.

Dessous, « Créer « Lac » dans <type> » pour chaque type où aucune étiquette, archivée comprise, ne porte ce nom (`nameTakenBy`) ; le nom est celui cherché, coupé à `MAX_TAG_NAME_LENGTH` caractères, un premier mot tout en minuscules prenant une majuscule (« lac » donne « Lac », « iPhone » reste tel quel, `newTagName`).

Chaque ligne crée par `useCreateTag`, la recherche servant de champ : un essai dont la réponse s'est perdue renvoie le même identifiant pour le même nom.

Hors ligne, les lignes sont grisées sous « Pas de réseau : créer une étiquette demande une connexion. », une étiquette trouvée se choisissant comme d'habitude.

Dès que le groupe montre l'étiquette essayée, par son identifiant une fois créée, sinon par son nom dans ce type (créée avant par un autre téléphone, `tag_name_taken`, archivée comprise, ou par un essai dont la réponse s'est perdue), elle est choisie, la recherche vidée et le focus rendu au champ.

Une frappe dans la recherche ou un toucher sur une étiquette pendant l'envoi l'emporte : la réponse arrivée ensuite ne choisit rien et ne vide pas la recherche.

Un autre refus se dit sous sa ligne, la recherche gardée ; un type supprimé ailleurs pendant l'essai quitte les lignes et la feuille dit « Ce type d'étiquette vient d'être supprimé » jusqu'à la frappe ou au toucher suivant.

Tests : `model/tagForm.test.ts` (100 %), `model/operationForm.test.ts` (champ écrit, remboursement, copie brute, `hasChanged`), `screens/TagRow.test.tsx` (rangée absente, type vide, présélection enregistrée, retrait qui tient, remplacement dans la feuille et son ordre, modification qui garde un type supprimé et ne présélectionne rien, archivée retirée qui reste dans la feuille, ticket qui pèse sur la proposition).

Tests de la feuille : `screens/TagSheet.test.tsx` (recherche par nom et mot-clé, archivée marquée et choisie, création et nom en majuscule, hors ligne, réponse perdue, nom pris ailleurs retrouvé même archivé sans message entre-temps, toucher ou frappe pendant l'envoi qui l'emporte, étiquette créée par un essai perdu et renommée ailleurs retrouvée par son identifiant, hors ligne sans ligne « Créer » muet, type supprimé ailleurs).

Le parcours de bout en bout (`tools/e2e/tests/etiquettes-saisie.spec.ts`, groupe `tags-entry` semé par `seedTags`) fait proposer puis présélectionner une étiquette par le titre, rouvre la dépense avec l'étiquette choisie, en crée une depuis la feuille, et en choisit une hors ligne, relue ensuite sur le serveur.

## App : détail et historique

Repères : `TagLabel` dans `apps/app/src/screens/TagChip.tsx`, `OperationTags` dans `apps/app/src/screens/OperationDetail.tsx`, `apps/app/src/screens/VersionDiff.tsx`, `typedTags` et `tagShifts` dans `apps/app/src/model/tags.ts`, `asShown` dans `apps/app/src/model/history.ts`, décision [Étiquettes des dépenses](../decisions/etiquettes.md), points 7 et 14.

`TagLabel` est une étiquette seulement lue, en `span` : fond teinté, nom dans la couleur forte du type, sans bord ; 26 px au détail, 22 px (`size="small"`) dans l'historique, `struck` barrant le nom de l'étiquette qu'une version a remplacée. Aucun de ses usages ne se touche.

Au détail (`OperationBody`, donc aussi l'écran d'une version et le détail d'une supprimée), les étiquettes de la dépense (`OperationView.tags`) forment une liste « Étiquettes » sous le jour, dans l'ordre des types du groupe (`typedTags`), chacune sous son nom actuel, une archivée comme les autres ; rien sans étiquette, ni sur un remboursement.

Dans l'historique, le libellé `tags` se dit « les étiquettes », après la date dans le résumé ; déplié, il donne une ligne par type dont l'étiquette change, dans l'ordre des types (`tagShifts`) : « + Rallye » pour une ajoutée, « − Resto » pour une retirée, comme les montants à part, et l'ancienne barrée, une flèche, la nouvelle pour un remplacement, un type ne portant qu'une étiquette. Un lecteur d'écran entend « Étiquette ajoutée : Rallye », « Étiquette retirée : Resto », « Resto devient Bar ».

Les étiquettes se comparent telles que le groupe les a encore (`asShown`, [historique.md](historique.md)) : une version qui ne change que des étiquettes ou des types supprimés depuis dit « aucun changement » et ne se restaure pas, et un renommage montre le nom actuel dans toutes les versions.

Une version qui ne diffère de la courante que par ses étiquettes connues se restaure ; sa feuille ne liste que les étiquettes connues, mais la restauration recopie les étiquettes telles qu'écrites (`restorationOf`), une archivée revenant sur la dépense, une supprimée revenant aussi, invisible et sans effet.

Tests : `model/tags.test.ts` (`typedTags`, `tagShifts`), `model/history.test.ts` (étiquettes connues comparées, supprimées sans libellé ni restauration, annulation), `screens/OperationDetail.test.tsx` (ordre des types, archivée, inconnue absente, remboursement, supprimée, écran d'une version), `screens/OperationHistory.test.tsx` (libellé, dépli, « aucun changement », feuille), `screens/RestoreSheet.test.tsx` (étiquettes recopiées telles qu'écrites, « Annuler »), `screens/TagChip.test.tsx` (`TagLabel`), et dans le cœur `revisionDiff.test.ts` (ajout, retrait, remplacement, ordre des clés, champ absent lu `{}`, `sameContent`), l'égalité d'un champ absent et d'aucune étiquette connue étant éprouvée par `history.test.ts`.

Bout en bout (`tools/e2e/tests/etiquettes-historique.spec.ts`, groupe `tags-history`) : une dépense posée par l'API en deux versions (Resto, puis Resto et Rallye) montre ses deux étiquettes au détail, l'historique dit « Basile · les étiquettes » et « Étiquette ajoutée : Rallye » déplié, la version 1 se restaure (« Étiquette retirée : Rallye ») et le détail ne montre plus que Resto ; « Catégorie » supprimé par l'API, le détail relu n'a plus d'étiquette.

Captures : `depense-etiquettes`, `depense-etiquettes-sombre` (la « Pizzeria » de `withTags`), `historique-etiquettes` (une « Fondue » dont la version 2 ajoute Rallye, dépliée) et `restaurer-etiquettes` (sa feuille de restauration de la version 1).

## Parcours de bout en bout

Repères : `tools/e2e/tests/etiquettes-bout-en-bout.spec.ts`, groupe `tags-end-to-end` (le groupe de démo, sans étiquette, « Catégorie » seul et vide), sur Chromium et WebKit ; une section à part, le parcours traversant la saisie, le détail, l'historique, les filtres, les Stats et les réglages d'un type.

Sur le premier navigateur, une dépense enregistrée sans étiquette reçoit à sa modification une étiquette créée depuis la feuille de la saisie ; une deuxième dépense du même titre la montre seulement proposée, choisie d'un toucher ; une troisième, saisie hors ligne, la montre choisie par l'app et s'enregistre sans geste, envoyée au retour du réseau.

Le second navigateur, ouvert avant la saisie hors ligne, reçoit la troisième dépense par sa synchronisation et montre l'étiquette au détail ; l'historique de la première dit « les étiquettes », « Étiquette ajoutée » déplié.

Les soldes et le bloc « Par étiquette » sans filtre (l'étiquette et « Sans catégorie ») égalent au centime la référence des Stats (`balanceOf` et `tagStats` de `tools/e2e/src/reference.ts`), à qui le parcours passe ses trois dépenses, de montants qui se partagent sans reste.

L'en-tête de la liste filtrée sur l'étiquette (total, nombre, ma part), les chiffres clés des Stats sous ce filtre (total, nombre, ma part, payé) et son bloc « Par étiquette », l'étiquette seule, égalent des sommes des trois dépenses faites dans le spec ; le total des Stats sans filtre, celui des dépenses de la référence et des trois dépenses.

« Catégorie » supprimé depuis ses réglages sur le second navigateur, l'alerte dit que l'étiquette sera retirée des 3 dépenses et que la section disparaît de la saisie.

Après la suppression, le filtre posé sur l'étiquette est retiré, la feuille des filtres n'a plus de ligne « Étiquettes », le bloc « Par étiquette » disparaît et le détail n'a plus d'étiquette ; soldes, solde de l'en-tête, total des Stats et en-tête des trois dépenses retrouvées par leur titre restent ceux d'avant au centime.

Le premier navigateur, relu, n'a plus d'étiquette au détail ni de section Étiquettes à la saisie, avec les mêmes soldes.
