# Dépense avec ticket

## Cœur : lecture d'une capture

Repères : `packages/core/src/receiptOcr.ts`, `receiptRows.ts`, `receiptText.ts`, `receiptCapture.ts`, décision [Import de ticket](../decisions/import-de-ticket.md).

Le cœur lit une capture sans rien savoir du moteur de lecture : il reçoit `ReceiptCaptureOcr`, les lignes et les mots lus avec leur boîte en pixels de la capture d'origine, et `readReceiptCapture` en tire une lecture pure, la même pour la même capture quelle que soit sa taille en pixels.

Chaque capture arrive lue deux fois : la page entière (`page`), puis la bande des prix au bord droit, agrandie et lue en chiffres seuls (`prices`, `null` si cette lecture a échoué), toutes deux ramenées au repère de l'original par l'app.

`modifiedAt`, l'instant de la capture, s'écrit avec le décalage du téléphone (`2026-12-04T20:41:00+01:00`) : ses dix premiers caractères donnent le jour local, qu'un instant en UTC décalerait d'un jour après minuit ; le schéma refuse un instant en `Z`.

Toute distance se compte en hauteurs médianes de mot, jamais en pixels : les mots se regroupent en rangées quand ils partagent au moins la moitié de la plus petite hauteur, quelles que soient les lignes qu'en a faites le moteur (une ligne par rangée chez Uber Eats, libellé et prix séparés ailleurs).

La colonne des prix est le bord droit du prix le plus à droite ; un prix qui finit à plus de trois hauteurs de mot de ce bord n'est pas un prix de ligne : c'est le supplément d'une option d'Uber Eats, écrit à sa gauche et déjà compté dans le plat, comme un prix entre parenthèses.

Un prix se lit strictement en fin de rangée : « 12,90 € », « 12.90€ », « 2,49 E » (euro lu E), « 12 90 € », et sans séparateur trois à six chiffres suivis de l'euro, les deux derniers étant les centimes (« 1290 € ») ; un prix mal formé (« 16,250 € », « 16, 250 € ») ou collé à une lettre est refusé, pas deviné, et la lecture de la bande décide.

Un supplément d'option écrit dans la colonne des prix (« +1,00 € ») reste une option : il est déjà dans le prix du plat.

Les deux lectures s'apparient par rangée : celle de la bande est retenue quand elle a lu un prix, faite pour les chiffres ; l'autre, si elle diffère, reste dans `otherReading` pour que le total de la commande tranche (point « Prix mal lu corrigé par la seconde lecture » de la décision).

Une rangée de la bande qui chevauche deux rangées de la page ne donne le prix d'aucune.

Un 0 lu par la bande face à un prix lu par la page est un chiffre perdu : la page est retenue, pour ne pas effacer la rangée.

Le signe vient de la page : la bande, lue pour ses chiffres, perd un moins ou en lit un de trop ; elle ne le décide que si la page n'a lu aucun prix.

Deux prix en fin de rangée (prix barré puis prix payé) donnent le plus petit.

Rôles d'une rangée à prix : total, sous-total et paiement (« Payé avec bon », ignoré, c'est un moyen de paiement) d'abord, à leur mot.

Sous le sous-total ou une rangée de « frais » ou de « pourboire », où aucun plat ne vient, une rangée à prix est une remise (moins, ou mot de remise), sinon un frais.

Au-dessus : remise si un moins est collé au prix ; plat si la rangée s'ouvre sur une quantité, quel que soit son nom (« 1 x Offre duo ») ou un tiret détaché devant son prix (« 1 x Burger - 12,90 € »), sauf si « frais » ou « pourboire » suit le nombre (icône lue comme un chiffre) ; remise (moins détaché, ou libellé qui commence par promo, réduction, remise, code, offre, coupon, bon de réduction) ; frais (libellé qui commence par frais, pourboire, supplément, service, livraison, emballage, taxe, commission, majoration) ; sinon plat.

