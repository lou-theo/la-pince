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

La file part par lots de `MAX_BATCH_REVISIONS` dans l'ordre de saisie (de 5 versions au plus quand le lot porte une réponse à une dépense à compléter, [depense-a-completer.md](depense-a-completer.md)), une requête à la fois, sans fusionner les versions d'une même opération (une version ancienne arrivée après une récente gagnerait).

Les captures d'un ticket qu'une version apporte partent avant elle, et une capture refusée sort de la file sans la version ([ticket.md](ticket.md), App : file d'envoi des captures).

Une version refusée sort aussitôt de la file, sans avis (décision [Conflits et refus hors ligne](../decisions/conflits-hors-ligne.md)), sauf une réponse à une dépense à compléter enregistrée avec du réseau ([depense-a-completer.md](depense-a-completer.md), section « Réponse refusée »).

Une version écrite n'en sort qu'après une lecture réussie, commencée après l'envoi et enregistrée sur le téléphone, pour que l'opération ne quitte jamais l'écran ni la copie, et repart sinon, le serveur répondant `duplicate`.

Un seul envoyeur pour toutes les fenêtres du groupe : le verrou `navigator.locks` nommé d'après sa base, la file relue sous le verrou ; une fenêtre qui la trouve allégée par une autre affiche la copie que celle-ci a enregistrée. Une requête sans réponse complète au bout de 30 s est abandonnée comme une erreur réseau (`src/sync/client.ts`), pour ne pas tenir le verrou.

Les soldes du groupe ouvert se calculent au plus une fois par publication, pour ses écrans et son résumé dans la liste (`groupTotals`, tenu par `GroupScreen`), et la file relue sous le verrou ne se republie que si ses entrées ont changé : une saisie ne coûte qu'un calcul sur toutes les opérations avant de s'afficher (budget « saisie visible », `tools/e2e/tests/budgets.spec.ts`).

Réveils : ouverture, retour du réseau (`online`), retour au premier plan, chaque saisie, toutes les 30 s app visible, et après un échec une attente de 1 s doublée jusqu'à 30 s ; `navigator.onLine` n'est jamais cru seul.

Hors ligne, une ligne discrète donne l'heure de la dernière synchro, le groupe gardé restant affiché.

Limites connues, déduites du code : une erreur durable autre qu'un refus (lien du groupe remplacé par un nouvel import : envoi et lecture échouent) bloque toute la file, qui attend ; un stockage durablement plein garde en file des versions déjà écrites, renvoyées en `duplicate` et comptées non envoyées, et celles au-delà du premier lot ne partent pas tant qu'il dure ; sans `navigator.locks` (Safari avant 15.4), pas de verrou.

## Ce que le téléphone retient

Repères : `src/storage/`.

Par groupe, une base IndexedDB (`groupDb.ts`, bibliothèque `idb`) nommée d'après le SHA-256 du jeton du lien, jamais d'après le jeton : magasins `operations` (copie du serveur, version courante de chaque opération), `revisions` (toutes les versions lues, courantes comprises, par identifiant de version, avec un index sur `seq`), `meta` (dernière lecture complète : titre, membres, curseur et sa date ; « qui je suis ») et `outbox` (file d'envoi, clé auto-incrémentée dans l'ordre de saisie ; une version qui ne se lit pas par les schémas du cœur y reste sans être envoyée).

La copie relue repasse par les schémas du cœur, et une copie qui ne s'y lit plus est effacée puis relue depuis 0, file d'envoi et « qui je suis » gardés.

La dernière lecture porte un numéro de format (`FORMAT`), relevé quand un changement du cœur rend incomplète une copie d'avant (format 2 : l'emoji d'une opération, qu'une app d'avant retire des changements enregistrés ; format 3 : toutes les versions de chaque opération, une app d'avant ne gardant que la courante ; format 4 : les étiquettes d'une dépense, qu'une app d'avant retire, un téléphone resté fermé depuis enregistrant les changements par son ancienne coquille avant de se mettre à jour) : une copie sans lui s'affiche, son curseur ramené à 0, puis une lecture depuis le début, partie d'une copie vide comme après une base restaurée, la remplace en entier, sans fusion, une opération que le serveur n'a plus quittant aussi le téléphone.

La base passe en version 2 sans changer ses magasins : l'ouvrir ferme la connexion d'une app d'avant restée ouverte dans une autre fenêtre (`blocking`), dont les schémas plus stricts retireraient de la file commune une version portant un emoji ; la file garde une version qu'elle ne sait pas lire, qu'une app plus récente ouverte ailleurs enverra.

La base passe en version 3 en ajoutant `revisions` : l'ouvrir ferme de même une app d'avant, qui ne sait pas lire une version en file portant son heure d'enregistrement, enverrait les siennes en sautant celles-là et pourrait inverser l'ordre de deux versions d'une même opération.

La base passe en version 4 en ajoutant `captures`, les captures d'un ticket qu'une version en file attend d'envoyer ([ticket.md](ticket.md), App : file d'envoi des captures) : l'ouvrir ferme de même une app d'avant, qui enverrait une version avant ses captures, ou citant une capture refusée.

