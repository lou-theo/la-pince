# Emoji des dépenses et du groupe

## Contrat

Un emoji (`emojiSchema`, emoji de Unicode ou emoji du groupe par son identifiant), à la racine d'une version de dépense comme icône du groupe, est lu par `readEmojiSchema`, par l'app comme par le serveur qui relit l'icône : une sorte d'emoji inconnue est retirée au lieu de faire refuser la page ou le groupe ; le serveur accepte un emoji de Unicode par les propriétés de ses caractères, pas par la liste des emoji, pour qu'un emoji plus récent que lui ne fasse pas refuser une dépense, et ne contrôle jamais qu'un emoji du groupe existe.

## Suggestion d'emoji

Repères : `suggestEmoji`, `packages/core/src/emojiSuggestion.ts`.

Depuis le titre d'une opération, les emoji à proposer, meilleur d'abord, chacun une fois : ceux des opérations passées du groupe dont le titre contient tous les mots tapés (le plus utilisé d'abord, puis le plus récent), puis les emoji vivants du groupe par leur nom et leurs mots-clés, puis une liste maison de mots de dépense que Unicode rate ou trompe (« resto », « loyer », « courses »), puis les noms et mots-clés de Unicode en français et en anglais ; à rang égal, d'abord ce qui rencontre le plus de mots entiers.

Les mots se comparent sans casse, accents, caractères invisibles ni pluriel (s ou x final, « -aux » pour « -al »), ligatures écrites à part (« œ » en « oe »), un mot maison étant un seul mot de recherche, les mots de liaison (« de », « la », « et ») mis de côté ; pendant la frappe, le dernier mot vaut pour un début de mot. Un titre vide donne les emoji que le groupe utilise le plus. Un emoji du groupe supprimé suit son remplaçant (`resolveEmoji`).

Le catalogue de Unicode n'est pas dans le code : `pnpm generate` l'écrit depuis emojibase (`packages/core/scripts/emoji-catalog.ts`, licence MIT) dans `packages/core/generated/emoji-catalog.json`, ignoré par git, sans les teintes de peau, passé au moteur par qui l'appelle (l'import et l'app) ; sans lui, le moteur répond par les autres sources.

## Choix de l'emoji d'une dépense

Repères : `apps/app/src/screens/EmojiPicker.tsx`, `apps/app/src/model/emojiPicker.ts`, `apps/app/src/screens/useEmojiCatalog.ts`, décision [Emoji des dépenses et du groupe](../decisions/emoji.md), points 3 et 4.

L'app sert le catalogue comme un fichier à part (`assets/emoji-catalog-<empreinte>.json`, importé par `?url` dans `src/sync/client.ts`), hors du JS de la coquille, lu à l'ouverture du premier formulaire de la session ; le service worker le garde à la première lecture (`src/storage/emojiCatalogCache.ts`, cache `la-pince-emoji`, seule une réponse JSON y entrant et seule la version de l'app en cours y restant) pour que la suggestion et le sélecteur marchent ensuite hors ligne ; il est passé au moteur ; sa taille compressée a son budget de performance (`tools/e2e/tests/budgets.spec.ts`).

Tant que le catalogue se charge, la rangée d'emoji de la saisie est dite occupée (`aria-busy`). Les tests de bout en bout attendent la fin de ce chargement avant de taper le titre (`fillTitle`, `tools/e2e/tests/app.ts`) : dans WebKit sur la CI, le rendu dû à son arrivée, tombé pendant le `fill` de Playwright, remettait le champ à vide ; la cause n'est pas établie, et le même effacement s'est vu sans le catalogue dans un conteneur Linux chargé.

Le téléphone écarte du catalogue les emoji plus récents que sa police (`drawnCatalog`) : pour chaque version d'Unicode, un emoji d'un seul caractère est dessiné sur un canevas, une police qui ne l'a pas le dessinant d'une seule couleur ; les emoji des versions après la plus récente dessinée en couleur sont retirés, pour qu'aucune case vide ne s'affiche.

Une version faite seulement de séquences (12.1, 13.1, 15.1), sans emoji d'un seul caractère à dessiner, suit la précédente : sur un téléphone dont la police s'arrête à cette version précédente, ses séquences s'affichent en morceaux plutôt que d'être retirées à tort d'un téléphone qui les dessine.

Sous le titre de la saisie, une rangée courte d'emoji (`emojiRows`, `ROW_SIZE`) : ceux que le titre suggère, puis ceux que le groupe utilise le plus, pour qu'elle garde sa taille ; celui choisi garde sa place s'il y est, sinon passe en tête ; titre vide et rien de choisi, la rangée est estompée. Le premier suggéré est sélectionné et enregistré avec la dépense tant qu'aucun n'est choisi (`useOperationForm`, option `savedEmoji`), une dépense rouverte sans emoji comprise ; un titre qui n'en suggère aucun enregistre la dépense sans emoji, l'emoji par défaut se calculant à l'affichage.

Un emoji choisi d'une touche, dans la rangée ou le sélecteur, reste choisi quoi qu'on tape ensuite ; une dépense rouverte s'ouvre sur le sien, gardé de même, faute de savoir s'il avait été choisi ou proposé.

L'historique que lit la suggestion est celui des dépenses du groupe, remboursements exclus (`historyOf`) : leur 🤝 ne remonte ni dans les fréquents ni dans les suggestions.

Le sélecteur est une feuille (`<dialog>` modal) dont le contenu n'est construit qu'ouverte : recherche en tête, sections l'une après l'autre (« Pour « titre » », « Fréquents », « Emoji du groupe » vivants, puis les sections d'Unicode, dont les hors de vue ne sont mises en page qu'en approchant, `content-visibility`), barre d'une icône par section en bas, les personnes partageant celle des smileys comme sur un clavier de téléphone. Une recherche montre à part les emoji du groupe et ceux d'Unicode qu'elle trouve, par le même moteur que la suggestion, sans l'historique.

## Emoji du groupe

Repères : `packages/core/src/groupEmoji.ts`, `apps/server/src/emoji.ts`, décision [Emoji des dépenses et du groupe](../decisions/emoji.md), points 12, 14 et 19.

Images PNG dans le même espace KV que les photos, sous la clé `emoji/<groupe>/<emoji>/<version>`, version tirée au hasard par le serveur à chaque image envoyée, même identique à une précédente, pour qu'une clé quittée ne soit jamais redésignée et que l'effacement d'après la réponse ne vise jamais une image en place ; nom, mots-clés, version de l'image, marque de suppression et remplaçant dans D1 (table `group_emoji`).

La réponse du groupe les liste tous, vivants avec leur image, supprimés sans image et avec leur remplaçant éventuel (`groupEmojiSchema`) ; chaque emoji est lu à part, par l'app comme par le serveur, et un emoji qu'une version ne sait pas lire est retiré de la liste (journalisé par le serveur) au lieu de faire refuser le groupe, une dépense qui le désigne montrant l'emoji par défaut.

Routes sous le jeton du lien, réponses en écriture = le groupe entier, sous les mêmes règles que les routes photo (`no-store`, `404 photos_disabled` sans liaison, `503 photos_unavailable` sur une écriture refusée par KV) :

- Import (`POST …/emoji`, formulaire multipart aux champs `id`, `name`, `keywords` en JSON et `image` en `image/png`, `newGroupEmojiSchema`, 201, l'identifiant tiré par le téléphone rendant la requête rejouable, 200).
- Remplacement de l'image (`PUT …/emoji/:id/image`, corps `image/png` brut).
- Nom et mots-clés (`PATCH …/emoji/:id`, `groupEmojiUpdateSchema`).
- Suppression (`DELETE …/emoji/:id`, `groupEmojiDeletionSchema`, remplaçant ou `null`).
- Lecture de l'image (`GET …/emoji/:id/images/:version`, en cache un an comme une photo).

Une image est refusée au-delà de 300 Ko ou de 256 px de côté, ou sans signature, en-tête et fin PNG lisibles (`pngSize`).

Le nom (50 caractères au plus) est unique parmi les emoji vivants (`memberNameKey`, index unique partiel de D1), les mots-clés sont 20 au plus de 30 caractères, et le nombre d'emoji vivants est plafonné à `MAX_GROUP_EMOJI`, tous deux contrôlés par l'insertion même, pour que deux imports simultanés ne passent jamais tous les deux.

Un identifiant déjà présent, vivant ou supprimé, est un rejeu : le téléphone tire un identifiant neuf à chaque import.

Les octets s'écrivent avant la ligne et ceux qu'aucune ligne ne désigne plus (image remplacée ou supprimée, import refusé) s'effacent après la réponse, sans annulation ; une requête interrompue entre KV et D1 laisse des octets que rien ne lit.

La suppression garde la ligne, qui désigne son remplaçant, et reporte sur lui, dans le même lot, les lignes des emoji supprimés avant qui désignaient celui-ci ; un remplaçant du groupe doit être un autre emoji vivant, contrôlé par ce lot. Une suppression renvoyée est un rejeu, quel que soit le remplaçant demandé, le groupe répondu montrant celui gardé ; les lignes supprimées restent, sans plafond. Ni les opérations ni l'icône ne sont réécrites : l'app suit le remplaçant.

Erreurs propres aux emoji du groupe (`apiErrorSchema`) : `emoji_not_found`, `emoji_name_taken`, `too_many_emoji`, `replacement_unavailable`.

Table D1 (`apps/server/src/schema.ts`) :

- `group_emoji` : emoji du groupe, vivants et supprimés, avec leur nom, la clé qui le compare, leurs mots-clés et la version de leur image ou leur remplaçant (emoji en JSON).
