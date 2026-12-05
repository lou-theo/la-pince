# Mes groupes

Repères : feuille ouverte du titre du bandeau d'un groupe, `src/screens/GroupsSheet.tsx` ; archivage et bandeau d'un groupe archivé, `src/screens/Archive.tsx` ; écran « groupe introuvable », `GroupNotFound` de `src/screens/GroupScreen.tsx` ; décision [Plusieurs groupes par téléphone](../decisions/plusieurs-groupes.md).

## Écran

Le titre du bandeau des écrans d'un groupe qui le montrent (liste, détail d'une dépense, soldes, statistiques, adresse inconnue sous le groupe) est un bouton suivi d'un chevron (`onTitle` de `Layout`), qui ouvre la feuille « Mes groupes » ; les formulaires, Moi, Le groupe et ses emoji, la fiche d'un membre et les remboursements suggérés, qui mettent leur propre barre dans le bandeau, ne l'ont pas, ni « Qui suis-je ? », sans titre de groupe.

La feuille lit la liste des groupes du téléphone (`listPhoneGroups`, décrite dans [telephone.md](telephone.md)) et n'ouvre aucune copie : titre, icône et solde de chaque ligne sont ceux que l'entrée garde, le groupe affiché compris, son entrée se mettant à jour à chaque publication de son magasin.

Ordre de la liste : le dernier ouvert en tête, le groupe affiché coché (`aria-current`) ; les groupes archivés sous « Archivés · N », repliés, dépliés d'office quand le groupe affiché en est un.

Une ligne : l'icône (emoji Unicode, image d'un emoji du groupe par son adresse, que le cache des images sert hors ligne, mascotte sans icône ou quand l'image échoue, réessayée à la prochaine ouverture de la feuille), le titre (« Nom pas encore connu » pour un groupe repris sans copie), puis « Ce lien ne marche plus » en gris pour une entrée `notFound`, sinon mon solde par `standing` : « Je dois » en rouge, « En positif de » en bleu, « À jour » en gris, rien tant que « qui je suis » est inconnu.

Toucher un autre groupe navigue vers `~/g/<jeton>`, qui l'ouvre depuis sa copie, hors ligne compris ; toucher le groupe affiché referme la feuille sans changer d'écran ; quitter l'écran par le retour arrière, ou « Qui suis-je ? » redemandé, la referme aussi, sans qu'elle se rouvre au retour sur l'écran. « Rejoindre ou créer un groupe » mène à `/lien`.

« Archiver ce groupe », dans « Sur ce téléphone » de l'onglet Moi juste au-dessus de « Retirer ce groupe du téléphone », archive le groupe affiché (`setArchived`) sans confirmation ni requête, hors ligne compris, et laisse l'écran où il est ; pour un groupe archivé, la ligne dit « Désarchiver ce groupe ».

L'archivage ne touche ni la copie ni l'abonnement aux notifications.

Un groupe archivé porte en tête des écrans qui ont le menu du bas (liste, détail d'une dépense, soldes et remboursements suggérés, statistiques), sous le bandeau d'un navigateur intégré, le bandeau « Ce groupe est archivé » avec « Désarchiver », qui le remet parmi les autres ; les formulaires et Moi ne l'ont pas.

Un groupe archivé s'ouvre comme un autre et reste archivé ([telephone.md](telephone.md)).

Un groupe de la liste dont la lecture répond `group_not_found` sans copie à montrer (repris d'une app plus ancienne, copie illisible) ouvre l'écran « groupe introuvable » : le nom que la liste garde dans le bandeau, le message d'erreur, puis « Mes groupes », qui ouvre la feuille, et « Retirer ce groupe du téléphone », qui mène à la confirmation d'un lien mort (saisies perdues dites), enfin « Ouvrir un autre lien » ; sans eux, `/`, qui rouvre le dernier groupe ouvert, y ramènerait sans fin.

L'écran reste en place pendant que le magasin relit le lien (toutes les 30 secondes, au retour au premier plan), sans passer par « Chargement du groupe… », pour qu'une feuille ouverte ne se ferme pas ; une relecture qui échoue faute de réseau montre l'erreur du réseau à sa place.

Un lien que le téléphone n'a jamais connu ne montre que le message et « Ouvrir un autre lien ».

Un groupe au lien mort qui garde sa copie s'affiche avec l'erreur au-dessus et garde la feuille et Moi.

## Tests

`GroupsSheet.test.tsx` rend un groupe avec une liste posée dans `localStorage` : ordre et coche, trois libellés du solde, ligne sans « qui je suis », lien mort, titre absent, mascotte et image d'emoji du groupe, Archivés repliés puis dépliés, dépliés d'office pour un groupe affiché archivé, touche qui navigue ou referme, retour arrière qui la referme sans la rouvrir au retour.

`Me.test.tsx` : « Archiver ce groupe » au-dessus du retrait, archivage sans requête ni changement d'écran, bandeau sur la liste et pas sur Moi, « Désarchiver » du bandeau et de Moi, hors ligne compris. `GroupScreen.test.tsx` : groupe introuvable sans copie ouvert par `/`, feuille ouverte et refermée, nom du groupe et feuille gardés pendant une relecture, retrait malgré une saisie en attente, perte dite, puis groupe suivant ; lien jamais connu sans feuille ni retrait.

Bout en bout (`groupes-du-telephone.spec.ts`) : deux groupes ouverts dans le même navigateur, passage de l'un à l'autre par la feuille, le solde de la ligne égal au centime à celui de l'onglet Soldes, puis passage hors ligne, et un groupe archivé caché sous « Archivés · 1 » jusqu'au toucher.

Bout en bout, même fichier : archivage depuis Moi, groupe archivé rouvert hors ligne depuis « Archivés » avec son bandeau, puis désarchivé par le bandeau ; groupe de la liste au lien inconnu de l'instance, ouvert par `/` : feuille avec « Ce lien ne marche plus », retrait, puis l'autre groupe.

Captures : `mes-groupes`, `mes-groupes-archives` et `mes-groupes-sombre`, trois autres groupes créés par la route ouverte avec des prénoms du corpus, l'un archivé dans la liste du téléphone.

Captures de l'archivage et du lien mort : `moi-fin` (les deux entrées), `groupe-archive` (bandeau) et `groupe-introuvable-connu` (feuille et retrait).
