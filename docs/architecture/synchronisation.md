# Synchronisation hors ligne

Chronologie d'une dépense saisie dans le métro, sans réseau :

1. Le téléphone crée l'opération avec un identifiant tiré sur place, calcule son effet, l'affiche et la range dans la file d'envoi (IndexedDB).

2. Au retour du réseau, la file envoie l'opération ; un envoi rejoué avec le même identifiant ne crée pas de doublon.

3. Le serveur valide chaque version avec les schémas du cœur, refuse l'incohérent version par version, puis enregistre chaque nouvelle version avec la valeur suivante d'un compteur croissant (`seq`) et répond pour chacune.

4. Les autres téléphones demandent ce qui a changé depuis le dernier compteur reçu et mettent leur copie locale à jour.

## Principes

Chaque téléphone garde tout le groupe en local (de l'ordre de 75 Ko par an, au jugé) et calcule tout lui-même.

Le serveur garde toutes les versions de chaque opération ; la dernière arrivée au serveur gagne, jamais l'horloge du téléphone ; l'historique permet de rattraper une modification écrasée.

Une suppression est un marquage, synchronisé comme une modification.

Les modifications concurrentes d'une même opération sont rares (usage fait d'ajouts indépendants) : pas de fusion automatique (CRDT), écartée pour sa complexité.

## Contrat

Le contrat vit dans `packages/core`, lu par le téléphone comme par le serveur. Ce que le serveur accepte est strict (`z.strictObject` : un champ inconnu fait refuser la requête), sauf la requête de lecture des changements et l'abonnement transmis par le navigateur (`pushSubscriptionSchema`), qui l'ignorent.

Ce que l'app lit est strict aussi, sauf le groupe et ses membres et chaque version d'une opération lue dans les changements (`changeSchema`, à sa racine seulement : la saisie `entry` reste stricte, et une saisie d'une `version` inconnue fait toujours refuser toute la page de changements, le téléphone gardant sa copie) (`z.object` : un champ inconnu est retiré ; une version qui porte à la fois une saisie et la marque de suppression reste refusée) : un serveur déployé à chaque fusion (décision [Déploiement à chaque fusion](../decisions/deploiement-continu.md)) sert encore un téléphone resté sur la version précédente de l'app, qui refuse comme hors contrat toute autre réponse portant un champ qu'elle ne connaît pas.

Toute évolution du format se pense donc pour l'app de la version d'avant (déduit du code, non observé).

Tout champ ajouté plus tard à une lecture est facultatif : la copie du groupe gardée sur le téléphone repasse par le schéma de lecture, et une copie enregistrée avant le champ, qui ne s'y lirait plus, serait effacée.

### Opération envoyée

Repères : `operationSchema`, une version de l'opération.

Identifiant de l'opération, identifiant de la version (tiré sur le téléphone à chaque modification), titre, jour (`YYYY-MM-DD`, jamais une heure), auteur facultatif, puis soit la saisie avec un emoji facultatif (`emoji`), soit le marquage `deleted: true`, sans emoji.

Heure d'enregistrement facultative (`recordedAt`), sur une saisie comme sur une suppression : l'instant UTC où le téléphone a enregistré la version, au format de `new Date().toISOString()`, posé par le téléphone parce qu'une modification faite hors ligne arrive plus tard au serveur. Les versions écrites avant ce champ n'en ont pas ; l'import pose l'heure de saisie dans Tricount quand l'export la donne, jamais sur une suppression ([import-tricount.md](import-tricount.md)). Elle est seulement affichée, jamais calculée : une horloge fausse donne une heure fausse, jamais un montant faux.

Version restaurée facultative (`restoredFrom`), sur une saisie seulement : l'identifiant de la version qu'une restauration recopie, pour que l'historique distingue une restauration d'une modification faite à la main qui revient à un état ancien. Le serveur ne vérifie pas qu'il désigne une version de la même opération : une version mal citée ne change aucun montant.

Captures facultatives (`captures`), sur une dépense seulement : les références des captures d'un ticket gardées avec la version, envoyées avant elle ([ticket.md](ticket.md), sections « Contrat et serveur : captures gardées » et « App : file d'envoi des captures »).

Étiquettes facultatives (`tags`), sur une dépense seulement : l'identifiant de chaque type vers celui de son étiquette, une par type, jamais contrôlées contre le groupe ([etiquettes.md](etiquettes.md), section « Étiquettes d'une dépense »).