Un autre mot de frais (« Supplément frites ») ne fait pas entrer dans le pied : un plat lu en frais laisse en plats ceux qui le suivent.

Les économies qu'Uber Eats imprime (« Économies avec … ») ne sont jamais comptées, même avec un montant : elles peuvent être déjà dans les prix des plats, et une remise manquée se voit en excédent sur le total, quand une remise comptée deux fois passerait en silence.

Les mots-clés se comparent sans casse ni accents, après le retrait d'un premier mot court mêlé de signes (« C3) »), reste d'une icône lue comme du texte.

Un montant de 0 (« 0,00 € », « Offert ») ne donne aucune rangée : un montant à part est toujours positif.

Une remise garde un montant positif, marquée par son rôle.

Le total lu est celui du ticket, déjà après remise, et la lecture le rend tel quel : la saisie, dont le montant est celui avant remise, fait la conversion.

Un plat porte sa quantité (« 2 x », « 2x », ou le seul nombre chez Uber Eats, 1 sans nombre lu) et le prix de toute sa rangée ; `splitLinePrice` le répartit en autant de lignes égales, les centimes restants aux premières.

Sous un plat, les rangées sans prix sont ses options, sans leurs prix, jusqu'au plat ou au frais suivant ; une rangée qui commence au même bord que le nom, juste dessous et en lettres de même taille, continue le nom.

Le numéro (« Commande n° », 30 caractères au plus) se lit sur toute rangée sans prix.

La date se lit avant le premier plat, celle de la livraison (« Livrée … », « Livraison … ») de préférence à une autre.

Sans année, la date est la plus récente qui ne dépasse ni le jour de la capture ni `today`.

« Hier » et « Aujourd'hui » se comptent depuis le jour de la capture, et sans `modifiedAt` ne donnent aucune date.

Le restaurant est la rangée sans prix juste au-dessus de la date (Deliveroo la montre ainsi), jamais le numéro, la barre d'état, une autre date de la commande (« Commandée le 3 déc. ») ni l'en-tête « Reçu » d'Uber Eats.

La barre d'état du téléphone (heure en tête), que la bande peut lire comme un prix, est ignorée.

La plateforme se reconnaît à ses mots (« Votre commande (N produits) », « Livrée » suivi du jour, « Pourboire livreur », « Payé avec » pour Deliveroo ; « Reçu », « Uber », « Économies avec » pour Uber Eats) ; une capture d'une autre application se lit par les mêmes règles, plateforme `unknown`.

Une capture où rien n'est lu est `unrecognized` et n'est pas gardée.

`receiptCaptureReadSchema` valide la lecture d'une capture, gardée avec elle pour fusionner plus tard une capture ajoutée sans relire les anciennes : 200 rangées au plus, textes de 100 caractères bien formés (jamais un caractère coupé en deux), 50 options par plat, montants positifs ; il ne contrôle pas la cohérence entre champs d'une rangée (un plat sans montant passe).

`receiptCaptureOcrSchema` borne ce que le moteur a lu : 500 lignes, 100 mots par ligne, textes de 500 caractères bien formés, confiance de 0 à 100, coordonnées positives.

Tests : `receiptText.test.ts` (prix, quantité, date, libellés), `receiptCapture.test.ts` sur des captures inventées par `receiptFixtures.ts`, qui pose les rangées comme les applications (libellé à gauche, prix aligné à droite, options plus petites et en retrait, deux lectures), avec une propriété : la même capture à toute échelle, libellé et prix en une ligne ou en deux, se lit de même.

## Contrat et serveur : captures gardées

