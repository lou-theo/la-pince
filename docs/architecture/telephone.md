# Téléphone : lecture, copie locale et file d'envoi

## Lecture

`src/sync/client.ts` appelle l'API et fait passer chaque réponse par les schémas du cœur ; une réponse hors contrat est une erreur affichée, jamais une donnée lue, sauf un champ inconnu de la réponse du groupe ou d'une version d'opération, retiré pour qu'un serveur plus récent reste lisible.

Les écrans reçoivent le client par un contexte React, pour que les tests leur donnent un faux transport (`src/testing/fake-server.ts`).

## Magasin du groupe

Repères : `src/sync/groupStore.ts`.

Un par groupe ouvert, lu par `useSyncExternalStore`. À sa première lecture, il affiche la copie gardée sur le téléphone, s'il en a une, puis lit le groupe et ses changements par pages depuis son curseur ; il ne publie et n'enregistre qu'une lecture complète, en une seule transaction : liste et soldes ne montrent jamais un état partiel, et une coupure en plein rattrapage laisse la dernière copie complète.

Un curseur que le serveur ne connaît plus (`unknown_cursor`, base restaurée) relance une fois la lecture depuis zéro, qui remplace toute la copie ; une copie sans le changement de son curseur, qui ne peut donc pas le nommer, ou dont l'historique n'est pas complet, la relance de même.

L'état publié porte, à côté de la version courante de chaque opération (`changes`), toutes ses versions lues (`history`), triées par `seq`, la dernière étant celle de `changes`, suppressions comprises, et un drapeau `historyComplete` : faux tant que l'historique n'est pas lu, ou sur une copie d'avant le format 3, `history` ne tenant alors que la version courante de chaque opération, pour qu'aucun écran ne présente un historique troué comme complet.

À l'ouverture, la copie s'affiche d'abord sans son historique, puis son historique est lu (`loadFullCopy`) et publié en gardant les opérations et le groupe affichés, que les écrans ne recalculent pas : lire toutes les versions n'allonge pas l'ouverture hors ligne, et la lecture du serveur attend ce second temps.

Une relecture qui échoue garde le groupe affiché, l'erreur à côté : c'est ainsi que l'app s'ouvre hors ligne.

Une édition du groupe acceptée (titre, membre ajouté ou renommé, photo changée, retirée ou remise) publie aussitôt le groupe que le serveur renvoie (`applyGroup`), pour qu'une dépense saisie dans la foulée trouve le nouveau membre, puis relance une lecture qui l'enregistre ; une lecture partie avant l'édition et finie après affiche et enregistre ce groupe plutôt que le sien, plus ancien.

Limite connue, déduite du code : sans lecture en cours, si la relecture échoue, la copie du téléphone garde le groupe d'avant l'édition jusqu'à la lecture réussie suivante, et une app rouverte hors ligne entre-temps n'a pas le membre ajouté dans sa copie.

## File d'envoi

Toute saisie, réseau ou non, entre dans le magasin `outbox` et s'affiche aussitôt ; liste et soldes se calculent sur la copie du serveur recouverte de la file (`overlay`), avec le même cœur, les lignes en attente marquées et, sous les soldes, le nombre d'opérations non envoyées et l'heure de la dernière synchro.

Un membre inconnu est refusé avant la file, un échec d'écriture dans IndexedDB est dit à la personne.

`enqueue` pose sur chaque version, avant la file, l'heure d'enregistrement (`recordedAt`, horloge du téléphone en UTC) : un renvoi porte la même ; une horloge qui donne un instant que le schéma refuse (année au-delà de 9999) laisse la version sans heure plutôt que de la faire refuser par le serveur.

La file part par lots de `MAX_BATCH_REVISIONS` dans l'ordre de saisie, une requête à la fois, sans fusionner les versions d'une même opération (une version ancienne arrivée après une récente gagnerait).

Une version refusée sort aussitôt de la file, sans avis (décision [Conflits et refus hors ligne](../decisions/conflits-hors-ligne.md)).

Une version écrite n'en sort qu'après une lecture réussie, commencée après l'envoi et enregistrée sur le téléphone, pour que l'opération ne quitte jamais l'écran ni la copie, et repart sinon, le serveur répondant `duplicate`.

Un seul envoyeur pour toutes les fenêtres du groupe : le verrou `navigator.locks` nommé d'après sa base, la file relue sous le verrou ; une fenêtre qui la trouve allégée par une autre affiche la copie que celle-ci a enregistrée. Une requête sans réponse complète au bout de 30 s est abandonnée comme une erreur réseau (`src/sync/client.ts`), pour ne pas tenir le verrou.

Réveils : ouverture, retour du réseau (`online`), retour au premier plan, chaque saisie, toutes les 30 s app visible, et après un échec une attente de 1 s doublée jusqu'à 30 s ; `navigator.onLine` n'est jamais cru seul.

Hors ligne, une ligne discrète donne l'heure de la dernière synchro, le groupe gardé restant affiché.

