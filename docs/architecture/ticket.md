# Dépense avec ticket

## Cœur : lecture d'une capture

Repères : `packages/core/src/receiptOcr.ts`, `receiptRows.ts`, `receiptText.ts`, `receiptCapture.ts`, décision [Import de ticket](../decisions/import-de-ticket.md).

Le cœur lit une capture sans rien savoir du moteur de lecture : il reçoit `ReceiptCaptureOcr`, les lignes et les mots lus avec leur boîte en pixels de la capture d'origine, et `readReceiptCapture` en tire une lecture pure, la même pour la même capture quelle que soit sa taille en pixels.

Chaque capture arrive lue deux fois : la page entière (`page`), puis la bande des prix au bord droit, agrandie et lue en chiffres seuls (`prices`, `null` si cette lecture a échoué), toutes deux ramenées au repère de l'original par l'app.

Un mot de la page peut porter son encre (`ink`, `OcrInk`) : trois entiers de 0 à 100, `contrast`, `chroma` et `fill`, que l'app mesure sur les pixels (section du moteur) ; le schéma refuse une encre incomplète, fractionnaire ou hors bornes.

Les règles qui lisent l'encre ne décident que du nom d'un plat, de sa suite, de ses choix et des questions d'Uber Eats : rôles, montants, quantités, totaux, titre et date se lisent sur le texte tel que lu et n'en dépendent pas.

