# Groupe et membres

## Contrat et serveur

Repères : `groupResponseSchema`.

Titre, icône (`icon`, absente tant que personne n'en choisit une) et membres dans leur ordre d'ajout ; les opérations arrivent par la lecture des changements.

Le serveur crée un groupe par `PUT /api/groups/:token`, sans secret, ouverte à quiconque atteint l'instance (décision [Plusieurs groupes par téléphone](../decisions/plusieurs-groupes.md), point e) : corps `newGroupSchema` strict (titre, icône facultative limitée à un emoji de Unicode, de 1 à `MAX_GROUP_MEMBERS` membres aux identifiants et aux noms distincts par `memberNameKey`, le premier étant le créateur), jeton de l'adresse contrôlé par `groupTokenSchema`, corps plafonné à 64 Kio ; réponse 201 et le groupe entier.

Le jeton du lien et les identifiants des membres sont ceux que le téléphone tire, l'identifiant du groupe est tiré par le serveur (`crypto.randomUUID()`) : une requête renvoyée après une réponse perdue trouve sous le haché du jeton un groupe qui contient son premier membre, et reçoit 200 avec ce groupe tel qu'il est, sans rien réécrire ; un groupe sous ce haché sans ce membre répond `token_in_use`.

La création (`apps/server/src/groups.ts`) écrit le groupe et ses membres en un seul batch D1, donc en une transaction : le groupe par `INSERT … ON CONFLICT DO NOTHING`, les membres par une seule instruction qui lit leur liste en JSON (`json_each`, D1 prenant au plus 100 paramètres par instruction), gardée par l'existence du groupe sous l'identifiant tiré et le haché du jeton ; deux requêtes identiques simultanées laissent un seul groupe.

La route d'administration (`PUT /api/admin/groups/:id`, `adminGroupSchema`, sous le secret `ADMIN_TOKEN`) reste pour l'import : elle crée ou met à jour le titre, le jeton du lien et les membres, sans jamais toucher à l'icône ; un membre absent du corps est gardé, et un jeton déjà pris par un autre groupe est refusé.

L'app édite le groupe sous le jeton du lien, chaque route répondant le groupe entier : titre ou icône (`PATCH /api/groups/:token`, `groupUpdateSchema`, au moins un champ, `icon: null` retirant l'icône), ajout d'un membre en fin de liste (`POST /api/groups/:token/members`, `newMemberSchema`, 201, plafonné à `MAX_GROUP_MEMBERS`), dont l'identifiant tiré par le téléphone rend la requête rejouable (200, membre inchangé), et champs d'un membre (`PATCH /api/groups/:token/members/:id`, `memberUpdateSchema`).

Les textes saisis perdent leurs espaces de bord et refusent les caractères de contrôle et exigent un caractère visible ; un nom déjà porté par un autre membre du groupe, comparé par `memberNameKey`, est refusé, ce que ni la route d'administration ni la lecture ne font.

Une édition de membre (`apps/server/src/members.ts`) juge sur une lecture des membres et n'écrit que si cette lecture tient encore au moment de l'écriture, sinon elle relit et rejuge (décision [Édition du groupe : serveur et contrat](../decisions/edition-du-groupe-contrat.md)).

Une instance qui garde des photos l'annonce par `photos: true` dans la réponse du groupe, et chaque membre qui en a une y porte la version de sa photo (`photo`), et le groupe ses emoji (`emoji`, absent s'il n'en a aucun) ; la route d'administration refuse ces champs.

Erreurs propres au groupe (`apiErrorSchema`) : `unauthorized` pour la route d'administration, `token_in_use` pour elle et pour la création, `member_not_found` pour toute route d'un membre, celles de sa photo comprises, `too_many_members` et `member_name_taken` pour l'édition du groupe.

Tables D1 (`apps/server/src/schema.ts`) :

- `groups` : identifiant, titre, icône (emoji en JSON, nulle tant que personne n'en choisit une) et SHA-256 du jeton du lien, pour que la base lue ne donne accès à aucun groupe.
- `members` : membres de chaque groupe, avec leur ordre d'ajout et les versions de leur photo et de la précédente.

## App

Routes sous `/g/:token` : `/membres/:id` (fiche d'un membre, `?retour=` l'écran où sa flèche ramène, contrôlé par `backOf` contre une liste blanche, `/soldes` par défaut ; l'ancienne `/soldes/membres/:id` y redirige) et `/moi` (onglet Moi : ma fiche, puis ce qui est propre au téléphone) avec `/moi/groupe` (onglet Le groupe : son nom, ses membres, l'ajout d'un membre), deux liens de l'adresse présentés en contrôle segmenté, sans menu du bas comme la fiche.

### Édition du groupe

Repères : `src/screens/Me.tsx`, `RenameField.tsx`, `AddMember.tsx`.

En ligne seulement, hors de la file d'envoi : renommer le groupe ou un membre, ajouter un membre, chacun par une requête à l'API dont la réponse est le groupe à jour.

Les commandes sont grisées, avec un message, quand le navigateur se dit hors ligne (`useOnline`) ou que la dernière lecture a échoué faute de réseau ; une erreur réseau à l'envoi garde la saisie.

Un nom déjà pris est grisé avant l'envoi par `memberNameKey`, et refusé par le serveur sinon. Une édition refusée ou restée sans réponse relance une lecture du groupe.

L'ajout tire l'identifiant du membre à l'ouverture de la feuille et le renvoie à chaque essai, pour qu'une réponse perdue retrouve le membre créé.

### Partage du lien

Repères : `src/screens/ShareLink.tsx`.

Le bouton de l'en-tête du groupe rebâtit le lien sur l'origine du site (`groupLink`), jamais sur l'adresse de la page, qui peut être une sous-page ; feuille de partage du navigateur, sinon presse-papiers, sinon champ à copier à la main (décision [Partage du lien du groupe](../decisions/partage-du-lien.md)).

Le serveur ne gardant que le SHA-256 du jeton, ce sont les membres qui redonnent le lien.