Limites connues, déduites du code : une erreur durable autre qu'un refus (lien du groupe remplacé par un nouvel import : envoi et lecture échouent) bloque toute la file, qui attend ; un stockage durablement plein garde en file des versions déjà écrites, renvoyées en `duplicate` et comptées non envoyées, et celles au-delà du premier lot ne partent pas tant qu'il dure ; sans `navigator.locks` (Safari avant 15.4), pas de verrou.

## Ce que le téléphone retient

Repères : `src/storage/`.

Par groupe, une base IndexedDB (`groupDb.ts`, bibliothèque `idb`) nommée d'après le SHA-256 du jeton du lien, jamais d'après le jeton : magasins `operations` (copie du serveur, version courante de chaque opération), `revisions` (toutes les versions lues, courantes comprises, par identifiant de version, avec un index sur `seq`), `meta` (dernière lecture complète : titre, membres, curseur et sa date ; « qui je suis ») et `outbox` (file d'envoi, clé auto-incrémentée dans l'ordre de saisie ; une version qui ne se lit pas par les schémas du cœur y reste sans être envoyée).

La copie relue repasse par les schémas du cœur, et une copie qui ne s'y lit plus est effacée puis relue depuis 0, file d'envoi et « qui je suis » gardés.

La dernière lecture porte un numéro de format (`FORMAT`), relevé quand un changement du cœur rend incomplète une copie d'avant (format 2 : l'emoji d'une opération, qu'une app d'avant retire des changements enregistrés ; format 3 : toutes les versions de chaque opération, une app d'avant ne gardant que la courante) : une copie sans lui s'affiche, son curseur ramené à 0, puis une lecture depuis le début, partie d'une copie vide comme après une base restaurée, la remplace en entier, sans fusion, une opération que le serveur n'a plus quittant aussi le téléphone.

La base passe en version 2 sans changer ses magasins : l'ouvrir ferme la connexion d'une app d'avant restée ouverte dans une autre fenêtre (`blocking`), dont les schémas plus stricts retireraient de la file commune une version portant un emoji ; la file garde une version qu'elle ne sait pas lire, qu'une app plus récente ouverte ailleurs enverra.

La base passe en version 3 en ajoutant `revisions` : l'ouvrir ferme de même une app d'avant, qui ne sait pas lire une version en file portant son heure d'enregistrement, enverrait les siennes en sautant celles-là et pourrait inverser l'ordre de deux versions d'une même opération.

Des versions gardées qui ne se lisent plus ou ne correspondent plus à la copie (opération sans ses versions, dernière version qui n'est pas la courante) laissent la copie affichée, l'historique dit incomplet, et la lecture suivante repart de 0.

La copie enregistrée contient toujours chaque changement jusqu'à son curseur : une lecture y est fusionnée (version au plus grand `seq` de chaque opération, chaque version ajoutée à `revisions`, plus grand curseur) quand la copie va au moins jusqu'au curseur d'où la lecture est partie, ce qui garde ce qu'une autre fenêtre du même groupe a enregistré plus loin.

Sinon (enregistrement précédent échoué), quand `revisions` porte entre ce curseur et celui de la lecture une version que la lecture n'a pas apportée au même `seq` (une autre fenêtre l'a lue avant une restauration de la base) et après une relecture depuis 0 (`unknown_cursor`, copie sans le changement de son curseur ou historique incomplet), toute la copie de la fenêtre la remplace, historique compris.

Une erreur au milieu d'un enregistrement annule sa transaction.

L'app demande au navigateur un stockage persistant (`navigator.storage.persist()`) après le premier enregistrement, sans rien afficher : Safari efface sinon le stockage d'un site non visité depuis 7 jours d'usage, hors app de l'écran d'accueil.

Le dernier groupe ouvert, commun à tous les groupes, reste dans `localStorage`.

Un stockage refusé (navigation privée) laisse le groupe et la file en mémoire, perdus au rechargement, et fait redemander « qui je suis » ; un membre retenu qui n'est plus dans le groupe est redemandé.

## Tests

### App

Copie locale sur une IndexedDB simulée (`fake-indexeddb`, base neuve par test) : redémarrage hors ligne, coupure en plein rattrapage, `unknown_cursor` (`seq` disparu ou redonné), deux fenêtres, stockage refusé, historique sur plusieurs pages, publié après la copie, gardé en mémoire sans stockage, copie des formats d'avant et passage de la base en version 3.

Heure d'enregistrement sur une horloge simulée : posée une fois, la même au renvoi, omise au-delà de l'an 9999.

File d'envoi : lots dans l'ordre, une requête à la fois, refus retirés, version écrite mais non relue renvoyée, deux fenêtres sous un verrou simulé, réveils et attente croissante sur une horloge simulée.

### Bout en bout

- Heure d'enregistrement d'une modification faite dans l'app, relue par l'API.
- Saisie après un redémarrage sans réseau, puis soldes d'un second navigateur égaux au centime au calcul attendu.
- Version refusée par le serveur (laissée dans la file comme par une ancienne version de l'app) retirée sans avis, les autres passant.
- Modification hors ligne qui écrase sans avis celle d'un autre navigateur.