En version 5, sans changement de magasin : une fenêtre restée sur l'app d'avant, qui ne sait pas lire le départ d'une réponse ([synchronisation.md](synchronisation.md), Opération envoyée), ne peut plus ouvrir la base, et n'envoie donc pas ses propres versions de la dépense en enjambant la réponse en file.

Des versions gardées qui ne se lisent plus ou ne correspondent plus à la copie (opération sans ses versions, dernière version qui n'est pas la courante) laissent la copie affichée, l'historique dit incomplet, et la lecture suivante repart de 0.

La copie enregistrée contient toujours chaque changement jusqu'à son curseur : une lecture y est fusionnée (version au plus grand `seq` de chaque opération, chaque version ajoutée à `revisions`, plus grand curseur) quand la copie va au moins jusqu'au curseur d'où la lecture est partie, ce qui garde ce qu'une autre fenêtre du même groupe a enregistré plus loin.

Sinon (enregistrement précédent échoué), quand `revisions` porte entre ce curseur et celui de la lecture une version que la lecture n'a pas apportée au même `seq` (une autre fenêtre l'a lue avant une restauration de la base) et après une relecture depuis 0 (`unknown_cursor`, copie sans le changement de son curseur ou historique incomplet), toute la copie de la fenêtre la remplace, historique compris.

Un remplacement lance toutes ses écritures dans la transaction sans attendre la réponse de chacune, qui coûterait un aller-retour par écriture, une par opération et une par version.

Un remplacement rend la copie qu'il vient d'écrire, rangée dans l'ordre d'une relecture, sans relire `operations` ni `revisions` : aucune autre fenêtre ne peut écrire dans la même transaction. Une fusion relit les deux magasins, une autre fenêtre ayant pu avancer la copie.

Une erreur au milieu d'un enregistrement annule sa transaction.

L'app demande au navigateur un stockage persistant (`navigator.storage.persist()`) après le premier enregistrement, sans rien afficher : Safari efface sinon le stockage d'un site non visité depuis 7 jours d'usage, hors app de l'écran d'accueil.

La liste des groupes du téléphone (`phoneGroups.ts`), commune à tous les groupes, vit dans `localStorage` sous `la-pince:groups` : `/` et la liste la lisent sans attendre, et une autre fenêtre est prévenue par l'événement `storage` ; chaque entrée passe par son schéma zod, et une entrée illisible est ignorée à la lecture mais gardée en place à l'écriture, comme un champ inconnu d'une entrée lue, de même que la file d'envoi garde une version qu'elle ne sait pas lire : une app plus récente les a peut-être écrits.

Une liste d'un autre format (`FORMAT`) se lit vide et n'est jamais réécrite.