Repères : `packages/core/src/storedCapture.ts`, `operation.ts`, `apps/server/src/captures.ts`, décision [Captures d'un ticket : stockage et contrat](../decisions/captures-stockage.md).

Une version de dépense porte un champ facultatif `captures` : 1 à 10 références `{ version }`, dans l'ordre du ticket (le N de « Lu sur la capture N »), chacune une fois ; refusé sur un remboursement et sur une suppression, lu en tolérant par `changeSchema` (un champ mal formé, ou porté par un remboursement, est laissé de côté, la version gardée), sans migration de D1.

Une modification recopie les références (`editForm` les met dans le formulaire, `readForm` les réécrit), une restauration recopie celles de la version qu'elle restaure (`restorationOf`) ; une suppression n'en a pas.

Le serveur ne vérifie pas que les octets d'une capture citée sont dans KV : ils partent avant la version qui les cite, et une capture absente ne change aucun montant.

Une capture gardée est une seule valeur KV (`encodeStoredCapture`) : la longueur en octets du JSON de la lecture sur quatre octets (gros-boutiste), ce JSON en UTF-8, clés triées (`canonicalJson`) pour qu'une même lecture donne les mêmes octets quel que soit l'ordre de ses champs, puis le JPEG ; une écriture par capture, et jamais une image sans sa lecture.

La lecture gardée est celle du lecteur (`receiptCaptureReadSchema`), au statut `read` : une capture où rien n'est reconnu n'est jamais gardée ; ses boîtes sont attendues en pixels du JPEG gardé, ramenées depuis l'original avant l'encodage, ce que le serveur ne contrôle pas.

Plafonds (`isAcceptedCapture`, `decodeStoredCapture`) : JPEG de 720 px de large au plus, hauteur libre, 400 Ko au plus ; lecture de 64 Ko au plus ; valeur entière de `MAX_STORED_CAPTURE_BYTES` au plus.

La version d'une capture (`captureVersion`) est faite des 16 premiers octets du SHA-256 de la valeur entière, lecture comprise, en base64url : elle se tire sur le téléphone, pour qu'une version mise en file hors ligne cite déjà sa capture, et le serveur la retire de ce qu'il reçoit et refuse un écart.

Le cœur tire la version par Web Crypto (`crypto.subtle`), que navigateurs, workerd et Node ont tous, et l'encode par `toBase64Url`, partagé avec le jeton de groupe.

Clé KV `capture/<groupe>/<opération>/<version>`, dans l'espace des photos (liaison `PHOTOS`), dont elle partage le quota d'écritures : le groupe permet de copier un groupe par préfixe, l'opération une purge dépense par dépense.

Envoi (`PUT /api/groups/:token/operations/:id/captures/:version`, corps `application/octet-stream`, la valeur encodée telle quelle, plafonné avant lecture) : seul le groupe est contrôlé, l'opération pouvant ne pas exister encore ; réponse `204` sans corps.

Une capture déjà gardée sous cette version est un rejeu, sans écriture dans KV ; une écriture refusée sur une clé qui porte déjà la valeur (le même envoi doublé) passe aussi ; sinon `503 photos_unavailable` (quota du jour épuisé ou panne).

Limite, comme pour une photo : un même envoi doublé dans la seconde, dont la lecture ne voit pas encore la première écriture (autre région, absence gardée en cache par KV), répond `503` pour une capture pourtant gardée.

Lecture de l'image (`GET …/captures/:version`, `image/jpeg`) et de la lecture (`GET …/captures/:version/reading`, `application/json`), chacune découpée dans la valeur, en `Cache-Control: private, max-age=31536000, immutable` et `nosniff` comme une photo ; une capture absente répond `404 capture_not_found`, en `no-store`.

Une capture n'est jamais effacée de KV, suppression de la dépense comprise : l'historique d'une opération est gardé pour toujours et la restauration ramène les captures ; tout porteur du lien les voit.

Sans liaison KV, les trois routes répondent `404 photos_disabled` et le lot d'opérations accepte une version qui cite des captures, pour qu'une dépense ne se perde jamais pour un réglage de l'instance.

Tests : format, plafonds et version dans `storedCapture.test.ts` ; rejeu et KV qui refuse d'écrire ou de lire dans `captures.test.ts` ; routes dans workerd dans `api-captures.test.ts` ; instance sans KV dans `api-photos-disabled.test.ts`.
