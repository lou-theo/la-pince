# Photos des membres

## Contrat et serveur

Repères : `packages/core/src/photo.ts`, `apps/server/src/photos.ts`, décision [Photos des membres : stockage et contrat](../decisions/photos-stockage.md).

Les octets dans KV (liaison facultative `PHOTOS`) sous la clé `photo/<groupe>/<membre>/<version>`, qui ne change jamais, la version étant les 16 premiers octets du SHA-256 du JPEG en base64url, tirée par le serveur ; les versions dans D1 (colonnes `photo` et `previous_photo` de `members`), jamais une image.

KV peut ne montrer une écriture ailleurs qu'une minute plus tard : une clé qui ne change jamais n'y donne qu'une photo absente un moment, jamais une photo périmée, et le pointeur vit dans D1, à jour partout.

Routes sous le jeton du lien, réponses en écriture = le groupe entier, plus le corps de l'annulation du changement (`photoChangeResponseSchema`, champ `undo`), que seul le serveur connaît, un autre téléphone ayant pu changer la photo depuis la dernière lecture :

- Envoi (`PUT …/members/:id/photo`, corps `image/jpeg` brut, plafonné avant lecture, 200 Ko et 256 px de côté au plus, signature et dimensions lues par `jpegSize` ; les mêmes octets renvoyés sont un rejeu, sans écriture dans KV).
- Annulation (`POST …/photo/undo`, `photoUndoSchema` : version posée et version remplacée, appliquée seulement tant que la version posée est la photo, sinon `409 photo_changed`, rejouable, sans écriture dans KV).
- Retrait (`DELETE …/photo`, la photo retirée devenant la précédente, annulable de même).
- Lecture (`GET …/members/:id/photos/:version`, `Cache-Control: private, max-age=31536000, immutable` et `nosniff` ; toute autre réponse des routes photo en `no-store`, pour qu'une photo absente un moment ne le reste pas en cache).

Chaque changement écrit les octets avant les versions, puis les versions par une instruction gardée comme celle de `members.ts`, et efface après la réponse les octets d'une version que plus rien ne désigne : un membre garde deux photos, l'actuelle et la précédente, assez pour toute annulation encore possible, hors octets laissés par une suppression refusée ou un envoi interrompu entre KV et D1, que rien ne lit ; renvoyer la photo actuelle réécrit ses octets s'ils manquent (base restaurée), et une écriture refusée sur une clé qui porte déjà ces octets (le même envoi doublé) passe.

Une écriture refusée par KV (quota du jour, panne) répond `503 photos_unavailable`. Sans liaison, ni `photos` ni `photo` dans la réponse, même si D1 garde des versions, et toutes les routes photo répondent `404 photos_disabled`.

Un ré-import par la route d'administration garde les photos.

Erreurs propres aux photos (`apiErrorSchema`) : `photos_disabled`, `photo_not_found`, `photo_changed`, `photos_unavailable`.

## App

Repères : `src/screens/MemberPhoto.tsx`, `reducePhoto.ts`, `Avatar.tsx`, `src/storage/photoCache.ts`, décision [Photos des membres : stockage et contrat](../decisions/photos-stockage.md).

Sur une instance qui annonce `photos`, la fiche porte une pastille appareil photo sur l'avatar, grisée hors ligne ; pour un membre sans photo elle ouvre aussitôt le choix d'une image (`accept="image/*"` sans `capture`, galerie ou appareil photo), pour un membre qui en a une, une feuille « Choisir une photo » ou « Retirer la photo ».

Le téléphone décode l'image (`createImageBitmap` avec l'orientation EXIF, sinon un élément image, qui décode le HEIC sur Safari), en coupe le carré du milieu, le réduit par moitiés jusqu'à 256 px sur un fond blanc et l'encode en JPEG (qualité 0,85, puis 0,7 et 0,5 tant qu'il dépasse 200 Ko), contrôlé par `isAcceptedPhoto` avant l'envoi, un navigateur qui n'encode pas le JPEG rendant du PNG sans le dire ; le réencodage retire l'EXIF, position comprise.

La réponse du changement porte le groupe et son `undo`, renvoyé tel quel par « Annuler » ; `photo_changed` le dit sans rien écraser, et toute erreur relit le groupe.

La feuille d'ajout d'un membre prend une photo facultative, réduite dès le choix, envoyée une fois le membre créé ; si elle échoue, le membre reste ajouté et une ligne le dit sous la liste.

L'avatar pose l'image (adresse versionnée sous le jeton du lien, `photoUrl`) sur l'initiale, qui reste visible pendant le chargement et en cas d'échec ; une adresse en échec est retentée après la lecture suivante du groupe (toutes les 30 s, app ouverte), une photo tout juste changée pouvant manquer une minute au KV d'une autre région.

Le cache `la-pince-photos` garde les photos (300 au plus, les plus anciennes retirées) : le service worker y sert une photo d'abord, n'y range qu'une réponse 200 en `image/jpeg`, jamais une 404 ; la page y range la photo qu'elle vient d'envoyer avant d'afficher le groupe (celui qui la change la voit aussitôt, sans attendre KV), et y charge, après chaque lecture ou changement du groupe, les photos qui lui manquent, pour les montrer hors ligne.

## Tests

### Serveur

Dans les tests du serveur ([synchronisation.md](synchronisation.md)), les photos tournent sur le KV local de workerd, dont l'écriture est visible aussitôt (la propagation de KV, le quota et la juridiction ne se testent pas en local), et une instance sans KV par une config en ligne sans la liaison.

### Bout en bout

Photo d'un membre choisie par le sélecteur de fichiers (image dessinée par un canvas, jamais une photo de personne), réduite en JPEG de 256 px au carré du milieu (couleurs lues aux quatre quadrants), vue par un second navigateur, annulée sur les deux, montrée après un redémarrage sans réseau, retirée puis remise par « Annuler », et JPEG à orientation EXIF 6 posé droit.