Dépense d'origine facultative (`refundOf`), sur un revenu seulement et jamais lui-même (`invalid_operation` sinon) : l'identifiant de la dépense dont il rend de l'argent. Le serveur ne vérifie pas qu'elle existe : elle peut attendre dans la file d'un autre téléphone. À la lecture, un lien mal formé est retiré sans refuser la version.

Seul le téléphone lit un revenu comme supprimé avec sa dépense (`splitOperations`, `src/model/group.ts`), sur les versions courantes, file d'envoi comprise : le serveur garde et rend les deux telles quelles. Une dépense absente de la copie laisse compter le revenu.

Une app d'avant les revenus refuse entière la page de changements qui en contient un : elle garde sa copie et sa file, continue d'envoyer, montre l'erreur de lecture et relit tout une fois à jour (`previousApp.test.ts`, son schéma figé dans le test).

Les identifiants s'écrivent en lettres ASCII, chiffres, `-` et `_` : un caractère qu'UTF-8 ne porte pas reviendrait changé du stockage et déplacerait le centime restant.

Départ facultatif (`basedOn`), sur une dépense seulement et jamais avec `restoredFrom` (`answer_not_on_expense`) : la version dont part une réponse à une dépense à compléter, et laquelle de ses deux formes le téléphone avait sous les yeux, telle qu'envoyée (`sent`) ou telle que le serveur l'a écrite (`written`). Il n'est jamais écrit dans le contenu ni servi à la lecture. Quand l'app l'envoie : [depense-a-completer.md](depense-a-completer.md), section « Réponse envoyée ».

### Envoi

Repères : `operationBatchSchema`, réponse `operationBatchResponseSchema`.

