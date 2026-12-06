# Dépense avec ticket

## Cœur : lecture d'une capture

Repères : `packages/core/src/receiptOcr.ts`, `receiptRows.ts`, `receiptText.ts`, `receiptCapture.ts`, décision [Import de ticket](../decisions/import-de-ticket.md).

Le cœur lit une capture sans rien savoir du moteur de lecture : il reçoit `ReceiptCaptureOcr`, les lignes et les mots lus avec leur boîte en pixels de la capture d'origine, et `readReceiptCapture` en tire une lecture pure, la même pour la même capture quelle que soit sa taille en pixels.

Chaque capture arrive lue deux fois : la page entière (`page`), puis la bande des prix au bord droit, agrandie et lue en chiffres seuls (`prices`, `null` si cette lecture a échoué), toutes deux ramenées au repère de l'original par l'app.

Toute distance se compte en hauteurs médianes de mot, jamais en pixels : les mots se regroupent en rangées quand ils partagent au moins la moitié de la plus petite hauteur, quelles que soient les lignes qu'en a faites le moteur (une ligne par rangée chez Uber Eats, libellé et prix séparés ailleurs).

La colonne des prix est le bord droit du prix le plus à droite ; un prix qui finit à plus de trois hauteurs de mot de ce bord n'est pas un prix de ligne : c'est le supplément d'une option d'Uber Eats, écrit à sa gauche et déjà compté dans le plat, comme un prix entre parenthèses.

Un prix se lit strictement en fin de rangée : « 12,90 € », « 12.90€ », « 2,49 E » (euro lu E), « 12 90 € », et sans séparateur trois à six chiffres suivis de l'euro, les deux derniers étant les centimes (« 1290 € ») ; un prix mal formé (« 16,250 € ») ou collé à une lettre est refusé, pas deviné, et la lecture de la bande décide.

Les deux lectures s'apparient par rangée : celle de la bande est retenue quand elle a lu un prix, faite pour les chiffres ; l'autre, si elle diffère, reste dans `otherReading` pour que le total de la commande tranche (décision 28 de l'import).

Deux prix en fin de rangée (prix barré puis prix payé) donnent le plus petit.

Rôles d'une rangée à prix, dans l'ordre : total, sous-total, paiement (« Payé avec bon », ignoré, c'est un moyen de paiement), remise (prix précédé d'un moins, ou libellé qui commence par promo, réduction, remise, code, offre, coupon, économie), frais (libellé qui commence par frais, pourboire, supplément, service, livraison, emballage, taxe, commission, majoration, et toute rangée à prix sous le premier frais ou le sous-total), sinon plat.

Les mots-clés se comparent sans casse ni accents, après le retrait d'un premier mot court mêlé de signes (« C3) »), reste d'une icône lue comme du texte.

Un montant de 0 (« 0,00 € », « Offert ») ne donne aucune rangée : un montant à part est toujours positif.

Une remise garde un montant positif, marquée par son rôle ; le total lu est celui du ticket, déjà après remise, et la lecture le rend tel quel, la dépense prenant le montant avant remise (décision 38 de l'import) : la conversion revient à la saisie.

Un plat porte sa quantité (« 2 x », « 2x », ou le seul nombre chez Uber Eats, 1 sans nombre lu) et le prix de toute sa rangée ; `splitLinePrice` le répartit en autant de lignes égales, les centimes restants aux premières.

Sous un plat, les rangées sans prix sont ses options, sans leurs prix, jusqu'au plat ou au frais suivant ; une rangée qui commence au même bord que le nom, juste dessous et en lettres de même taille, continue le nom.

Avant le premier plat : le numéro (« Commande n° »), la date (avec ou sans année, la plus récente qui ne dépasse pas `today` quand l'année manque, « Hier » et « Aujourd'hui » comptés depuis le jour de la capture, `modifiedAt`) et le restaurant, rangée juste au-dessus de la date chez Deliveroo ; la barre d'état du téléphone (heure en tête) est ignorée.

La plateforme se reconnaît à ses mots (« Votre commande (N produits) », « Livrée », « Pourboire livreur », « Payé avec » pour Deliveroo ; « Reçu », « Uber », « Économies avec » pour Uber Eats) ; une capture d'une autre application se lit par les mêmes règles, plateforme `unknown`.

Une capture où rien n'est lu est `unrecognized` et n'est pas gardée.

`receiptCaptureReadSchema` valide la lecture d'une capture, gardée avec elle pour fusionner plus tard une capture ajoutée sans relire les anciennes : 200 rangées au plus, textes de 100 caractères, montants positifs ; `receiptCaptureOcrSchema` borne de même ce que le moteur a lu.

Tests : `receiptText.test.ts` (prix, quantité, date, libellés), `receiptCapture.test.ts` sur des captures inventées par `receiptFixtures.ts`, qui pose les rangées comme les applications (libellé à gauche, prix aligné à droite, options plus petites et en retrait, deux lectures), avec une propriété : la même capture à toute échelle, libellé et prix en une ligne ou en deux, se lit de même.
