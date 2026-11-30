# Vocabulaire

Chaque terme du domaine est défini une fois ici ; les docs et l'interface l'emploient dans ce sens, le code sous le nom anglais donné entre parenthèses (le code est en anglais, la doc en français).

- **Groupe** (`Group`) : ensemble de personnes qui partagent des dépenses, accessible par un lien, sans compte.
- **Jeton du lien** (`token`) : secret contenu dans le lien d'un groupe ; qui l'a lit et écrit le groupe, le serveur n'en garde qu'un haché.
- **Membre** (`Member`) : personne d'un groupe, qu'elle ait l'app ou non ; quelqu'un d'autre peut saisir pour elle.
- **Photo** (`photo`) : image carrée d'un membre, montrée à la place de son initiale ; posée, changée ou retirée par n'importe qui dans le groupe, désignée par l'empreinte de son contenu (`PhotoVersion`).
- **Icône du groupe** (`icon`) : emoji unique du groupe, de Unicode ou emoji du groupe, choisi par n'importe qui dans le groupe ; montré devant son nom et, estompé, comme emoji par défaut d'une dépense.
- **Emoji du groupe** (désigné par `{ group: <identifiant> }`, `GroupEmojiId`) : petite image importée par le groupe, avec un nom et des mots-clés, utilisable partout où l'on choisit un emoji.
- **Emoji d'une dépense** (`emoji`) : emoji choisi pour une opération, de Unicode ou emoji du groupe, à côté de son titre ; facultatif, une opération sans emoji montrant l'emoji par défaut.
- **Qui je suis** (`currentMember`) : le membre qu'une personne déclare être sur son téléphone ; il détermine « ma part » et les notifications reçues.
- **Opération** (`Operation`) : ce qu'on enregistre dans un groupe, dépense ou remboursement ; seul objet de la synchronisation.
- **Nature** (`kind`) : dépense (`expense`) ou remboursement (`reimbursement`) ; sert à l'affichage et, par l'effet, à dire si l'opération compte dans le total dépensé, jamais au calcul des parts, et ne se déduit pas de la forme (une avance pour un ami a la forme d'un remboursement).
- **Saisie** (`Entry`) : ce que la personne a entré pour répartir une opération (payeur, montants, répartition) ; forme libre et versionnée, appelée à évoluer.
- **Version de saisie** (`version`) : forme d'une saisie ; la version 1 (`EntryV1`) suffit aux dépenses à parts entières, en montants ou mêlées, la version 2 (`EntryV2`, dépense seulement) ajoute les montants à part et les parts à virgule, écrite seulement quand elle est nécessaire.
- **Ligne de saisie** (`EntryLine`, `EntryLineV2` en version 2) : la ligne d'un membre de la répartition, avec soit un montant fixe, soit un poids ; une ligne à poids peut donner une part nulle, et son membre n'est alors pas concerné.
- **Montant à part** (`EntryItem`) : en version 2, montant d'une saisie partagé à parts égales entre quelques membres (une bouteille, une livraison), avec un nom facultatif (« Sans nom » à l'écran), retiré du total avant les lignes ; à l'écran, saisi dans une feuille de l'étape de la répartition parmi les membres cochés (`ItemDraft` dans le formulaire).
- **Poids** (`weight` ; en version 2 en centièmes, `weightHundredths`, 150 pour une part et demie) : nombre entier positif d'une ligne de saisie ; ce qui reste du total après les montants à part et les montants fixes se répartit entre les lignes au prorata de leur poids (parts égales : même poids pour tous). L'onglet « En parts » de la saisie fait taper des poids, que l'interface appelle « parts ».
- **Effet** (`Effect`) : ce qu'une opération change aux comptes, calculé depuis sa saisie : ce que chaque payeur a payé (`payments`), la part de chaque membre et s'il compte dans le total dépensé (`countsAsSpending`, décidé par chaque version de saisie : faux pour un remboursement) ; forme fixe, seule lue par les soldes, le filtre, les notifications et les statistiques.
- **Payeur** (`payer`) : membre qui a avancé l'argent d'une opération ; avec des co-payeurs, celui qui paie ce qu'ils laissent du total.
- **Co-payeur** (`CoPayer`, `coPayers`) : en version 2, membre qui a payé une partie d'une dépense à côté du payeur, à montant fixé.
- **Paiement** (`Payment`, `payments` de l'effet) : ce qu'un payeur ou un co-payeur a payé d'une opération ; la somme des paiements égale le montant.
- **Part** (`share`) : somme qu'une opération met à la charge d'un membre ; la somme des parts égale le montant payé.
- **Concerné** (`involved`) : membre qui a une part non nulle dans une opération.
- **Ma part** (`myShare`) : la part du membre « qui je suis » dans une opération.
- **Solde** (`balance`) : ce qu'un membre a payé moins la somme de ses parts, sur tout le groupe ; positif, le groupe lui doit de l'argent.
- **Filtres de la liste** (`ListFilter`) : critères qui réduisent la liste des opérations d'un groupe à l'écran (me concerne, payeurs, concernés, type, titre, montant, période), sans effet sur les soldes ; propres à chaque groupe, oubliés à la fermeture de l'app.
- **Période** (`Period`) : les jours que gardent les filtres, sous la forme choisie : « 30 jours » (aujourd'hui et les 29 jours d'avant), « Cette année » (l'année civile) ou des jours du calendrier, le dernier facultatif (« depuis le ») ; « aujourd'hui » est le jour du téléphone.
- **Remboursement suggéré** (`SuggestedTransfer`) : virement proposé entre deux membres pour ramener les soldes à zéro ; pas une opération tant qu'il n'est pas enregistré.
- **Centimes** (`Cents`) : unité de tous les montants, en entiers ; un montant saisi en euros est converti à l'entrée et jamais arrondi.
- **File d'envoi** (`outbox`) : opérations saisies sur le téléphone en attente d'envoi au serveur, rejouables sans doublon.
- **Version** d'une opération (`revision`) : chaque état envoyé d'une opération, gardé par le serveur ; la dernière arrivée au serveur fait foi ; le contrat de synchronisation la nomme `Operation` (`operationSchema`), seule forme sous laquelle une opération circule.
- **Auteur** d'une version (`author`) : le membre « qui je suis » du téléphone qui l'a envoyée, quand il est connu ; il doit être membre du groupe.
- **Opération supprimée** (`deleted`) : version qui marque l'opération comme supprimée au lieu de l'effacer, pour que la suppression atteigne les autres téléphones ; elle n'a plus d'effet.
- **Curseur** (`cursor`) : position d'un téléphone dans l'historique des changements du serveur, la valeur du compteur (`seq`) du dernier changement reçu ; il ne fait que croître.
- **Abonnement** (`subscription`) : inscription d'un téléphone aux notifications d'un groupe, sous le membre « qui je suis » ; une par téléphone et par groupe, déplacée quand « qui je suis » change.
- **Avis** (`Notice`) : ce qu'une notification dit d'une opération à un membre : ajoutée (`added`), modifiée (`changed`) ou supprimée (`deleted`), avec son titre et son auteur ; un membre reçoit un avis sur une version quand l'opération le touche (`affected`) avant ou après elle, c'est-à-dire qu'il en est payeur ou co-payeur ou y a une part non nulle (plus large que « concerné »), sauf s'il en est l'auteur.
- **Changement** (`Change`) : version courante d'une opération telle que la lecture la rend, avec son `seq`, la valeur du compteur du serveur quand il l'a écrite.