Une entrée porte le jeton, le titre, l'icône déjà résolue (emoji Unicode, ou emoji du groupe avec la version de son image, dessinée depuis le cache des images ; absente, la mascotte), l'archivage, l'heure de la dernière ouverture (`openedAt`), mon solde en centimes avec le membre qu'il concerne (absent tant que « qui je suis » n'est pas connu), `notFound` quand la dernière lecture a répondu `group_not_found`, et le numéro de version du résumé (`SUMMARY_VERSION`).

Seule l'ouverture d'un groupe crée une entrée (`recordOpening`), une fois la lecture du groupe affichée (copie ou serveur) : un lien mauvais dès le départ n'entre jamais dans la liste. Elle compte une fois par ouverture de l'écran du groupe, notification comprise, jamais à chaque synchro, et garde l'archivage.

Titre, icône et solde se recalculent à chaque publication du groupe ouvert (`summaryOf`, `model/groupSummary.ts`, solde lu dans les soldes affichés, file d'envoi comprise) et ne s'écrivent que s'ils ont changé, sans jamais recréer une entrée absente (`updateSummary`) : la copie d'un groupe ne change que lorsque son écran est ouvert, donc le solde gardé est celui que donnerait sa copie, sans ouvrir aucune base.

`notFound` se pose sur une lecture répondue `group_not_found` et ne s'efface que sur une lecture du serveur réussie depuis l'ouverture de l'écran, pas sur la copie affichée avant elle ; il s'écrit à part du résumé, à chaque lecture, pour qu'un résumé changé dans une fenêtre ne remette pas une réponse plus ancienne que celle d'une autre fenêtre.

Un résumé d'une version plus ancienne que `SUMMARY_VERSION` se recalcule depuis la copie du groupe au démarrage suivant de l'app ; sans copie, il reste tel quel jusqu'à la prochaine ouverture du groupe.

`/` ouvre le groupe ouvert en dernier, archivé compris (`lastOpened`) ; après un retrait, le groupe suivant est le non archivé ouvert le plus récemment, sinon l'archivé ouvert le plus récemment, sinon la page de base (`nextGroup`).

Au démarrage, `migratePhoneGroups.ts` reprend les groupes qu'une app d'avant connaissait : le dernier groupe ouvert (`la-pince:last-group`) et ceux de la base des notifications, résumés depuis leur copie (sans copie, le titre gardé par les notifications, sinon aucun jusqu'à la prochaine ouverture).

Le dernier groupe ouvert repris est daté du début de la reprise, avant toute attente, pour qu'un groupe ouvert pendant elle (par une notification) reste le dernier ouvert ; les autres groupes repris viennent après, par titre.

La reprise tourne tant que la liste n'existe pas ou que l'ancienne clé reste, et n'ajoute que les jetons absents de la liste relue juste avant d'écrire : la relancer ne change rien.

L'ancienne clé n'est retirée qu'une fois la liste enregistrée dans `localStorage` ; une base des notifications illisible arrête la reprise avant toute écriture, refaite au démarrage suivant ; jusque-là `/` se rabat sur l'ancienne clé.

Limite connue, déduite du code : un groupe ouvert jadis qui n'était ni le dernier ni abonné aux notifications n'est pas repris, sa base étant nommée d'après un haché du jeton ; elle reste sur le téléphone, et recoller le lien le fait revenir avec sa copie et sa file d'envoi.

Limite connue, déduite du code : la liste se relit et se réécrit en entier, sans verrou entre fenêtres ; deux fenêtres qui écrivent dans le même instant peuvent perdre l'écriture de l'une : un groupe ouvert, ou tous ceux de la reprise, absents de la liste jusqu'à leur prochaine ouverture (leur copie reste sur le téléphone), un archivage ou un `notFound` perdus.

Limite connue, supposée (doc de web.dev, non vérifié sur un iPhone) : sur iPhone, l'app de l'écran d'accueil et Safari ont chacun leur stockage, donc leur propre liste de groupes ; un groupe retiré ou archivé dans l'une reste tel quel dans l'autre.

Un stockage refusé (navigation privée) laisse le groupe et la file en mémoire, perdus au rechargement, et fait redemander « qui je suis » ; un membre retenu qui n'est plus dans le groupe est redemandé.

## Retrait d'un groupe du téléphone

Repères : `src/sync/removeGroup.ts`, `src/storage/removalJournal.ts`, `src/screens/RemoveGroup.tsx` (décision [Plusieurs groupes par téléphone](../decisions/plusieurs-groupes.md), point h).

« Retirer ce groupe du téléphone », en rouge, ferme le bloc « Sur ce téléphone » de l'onglet Moi ; son appui compte la file d'envoi et ouvre une feuille : la confirmation, ou le retrait refusé avec le nombre de saisies en attente.

La même entrée vient sur l'écran « groupe introuvable » d'un groupe de la liste sans copie ([mes-groupes.md](mes-groupes.md)).

Le compte (`countOutbox`) suit celui des écrans, une saisie par opération quelles que soient ses versions en attente, chaque version illisible d'une app plus récente comptant pour une ; les saisies que l'écran affiche comptent aussi, pour une file gardée en mémoire seule (stockage refusé).

Le compte et la décision se font sous le verrou d'envoi de la base, pour qu'aucun envoi ne soit en cours, et sous celui des saisies, que prend aussi l'ajout d'une saisie : une saisie d'une autre fenêtre est comptée ou, arrivée après la décision, refusée (`not_stored`) parce que le jeton est au journal ; le verrou des saisies, court, n'attend jamais le réseau.

Un groupe dont la dernière lecture a répondu `group_not_found` (`notFound` de la liste) se retire malgré sa file, la confirmation disant combien de saisies seront perdues ; le retrait n'accepte pas plus de saisies que la confirmation n'en a annoncé, sinon elle les redit.

Une fois accepté, le jeton entre au journal `la-pince:removals` (`localStorage`, gardé en mémoire pour la page quand le navigateur refuse de l'écrire), puis le groupe sort de la liste (`forget`, entrée illisible du même jeton comprise) et de l'ancienne clé `la-pince:last-group` s'il y était.

L'écran quitte alors la route du groupe, sans retour possible vers elle (`replace`), pour le groupe suivant (`nextGroup`) ou la page de base, et oublie les filtres de sa liste.

Le reste se fait ensuite, sans réseau, étape par étape, chacune notée au journal une fois faite : notifications (entrée de la base des notifications mise en attente d'arrêt, abonnement du navigateur retiré s'il ne reste aucun groupe abonné), base du groupe supprimée (copie, « qui je suis », file d'envoi), puis réponses gardées pour le groupe dans `la-pince-photos`, `la-pince-captures` et `la-pince-group-emoji`, par le préfixe de leur adresse ; le cache du catalogue des emoji et celui du lecteur des tickets ne sont pas touchés.

Une app arrêtée en plein retrait le finit au démarrage suivant, au retour du réseau ou au retour au premier plan (`followRemovals`, lancé par `main.tsx`), chaque étape pouvant se rejouer sans dommage ; une étape qui échoue reste au journal pour l'essai suivant.

Un retrait se finit à la fois sur le téléphone, toutes fenêtres comprises (verrou `la-pince-removals`), chacun relisant le journal à son tour : deux fenêtres ne rejouent pas le même retrait en même temps.

La suppression de la base ferme les connexions des autres fenêtres (`blocking`), dont les écritures suivantes échouent ; une connexion qui ne se ferme pas en 5 s fait échouer l'étape, le navigateur supprimant la base dès qu'elle se ferme.

Un lien rouvert pendant qu'un retrait reste au journal finit d'abord ce retrait, avant d'ouvrir la base (`settleRemoval`, que l'écran du groupe donne à son magasin avant l'ouverture de la base) : le groupe repart d'une copie vide, « qui je suis » redemandé ; un retrait dont le jeton est revenu dans la liste entre-temps, vérifié avant chaque étape, est abandonné sans rien supprimer de plus.

La reprise des groupes d'une app d'avant laisse de côté les jetons dont le retrait n'est pas fini.

Limites connues, déduites du code : dans un navigateur sans `navigator.locks` (Safari avant 15.4), aucun de ces verrous n'exclut une autre fenêtre, et une saisie faite dans une autre fenêtre du même groupe pendant le retrait peut se perdre avec la base ; une photo, une capture ou une image d'emoji dont le chargement est parti avant le retrait peut revenir dans son cache après la purge, jusqu'à en sortir par le plafond du cache ; un retour arrière du navigateur vers une page du groupe retiré, gardée plus tôt dans l'historique, le rouvre comme un lien collé.

## Tests

### App

Copie locale sur une IndexedDB simulée (`fake-indexeddb`, base neuve par test) : redémarrage hors ligne, coupure en plein rattrapage, `unknown_cursor` (`seq` disparu ou redonné), deux fenêtres, stockage refusé, historique sur plusieurs pages, publié après la copie, gardé en mémoire sans stockage, copie des formats d'avant et passage de la base en version 3.

Heure d'enregistrement sur une horloge simulée : posée une fois, la même au renvoi, omise au-delà de l'an 9999.

Liste des groupes du téléphone : schéma, tri, écriture seulement sur changement, entrée et liste d'une app plus récente gardées, autre fenêtre par un `StorageEvent` simulé, stockage refusé ; reprise sur des bases simulées et un `localStorage` prérempli (dernier groupe, abonnés, copie d'un ancien format, sans copie, relance, ouverture pendant la reprise, notifications illisibles, stockage plein).

Retrait : refus avec des saisies en attente, illisible comprise, ou en mémoire seule, lien mort et saisies perdues annoncées, ordre des étapes, reprise après un arrêt à chaque étape, caches d'un seul groupe, abonnement du navigateur gardé ou retiré, lien rouvert pendant un retrait en attente, groupe revenu dans la liste, autre fenêtre ouverte et connexion qui ne se ferme pas, verrous (saisie d'une autre fenêtre comptée ou refusée, un retrait à la fois), journal gardé en mémoire, abonnement en cours pendant le retrait ; écran (`Me.test.tsx`) : confirmation, annulation, groupe suivant ou page de base, retrait refusé, lien mort, ligne des notifications hors ligne.

File d'envoi : lots dans l'ordre, une requête à la fois, refus retirés, version écrite mais non relue renvoyée, deux fenêtres sous un verrou simulé, réveils et attente croissante sur une horloge simulée.

### Bout en bout

- Heure d'enregistrement d'une modification faite dans l'app, relue par l'API.
- Saisie après un redémarrage sans réseau, puis soldes d'un second navigateur égaux au centime au calcul attendu.
- Version refusée par le serveur (laissée dans la file comme par une ancienne version de l'app) retirée sans avis, les autres passant.
- Modification hors ligne qui écrase sans avis celle d'un autre navigateur.
- Groupes d'une app d'avant repris au démarrage, puis `/` qui rouvre le dernier ouvert.
- Retrait d'un groupe sur deux, puis ouverture de l'autre ; retrait du dernier, puis page de base ; bases IndexedDB et photos gardées du groupe retiré absentes.
- Retrait refusé avec une saisie en attente, accepté une fois la saisie envoyée.