Versions écrites dans l'ordre reçu, plafonnées par requête (`MAX_BATCH_REVISIONS`), chacune jugée seule et répondue dans le même ordre : écrite avec son `seq`, renvoi (`duplicate`) d'une version déjà reçue avec le même contenu, ou refusée avec son motif (`rejectionReasonSchema` : saisie hors schéma, membre hors du groupe selon `unknownMembers`, opération d'un autre groupe, identifiant de version déjà reçu avec un autre contenu).

Une réponse qui ne s'additionne pas est refusée par `not_added` avec son `conflict` ; seule une version qui porte `basedOn` peut recevoir ce motif, une app qui ne l'envoie pas refusant toute réponse qui en porte un inconnu. Un conflit d'un genre ou d'une forme que l'app ne connaît pas se lit `other`, pour ne pas bloquer sa file.

La file d'envoi retire la version dans les trois cas : aucune ne bloque les suivantes. Seuls un corps illisible ou une version sans identifiant lisible font refuser le lot entier (`invalid_request`).

Une ancienne version qui arrive pour la première fois après une plus récente l'emporte : la file d'envoi l'évite en envoyant ses versions dans l'ordre, une requête à la fois, sans fusionner une version non acquittée.

Une version que le serveur a écrite et que la file n'a pas encore rendue s'affiche telle que le serveur l'a écrite, réponses des autres comprises (`overlay`, `src/model/group.ts`) ; celles que la file porte après elle la recouvrent.

Le téléphone fait le contrôle des membres avant de mettre une opération en file. Il affiche la copie du serveur recouverte des versions encore en file : une version refusée sort de la file et son opération revient à la copie du serveur.

Le curseur n'avance que par la lecture des changements, jamais par le `seq` d'une réponse `written`, qui peut suivre des changements pas encore lus.

### Lecture

Repères : `changesQuerySchema`, `changesResponseSchema`.

Chaque version écrite depuis le curseur, avec son `seq` et le `createdSeq` de sa première version (ordre de saisie, stable quand l'opération change), par `seq` croissant, plafonnée par page (`MAX_CHANGES`), le curseur suivant et `hasMore` ; `pageFollowsQuery` contrôle qu'une page répond à sa requête (rien au curseur demandé ou avant, même curseur rendu quand rien n'a changé).

Des soldes calculés avant d'avoir lu une page à `hasMore: false` oublient des opérations : le téléphone lit jusque-là.

Une opération changée plusieurs fois arrive en autant de versions, au besoin sur plusieurs pages, dans l'ordre où le serveur les a écrites : la dernière lue est sa version courante. Un téléphone qui ne garde que la dernière version lue de chaque opération reste donc juste, son curseur et sa révision suivant le dernier `seq` lu (test du magasin, `groupStore.test.ts`).

Une heure d'enregistrement ou une version restaurée mal formée est retirée à la lecture sans refuser la page, comme un emoji d'un genre inconnu : aucun calcul ne les lit.

`MAX_CHANGES` ne grandit pas : un téléphone resté sur une version précédente de l'app n'envoie pas `limit`, et refuserait une page plus longue que son propre plafond.

Au-delà de 0, le téléphone donne avec son curseur la version reçue sous ce `seq` (`revision`) ; le serveur répond `409 unknown_cursor` quand le groupe n'a plus cette version sous ce `seq`, ce qui arrive après une restauration de la base à un instant antérieur : le compteur, gardé dans la base par SQLite, revient en arrière avec elle, et les `seq` d'après l'instant restauré sont redonnés à d'autres versions.

Le téléphone abandonne alors sa copie, les opérations perdues par le serveur disparaissant aussi chez lui, et relit depuis 0 ; sa file d'envoi est gardée (décision [Détection d'une base restaurée](../decisions/base-restauree.md)). Un curseur au-delà du dernier changement du groupe reçoit le même `409 unknown_cursor`.

La vérification coûte au serveur une lecture par clé primaire à chaque lecture des changements ; un curseur au-delà de 0 sans sa révision est refusé en `invalid_request`, toutes les versions de l'app mises en ligne l'envoyant, de même qu'une révision avec le curseur 0.

L'outil d'import envoie de même la révision de son curseur en lisant ses pages.

### Base restaurée

**Limites connues de la détection d'une base restaurée** (déduites du code, non mesurées, jugées négligeables dans la décision) :

- Une version perdue que la file d'un autre téléphone renverrait, et qui retomberait exactement sur le `seq` du curseur d'un téléphone, passerait la vérification.
- Une version acceptée par le serveur puis effacée par une restauration faite avant la relecture qui suit l'envoi sort quand même de la file d'envoi, et se perd.
- Un réimport après restauration recrée encore le curseur d'un téléphone si des téléphones ont écrit pendant l'import, en même nombre dans l'historique perdu et dans le nouveau (compteur commun à tous les groupes), la chaîne des identifiants de l'import partant de l'état lu à son début ; le contrôle de relecture de l'import échouerait alors sur l'historique perdu.

### Erreurs

`busy` (503), à l'envoi seulement : des réponses restent à juger après trois passes, ce qui est écrit l'étant pour de bon. Le téléphone garde tout son lot et le renvoie, comme pour toute panne du serveur.

Erreurs d'une requête entière (`apiErrorSchema`) : `invalid_request`, `group_not_found`, et `unknown_cursor` à la lecture des changements ; chaque fonction décrit les siennes dans son fichier.

## Serveur

Le serveur garde dans D1 (`apps/server/src/schema.ts`, migrations dans `apps/server/drizzle/`) :

- `revisions` : chaque version reçue, en JSON aux clés triées, sous un `seq` `AUTOINCREMENT` commun à tous les groupes, redonné seulement après une restauration de la base à un instant antérieur, et un identifiant de version unique.
- `operations` : état courant de chaque opération (sa dernière version, son `seq` et son `createdSeq`) ; un identifiant d'opération appartient à un seul groupe.

La lecture des changements lit `revisions` par son index `revisions_changes` (groupe, `seq`), jointe à `operations` pour le `createdSeq`. L'index `operations_changes` n'est lu par aucune requête ; il est gardé pour que revenir à la seule version courante ne change que la requête.

Les autres tables sont décrites avec leur fonction : `groups` et `members` dans [groupe.md](groupe.md), `group_emoji` dans [emoji.md](emoji.md), `tag_types` et `tags` dans [etiquettes.md](etiquettes.md), `subscriptions` dans [notifications.md](notifications.md), `reminders` dans [depense-a-completer.md](depense-a-completer.md).

Une version et l'état courant de son opération s'écrivent dans un seul lot D1, qui est une transaction (`apps/server/src/store.ts`). Les gardes vivent dans les instructions, pas dans la lecture qui les précède : la version n'est insérée que si son identifiant est nouveau et son opération n'appartient pas à un autre groupe, et l'état courant ne bouge que si la version vient d'être insérée (`changes()`).

Deux requêtes qui envoient la même version en même temps n'en écrivent qu'une, et un renvoi ne ramène jamais une opération à une version plus ancienne.

Une version qu'une requête concurrente a prise entre la lecture et l'écriture est rejugée sur une lecture fraîche : elle reçoit la réponse qu'elle aurait eue en arrivant après.

### Réponse à une dépense à compléter

Repères : `decideRevisions` (`apps/server/src/revisions.ts`), `settleBatch` (`apps/server/src/store.ts`) ; ce qui s'additionne est dit par `mergeRevision` ([depense-a-completer.md](depense-a-completer.md)).

Une version qui porte `basedOn` est ajoutée à l'état courant de sa dépense, celui que les versions précédentes du même lot lui ont laissé ; toute autre version le remplace.

Le départ se cherche parmi les versions de la base et celles du lot, refusées comprises (forme `sent` seulement) ; introuvable, d'une autre opération ou sans saisie, il donne `unknown_base`.

`revisions.received` garde la version telle que reçue quand elle diffère de celle écrite (`content`), vide sinon ; un renvoi se reconnaît à elle. `revisions.received_at` est l'heure de réception en secondes Unix, vide pour les versions écrites avant la colonne ; seuls les rappels automatiques la lisent ([depense-a-completer.md](depense-a-completer.md), section Rappels).

Une réponse ne s'insère que si l'état courant est toujours la version à laquelle elle a été comparée (`onto`), garde tenue dans l'instruction d'écriture. Les versions du même lot qui suivent une réponse sur la même dépense portent la même garde, une restauration ou une suppression comprise, pour rester après elle ; les autres n'en ont aucune.

Ce qui n'a pas été écrit est jugé de nouveau sur une lecture fraîche, trois passes au plus (`MAX_PASSES`), chacune étant une transaction. Dans une même requête, un refus est définitif, sauf s'il venait de la comparaison avec une version du lot qui n'a finalement pas été écrite.

Le serveur ne garde aucune trace d'un refus. Dans un lot renvoyé, une réponse suivie d'une version déjà reçue de la même dépense avait donc été refusée, et le reste (`other` si elle s'additionnerait désormais) : écrite, elle passerait par-dessus cette version.

Chaque passe lit les membres, les versions et les états courants en un seul lot D1, donc au même instant : le même lot renvoyé pendant que sa première requête tourne encore verrait sinon l'état qu'elle laisse sans voir la version qui l'a produit.

Les avis partent une fois par requête, pour toutes les versions écrites par toutes les passes, avant un `busy` aussi : le renvoi ne les réécrit pas et ne les annoncerait donc jamais.

Au pire, une requête fait 11 requêtes à D1 (le groupe, trois passes d'une lecture et d'une écriture, quatre pour les avis), sur les 50 de l'offre gratuite ; un lot D1 compte pour une, et les identifiants passent par un seul paramètre JSON, D1 en acceptant 100 par requête.

Calcul d'une passe, mesuré le 17/12/2026 sous Node sur un Mac de développement : environ 0,7 ms pour une réponse à une dépense de 100 plats, 3 ms pour 10 réponses de 20 plats, 60 ms pour le lot le plus lourd (50 réponses de 100 plats et 50 participants). Ce dernier dépasse les 10 ms de l'offre gratuite, comme le dépassait déjà le même lot sans départ (12 ms). Ce ne sont que des ordres de grandeur : ni le processeur de Cloudflare, ni workerd, ni la lecture de la base n'y sont.

## Tests

### Serveur et base

Le Worker tourne dans workerd, le runtime de Cloudflare, sur une D1 locale migrée par les migrations commitées (`createTestHarness` de Wrangler, appelé depuis Vitest).

Chaque `pnpm test` du serveur contrôle par `drizzle-kit generate` qu'aucune migration ne manque au schéma ; en cas d'écart, ce contrôle laisse la migration générée (`schema-drift`), à supprimer avant de générer la vraie.

La couverture mesurée porte sur le code qui tourne sous Node (tri des versions reçues, et écritures en base appelées directement contre la D1 locale, 100 %), les routes étant couvertes par les tests d'API.

`answers.test.ts` (serveur) rejoue les réponses contre la D1 locale, une écriture concurrente étant glissée juste avant l'écriture testée : deux réponses simultanées, deux réponses hors ligne, renvoi, création et réponse dans un même lot, réponse après que la dépense est complète, départ inconnu, restauration ou suppression entre-temps, garde manquée une, deux et trois fois, `busy` et ses avis par la route, requêtes comptées, 100 identifiants dans un lot. Il fige aussi le schéma de réponse de l'app d'avant, qu'un lot sans départ satisfait toujours.

### Bout en bout

Deux réponses envoyées par l'API depuis la même version, vues additionnées sur deux téléphones et comptées au centime, une troisième sur le même plat étant refusée (`conflicts.spec.ts`).

Base restaurée derrière deux navigateurs (instantané puis remise des tables et du compteur sur la D1 locale, `tools/e2e/src/restore.ts`), puis une nouvelle dépense qui reprend le `seq` de la dépense perdue : chacun perd la dépense et reçoit la nouvelle, ce qui échoue sans la vérification du serveur (la nouvelle dépense n'arrive jamais au premier navigateur).