Un mot sans encre (lecture d'avant la mesure, pixels refusés par le navigateur) n'est jamais un emoji, et une rangée sans encre retombe sur les seules règles du texte.

L'encre se compare à celle de la même capture, jamais à un gris fixe, pour qu'un thème ou la lumière d'un écran n'y change rien : une rangée est plus pâle qu'une autre quand son contraste est sous 85 % du sien.

Le contraste d'une rangée est la médiane de ses mots de lettres, sans quantité (« 1 x », grise sur Android, noire sur iPhone) ni emoji.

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

Rôles d'une rangée à prix : bon, total, sous-total et paiement (« Payé avec carte », ignoré) d'abord, à leur mot.

Le bon de Deliveroo (« Payé avec bon », « Payé avec crédit ou bon ») est une remise marquée `voucher` : le ticket le range parmi les paiements, sous un total imprimé avant lui, alors que toute autre remise est déjà retirée du total.

Sous le sous-total ou une rangée de « frais » ou de « pourboire », où aucun plat ne vient, une rangée à prix est une remise (moins, ou mot de remise), sinon un frais.

Au-dessus : remise si un moins est collé au prix ; plat si la rangée s'ouvre sur une quantité, quel que soit son nom (« 1 x Offre duo ») ou un tiret détaché devant son prix (« 1 x Burger - 12,90 € »), sauf si « frais » ou « pourboire » suit le nombre (icône lue comme un chiffre) ; remise (moins détaché, ou libellé qui commence par promo, réduction, remise, code, offre, coupon, bon de réduction) ; frais (libellé qui commence par frais, pourboire, supplément, service, livraison, emballage, taxe, commission, majoration) ; sinon plat.

Un autre mot de frais (« Supplément frites ») ne fait pas entrer dans le pied : un plat lu en frais laisse en plats ceux qui le suivent.

Les économies qu'Uber Eats imprime (« Économies avec … ») ne sont jamais comptées, même avec un montant : elles peuvent être déjà dans les prix des plats, et une remise manquée se voit en excédent sur le total, quand une remise comptée deux fois passerait en silence.

Les mots-clés se comparent sans casse ni accents, après le retrait d'un premier mot court mêlé de signes (« C3) »), reste d'une icône lue comme du texte.

Un montant de 0 (« 0,00 € », « Offert ») ne donne aucune rangée : un montant à part est toujours positif.

Une remise garde un montant positif, marquée par son rôle.

Le total lu est celui du ticket, déjà après remise (sauf un bon), et la lecture d'une capture le rend tel quel ; la lecture de la commande y ajoute les remises, bon excepté, pour donner le montant de la dépense (section suivante).

Un plat porte sa quantité (« 2 x », « 2x », ou le seul nombre chez Uber Eats, 1 sans nombre lu) et le prix de toute sa rangée ; `splitLinePrice` le répartit en autant de lignes égales, les centimes restants aux premières.

Sous un plat, les rangées sans prix sont ses options, sans leurs prix, jusqu'au plat ou au frais suivant ; une rangée qui commence au même bord que le nom, juste dessous et en lettres de même taille, continue le nom, sauf si elle montre le groupe d'un choix (« SAUCE | Barbecue »).

Une rangée plus pâle que le nom du plat ne le continue jamais : c'est un choix, gris chez Deliveroo, même aussi grand et aussi proche que la suite du nom ; une suite du nom a son encre.

Les options d'un plat sont la liste de ses choix, tirée de ces seules rangées sans prix de colonne : sur une capture, rôles et montants n'en dépendent pas ; elles servent à reconnaître un plat d'une capture à l'autre (section suivante).

Une option qui montre son groupe (« SAUCE | Barbecue », barre lue comme un mot) donne le choix seul (« Barbecue »).

Uber Eats pose une question (« Sauces au choix ») au-dessus de ses réponses, qui montrent leur prix hors de la colonne des prix (« Poivre 0,00 € ») : quand un plat a de telles réponses, sur toute plateforme, une option qui commence trois quarts de hauteur de mot ou plus à droite de la plus à gauche d'entre elles est une question, retirée.

Quand l'encre de la rangée et des réponses est mesurée, une telle option n'est une question que si les réponses sont plus pâles qu'elle (question noire, réponses grises chez Uber Eats) ; sinon c'est un choix, gardé.

Uber Eats écrit les choix d'un plat en une phrase coupée sur plusieurs lignes : sur une capture Uber Eats, une ligne à trois quarts de hauteur de mot au plus sous la précédente la poursuit, sauf une réponse ou une option à groupe, chacune un choix à part ; ailleurs, Deliveroo montrant un choix par ligne aussi serrées, chaque ligne est une option.

Les lignes d'une phrase se joignent telles que lues, avant le retrait des prix, pour qu'un supplément entre parenthèses coupé sur deux lignes en soit encore un.

Chaque option se coupe ensuite à ses virgules, un choix par morceau, sauf la virgule d'un nombre (« 0,5 L »).

Un mot d'un ou deux caractères mêlant une lettre ou un chiffre à un signe (« Æ# », « à) », « Q. »), en tête ou en fin d'un choix, est un emoji lu comme du texte et en est retiré ; une lettre seule et un mot aux signes qu'écrit un menu (« 0% », « n° », « +1 », « l’ », « 2-3 ») restent.

Par l'encre, un mot coloré (`chroma` de 20 ou plus, les lettres restant noires, grises ou blanches) de deux lettres au plus est un emoji, que la lecture rend en signes et en une ou deux lettres ; un mot plus long est en lettres de couleur ou posé sur un aplat de couleur à peine plus large que lui, que la mesure prend pour le texte.

Par l'encre aussi, un mot noir qui remplit sa boîte (`fill` de 58 ou plus), presque carré (largeur de 0,8 à 1,25 fois sa hauteur) et haut des trois quarts de sa rangée au moins est un emoji (un cœur noir) ; la barre « | », une puce et « ! », étroits ou bas, n'en sont pas.

Un emoji repéré par l'encre est retiré du nom d'un plat, de la suite du nom et des choix, où qu'il soit, sans toucher à la quantité lue devant le nom.

Sur une capture Uber Eats, un emoji termine aussi un choix : l'application en écrit un devant la virgule que la lecture perd souvent (« Frites 🥔, Sauce ») ; ailleurs, un choix par ligne, il est seulement retiré.

Sous un plat, une rangée faite d'emoji seuls n'est ni la suite du nom ni un choix.

Les barres de l'application et les réponses d'Uber Eats se repèrent sur le texte tel que lu, avant ce retrait : le retour d'Android, carré et plein, a la signature d'un emoji noir, et un prix coloré celle d'un emoji coloré.

Une barre de l'application sous les options les arrête, et la rangée à trois quarts de hauteur de mot au plus au-dessus d'elle (ses icônes) part avec : champ « Rechercher », onglets du bas (trois mots au moins parmi accueil, courses, parcourir, commandes, compte, panier, offres, favoris, profil), boutons d'Android (le retour lu « < »).

Les liens « Afficher plus » et « Afficher moins » ne sont pas des options.

Le numéro (« Commande n° », 30 caractères au plus) se lit sur toute rangée sans prix.

La date se lit avant le premier plat, celle de la livraison (« Livrée … », « Livraison … ») de préférence à une autre.

Sans année, la date est la plus récente qui ne dépasse ni le jour de la capture ni `today`.

« Hier » et « Aujourd'hui » se comptent depuis le jour de la capture, et sans `modifiedAt` ne donnent aucune date.

Le restaurant est la rangée sans prix juste au-dessus de la date (Deliveroo la montre ainsi), jamais le numéro, la barre d'état, une autre date de la commande (« Commandée le 3 déc. ») ni l'en-tête « Reçu » d'Uber Eats.

Le restaurant et la date de livraison commencent au même bord, à droite du logo du restaurant, que la page lit comme du texte (« 008 ») : les mots de ces deux rangées qui finissent avant le mot « Livrée » ou « Livraison », quand il ouvre la rangée de la date après au plus deux mots courts, sont écartés, une rangée qui n'a rien au-delà ne donnant aucun restaurant.

La barre d'état du téléphone (heure en tête), que la bande peut lire comme un prix, est ignorée.

La plateforme se reconnaît à ses mots (« Votre commande (N produits) », « Livrée » suivi du jour, « Pourboire livreur », « Payé avec » pour Deliveroo ; « Reçu », « Uber », « Économies avec » pour Uber Eats) ; une capture d'une autre application se lit par les mêmes règles, plateforme `unknown`.

Une capture où rien n'est lu est `unrecognized` et n'est pas gardée.

`receiptCaptureReadSchema` valide la lecture d'une capture, gardée avec elle pour fusionner plus tard une capture ajoutée sans relire les anciennes : 200 rangées au plus, textes de 100 caractères bien formés (jamais un caractère coupé en deux), 50 options par plat, montants positifs ; il ne contrôle pas la cohérence entre champs d'une rangée (un plat sans montant passe).

`receiptCaptureOcrSchema` borne ce que le moteur a lu : 500 lignes, 100 mots par ligne, textes de 500 caractères bien formés, confiance de 0 à 100, coordonnées positives.

Tests : `receiptText.test.ts` (prix, quantité, date, libellés, choix), `receiptCapture.test.ts` sur des captures inventées par `receiptFixtures.ts`, qui pose les rangées comme les applications (libellé à gauche, prix aligné à droite, options plus petites et en retrait, deux lectures, encre de chaque mot au besoin : noire, grise, emoji coloré ou noir), avec une propriété : la même capture à toute échelle, libellé et prix en une ligne ou en deux, se lit de même.

## Cœur : lecture d'une commande sur plusieurs captures

Repères : `packages/core/src/receiptOrder.ts` (`readReceipt`, `readReceiptOrder`, `totalCheck`), `receiptReading.ts` (types de la sortie), décision [Import de ticket](../decisions/import-de-ticket.md).

`readReceipt(captures, { today })` lit chaque capture par `readReceiptCapture`, puis l'ensemble par `readReceiptOrder`, qui part des seules lectures `ReceiptCaptureRead` : gardée avec sa capture, une lecture se fusionne avec une capture ajoutée après coup sans relire l'image.

La sortie est une commande (`order`), plusieurs commandes mêlées (`severalOrders`, chacune nommée par son restaurant, son numéro et son total, sans plats) ou rien (`nothing`, aucune capture reconnue), avec pour chaque capture, dans l'ordre où elles ont été données, ses rangées lues.

Les lignes d'une capture sont ses rangées à montant : plats, frais, remises, sous-total et total ; une rangée de titre, de numéro ou de date n'en est pas une, l'en-tête fixe d'Uber Eats se répétant sur chaque capture.

Deux lignes de deux captures sont la même quand elles ont le même rôle, un montant en commun parmi leurs deux lectures, et pour un plat, un frais ou une remise la même quantité, un libellé de même début (une lettre ou un chiffre d'écart sur dix, accents et casse ignorés) et des options dont la liste la plus courte commence l'autre : un plat coupé au bas d'une capture se poursuit en haut de la suivante.

Le plat qu'une capture Uber Eats coupe (sa dernière rangée lue) peut finir sur le début d'une phrase de choix, qui se poursuit sous la coupe, ou sur une question dont les réponses sont sous la coupe : sa dernière option n'a qu'à commencer celle d'en face (« Frites de » face à « Frites de patates douces »), ou n'a pas à lui ressembler quand la liste d'en face est plus longue ; la fusion garde les options de la capture qui le montre entier. Deliveroo, un choix par ligne, qu'une coupe prend entier ou laisse, n'a pas ce cas.

Deux plats Uber Eats de même nom et même prix, l'un dernière rangée lue d'une capture (même suivi d'une rangée que la lecture ne garde pas, comme « Paiement » sans prix lu), l'autre en haut d'une capture qui ne recouvre pas la première, se fondent si le dernier choix du premier commence celui du second, ou si le second en a davantage : le total montre alors un manque.

Fusion : les captures se joignent deux à deux là où elles se recouvrent le plus longtemps, la fin de l'une sur le début de l'autre ou l'une entière dans l'autre, dans les deux sens, quel que soit l'ordre où elles ont été données ; le recouvrement le plus long d'abord, jusqu'à ce qu'aucune ne recouvre plus une autre.

Une ligne vue sur deux captures garde le libellé et la liste d'options les plus longs, et les seuls montants que ses deux lectures permettent : une seconde capture tranche un prix mal lu sur la première.

Des captures qui ne partagent aucune ligne se mettent bout à bout : celle qui porte l'en-tête (restaurant, date, numéro) ou un total au-dessus des plats d'abord, celle qui ne finit pas sur un plat en dernier, les autres entre les deux, dans l'ordre où elles ont été données à rang égal.

Deux totaux, ou deux sous-totaux, lus sur des captures qui ne se recouvrent pas et qui ont un montant en commun parmi leurs lectures sont le même, compté une fois ; deux bons lus sur deux captures aussi, le total ne pouvant pas dire qu'un bon est compté deux fois.

Contrôle : la cible est le total, ou à défaut le sous-total pour les seuls plats ; si les lignes n'y retombent pas, la lecture cherche les combinaisons qui y retombent, parmi l'autre lecture de chaque ligne que la cible somme (la cible comprise ; un sous-total ou un frais lu de deux façons ne varie pas quand il ne compte pas, sans quoi chaque combinaison compterait double), le prix d'un seul article pour un plat commandé plusieurs fois hors Deliveroo (qui donne toujours le prix de la rangée), et le retrait d'une ligne que la cible somme, de même rôle, quantité et montant qu'une ligne d'une autre capture (doublon que la fusion n'a pas joint, son libellé mal lu sur l'une ; une ligne que la cible ne somme pas y retombe pareil, retirée ou non).

Une seule combinaison qui retombe est appliquée sans rien demander ; plusieurs, ou aucune, laissent la commande telle que lue, et l'écart reste affiché.

La recherche s'arrête à 64 combinaisons, comptées avant d'être énumérées : au-delà, aucune correction, plus il y en a, plus deux risquent de retomber par hasard.

Une ligne retirée comme doublon garde sa première lecture : son autre lecture ne change rien et ne fait pas une seconde combinaison.

Sans total ni sous-total, la fusion seule : le nombre de produits que Deliveroo imprime (« Votre commande (5 produits) ») ne retire aucun plat.

Le montant de la commande (`amount`) est le total plus les remises, bon excepté, le ticket imprimant un total déjà après remise : c'est le montant de la dépense, avant remise.

Un bon figure parmi les remises sans s'ajouter au total ni entrer dans le contrôle : 28,00 € de total et 8,00 € de bon donnent une dépense de 28,00 €, dont 20,00 € payés.

Un bon, ou plusieurs ensemble, qui atteint le total imprimé reste un moyen de paiement, ni compté ni montré dans la visionneuse : une dépense dont les remises ne laissent rien à payer ne s'enregistre pas.

`check` compare les plats et frais à ce montant (`totalCheck`) : `checked`, `excess` ou `missing` avec l'écart en centimes, `unchecked` sans total ; `totalCheck(sum, amount)` est exporté pour être rappelé après chaque retouche, avec les lignes à payer et le montant tapé.

Un plat porte son libellé (son nom seul), sa quantité, ses montants déjà découpés par `splitLinePrice` (une ligne par article, au même libellé) et ses `sources`, chaque capture et rangée où il a été lu, celles des captures gardées d'abord, dans l'ordre de la commande : un plat dont toutes les sources sont sur une capture ajoutée après coup est nouveau.

Un plat porte aussi ses choix (`options`, absent sans choix), ceux de la liste gardée par la fusion : chacun une fois, dans l'ordre où il apparaît, un choix montré plusieurs fois suivi de son nombre (« Curry ×2 »), 100 caractères au plus nombre compris.

Un prix de rangée inférieur à un centime par article est une quantité mal lue : la rangée donne une ligne.

Deux plats de même nom gardent le même libellé, quelles que soient leurs options : le choix qui les sépare se lit dans la description que l'import en tire (section « App : modèle de l'import »).

Frais et remises sont deux listes à part, à montant positif, une remise étant marquée par sa liste.

Le titre est le restaurant lu, ou « Uber Eats » pour une commande Uber Eats, dont le ticket ne nomme pas le restaurant ; une commande Deliveroo sans restaurant lu n'a pas de titre ; la date et le numéro sont les premiers lus ; la plateforme est celle que reconnaît une capture, `unknown` si aucune.

Deux commandes se reconnaissent à deux numéros (un caractère d'écart au plus est la même, une lecture fautive ne bloquant pas l'import), deux restaurants (un caractère d'écart sur dix au plus, au moins un, est le même), deux plateformes reconnues, ou deux totaux dont aucune lecture ne se recoupe ; une capture qui n'en dit rien va avec n'importe laquelle.

Les totaux d'une commande se réduisent, capture après capture, à ceux que toutes ses captures permettent : une capture dont le total n'en est aucun est une autre commande, quel que soit l'ordre où elles ont été données.

Chaque rangée d'une capture dit si elle était « Déjà lue » (sa ligne vue d'abord sur une capture gardée placée plus haut dans la commande, ou retirée comme doublon ; jamais à cause d'une capture inutile) et à quelle ligne de la commande elle se rattache (`line` : liste et rang).

Une capture est inutile (`useless`, pas gardée avec la dépense) quand rien n'y a été reconnu, ou quand chacune de ses lignes figure sur une autre capture gardée, le montant retenu figurant parmi les montants que sa rangée y permet (ses deux lectures, et le prix de la rangée pour un plat de plusieurs articles hors Deliveroo ; une capture dont seule la lecture permettait le prix retenu reste), jugé sur l'ensemble, celle qui a le moins de lignes puis la plus tardive retirée d'abord ; une capture d'en-tête seul n'a aucune ligne et n'est pas gardée.

Tests : `receiptOrder.test.ts` sur des captures inventées aux montants des maquettes (commande en deux captures dans les deux ordres, prix mal lu corrigé, écart en plus et en moins, capture inutile, deux commandes, quantité, doublon retiré par le total ou le sous-total, combinaisons ambiguës ou trop nombreuses, prix d'un article, remise), avec trois propriétés : une commande coupée en captures qui se recouvrent, données dans n'importe quel ordre, une phrase de choix d'Uber Eats coupée au bas de l'une comprise, se lit comme la capture entière, choix compris ; la lecture ne dépend pas de la taille ; un prix mal lu par une seule des deux lectures est corrigé quand le total est visible.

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

## App : moteur de lecture et capture gardée

Repères : `src/ocr/engine.ts`, `src/ocr/captureReading.ts`, `browserReaderHost` et `loadTicketReader` de `src/ocr/ticketReader.ts`, `src/ocr/reduceCapture.ts`, `src/model/ocrGeometry.ts`, `src/model/ocrInk.ts`, `readerReady` de `src/storage/readerCache.ts` ; fichiers du lecteur, précache et options passées au worker : [installation.md](installation.md), Lecteur des tickets.

Le lecteur créé par `createCaptureReader` lit une capture choisie par la personne (`read`) et rend son `ReceiptCaptureOcr`, ou l'erreur que l'écran dira : `unreadable`, `offline` ou `failed`.

Un seul worker de Tesseract.js par page, démarré à la première capture et gardé pour les suivantes, lues l'une après l'autre ; `close` l'arrête une fois finies les lectures en cours, pour ne pas en relancer une sur un nouveau worker ; les captures ne vivent que dans la mémoire de la page.

La bibliothèque s'importe à son adresse sous `/lecteur/<empreinte>/`, jamais depuis la coquille, qui ne grossit pas du lecteur.

La lecture des captures (`captureReading.ts` : moteur, `readReceipt` du cœur) suit la même règle : construite à part en un module (`scripts/readerFiles.ts`), rangé dans le dossier de la bibliothèque sous un nom à sa propre empreinte, `lecture-<empreinte>.js`, que `src/ocr/readerDigest.generated.ts` donne avec celle du dossier.

Son empreinte est à part, celle du dossier ne couvrant que les fichiers de Tesseract.js : un changement du code de lecture ne fait retélécharger que ce module, pas les 2 Mo du reste du lecteur.

`loadTicketReader` l'importe à son adresse et lui passe ce qui tient à l'app (`browserReaderHost` : adresse du lecteur, cœur choisi, cache), que le module ne connaît pas, son empreinte devant couvrir ses propres octets.

Hors ligne sans le lecteur gardé (`readerReady`), `loadTicketReader` échoue sans tenter l'import, qu'un navigateur peut retenir en échec pour cette adresse au retour du réseau (supposé, non essayé) ; un import en échec se retente à l'appel suivant.

Le module se construit par `pnpm generate`, et par un plugin de la config Vite de l'app au démarrage d'un build ou du serveur de dev, avant que Vite ne liste `public/`, puis en dev à chaque changement du code de l'app ou du cœur, une construction à la fois : le build des tests de bout en bout et le serveur des captures servent la lecture du code qu'ils testent ; jamais sous Vitest, dont les tests remplacent le lecteur.

Le serveur de dev sert les fichiers de `/lecteur/` tels quels, sans le `?import` que Vite ajoute à un import qu'il ne suit pas et qui lui ferait refuser un fichier de `public/` ; l'outil de captures fait de même pour la version qu'il compare.

Une construction en échec au démarrage empêche Vite de démarrer ; en dev, elle laisse servie la lecture d'avant, et la suivante se tente au prochain changement.

Le module ne garde du cœur que ce que la lecture appelle : sa construction tient tous les modules, du cœur comme de l'app, pour sans effet de bord au chargement (`moduleSideEffects: false`), la lecture n'en attendant aucun.

Les schémas zod du cœur, construits au chargement, y sont déclarés purs d'après leur nom en `…Schema`, et la construction échoue si zod y entre quand même ; environ 8 Ko compressés, contre 45 Ko sans ces réglages.

Le navigateur décode la capture (`createImageBitmap`, sinon un élément image), orientation EXIF appliquée : une capture HEIC se lit là où il la décode (Safari) ; ailleurs elle est `unreadable`, comme un fichier qui n'est pas une image.

Deux lectures : la page entière à son échelle, puis la bande des prix, à partir de 55 % de la largeur (`PRICE_BAND_START` du cœur, que ses captures inventées suivent aussi), dessinée seule et agrandie deux fois, lue avec les seuls caractères `0123456789,.€- ` ; le worker revient aux caractères ordinaires après la bande, pour la page de la capture suivante.

Chaque zone se dessine sur un canvas à part, l'option `rectangle` de Tesseract.js ne recadrant ni n'agrandissant, sur fond blanc (une capture transparente se lirait noire) ; le canvas est vidé dès la zone lue, l'iPhone plafonnant la mémoire des canvas d'une page.

Un canvas ne dépasse pas 16 millions de pixels, sous les 16,7 millions au-delà desquels Safari sur iPhone ne dessine rien : une photo de plusieurs dizaines de mégapixels se dessine plus petite.

Une capture de plus de 3 000 px de haut se lit en tranches de 3 000 px qui se chevauchent de 150 px, pour les deux lectures ; une ligne revient à la tranche où tombe son milieu, chaque chevauchement partagé en son milieu, si bien qu'une ligne coupée par le bord d'une tranche est entière sur l'autre tant qu'elle fait moins de 150 px de haut.

Les boîtes reviennent aux pixels de la capture d'origine (décalage de la zone, division par son agrandissement), bornées à la zone ; textes coupés à 500 caractères sans couper un caractère en deux, confiance ramenée entre 0 et 100, 100 mots par ligne et 500 lignes par lecture : les bornes de `receiptCaptureOcrSchema`.

Chaque mot de la page dont la boîte tient sur le dessin porte son encre (`ink`), mesurée par `measureLine` sur le canvas de la page déjà dessiné, une fois la zone lue et avant de le vider : la bande des prix, agrandie et lue en chiffres seuls, n'en porte pas.

L'encre donne trois nombres de 0 à 100 : `contrast`, l'écart entre le texte et son fond (100 noir sur blanc comme blanc sur noir, 50 environ pour un gris moyen, quel que soit le thème) ; `chroma`, la couleur du texte (0 pour un gris, du noir ou du blanc) ; `fill`, la part de sa boîte que le texte couvre, une lettre en laissant la plus grande part vide et un emoji la remplissant.

Le fond d'un mot est la médiane, canal par canal, des couleurs du bord de sa boîte élargie d'un quart de sa hauteur : la boîte du moteur longe les barres des capitales, voire en coupe le haut, et son propre bord prendrait le texte pour le fond.

Un pixel de la boîte est du texte à 24 niveaux du fond ou plus (le bruit d'un JPEG sur un aplat reste en dessous) ; `contrast` est l'écart du cœur du texte, les 10 % de ses pixels les plus éloignés du fond, ses bords étant lissés dans le fond ; `fill` compte les pixels à la moitié de cet écart ou plus, jamais à moins de 24 niveaux, et `chroma` est l'écart médian entre leur canal le plus haut et le plus bas.

Les pixels se lisent une ligne à la fois (`getImageData` sur les boîtes de la ligne et de ses mots, et leur marge), jamais la page entière une seconde fois, l'iPhone plafonnant la mémoire des canvas d'une page.

Un navigateur qui refuse les pixels (pas de contexte, lecture en échec) laisse la tranche entière se lire sans encre, jamais avec l'encre d'une partie de ses lignes ; toute autre erreur de la mesure fait échouer la lecture.

`ocrInk.ts` n'importe que des types : Node le charge par son chemin, sans construction, et mesure la même encre sur les pixels bruts d'une capture.

`modifiedAt` est la date de modification du fichier (`File.lastModified`) sur l'horloge du téléphone, avec son décalage (`localInstant`), absente hors des années 1000 à 9999.

Sans les données françaises, Tesseract.js laisse le démarrage en attente pour toujours et ne le dit qu'à son `errorHandler`, que le moteur lui passe pour échouer aussitôt (essayé : moins d'une demi-seconde) ; le worker web déjà lancé reste alors vivant jusqu'au rechargement de la page, la bibliothèque ne le rendant qu'au démarrage fini : deux par lecture en échec, avec le nouvel essai.

Limites de temps, fixées au jugé, contre une attente que rien d'autre n'arrêterait : 30 s pour démarrer le worker, 30 s par zone lue ou par changement de caractères ; un worker qui démarre trop tard est arrêté.

Une lecture en échec (démarrage, page, limite de temps) arrête le worker et reprend une fois avec un nouveau, sans rien dire ; au second échec, `failed`.

Hors ligne, sans les cinq fichiers du lecteur gardés (`readerReady`), la lecture rend `offline` aussitôt, sans attendre la limite de temps.

Une bande en échec laisse la page lue, `prices` à `null` ; une bande lue reste même si le retour aux caractères ordinaires échoue ; dans les deux cas, la capture suivante démarre un nouveau worker, celui-ci pouvant être resté aux seuls chiffres.

`reduceCapture` fait la capture gardée avec la dépense (décision, points 18 et 21) : 720 px de large au plus, hauteur en proportion, jamais agrandie, réduite par moitiés comme une photo, sur fond blanc, en JPEG de qualité 60, puis 45 et 30 tant que le serveur ne la garderait pas (`isAcceptedCapture`, plafonds de `storedCapture.ts`), sans EXIF ; elle rend les octets, la largeur et la hauteur.

La lecture se fait sur l'original, jamais sur la capture gardée : la version réduite changeait la lecture d'une commande sur cinq du banc.

`keepCapture`, du module de lecture, fait d'une capture lue celle gardée avec la dépense : le JPEG de `reduceCapture`, sa lecture par `readReceiptCapture` contre le même jour que la commande, et la largeur de l'original ; rangée dans ce module et non dans la coquille, qui ne grossit ni de la réduction ni de la lecture.

Le moteur rend donc ses boîtes en pixels de l'original ; la lecture gardée les attend en pixels du JPEG réduit, et leur conversion, par le rapport des deux largeurs, revient à l'envoi des captures (file d'envoi de l'app).

Tests : `ocrGeometry.test.ts` et `ocrInk.test.ts` (couverture 100 %), `reduceCapture.test.ts` et `engine.test.ts` sous happy-dom, un faux worker à la place de Tesseract.js ; `engine.browser.test.ts` dans Chromium et WebKit ([tests.md](tests.md), Dans un navigateur), sur des captures dessinées par le test, jamais une vraie : une commande lue en deux passes, mots et prix à leur place sur la capture ; une capture de 6 600 px dont chaque ligne vient une fois, celle du chevauchement comprise ; l'encre d'un nom au-dessus de ses choix en gris, sur fond clair et sur fond sombre ; le temps de la mesure de l'encre d'une page, ligne par ligne, rendu en annotation du test ; un fichier qui n'est pas une image ; la capture gardée, un JPEG de 720 px de large.

## App : file d'envoi des captures

Repères : `src/sync/captures.ts`, `enqueue` et `capturesNotKept` de `src/sync/groupStore.ts`, `src/screens/CapturesNotKeptBand.tsx`, magasin `captures` de `src/storage/groupDb.ts`, `src/model/keptCaptures.ts`, décision [Captures d'un ticket : stockage et contrat](../decisions/captures-stockage.md), points c, d et f.

`enqueue(operation, captures)` met en file une dépense avec ses captures (`CaptureToKeep`) : pour chacune, sa lecture (`readReceiptCapture`), la largeur de l'original lu (`ReceiptCaptureOcr.width`) et le JPEG de `reduceCapture` ; sans captures, la mise en file ne change pas.

Un troisième argument, `unkept`, compte les captures que l'écran n'a pas pu apporter (utiles au-delà de 10, ou que le navigateur n'a pas pu réduire) : elles s'ajoutent au compte rendu de la version, aux non gardées comme au total.

Une capture à la lecture `unrecognized` est refusée par le serveur (`400`) et comptée non gardée : l'écran n'en passe pas, `capturesToKeep` les laissant de côté.

Chaque capture est encodée une seule fois (`encodeCaptures`) : ses boîtes ramenées aux pixels du JPEG par le rapport des deux largeurs et arrondies au pixel (`readingInKeptPixels`), puis `encodeStoredCapture` et `captureVersion` ; la valeur encodée est gardée et renvoyée telle quelle, un JPEG réencodé n'ayant pas d'octets garantis ; une capture donnée deux fois ne vient qu'une fois.

La version cite les captures après celles qu'elle cite déjà (une modification recopie celles de la version modifiée), chacune une fois, 10 au plus (`withCaptures`) ; celles au-delà ne sont pas gardées.

Sans Web Crypto (page servie sans HTTPS), ou sur tout échec de l'encodage, aucune version ne se tire : la dépense part sans ses captures, toutes comptées non gardées.

La version et ses captures s'écrivent dans une seule transaction (`addToOutbox`), dans le magasin `captures` de la base du groupe : la file des captures est donc par groupe, comme la base.

Une capture y est rangée sous la clé `[entrée de la file, rang]`, `pending` avec sa valeur, puis `sent` ou `dropped` sans elle ; une version qui sort de la file emporte ses captures.

Stockage plein (la transaction échoue) : la dépense est mise en file sans ses captures, toutes comptées non gardées ; sans place pour la dépense seule, `not_stored` comme toute saisie. Sans stockage, versions et captures vivent en mémoire.

Avant chaque lot, la passe envoie sous le verrou de la file les captures encore `pending` de ses versions (`sendCapture`, `PUT …/captures/:version`), une à la fois, puis le lot.

Une capture gardée (`204`) passe à `sent`.

Une capture refusée (`400 invalid_request`, `404 photos_disabled`, `503 photos_unavailable`) passe à `dropped` et sort, dans la même transaction (`settleCapture`), de toutes les versions de la même dépense en file qui la citent (une modification faite avant l'envoi la recopie), avant le premier envoi de chacune : un renvoi est la même version, jamais refusé comme identifiant déjà reçu avec un autre contenu.

Toute autre erreur (réseau, groupe inconnu, réponse hors contrat) arrête la passe avant le lot : la version attend, et une capture déjà répondue ne repart pas ; après un rechargement, la passe reprend aux captures `pending`, avec les mêmes octets.

Une autre dépense qui cite les mêmes octets la garde : sa capture est rangée sous sa propre opération (clé KV `capture/<groupe>/<opération>/<version>`).

Une fenêtre qui a lu la file avant qu'une autre n'en retire une capture refusée la relit sous le verrou : une entrée de même clé qui cite moins de captures n'est plus la même (`sameEntry`), et la file relue remplace la sienne.

Compte rendu pour l'écran (`capturesNotKept`) : un `{ operation, revision, notKept, total }` par version, dès que le téléphone sait : à la mise en file pour les captures au-delà de 10 et celles qu'il n'a pas pu garder, à la passe dès chaque refus, une capture suivante pouvant attendre le réseau.

Les comptes d'une même version s'additionnent, sur toutes les captures qu'elle a reçues, tant que l'écran ne l'a pas vidé.

L'écran le vide (`dismissCapturesNotKept`) une fois le bandeau montré : sans quoi la liste grandit à chaque dépense qui perd des captures.

Il est notifié par `subscribe`, comme le groupe, et rend le même tableau tant qu'il ne change pas, comme le veut `useSyncExternalStore` ; l'écran du groupe en fait un bandeau (`CapturesNotKeptBand`, section « App : lecture sur l'étape de la dépense »).

Limites, déduites du code : seule la fenêtre qui envoie a le compte rendu, gardé en mémoire et perdu au rechargement de la page ; une capture refusée à une passe qui suit un rechargement est dite par la fenêtre qui fait cette passe.

Limite, déduite du code : une modification dont le formulaire s'est ouvert avant le refus d'une capture et s'enregistre après cite encore la capture refusée, que le serveur accepte sans l'avoir (point g de la décision) : une case vide dans la visionneuse, aucun montant changé.

Tests : `keptCaptures.test.ts` (couverture 100 %) ; `captures.test.ts` (valeur relue par `decodeStoredCapture`, version, doublon) ; `groupDb.test.ts` (captures gardées et retirées avec leur version, transaction annulée en entier, capture refusée retirée des versions de sa dépense qui la citent, base de version 3 rouverte) ; `client.test.ts` ; `groupStore.test.ts`, contre le faux serveur, qui garde les captures comme le serveur : ordre des envois et octets envoyés, capture refusée, instance sans KV, rechargement entre deux captures, deux fenêtres, mêmes octets sur deux dépenses, deux versions d'une dépense, stockage plein, plus de 10 captures, file en mémoire, Web Crypto absent.

## App : captures sur le téléphone

Repères : `src/storage/captureCache.ts`, `src/model/capturesOnPhone.ts`, `src/sync/captureLoader.ts`, `captureUrl` et `captureReadingUrl` de `src/sync/client.ts`, route du service worker (`src/sw/sw.ts`), décision [Import de ticket](../decisions/import-de-ticket.md), points 34 (captures sur le téléphone) et 35 (capture gardée absente ou illisible).

Le cache `la-pince-captures` garde l'image (`image/jpeg`) et la lecture (`application/json`) des captures, chacune sous son adresse : le service worker y sert une capture d'abord, n'y range qu'une réponse 200 du bon type, jamais une 404 (une capture envoyée depuis un autre téléphone peut manquer une minute à KV) ni une 503.

Plafond : les 100 captures rangées le plus récemment, tous groupes du téléphone confondus ; une capture compte pour une, image et lecture comprises, et ses deux réponses sortent ensemble, quel que soit l'ordre où elles sont entrées.

Quand le téléphone range une capture qu'il précharge ou met en file, celles des autres groupes sortent avant celles de son groupe : sans quoi, dès qu'un autre groupe a une capture gardée, un groupe de 100 captures en sortirait une des siennes à chaque chargement, rechargée à la lecture suivante, et ainsi de suite ; ouvrir tour à tour deux groupes qui dépassent ensemble 100 captures fait recharger à chacun celles que l'autre a sorties.

Une capture mise en file sur ce téléphone y entre aussitôt, sous les deux adresses où le serveur la servira, connues avant l'envoi (`keepSentCapture`, appelé par `enqueue` pour les captures que la file garde, sans retarder l'affichage de la dépense) : son auteur la voit hors ligne avant que le serveur ne l'ait ; les deux parties sont découpées dans la valeur encodée comme le serveur les découpe.

Préchargement (`capturesOnPhone`, `capturePreloader`) : les captures que citent les versions courantes, celles de la file d'abord (la dernière saisie en tête), puis celles lues par seq décroissant, 100 au plus ; les lectures d'abord, puis les images, une requête à la fois (`loadInTurn`), sur une instance qui annonce `photos`.

Il ne part qu'après une lecture du groupe faite depuis l'ouverture de l'écran, jamais sur la copie montrée avant elle : les données du groupe passent d'abord.

Il repart à chaque lecture et à chaque changement de la file, un seul à la fois, la dernière liste seulement.

Chaque préchargement retire d'abord du cache les captures du groupe que la liste ne cite plus (dépense modifiée ou supprimée, capture sortie des 100 plus récentes), sauf celles mises en file par cette page qu'aucune liste n'a encore citées ; sans ce retrait, un groupe de plus de 100 captures rechargerait à chaque lecture celles que son propre chargement a sorties.

Une capture d'une version ancienne, vue depuis l'historique, est servie et rangée comme une autre, puis retirée au préchargement suivant.

Retrait du groupe : le cache est vidé de ses captures avec ceux des photos et des emoji ([telephone.md](telephone.md)).

Chargeur (`loadCapture({ token, photos, operation, version })`) : demande la lecture et l'image en même temps, par le service worker, et rend un état brut, sans juger une absence : `ready` (image en Blob JPEG et lecture validée par `receiptCaptureReadSchema`), `offline` (ni sur le téléphone ni obtenue du serveur : réseau absent, ou réponse hors contrat comme une 503 ou un lien mort), `not_found` (`404 capture_not_found`), `unreadable` (lecture refusée par le schéma, ou image qui n'est pas un JPEG), `disabled` (`404 photos_disabled`, ou groupe qui n'annonce pas `photos`, sans requête).

Une capture `offline` ou `not_found` porte la partie déjà là (`reading`, `image`) : la visionneuse garde la liste d'une capture dont la lecture est là.

Une absence `not_found` est passagère juste après l'envoi (KV montre une écriture faite ailleurs jusqu'à environ une minute plus tard, et garde en cache l'absence d'une clé) et définitive ensuite : le chargeur ne juge pas, c'est à l'appelant de trancher (`captureAbsence`), au seuil de 10 minutes du point 35 de la décision.

Limite, déduite du code : une capture mise en file puis refusée par le serveur peut rester dans le cache sous une adresse qu'aucune version ne cite (quand aucun préchargement ne l'a vue citée avant le refus), jusqu'au rechargement de la page ou à sa sortie par le plafond.

Limite, déduite du code : la protection des captures mises en file vit dans la page qui les met en file ; le préchargement d'une autre fenêtre du même groupe, parti d'une liste lue avant la mise en file, peut les retirer du cache, et leur auteur ne les voit plus hors ligne avant leur envoi.

Tests : `captureCache.test.ts` (route, types gardés, plafond par capture, capture mise en file, préchargement, retrait des captures non citées) ; `capturesOnPhone.test.ts` (couverture 100 %) ; `captureLoader.test.ts` contre le faux serveur, qui sert l'image et la lecture comme le serveur ; `groupStore.test.ts` (captures gardées hors ligne dès la mise en file, mêmes octets que ceux servis) ; `GroupScreen.test.tsx` (lectures puis images, rien sur la copie montrée avant une lecture ni sans `photos`) ; `removeGroup.test.ts` ; bout en bout dans `captures.spec.ts` : capture déposée par l'API (valeur puis version qui la cite), préchargée, servie hors ligne après un redémarrage, capture absente jamais gardée, cache vidé au retrait du groupe.

## App : modèle de l'import

Repères : `src/model/ticketImport.ts` (`withReading`, `ticketReducer`, `dishesHeading`, `totalBanner`, `paidLine`, `capturesToKeep`, `readLines`, `withoutReceipt`), `ReadMark` et `ReceiptFill` de `src/model/operationForm.ts`, décision [Import de ticket](../decisions/import-de-ticket.md).

Le modèle de l'import travaille sur le `FormState` de la saisie, sans écran : une ligne lue est un montant à part (`ItemDraft`) qui porte un marqueur `read` (liste de la commande, captures et rangées où elle a été lue, rang parmi les articles de sa ligne, montant lu, retouchée ou non), et le formulaire porte `receipt`, ce que la lecture a rempli ; ni l'un ni l'autre n'est enregistré, `readForm` et `hasChanged` les ignorent, et `editForm` ne les remet pas : une dépense rouverte les retrouve par rapprochement (`reopened`, section suivante).

`withReading(state, reading, { captures, today })` applique une lecture (`ReceiptReading` du cœur) : `captures` donne une clé stable à chaque capture de la lecture, dans son ordre, pour qu'une ligne se retrouve d'une lecture à la suivante quand une capture est ajoutée ou retirée, les rangs des captures changeant.

Un plat commandé N fois donne N montants à part au même libellé, aux montants découpés par le cœur, sans membre (« à attribuer ») ; un frais donne un montant à part pour les cochés de l'étape 1 ; une remise, un montant à part `discount` pour les cochés ; le formulaire passe en répartition par montants.

Une lecture suivante (lecture progressive capture par capture, capture ajoutée ou retirée avant l'enregistrement) reprend pour chaque article d'une ligne de la commande un des montants à part du formulaire qui ont une rangée en commun avec elle : celui de son rang parmi les articles de la ligne (`unit`), le plus précieux quand plusieurs l'ont (retouché, puis attribué, puis jamais touché, puis retiré à la main), à défaut le meilleur des autres : un plat de 10,01 € pour deux garde ses 5,01 € et 5,00 € à leur place quand l'un est retiré.

Un plat lu reçoit pour description ses choix (`options` du cœur) joints par « , », autant qu'il en tient dans les 200 caractères d'une description, coupés à une virgule ; un plat sans choix, un frais et une remise lus n'en ont pas.

Une ligne jamais retouchée prend le libellé, la description et le montant lus (un prix corrigé par une seconde capture), un plat garde ses membres, un frais ou une remise prend les cochés ; une ligne retouchée reste telle quelle.

Quand la lecture joint deux lignes en une (un doublon retiré par le total d'une capture ajoutée) ou relit une quantité plus basse, la ligne retouchée ou attribuée reste, à la place d'une ligne jamais touchée ou retirée à la main.

Seuls les plats sans montant à part déjà là arrivent à attribuer (`addedDishes`) ; une ligne que la lecture n'a plus s'en va, attribuée ou retouchée ; `removedDishes` et `removedCharges` ne comptent, pour le bandeau, que celles dont aucune rangée n'est plus lue (capture retirée), pas celles jointes à une autre ni d'une quantité relue plus basse.

Une ligne lue retirée à la main, ou toutes par « Remettre à parts égales », est gardée dans `receipt.dismissed` et ne revient pas avec une lecture suivante ; elle est oubliée quand plus aucune ligne lue ne la recoupe.

Les lignes lues viennent en tête, dans l'ordre de la commande (plats, frais, remises), puis celles tapées à la main, dans leur ordre.

Une lecture de plusieurs commandes mêlées ne change rien au formulaire ; une lecture où rien n'est reconnu retire toutes les lignes lues.

Les actions de la feuille désignent une ligne par son rang, qu'une lecture change en remettant les lignes lues en tête : l'écran applique une lecture feuille fermée.

Titre et date se remplissent quand le champ est vide ou dit encore ce qu'une lecture y a écrit (`receipt.title`, `receipt.date`), la date aussi quand elle est encore `today` avant toute lecture : une lecture progressive peut corriger ce qu'elle a rempli, jamais ce que la personne a tapé ou choisi, aujourd'hui compris ; seule une date changée avant toute lecture puis remise à aujourd'hui passe pour la date par défaut.

Le montant se remplit de même avec le montant avant remise de la commande, et remplace aussi un montant tapé qui vaut exactement ce qui a été payé, toutes remises et bon déduits (`paidFor`) ; un autre montant tapé reste.

Le montant lu (`receipt.orderAmount`, le Y de « Prendre Y ») ne compte que les remises que le formulaire garde : une remise lue retirée à la main en sort aussitôt, à son montant lu, et reste hors du montant d'une lecture suivante.

Tant que le montant est celui de la lecture, une remise lue qui quitte le formulaire (retirée à la main, avec sa capture, par « Remettre à parts égales » ou par le retour en dépense) s'en retire aussi (`lessDiscounts`), pour que le montant payé reste celui d'avant son départ ; un montant tapé ne bouge pas.

Exception : la capture d'un bon retirée seule, le total restant lu sur une autre, ramène la dépense à ce total, que le bon n'avait pas entamé, et le payé remonte d'autant, sur une dépense rouverte aussi ; un bon corrigé à la main suit la règle suivante.

Une remise lue dont la personne a changé le montant (montant tapé autre que le montant lu du marqueur `read`) garde, en partant, le payé qu'elle donnait (point 13 de la décision) : le montant devient celui de l'import (`receipt.ownAmount`, à la place de `receipt.amount`), et le bandeau propose le montant du ticket par « Prendre Y ».

Le montant de l'import (`amountOwner`) n'est remplacé par aucune lecture ni pris pour un total payé tapé : seules les remises lues qui arrivent, partent ou changent le déplacent, d'autant (`paidKept`), une remise tapée à la main ne changeant que le payé, comme sur tout montant tapé, si bien que le payé ne bouge plus, quels que soient l'ordre des départs et les captures retirées ou remises ; « Prendre Y » le rend à la lecture, et le taper le rend à la personne.

`ticketReducer` est `formReducer` avec cinq actions de plus : `assignAll` (« Partager les N à M ») donne aux cochés chaque plat sans membre, lu ou tapé ; `openItem` marque une ligne lue retouchée dès que sa feuille s'ouvre ; `takeReceiptAmount` (« Prendre Y ») prend le montant lu ; `reading` applique une lecture (`withReading`) ; `plain` ramène à une dépense ordinaire (`withoutReceipt`).

Après chaque action, un frais ou une remise lus et jamais retouchés suivent les cochés, à l'ajout comme au retrait (point 17 de la décision) ; une ligne lue remplacée par l'action `item` est retouchée ; décocher un membre le retire de toute ligne, retouchée ou non, comme dans toute saisie.

`dishesHeading` dit l'en-tête de la liste : le nombre de plats sans membre, lus ou tapés, et, dès qu'un montant à payer hors frais lus a quelqu'un, le nombre de cochés de « Partager les N à M », ou `allAssigned` ; rien sans plat lu ni plat à personne.

Un frais lu porte la marque de frais communs (`common`) dans le formulaire ; ce qui s'en enregistre dépend de la dépense ([depense-a-completer.md](depense-a-completer.md), Identifiant et frais communs).

Sur une dépense à compléter, `assignAll` et `dishesHeading` portent sur tous les montants à payer, lus ou tapés, et « Tout est attribué » ne se dit que si rien ni personne ne manque.

`totalBanner` dit l'état du total : toutes les lignes à payer du formulaire, lues ou tapées, attribuées ou non, et les montants tapés pour des membres dans une répartition par montants (`toPay`), contre le montant tapé (`typed`), par `totalCheck` du cœur ; et ce montant face au montant lu : celui du ticket, `entered` sans total lu (« le montant saisi »), ou `differs` avec les deux montants (« Montant tapé X, le ticket dit Y »).

`paidLine` donne la ligne « X payés, Y de remise » sous le montant dès que le formulaire porte une remise attribuée que le montant dépasse.

`capturesToKeep` donne les captures à garder, par leur rang dans la lecture : celles qui ne sont pas inutiles, jugées par la dernière lecture sur l'ensemble et jamais retenues d'une lecture à l'autre, les 10 premières au plus (`MAX_RECEIPT_CAPTURES`), avec leur nombre total, pour dire les utiles au-delà de 10 (`keptNote`) et les compter non gardées (`unkept`).

`withoutReceipt` ramène à une dépense ordinaire : les lignes lues et `receipt` retirés, titre, montant (moins les remises lues s'il est celui de la lecture), date, payeurs, cochés et lignes tapées gardés, en parts égales s'il ne reste rien à répartir par montants ; `readLines` compte les lignes lues pour la confirmation, `readLinesOn` celles lues sur une seule capture, qui partiraient avec elle.

« Remettre à parts égales » (`equalize`) vide aussi les lignes tapées : sa confirmation compte toutes les lignes, pas les seules lignes lues.

Le plafond de 100 montants à part se contrôle à l'enregistrement, comme pour toute saisie ([saisie.md](saisie.md), Montants à part et parts à virgule).

Tests : `ticketImport.test.ts` (couverture 100 %), sur une commande inventée de 65,18 € avant une remise de 8,00 € (montant payé gardé quand la remise part, lignes jointes, centimes d'un plat de deux articles), avec trois propriétés : une commande importée puis partagée retombe sur son montant et ses parts sur le montant payé, au centime ; une même lecture appliquée deux fois ne change rien de plus ; frais et remises jamais retouchés restent pour les seuls cochés, quels que soient les membres cochés et décochés.

## App : lecture sur l'étape de la dépense

Repères : `src/model/ticketCaptures.ts` (`capturesReducer`, `nextToRead`, `ticketBand`, `orderNames`, `readyToSplit`), `src/screens/useTicketReading.ts`, `src/ocr/ticketReader.ts`, `src/screens/TicketBand.tsx` (`ReceiptCard`, `ExpenseBand`, `SplitBand`), `OperationForm.tsx`, `SplitStep.tsx`.

La carte « Remplir depuis un ticket » (`ReceiptCard`), en tête de l'étape d'une nouvelle dépense, ouvre la galerie du téléphone (champ fichier caché, `accept="image/*"` et `multiple`) dans le toucher même, sans quoi Safari ne l'ouvre pas ; une galerie annulée ne change rien.

Le bandeau des captures prend la place de la carte dès qu'une capture est choisie, et « Modifier la dépense » n'a pas de carte ; le titre reste « Nouvelle dépense » pendant tout l'import.

Le lecteur de la page (`loadTicketReader`) s'importe à la première capture choisie, depuis le lecteur des tickets, hors de la coquille.

`useTicketReading` lit les captures une à une, dans l'ordre de la galerie, puis celles ajoutées par « + Ajouter » ; il garde les fichiers en mémoire de la page et arrête le worker et libère leurs adresses quand le formulaire se ferme.

Après chaque capture lue ou retirée, la commande se relit sur toutes les captures lues et la lecture s'applique au formulaire (`withReading`) avant l'affichage suivant : titre, montant, date et lignes se remplissent capture après capture, et restent modifiables pendant la lecture.

Le bandeau en haut de l'étape montre les vignettes et l'état de la lecture (`ticketBand`) : « Préparation de la lecture (2 Mo)… » avant la première capture quand le lecteur n'est pas encore sur le téléphone (`readerReady`), « Lecture… capture k sur n » avec sa barre, puis « N captures lues ».

Le bandeau reste en lecture tant que la lecture appliquée ne couvre pas toutes les captures, pour ne jamais dire « lue » sur des champs pas encore remplis.

Pour une capture ajoutée à une dépense enregistrée, `useTicketReading` reçoit les lectures gardées des autres (`kept`) : `readTicket` les place avant celles des captures ajoutées, sans jamais les relire, et `TicketCaptures.kept` donne leurs clés, oubliées à la première lecture qui vient sans elles.

Le lecteur et `ticketBand` ne comptent que les captures ajoutées : « Lecture… capture 2 sur 2 » après une capture gardée.

Une capture ajoutée non reconnue se retrouve par son rang parmi les ajoutées, les lectures gardées passant avant elles.

Une fois la commande lue, les deux bandeaux, de l'étape et de la répartition, ne disent que les captures que la dépense ne gardera pas (`keptNote`) : sans KV (`photos` du groupe faux), « Captures pas gardées sur cette instance. » ; toutes gardées, rien.

Une capture inutile (décision, point 13) se dit « Capture 3 : rien de nouveau, pas gardée. », et les captures utiles au-delà de 10 « 2 de plus pas gardées : 10 au plus par dépense. ».

À l'enregistrement, sur une instance qui garde les images seulement, les captures de `capturesToKeep` sont réduites par `keepCapture`, l'une après l'autre (chacune tient un canvas, que l'iPhone plafonne pour la page), chacune une fois, sa réduction gardée en mémoire pour un nouvel essai d'enregistrement, puis passées à `enqueue` ; les utiles au-delà de 10 et celles que le navigateur n'a pas pu réduire vont dans `unkept`.

Pendant l'enregistrement, les captures restent ce qu'elles sont : le formulaire, qui porte la carte et le bandeau, est inerte ([saisie.md](saisie.md), Deux étapes), et ni la galerie ni le retour en dépense ordinaire ne répondent.

Sur une instance sans KV, aucune capture n'est réduite ni envoyée : le serveur refuserait chacune, ce que les bandeaux ont déjà dit.

Le compte rendu des captures non gardées (`capturesNotKept` : refus, quota du jour, au-delà de 10, réduction impossible) s'affiche une fois dans un bandeau en bas de l'écran du groupe, jamais sur un formulaire, qui garde tout l'écran : « 1 capture sur 3 non gardée », « Les 2 captures non gardées » ou « Capture non gardée », puis « La dépense est enregistrée sans elle. » ou « sans elles. » ; le total compte les captures que la dépense devait garder, pas celles dites sans rien de nouveau.

Montré, le compte rendu est vidé (`dismissCapturesNotKept`) ; un compte rendu qui arrive pendant que le bandeau est à l'écran s'y ajoute, et le bandeau part au bout de 15 secondes (`useBand`).

Une même version peut se dire plusieurs fois, à chaque capture refusée l'une après l'autre, avec le même total : le bandeau réunit les comptes rendus d'une version sous son total avant de les additionner (`notKeptCount`).

Hors ligne sans le lecteur gardé, que ce soit sa lecture des captures qui ne se charge pas (`navigator.onLine` faux ; un navigateur qui se dit en ligne sans réseau voit « Lecture impossible ») ou le moteur qui rend `offline`, la lecture s'arrête, le bandeau compte les captures en attente, dit pourquoi et offre « Continuer sans le ticket » (`withoutReceipt`, avec la confirmation du retour en dépense quand des lignes lues partiraient) ; elle reprend quand le réseau revient, au passage seulement, pour qu'un navigateur qui se dit hors ligne ne relance pas la lecture sans fin.

Un lecteur en échec (`failed`), ou dont la lecture des captures ne se charge pas en ligne, arrête la lecture : « Lecture impossible sur ce téléphone », avec le même lien.

L'échec ou le téléchargement d'une capture retirée pendant sa lecture ne vaut ni pour les captures restantes ni pour un nouvel import : `trouble` et `prepare` portent la clé de leur capture.

Une capture où rien n'est reconnu, ou que le navigateur ne décode pas, sort de la lecture : seule, « Capture non valide » avec OK, qui ramène à une dépense ordinaire s'il ne reste aucune capture ; parmi d'autres, le bandeau le dit sous son état.

Des captures de plusieurs commandes mettent la lecture en pause, celles qui restent à lire attendant, chaque capture ne se lisant qu'une fois la commande relue sur les précédentes : grandes vignettes à croix, et un encadré qui nomme les commandes (`orderNames` : restaurant, sinon numéro, sinon total, le premier qui les distingue toutes, sinon le premier de chacune) ; le formulaire garde ce qu'il avait et « Passer à la répartition » reste grisé.

Retirer une capture compte les lignes lues sur elle seule (`readLinesOn`), que le bandeau dit une fois la commande relue ; retirer la dernière ramène à une dépense ordinaire.

Un montant tapé autre que le montant lu se dit dans le bandeau, « Montant tapé X, le ticket dit Y. », avec « Prendre Y » ; avec une remise, la ligne « X payés, Y de remise » s'affiche sous le montant (`paidLine`).

En dépense avec ticket, l'étape n'a pas de bouton d'enregistrement, les lignes lues se donnant à l'étape suivante : un seul bouton, « Passer à la répartition », actif une fois la lecture d'une seule commande appliquée (`readyToSplit`).

« Continuer sans le ticket », que le bandeau de l'étape offre pendant tout un import, en lecture, lu, à l'arrêt ou en pause sur plusieurs commandes, ramène à une dépense ordinaire : il demande confirmation quand des lignes lues partiraient dans une feuille du bas (« Retirer les 2 captures et les 7 lignes lues ? », « Ce que j'ai tapé reste dans la dépense. », « Retirer » ou « Garder le ticket »), puis applique `withoutReceipt` et oublie les captures.

Des captures choisies comptent comme une saisie commencée : fermer le formulaire demande « Abandonner cette saisie ? », la feuille disant « Les captures lues seront perdues. », et la mise à jour de l'app attend.

En dépense avec ticket, la répartition n'a pas d'onglets (point 6 de la décision) : les montants à part, sous un bandeau qui compare leur somme au montant (`SplitBand` sur `totalBanner` : « total contrôlé », « X de trop », « il manque X », « total non contrôlé »).

La liste des montants à part s'ouvre sur l'en-tête des plats (`dishesHeading`) : « N plats à attribuer », « Partager les N à M » dès qu'un plat a quelqu'un, « Tout est attribué ».

Un plat sans membre porte un « ? » et « à attribuer » ; « Ajouter » demande alors quoi en faire ([depense-a-completer.md](depense-a-completer.md), Question à l'enregistrement).

Des montants à part au-delà du montant bloquent l'enregistrement, « Corrige l'écart avant d'ajouter » sous le bandeau ; ce qui manque se partage entre les cochés, comme dans toute répartition par montants.

Tests : `ticketCaptures.test.ts` (couverture 100 %) ; `TicketImport.test.tsx`, le lecteur remplacé par un faux qui reconnaît chaque capture à son nom de fichier ; `depense-avec-ticket.spec.ts` dans Chromium et WebKit, sur une capture inventée dessinée par le navigateur du test (`tools/e2e/tests/receipt.ts`) et lue pour de vrai : titre et montant remplis, trois plats attribués, deux partagés, enregistrée telle que lue et ses parts au centime de `computeEffect` sur le détail.

Tests des captures gardées : `keptNote` dans `ticketImport.test.ts` ; `TicketImport.test.tsx` (bandeaux des deux étapes, capture inutile ni réduite ni envoyée, plafond de 10, capture envoyée avant la dépense qui la cite, instance sans KV qui n'en envoie aucune, réduction impossible dite par le bandeau de l'écran qui suit) ; `groupStore.test.ts` pour `unkept` ; `keptCaptures.test.ts` pour `notKeptCount` ; `depense-avec-ticket.spec.ts` relit la capture gardée par l'API, son JPEG et sa lecture aux boîtes en pixels du JPEG.

## App : répartition d'un import

Repères : `src/screens/SplitStep.tsx` (`Shares`), `src/screens/TicketBand.tsx` (`SplitBand`, `ReadOn`), `src/screens/ItemSheet.tsx`, `sheetCheck` de `src/model/ticketImport.ts`, `readPlace` de `src/model/ticketCaptures.ts`, décision [Import de ticket](../decisions/import-de-ticket.md).

La répartition d'un import montre, dans cet ordre : le rappel de la dépense, le bandeau des captures (vignettes, tuile « + », état du total), l'en-tête des plats, les montants à part, « Part de chacun » et « + Montant à part ou remise ».

Pas de champ par membre : les lignes sont la répartition. « Part de chacun », repliée, dit « reste X » (ce qui manque au total, 0,00 € quand il est contrôlé) ou « X de trop » en rouge ; dépliée, chaque coché et sa part, un montant tapé pour un membre avant l'import gardant sa croix.

L'erreur d'un membre (part à 0,00 €, montant manquant ou illisible) se dit sous son nom dans « Part de chacun », dépliée d'office, et qui le reste une fois l'erreur corrigée, rattachée au panneau, que le focus atteint à l'enregistrement refusé.

L'en-tête de la répartition ordinaire (reste, écart) n'y paraît que pour ce qui bloque l'enregistrement sans être dit ailleurs : des remises qui atteignent le montant, un reste à personne.

Au-delà du total, aucune ligne n'est marquée (point 11 de la décision) : le bandeau et « Part de chacun » disent l'écart.

Ce qui manque au total se dit dans le bandeau « va au reste, partagé entre les N », N comptant les cochés sans montant tapé ; sans aucun, le bandeau compare les sommes, l'en-tête disant le reste à personne.

La tuile « + » ouvre la galerie : la capture ajoutée se lit sur la répartition même, le bandeau de l'étape de la dépense y prenant la place du sien (lecture, hors ligne, deux commandes, avec leurs sorties) jusqu'à ce que la commande soit relue sur toutes les captures.

Pendant cette lecture, la liste est inerte (champ de formulaire désactivé), une lecture changeant les rangs des lignes que la feuille désigne, et rien ne s'enregistre, sur aucune des deux étapes (`waiting` de `useOperationForm`).

« Continuer sans le ticket » et sa confirmation valent sur les deux étapes, et y retirent tout le ticket, pas la seule capture ajoutée ; sur la répartition, le retour en dépense ordinaire rend les onglets.

La feuille d'une ligne lue dit où elle a été lue, « Lu sur la capture 2 » (« Lu sur les captures 1 et 2 »), et montre sa rangée découpée de la capture en mémoire, toute la largeur, ses options comprises (`readPlace` : la capture de plus petit rang, la boîte de la rangée lue, le nombre d'options, la taille de l'image lue) ; « Voir la capture » y ouvre la visionneuse (section suivante).

Le libellé d'une ligne lue changé dans sa feuille : « Le nom lu reste sur la capture ; le libellé se retouche comme pour tout montant à part. ».

Pendant un import, la feuille dit le total avec le montant tapé (`sheetCheck`) : « Avec 15,50 € : les lignes font le total. », « encore 6,00 € de trop », « il manque 4,50 €, qui va au reste » ; seulement quand le formulaire dépasse le total ou que le montant diffère de celui de la ligne, jamais pour une remise.

Tests : `ticketImport.test.ts` et `ticketCaptures.test.ts` (couverture 100 %) ; `TicketImport.test.tsx` (part de chacun, ce qui manque, feuille d'un plat, capture ajoutée sur la répartition) ; `useTicketReading.test.ts` pour ses deux gardes (formulaire fermé pendant le chargement du lecteur ; lecteur qui ne se charge pas, retenté avec le réseau) ; `depense-avec-ticket.spec.ts`, la ligne lue sur la capture dans la feuille et les parts dépliées égales à celles du détail.

## App : visionneuse pendant un import

Repères : `src/screens/CaptureViewer.tsx` (`CaptureViewing`), `src/screens/LineSheet.tsx`, `Thumbnails` et `ReadOn` de `src/screens/TicketBand.tsx`, `captureView`, `captureRemoval` et `frameKind` de `src/model/captureViewer.ts`, décision [Import de ticket](../decisions/import-de-ticket.md), point 23.

Les vignettes du bandeau s'ouvrent sur la visionneuse une fois les captures lues en une seule commande (`readyToSplit`) : celles de la répartition, et celles de l'étape de la dépense, où elles ne se touchent ni pendant la lecture ni pendant la pause de deux commandes.

La visionneuse est un dialogue modal natif sur tout l'écran, rendu hors du formulaire, qui montre une capture à la fois : les captures sont côte à côte dans une piste à défilement horizontal aimanté (`scroll-snap`), glissée au doigt, à la molette ou aux flèches du clavier (le focus laissé dans la capture quittée, devenue inerte, revient au dialogue), sans bibliothèque ; les points du haut mènent à une capture et la capture montrée se déduit de la position de la piste.

Les captures hors de l'écran sont `inert` : ni le focus ni un lecteur d'écran ne les atteignent.

Chaque capture est montrée à la largeur de l'écran (la colonne de l'app au plus), dans un SVG dont le `viewBox` est la taille de l'image lue : les boîtes des rangées s'y posent telles quelles, et une capture plus haute que la place défile verticalement, lisible sans zoom.

Chaque rangée de `captureView` y est encadrée selon `frameKind` : plat en vert, frais en jaune, total et sous-total en rouge, infos en bleu, « Déjà lu » en pointillé gris (couleurs des maquettes), remise en violet, pour ne pas se confondre avec un plat ; ces couleurs sont les mêmes dans les deux thèmes, la capture restant blanche ; le cadre d'un plat descend sur ses options, comme la rangée découpée de sa feuille.

Sous l'image, les lignes de `captureView` sont rangées par ce qu'elles ont été lues (`LineGroup`), dans cet ordre : infos, déjà lu, plats, frais, remises, total ; chaque groupe porte la couleur de ses cadres et son nom, et sert ainsi de légende, un groupe vide n'y étant pas.

Les infos tiennent sur une ligne (« Chez Paulette Burgers · Commande n° 4821 · 4 déc. »). Une autre ligne a son libellé, un mot gris quand il sert (« compté une fois », « 2 × 6,50 € », « 2 lignes » pour des montants inégaux) et son montant, celui d'une remise sans signe.

À côté du titre « Total », l'écart quand les lignes n'y tombent pas (« 6,00 € de trop » en rouge, « il manque 4,50 € ») ; une capture sans total ne le dit pas, le bandeau de la répartition le disant déjà.

Sous le libellé d'un plat, sa description en petit et en gris, sur deux lignes au plus (`description` de `captureView`) : celle de son premier montant à part, comme son libellé, ou ses choix lus quand aucun montant à part ne lui est rapproché (retiré à la main, ou description retouchée sur une dépense rouverte) ; deux plats de même nom s'y distinguent comme dans la répartition ; frais et remises n'en montrent pas.

Une ligne qui porte des montants à part s'ouvre au toucher sur la feuille du premier d'entre eux (`LineSheet`, la même que depuis la liste de la répartition, marquée retouchée de même), par-dessus la visionneuse, qui la retrouve à jour une fois la feuille fermée ; la feuille n'y offre pas « Voir la capture », la visionneuse étant dessous.

Pendant la relecture d'une commande, après un retrait, les lignes ne se touchent pas : une lecture change les rangs que la feuille désigne.

Depuis la feuille d'une ligne ouverte de la liste, « Voir la capture » ouvre la visionneuse sur la première capture où la ligne a été lue, par-dessus la feuille et sans rien à toucher (ni ligne, ni poubelle), la feuille gardant une ligne par son rang ; la fermer ramène à la feuille.

La poubelle de l'en-tête ouvre la feuille de retrait, à côté de la visionneuse et non dedans (React porterait sa fermeture jusqu'au dialogue qui la contiendrait) : « Retirer la capture 2 ? », les lignes lues sur elle seule (`captureRemoval`), « Leur montant (9,98 €) va au reste. », et, pour la dernière capture, que la dépense redevient une dépense sans ticket.

« Retirer la capture » passe par le retrait du bandeau (`readLinesOn`, puis la commande relue sur les captures restantes, ou le retour en dépense ordinaire pour la dernière) ; la visionneuse se place sur la capture d'avant (la nouvelle première quand la première est retirée), et se ferme quand il n'en reste aucune.

Pendant l'enregistrement, la visionneuse ne s'ouvre pas, le formulaire étant inerte ([saisie.md](saisie.md), Deux étapes).

Le dialogue, sa feuille de retrait et la feuille d'une ligne sont rendus côte à côte, chacun ouvert à son montage : le dernier ouvert est au-dessus, et la touche Échap ne ferme que lui.

Tests : `TicketImport.test.tsx`, sur une commande de deux captures du faux lecteur (cadres et lignes de chaque capture, flèches du clavier, ligne vers sa feuille et total relu, visionneuse ouverte depuis la feuille, retrait annulé puis fait, depuis l'étape de la dépense jusqu'au retour en dépense ordinaire, retrait sans effet pendant les réductions de l'enregistrement) ; `depense-avec-ticket.spec.ts` dans Chromium et WebKit, sur deux captures inventées de la même commande lues pour de vrai : ouverture sur la deuxième, à l'écran, glissement à la molette, ligne « compté une fois », ligne vers sa feuille, capture retirée et ce qui manque dans le bandeau.

## App : captures après coup (modèle)

Repères : `src/model/captureViewer.ts` (`captureView`, `captureRemoval`, `reopened`, `withSavedReading`, `capturesKept`, `captureAbsence`, `captureAdding`, `keptTicket`, `withAdded`, `keptAfterAdding`, `addedNote`, `savedReceiptReducer`, `captureRemovable`), décision [Import de ticket](../decisions/import-de-ticket.md).

Ce modèle, sans écran, travaille comme celui de l'import sur le `FormState` de la saisie et la lecture du cœur (`ReceiptReading`), chaque capture désignée par une clé (`captures`) : celle que l'import lui donne pendant la saisie, la version de la capture gardée ensuite.

`captureView` donne la visionneuse d'une capture : chaque rangée lue est encadrée selon ce qu'elle a été lue, plat, frais, remise, somme (total et sous-total) ou infos (restaurant, numéro, date), et « Déjà lu » quand sa ligne a été comptée sur une autre capture (`alreadyRead` du cœur).

Un restaurant, un numéro ou une date qu'une capture utile placée avant dans la lecture montre déjà, au même texte (au même jour pour une date), n'est ni encadré ni listé : c'est l'en-tête fixe qu'une plateforme répète sur chaque capture.

La liste donne le restaurant, le numéro et la date, puis les autres rangées dans leur ordre ; son nombre de lignes est le N de « N lignes ».

`check` est l'état du total de `totalBanner` (« 6,00 € de trop ») : présent dès que le formulaire porte `receipt`, pendant un import comme sur une dépense rouverte par `reopened`.

Une ligne de la commande y dit ce que le formulaire en dit maintenant, libellé et montant saisis et non lus (un prix corrigé à la main n'y est pas marqué), et les rangs des montants à part qui la portent (`items`), retrouvés par la capture et la rangée de leur marqueur `read` ; un rang ouvre la feuille de son montant à part.

Un plat de plusieurs articles donne une seule ligne, à la somme de ses montants à part, avec leur nombre et leur montant quand ils sont tous égaux (« Gyoza 2 × 6,50 € »).

Une ligne lue retirée à la main reste dans la liste, à son libellé lu, sans montant ni rang.

Une somme donne le montant que la commande a retenu, l'autre lecture du total quand c'est elle qui fait retomber les lignes, et le montant lu sur la rangée hors d'une commande.

`captureRemoval` donne la feuille de retrait d'une capture : les lignes lues sur cette seule capture, une par ligne de la commande quelle que soit sa quantité, dans l'ordre du formulaire ; `toRest` la somme de celles à payer, qui va au reste (« Leur montant (9,98 €) va au reste »), `discounts` celle des remises ; une ligne vue aussi sur une autre capture reste.

`reopened` rapproche une dépense enregistrée avec ses captures, rouverte par `editForm`, de la lecture de ses captures gardées : chaque montant à part est rapproché d'un article d'une ligne lue de même rubrique (une remise d'une remise, un montant à payer d'un plat ou d'un frais) et de même libellé, espaces de bord ignorés.

La description compte comme le libellé : un montant à part n'est rapproché que d'une ligne de même description (aucune des deux, ou la même), pour que deux plats de même nom et même prix aux choix différents ne se croisent pas, même quand la capture de l'un n'est pas encore chargée (hors ligne).

Le montant départage deux montants à part de même libellé et même description : une première passe rapproche les articles des montants à part de même montant, une seconde les articles restants de tout montant à part de même libellé et même description.

Un libellé ou une description retouchés ne se rapprochent pas, leur ligne reste tapée.

Une ligne tapée au libellé et à la description d'une ligne lue retirée à la main est rapprochée de cette ligne, et part avec sa capture si on la retire.

Un montant à part rapproché est lu et retouché : une lecture suivante le garde tel quel, et un frais ou une remise ne suit plus les cochés.

Les montants à part gardent leur ordre, si bien qu'une dépense rouverte puis enregistrée sans changement dit la même chose (`hasChanged` faux) ; un formulaire qui porte déjà `receipt` est rendu tel quel.

Un article lu que rien ne rapproche a été retiré à la main : il entre dans `receipt.dismissed` et ne revient pas avec une lecture suivante ; une remise ainsi retirée sort du montant lu (`receipt.orderAmount`).

Un montant enregistré égal au montant lu passe pour celui de la lecture (`receipt.amount`) : une remise lue qui quitte ensuite le formulaire, retirée à la main ou avec sa capture (bon excepté si le total reste lu), s'en retire, pour que le montant payé reste celui d'avant son départ, comme pendant l'import, une remise enregistrée à un autre montant que le lu comprise.

Un montant enregistré égal à ce qui a été payé (`paidFor`), que des remises du formulaire entament, est tenu pour le montant de l'import gardé après le départ d'une remise corrigée (`receipt.ownAmount`), qu'aucune lecture ne remplace, même s'il a pu être tapé : la dépense enregistrée ne distingue pas les deux, et une correction voulue l'emporte sur un total payé retapé alors que la remise lue était encore là.

Un montant ainsi tenu pour celui de la lecture est remplacé par une lecture suivante qui lit un autre montant avant remise.

Le rapprochement n'est pas enregistré : il se refait à chaque ouverture.

`withSavedReading` applique à une dépense enregistrée une lecture de ses captures changées (une capture ajoutée, lue avec les lectures gardées des autres sans les relire, ou une retirée) : `withReading`, sans jamais remplacer la date enregistrée, la date du jour n'étant pas une date par défaut sur une dépense déjà enregistrée.

Une répartition par parts le reste après cette lecture, que `withReading` met en répartition par montants : le reste se partagerait sinon à parts égales au lieu des parts enregistrées.

Avant cette lecture, une ligne lue pour la première fois prend un montant à part tapé de même rubrique, libellé et montant, celui de même description d'abord, sinon un autre quelle que soit sa description, plutôt que de venir en double ; sinon elle arrive nouvelle, un plat à attribuer.

Les lignes lues reviennent en tête du formulaire, dans l'ordre de la commande, comme après toute lecture : une capture qui n'apporte rien peut changer l'ordre des montants à part.

`capturesKept` dit les captures qu'une dépense garde après un ajout ou un retrait : celles gardées avant, dans leur ordre, puis les ajoutées, chacune gardée si la lecture ne la dit pas inutile (toutes ses lignes sur une autre capture gardée, jugé sur l'ensemble, gardées comprises), les 10 premières au plus ; `leaving` les gardées qui sortent de la version, `useful` le nombre des utiles.

Au-delà de 10 captures utiles, une capture ajoutée est lue et ses lignes entrent dans le formulaire, mais elle n'est pas gardée ; `useful` permet de le dire (« 10 captures sur 11 gardées »).

Au-delà de 10 captures utiles, les captures gardées restent toutes, une inutile comprise : la capture qui montre ses lignes peut être de celles que le plafond laisse ; `overCap` compte les utiles laissées.

La lecture passée à `capturesKept` lit les captures gardées d'abord, puis les ajoutées, pour qu'à égalité la première gardée reste ; une capture gardée absente de la lecture (octets perdus ou pas encore là) n'est pas jugée et reste, jusqu'à son retrait à la main.

`captureAbsence` dit si une capture gardée qui ne se montre pas manque pour un temps ou pour de bon : hors ligne, pour un temps ; introuvable (`404 capture_not_found`) depuis moins de 10 minutes, pour un temps, KV pouvant dire absente une clé écrite ailleurs ; introuvable depuis plus longtemps, ou illisible, pour de bon.

Les 10 minutes se comptent depuis le premier 404 que le téléphone a vu pour cette capture (`missingSince`), sur sa propre horloge : l'heure d'enregistrement de la version (`recordedAt`) est posée à la saisie, hors ligne peut-être, bien avant l'envoi des captures, par l'horloge d'un autre téléphone.

`keptTicket` donne les captures gardées d'une dépense comme l'import tient les siennes (`TicketCaptures`), dans l'ordre de la version, depuis ce que le téléphone a de chacune : sa lecture gardée et la taille de son image ; la taille tient lieu de la lecture d'image (`ocr`), qu'une capture gardée n'a plus, et la commande se relit des seules lectures (`readReceiptOrder`) ; `kept` y porte toutes leurs clés.

`withAdded` réunit pendant un ajout les captures gardées et celles de l'import, les gardées d'abord, comme les bandeaux et la visionneuse les montrent : la lecture est celle des ajoutées, qui lit les gardées avec elles, ou celle des gardées seules tant que rien n'est lu.

`keptAfterAdding` dit ce que l'enregistrement gardera après un ajout : `capturesKept` sur l'ensemble, gardées comprises, et les rangs dans le bandeau des captures que la lecture dit inutiles, une gardée comme une ajoutée ; rien sans capture ajoutée, une dépense enregistrée gardant déjà ses captures.

`addedNote` dit ce qu'une capture ajoutée apporte : ses rangs dans le bandeau et le nombre de lignes de la commande lues sur les seules ajoutées (« Capture 2 ajoutée : 3 lignes nouvelles. »), sans une ligne déjà tapée à la main que l'ajout reprend.

Une ligne tapée que reprend une capture ajoutée est marquée `adopted` : quand plus aucune ligne lue ne la porte, la capture partie, elle redevient tapée, en tête des lignes tapées (la reprise l'avait rangée parmi les lues), au lieu de partir avec elle ; la marque n'est jamais enregistrée.

Les captures ajoutées parties sans « Prendre » ni ligne retouchée entre-temps, le montant et les parts reviennent au centime à ceux d'avant l'ajout ; après « Prendre », le montant pris est celui de la lecture et suit la règle de l'import : une remise lue sur une capture ajoutée qui part en sort, ce qui a été payé reste.

`savedReceiptReducer` étend celui de l'import aux captures gardées : `reopen` rapproche la dépense de la lecture de ses captures (`reopened`), et `removeCapture` retire une capture des captures citées en relisant la commande sur les restantes (`withSavedReading`), les lignes lues sur elle seule partant et leur montant allant au reste ; la dernière retirée, la dépense redevient ordinaire (`withoutReceipt`) ; `addedReading` applique la lecture d'un ajout, ou celle des gardées seules quand l'ajout est annulé (`withSavedReading`).

Sur une dépense déjà rapprochée, la lecture d'autres captures qui arrive ensuite (`rematched`) garde telles quelles les lignes déjà lues, gardées ou retirées à la main, avec les sources que la nouvelle lecture leur ajoute, jamais retirées : une ligne renommée depuis reste lue, et une lecture de moins de captures n'oublie rien ; seules les lignes lues pour la première fois se rapprochent comme à la réouverture.

Le montant tenu pour celui de la lecture (`receipt.amount`) ou pour celui de l'import (`receipt.ownAmount`) se décide alors comme dans `reopened`, une fois la lecture du total arrivée : une remise corrigée à la main puis retirée avec sa capture laisse le payé corrigé, quel que soit l'ordre d'arrivée des lectures.

Le montant de l'import, une fois reconnu, ne change plus, et le montant n'est plus tenu pour celui de la lecture, même quand une lecture de moins de captures donne le même ; le montant de la lecture d'une partie des captures, lui, se rapproche de nouveau quand une autre capture change le montant de la commande, sans quoi le total lu seul passerait pour le montant de toute la commande ; une lecture de moins de captures qu'une ligne n'a été lue, une capture rechargée sans sa lecture, ne le change pas.

Seules les remises de la lecture qui arrive, retirées à la main, viennent en moins du montant lu, comme dans `reopened`.

`captureRemovable` refuse tout retrait tant qu'une capture citée peut encore apporter sa lecture (pas encore chargée, hors ligne sans elle, introuvable depuis peu) : sans elle, on ne sait pas quelles lignes de la capture retirée se lisent aussi ailleurs et restent ; une capture perdue pour de bon ne l'apportera jamais et ne retient pas les autres.

`captureAdding` dit si une capture peut s'ajouter à une dépense enregistrée : refusé tant qu'une capture gardée manque pour un temps, sa lecture étant nécessaire à la fusion ; permis sinon, avec les clés des captures perdues pour de bon (`lost`), que l'avertissement propose de retirer.

Tests : `captureViewer.test.ts` (couverture 100 %), sur une commande inventée en deux captures lues par `readReceiptOrder` et une commande d'un plat commandé deux fois, avec une propriété : une dépense importée, partagée de toutes les façons entre les cochés, avec ou sans reste partagé par parts, enregistrée, rouverte et relue sur les mêmes captures garde chaque part et le montant payé au centime et n'apporte aucune ligne nouvelle.

Une seconde propriété : la capture A ou la B retirée d'une dépense rouverte, partagée de toutes les façons, ce qui a été payé reste, la somme des parts lui reste égale, et les lignes qui restent sont celles lues aussi sur l'autre capture, avec leurs membres et leur montant.

## App : captures d'une dépense enregistrée dans Modifier

Repères : `src/screens/useKeptCaptures.ts`, `KeptBand` et `KeptNotes` de `src/screens/TicketBand.tsx`, `Absent` de `src/screens/CaptureViewer.tsx`, `src/screens/OperationForm.tsx`, `src/screens/FormFrame.tsx`, `captureMissingSince` de `src/storage/device.ts`, décision [Import de ticket](../decisions/import-de-ticket.md), points 31, 32 et 35.

« Modifier la dépense » d'une version qui cite des captures charge chacune par `GroupView.loadCapture` (cache des captures, puis réseau), toutes ensemble à l'ouverture ; les versions chargées sont celles de l'ouverture, et le bandeau comme la lecture ne montrent que celles que la dépense cite encore.

Chaque lecture qui arrive est rapprochée des lignes (`reopen`) : la dépense se rouvre en mode import, lignes lues marquées, sans rien changer à ce qui sera enregistré.

L'étape de la dépense montre le bandeau des captures gardées (`KeptBand`) : vignettes, « 2 captures de la commande », « gardées avec la dépense », et le compte de celles qui manquent : hors ligne (« 1 visible une fois en ligne »), introuvables depuis peu (« 1 attendue d'ici quelques minutes »), ou pour de bon (« 1 perdue, à retirer », « 1 perdue » quand une autre capture retient le retrait) ; sa carte de répartition et ses boutons restent ceux d'une dépense.

Le bandeau des captures gardées offre « + Ajouter » quand `captureAdding` le permet, « Ajout possible une fois toutes les captures visibles » tant qu'une capture manque pour un temps ; rien sur une répartition par parts, dont l'étape n'a pas de bandeau des captures où lire l'ajout.

Une vignette ouvre la visionneuse de l'import sur les captures gardées ; sur la répartition par montants, le bandeau de l'import y reste, avec « + Ajouter » comme sur l'étape, et, hors ajout, sans dire ce que l'enregistrement gardera des captures, déjà gardées ; la répartition par parts garde ses onglets et n'a pas de bandeau.

« + Ajouter » ouvre la galerie ; quand des captures gardées sont perdues pour de bon, une feuille le précède (« Retirer la capture 2 ? ») : « Retirer et ajouter » les retire (feuille de retrait passée) puis ouvre la galerie, « Ajouter sans la retirer » l'ouvre seulement, « Annuler » n'ajoute rien ; si toutes les gardées sont retirées ainsi, la capture choisie fait un import ordinaire.

Les captures choisies se lisent avec les lectures gardées (`kept` de `useTicketReading`) et la répartition s'ouvre dès qu'elles sont choisies : le bandeau de l'étape de la dépense y dit la lecture en cours, puis le bandeau de la répartition montre gardées et ajoutées (`withAdded`), la lecture s'appliquant par `addedReading`.

Ce bandeau dit alors ce que la capture apporte (`addedNote`), ce que l'enregistrement gardera sur l'ensemble (`keptAfterAdding`, « Capture 1 : rien de nouveau, pas gardée. » pour une gardée devenue inutile), le montant tapé gardé face au total lu (« Montant tapé 55,20 €, le ticket dit 65,18 €. », « Prendre 65,18 € ») et les captures choisies non valides.

Quand le montant tapé diffère du total lu, la ligne « Montant tapé 55,20 €, le ticket dit 65,18 €. » avec « Prendre » dit seule l'écart : sous l'en-tête « 2 captures · 9,98 € de trop », la phrase des sommes (« les montants à part font… ») ne s'ajoute pas.

Pendant un ajout, une capture gardée ne se retire pas (ni croix ni poubelle), seules les ajoutées.

Hors ligne sans lecteur, « Annuler l'ajout » remplace « Continuer sans le ticket » et retire les captures ajoutées, la commande relue sur les gardées seules.

À l'enregistrement, les captures gardées que la lecture dit inutiles (`leaving` de `capturesKept`) sortent de la version avant sa mise en file (`FormFrame`), les ajoutées utiles sont réduites et mises en file après les gardées, et celles au-delà de 10 utiles sont lues sans être gardées.

Une capture absente se montre dans la visionneuse par sa raison, à la place de l'image : « Visible une fois en ligne » hors ligne, « Capture introuvable » (avec « Envoyée il y a peu » tant que l'absence est passagère), « Capture illisible » ; sa liste reste quand sa lecture est là, et une capture perdue pour de bon offre « Elle ne reviendra pas » et « Retirer la capture » quand le retrait est permis.

Le retrait passe par la feuille de l'import (`captureRemoval`) puis `removeCapture`, et la version enregistrée ne cite plus la capture ; la poubelle de la visionneuse et « Retirer la capture » n'y sont offerts que quand `captureRemovable` le permet.

Une version qui ne change que ses captures compte comme un changement (`hasChanged`) : la quitter demande « Abandonner cette saisie ? », et la mise à jour de l'app attend.

Au retour du réseau, les captures qui manquaient pour un temps se rechargent ; une capture introuvable depuis peu se redemande chaque minute, la dernière fois à la fin de ses 10 minutes, où un dernier 404 la dit perdue.

Chaque chargement d'une capture est numéroté : dès qu'un chargement plus récent est parti, la réponse d'un plus ancien est jetée, pour qu'un échec ancien ne remplace pas une capture montrée.

`captureMissingSince` retient le premier 404 de chaque capture dans le stockage local du téléphone (`la-pince:captures-missing`, clé `opération/version`, les 100 plus récents), en mémoire quand le stockage est refusé ; une capture revue entière l'oublie.

Une image servie comme JPEG dont la taille ne se lit pas compte comme illisible, sa lecture gardée pour la liste et le rapprochement ; une capture que le chargeur dit illisible n'a pas de lecture.

Sur une instance sans KV (`photos` absent du groupe, ou une capture qui répond `disabled`), ni bandeau ni visionneuse, et la dépense s'enregistre en citant ses captures comme avant.

Tests : `KeptCaptures.test.tsx` (bandeau, visionneuse et feuille d'une ligne, retrait puis « Abandonner cette saisie ? » puis version sans la capture, hors ligne puis réseau revenu, aucun retrait tant qu'une lecture manque, introuvable depuis 20 minutes et retrait proposé, illisible et introuvable passager, capture redemandée et montrée, instance sans KV) ; `captures.spec.ts` dans Chromium et WebKit : dépense posée par l'API avec deux captures inventées lues pour de vrai, ouverte dans Modifier sur un autre navigateur, en ligne puis hors ligne (servie par le cache), capture 2 retirée et version relue par l'API.

Tests de l'ajout dans `KeptCaptures.test.tsx` : ajout lu avec ses lignes nouvelles, ajout qui n'apporte rien, capture ajoutée lue puis retirée, « Annuler l'ajout » hors ligne, capture ajoutée non valide, ajout refusé, capture perdue retirée ou non avant l'ajout.

Un second scénario de `captures.spec.ts` pose une dépense avec le haut de la commande seul, au montant de ses plats ; un autre navigateur y ajoute le bas, lu par le vrai lecteur : 3 lignes nouvelles, « Prendre 65,18 € », les frites attribuées, la version relue par l'API cite les deux captures dans l'ordre et garde les lignes enregistrées, et le premier navigateur, ouvert avant, voit les deux captures.
