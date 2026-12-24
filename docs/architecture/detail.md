# Détail d'une opération

Repères : `src/screens/OperationDetail.tsx`, `SplitView.tsx`, `src/model/detailSplit.ts`, `deletedOperation` de `src/model/history.ts`, `Operations.module.css`, décision [Détail d'une dépense et historique des modifications](../decisions/detail-et-historique.md).

## Écran

Route `/operations/:id` sous `/g/:token`. L'écran prend tout l'écran, sans menu du bas (`chromeOf`) : sa barre porte la flèche de retour à la liste (« Retour aux dépenses »), le titre « Dépense », « Remboursement » ou « Revenu » et le bouton « Modifier », un lien vers `/operations/:id/modifier`.

Le haut, les paiements et la répartition forment `OperationBody`, que l'écran d'une version reprend ([historique.md](historique.md)).

De haut en bas : la tuile de l'emoji, le titre, le jour (`formatDayShort`, « sam. 21 novembre 2026 ») et le montant sur une ligne, le montant aligné sur la première ligne du titre quand celui-ci en prend deux ; qui a payé, sous le jour, quand une seule personne l'a fait ; la dépense qu'un revenu rend, ou l'argent rendu sur une dépense ; ses étiquettes ; « En attente d'envoi » tant que sa version attend dans la file ; les paiements à plusieurs ; la répartition ; la ligne de qui l'a ajoutée ou modifiée ; « Supprimer la dépense » (ou « le remboursement », « le revenu ») au pied, précédé d'« Annulée ou remboursée ? » sur une dépense dont il reste quelque chose à rendre.

Le montant du haut est le montant saisi, avant remise (`enteredAmount`) ; quand des remises le font différer du montant payé, le jour est suivi de « 15,00 € payés ».

Les étiquettes d'une dépense s'affichent sous qui a payé, avant la répartition ([etiquettes.md](etiquettes.md), section App : détail et historique).

Une dépense à plusieurs payeurs a sa section « Paiements », une ligne par payeur (avatar, prénom ou « Moi », montant payé), dans l'ordre des membres et moi en dernier, ma ligne surlignée.

Une dépense à un seul payeur dit « Payé par Basile » sous le jour, sans titre de section ni montant : c'est celui du haut, qu'un lecteur d'écran entend encore.

Un remboursement garde sa phrase « qui rembourse qui » (`whoReimbursed`, « Capucine m'a remboursé », « Alice a remboursé Chloé et moi »), sans ligne de payeur.

## Répartition

La répartition se lit comme à l'étape de la répartition de la saisie (`SplitView`, en lecture seule, prévu pour resservir à la vue d'une version et au détail d'une supprimée) : sous « À part », les montants à part, chacun avec les avatars de ses membres, son nom ou « Sans nom », la part de chacun et son montant ; puis la phrase au-dessus des lignes, et « total » au-dessus de leur colonne quand une ligne porte autre chose que son total ; puis une ligne par membre, moi en premier (« Moi ») et les autres dans l'ordre des membres, ma ligne surlignée.

Sous le nom d'un montant à part, ou sous « Sans nom », sa description, en entier, en petit et en gris (`DetailItem.description`), dans le détail comme dans la vue d'une version.

`detailSplit` part du formulaire sous lequel « Modifier » ouvre l'opération (`editForm`) : une dépense importée en montants fixes qui redonnent des parts égales se dit donc « À parts égales », et le détail dit la saisie comme elle se tape.

La phrase : « À parts égales · 15,00 € chacun » (deux montants, « 15,00 € ou 15,01 € », quand le centime restant les sépare) ; « Pour Capucine » ou « Pour moi » quand un seul membre est dans la répartition ; en parts, celle de l'étape de la saisie (« 3,5 parts · 12,86 € la part », « Reste 60,01 € en 3,5 parts · 17,15 € la part » à côté de montants à part).

En montants, la phrase dit « Reste 25,00 € à 2 » quand des lignes partagent ce que les montants tapés laissent (« · 12,50 € chacun » à côté de montants à part), « En montants · 32,50 € » quand chaque ligne est tapée, ou quand les montants à part prennent tout ce que les montants tapés laissent (jamais « Reste 0,00 € »), la somme des lignes hors montants à part ; aucune phrase quand les montants à part font tout le montant.

Chaque ligne porte en gris le nombre de parts (« 1 part », « 1,5 part », « 2 parts ») ou le montant tapé, ce dernier seulement quand il diffère du total (`qualifierOf`) ; en gras le total, la part que le cœur a calculée (`effect.shares`, 0 pour un membre que l'effet laisse de côté), jamais recalculée ; dessous « dont X € à part », la somme des parts de chaque montant à part arrondies au centime le plus proche (`perShare`), une indication qui peut s'écarter d'un centime de ce que le cœur répartit, montants à part et lignes ensemble avant l'arrondi, plafonnée au total de la ligne.

Un montant à part d'un seul membre dit « pour Capucine » à la place de « X € chacun ».

Une remise se range avec les montants à part, son nom suivi du mot « remise », son montant sans signe dans la couleur d'accent et « 5,00 € de moins chacun » ; « En montants » compte le montant saisi moins les seuls montants à part à payer.

Sous le total d'un membre, « dont 5,00 € de remise » suit « dont X € à part », la somme arrondie de ses parts des remises ; « dont X € à part » est alors borné par sa part avant remises (`DetailLine.discount`, `separate`).

Un total en dessous de zéro, quand ses remises dépassent la part d'un membre, s'affiche « −5,00 € », avec le moins typographique (`formatCents`), et dessous « on lui doit 5,00 € » (« on me doit » pour moi) à la place des « dont ».

« on lui doit » dit ce que la dépense lui doit, ce qu'il a payé moins sa part (`owedTo`) : un payeur dont le code de 15,00 € met la part à −10,00 € après avoir payé 5,00 € se voit dû 15,00 €, comme « J'ai avancé » sur la ligne de la liste.

Une saisie que seule l'API écrit, que la saisie ne sait dire qu'en tapant chaque part (montants fixes et poids inégaux, membre d'un montant à part sans ligne quand il reste à partager), se dit « En montants », chaque ligne avec son seul total ; ses montants à part restent affichés en tête, lus dans la saisie et non dans le formulaire, qui les replie dans les parts tapées (`editForm`).

Un remboursement n'a pas de phrase : à un seul membre, pas de répartition, sa phrase « qui rembourse qui » disant tout ; à plusieurs, une ligne par membre qui reçoit et son montant.

## Ligne « Ajoutée par » ou « Modifiée par »

« Ajoutée par » quand la version courante est la première de l'opération, « Modifiée par » sinon, avec l'auteur de la version courante (« moi » pour qui je suis) ; au masculin pour un remboursement.

La ligne entière est un lien vers l'historique de l'opération (`/operations/:id/historique`, [historique.md](historique.md)), un chevron à sa fin ; le mot « Historique » n'est dit qu'à un lecteur d'écran.

Elle lit la version courante seule, pas l'historique, et tient donc aussi quand le téléphone n'a pas encore relu toutes les versions.

`OperationView.edited` le dit : une version du serveur dont le `seq` diffère du `createdSeq` de l'opération, ou une version de la file qui suit une autre version de la même opération, sur le serveur ou dans la file (`overlay`). Une opération supprimée puis restaurée est donc « Modifiée ».

Une version de la file que le serveur a déjà, relue avant qu'elle quitte la file, garde ce que dit la version du serveur : la dépense qu'on vient d'ajouter ne passe pas à « Modifiée » pendant son envoi.

Une version sans auteur vient de l'import Tricount : « Ajoutée dans Tricount » ou « Modifiée dans Tricount », la mascotte de l'app (`public/icon.svg`) à la place de l'horloge.

L'heure est celle où le téléphone a enregistré la version (`recordedAt`), sur l'horloge du téléphone qui l'affiche : « dim. 22 nov. à 18:30 », avec l'année quand elle n'est pas celle du jour du téléphone (`formatRecorded`, `useToday`). Une version sans heure (import, version écrite avant ce champ) n'affiche aucun jour, le jour de la dépense n'étant pas celui de sa saisie.

## Revenu

Décision [Revenus](../decisions/revenus.md). « Reçu par Basile » prend la place de « Payé par », « Argent reçu » celle du titre des paiements à plusieurs.

Le montant d'un revenu est celui qui a été reçu (`enteredAmount`), dans le détail comme dans l'historique : la remise qui écrit la part négative d'un membre n'est ni un montant à part montré (`shownItems`, dans core) ni une différence entre deux versions, la part négative du membre la dit déjà.

Un revenu écrit en montants fixés dont les parts diffèrent d'un centime au plus se dit « À parts égales · 33,33 € ou 33,34 € chacun » (`headingOf`).

« Modifier » ouvre le formulaire d'un revenu ([saisie.md](saisie.md), Revenu).

Sous le haut, `RefundLine` dit la dépense d'origine telle qu'elle est maintenant et y mène : « Pour « Chalet », 120,00 € » (le montant payé), « Pour « Chalet », dépense supprimée », ou « Pour une dépense introuvable », sans lien, quand le téléphone ne la connaît pas ; l'écran d'une version la montre aussi, celle que désigne cette version.

Sous une part en dessous de zéro, « doit 5,00 € » (« je dois ») remplace « on lui doit » : ce que le membre a reçu moins sa part.

Supprimé avec sa dépense (`DeletedDetail.with`), il se montre barré sous « Supprimé avec « Chalet » », qui mène à la dépense, sans « Restaurer » ni ligne de la dépense d'origine ; la ligne « Ajouté par » reste, seule voie vers l'historique.

Supprimé lui-même, il garde sa propre ligne de suppression ; « Restaurer » n'apparaît que si sa dépense n'est pas supprimée (`DeletedDetail.revivable`), une restauration ne le ramenant pas sinon.

## Argent rendu sur une dépense

Décision [Revenus](../decisions/revenus.md), points 15 à 17. Repères : `RefundSheet.tsx` (la feuille), `ExpenseRefunds.tsx` (la ligne sous le haut et la liste), `resolveRefund` et `refundFields` de `src/model/incomeForm.ts`.

« Annulée ou remboursée ? » ouvre la feuille « Chalet : combien a été rendu ? » : « Tout · 120,00 € » (« Tout le reste · 80,00 € » après un premier retour) ou « Une partie » et son montant, « Reçu par », « Quand », et le bouton qui redit le montant. Elle enregistre un revenu lié, au titre de la dépense, et laisse la personne sur la dépense.

La feuille tient l'état d'un formulaire de revenu (`useOperationForm`, `onSaved`) : répartition, receveur et écriture sont ceux de [saisie.md](saisie.md), section Revenu.

À chaque rendu, `resolveRefund` relie ce que la feuille tient à la dépense telle que le groupe l'a maintenant : titre, reste, parts, et receveur tant qu'il n'est pas touché, suivent ce qu'un autre téléphone note ou modifie. Ce qui s'enregistre est ce qui est affiché.

Si tout a été rendu entre-temps, la feuille reste ouverte, le dit et n'enregistre rien ; « Une partie » reste possible, la somme rendue n'ayant pas de plafond.

« Répartir autrement » mène à `/nouveau-revenu` avec la dépense, le montant, le receveur et le jour de la feuille, gardés dans l'entrée de l'historique du navigateur (`CarriedFields.refund`) ; fermer ce formulaire ramène à la dépense.

Le second appui d'un double appui sur le lien ne répond pas dans la feuille (`.submit` de `ConfirmSheet.module.css`), et Entrée maintenue ne note qu'un revenu : le focus va à « Tout » à l'ouverture, à la ligne de l'argent rendu après l'enregistrement, qu'Entrée n'ouvre pas.

Sous le haut, `RefundedLine` dit ce qui est rendu et ce qui reste, une carte à chevron qui mène plus loin : « 40,00 € rendus, reste 80,00 € » mène au revenu ; « 60,00 € rendus en 2 fois » ouvre leur liste, le plus récent d'abord ; « Entièrement remboursée » seul ; au-delà, « 240,00 € rendus en 2 fois, 120,00 € de plus ». L'écran d'une version et une dépense supprimée ne la montrent pas.

## Suppression

« Supprimer la dépense » ouvre la feuille « Supprimer « titre » ? » (`DeleteSheet.tsx`, sur `ConfirmSheet.tsx`, [interface.md](interface.md)), qui dit que la dépense (ou le remboursement, le revenu) disparaît de la liste et des soldes de tous.

Sur une dépense dont de l'argent a été rendu, elle ajoute « Les 40,00 € rendus seront supprimés aussi. », ou « Les 60,00 € rendus en 2 fois » (`refundedText`), les revenus comptés étant les vivants.

Tant qu'il reste quelque chose à rendre, elle propose « Indiquer l'argent rendu », qui ouvre à sa place la feuille de l'argent rendu ; sans aucun revenu, elle ajoute « Si elle a été remboursée, garde-la et indique l'argent rendu. ».

Son bouton « Supprimer » met en file la version de suppression (`deletionOf`) et revient à la liste en remplaçant l'entrée de l'historique du navigateur, sauf si la personne a déjà quitté l'écran ; une erreur de mise en file s'affiche dans la feuille, qui reste ouverte.

La feuille suit l'opération : modifiée par un autre téléphone, c'est sa dernière version qui est supprimée ; supprimée par un autre, la feuille disparaît et l'écran devient celui d'une supprimée.

Une opération inconnue affiche « Cette dépense n'existe pas. » sous la même barre, sans « Modifier » ; tant que le téléphone n'a pas lu les versions (`historyComplete` faux), il ne connaît d'une supprimée que sa suppression et dit « Cette dépense n'existe pas, ou elle a été supprimée. », comme le formulaire de modification d'une supprimée.

## Une supprimée ouverte

Une opération supprimée s'ouvre à la même route (décision [Détail et historique](../decisions/detail-et-historique.md), point 11) : la barre dit « Dépense supprimée » (« Remboursement supprimé ») et porte « Restaurer » à la place de « Modifier » ; le corps (`OperationBody`) montre sa dernière version vivante, titre et montant barrés et grisés, emoji estompé et grisé, sous la ligne rouge de la suppression, celle de l'écran d'une version (`DeletionLine`, [historique.md](historique.md)), qui mène ici à l'historique (« Supprimée par Basile · dim. 29 nov. à 18:40 › ») ; ni ligne « Modifiée par », ni « Supprimer ».

`deletedOperation` (modèle, couvert à 100 %) la rend depuis les versions du téléphone : l'opération telle que sa dernière version vivante l'a laissée, l'auteur et l'heure de la suppression, et l'identifiant de cette version vivante, que « Restaurer » recopie ; elle marche donc hors ligne, et la page reste « En attente d'envoi » tant que la suppression attend dans la file.

« Restaurer » ouvre la feuille « Restaurer « Pizzas » ? » ([historique.md](historique.md), section Restaurer une version) ; une fois la restauration en file, l'écran reste sur le détail redevenu vivant, avec en bas le bandeau « Dépense restaurée · Annuler » (« Remboursement restauré »), le temps des bandeaux de l'app ; « Annuler » met en file une nouvelle suppression, aux mêmes conditions que l'annulation d'une restauration, et l'écran redevient celui de la supprimée.

Si un autre téléphone a ramené l'opération pendant que la feuille était ouverte, la feuille devient celle d'une version et le bandeau dit « Version N restaurée » ; s'il a ramené le même contenu, il n'y a plus rien à restaurer et la feuille se ferme.

La feuille et le bandeau tiennent leur place dans l'écran quel que soit l'état de l'opération, pour que la feuille reste ouverte pendant que l'opération qu'elle restaure redevient vivante.

## Tests

- Modèle : `edited` et `recordedAt` d'une opération (`group.test.ts`), formats des jours et de l'heure d'enregistrement (`dates.test.ts`), répartition du détail (`detailSplit.test.ts`), dont une propriété fast-check : sur des saisies tirées au hasard, versions 1 et 2, chaque total affiché est la part de l'effet au centime et leur somme le montant.
- Écran (`OperationDetail.test.tsx`, `App.test.tsx`) : barre et retour, payeur seul ou plusieurs payeurs avec ma ligne, première et dernière version, moi, import avec et sans heure, remboursement, opération inconnue ; phrases de la répartition (parts égales et centime restant, reste en montants, en montants avec un montant à part d'un seul membre, un seul membre, parts, reste en parts à côté de montants à part).
- Bout en bout (`detail.spec.ts`) : une dépense ajoutée dans un navigateur, modifiée dans un second, dit « Modifiée par Basile » et l'heure dans le premier. `version2.spec.ts` et `montant-a-part.spec.ts` : les totaux de la répartition sont les parts que le cœur calcule hors de l'app, au centime.
- Écran, supprimée (`OperationDetail.test.tsx`, `RestoreSheet.test.tsx`) : sa barre, son haut barré, sa ligne de suppression et le lien vers l'historique, un remboursement supprimé dans Tricount ; la feuille sur les chiffres de la maquette, la version envoyée égale à la dernière version vivante, le bandeau et la suppression envoyée par « Annuler », la restauration hors ligne, la phrase de la feuille selon la nature de l'opération et ma part.
- Bout en bout (`supprimees.spec.ts`) : Agathe supprime une dépense ; Basile, hors ligne, l'ouvre par son adresse, la restaure, puis le réseau revient ; le serveur a la copie de la version supprimée, et Agathe revoit la dépense, ses soldes égaux au centime à ceux que le cœur calcule hors de l'app.
- Écran, suppression (`DeleteSheet.test.tsx`) : la feuille d'une dépense et d'un remboursement, quittée sans rien changer, un double appui qui ne supprime qu'une fois, le refus de la file.
- Bout en bout (`suppression.spec.ts`, taille d'un téléphone) : la feuille quittée par « Annuler », Échap, l'arrière-plan et le retour du navigateur, le focus rendu au lien, un double appui sur le lien, puis la dépense renommée et supprimée par un autre navigateur pendant que la feuille est ouverte.
- Captures : `supprimee-ouverte`, `supprimee-ouverte-sombre`, `restaurer-supprimee` (la feuille), `supprimee-restauree` (le détail après, avec son bandeau).
- Captures : `depense` (import), `depense-egale` (parts égales), `depense-version-2` (un payeur, modifiée par moi), `depense-montants` (en montants avec un montant à part), `depense-deux-payeurs`, `depense-sombre`, `remboursement-detail`, `depense-suppression`.
- Formes d'un revenu (`IncomeForms.test.tsx`) : montants fixés inégaux ou à un centime près, part négative, plusieurs receveurs, les deux ensemble, plus que sa dépense, deux revenus d'une dépense ; mêmes montants dans la liste, le détail, l'historique et après restauration.
- Argent rendu : `incomeForm.test.ts` (soldes ramenés au centime, dépense changée pendant que la feuille est ouverte, champs passés au formulaire), `RefundSheet.test.tsx` (tout, une partie, à plusieurs, double appui, autre téléphone, ligne et liste) ; bout en bout (`argent-rendu.spec.ts`, groupes `given-back` et `given-back-sheet`) : une partie puis le reste hors ligne, soldes d'avant la dépense sur deux téléphones, double appui, Entrée maintenue ; captures `depense-rendre-tout`, `depense-rendre-partie`, `depense-rendue`, `depense-rendue-liste`.
- Revenu (`OperationDetail.test.tsx`) : qui a reçu, seul ou à plusieurs, lien vers la dépense vivante, supprimée ou introuvable, lien vers son formulaire, suppression puis restauration, revenu supprimé avec sa dépense et revenu avec elle ; bout en bout (`revenu.spec.ts`, groupe `income`, revenu écrit par l'API) : soldes de deux navigateurs au centime, dépense supprimée puis restaurée ; captures `revenu-detail`, `revenu-liste`, `revenu-filtre`, `revenu-supprime`.
