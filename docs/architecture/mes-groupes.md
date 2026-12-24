# Mes groupes

Repères : feuille ouverte du titre du bandeau d'un groupe, `src/screens/GroupsSheet.tsx` ; archivage et bandeau d'un groupe archivé, `src/screens/Archive.tsx` ; écran d'une adresse qui n'ouvre rien, `src/screens/DeadEnd.tsx` ; page de base, `src/screens/BasePage.tsx` ; décision [Plusieurs groupes par téléphone](../decisions/plusieurs-groupes.md).

## Écran

Le titre du bandeau des écrans d'un groupe qui le montrent (liste, soldes, statistiques, adresse inconnue sous le groupe) est un bouton suivi d'un chevron (`onTitle` de `Layout`), qui ouvre la feuille « Mes groupes » ; le détail d'une opération, les formulaires, Moi, Le groupe et ses emoji, la fiche d'un membre et les remboursements suggérés, qui mettent leur propre barre dans le bandeau, ne l'ont pas, ni « Qui es-tu ? », qui montre le titre du groupe sans chevron.

La feuille lit la liste des groupes du téléphone (`listPhoneGroups`, décrite dans [telephone.md](telephone.md)) et n'ouvre aucune copie : titre, icône et solde de chaque ligne sont ceux que l'entrée garde, le groupe affiché compris, son entrée se mettant à jour à chaque publication de son magasin.

Ordre de la liste : le dernier ouvert en tête, le groupe affiché coché (`aria-current`) ; les groupes archivés sous « Archivés · N », repliés, dépliés d'office quand le groupe affiché en est un.

Une ligne : l'icône (emoji Unicode, image d'un emoji du groupe par son adresse, que le cache des images sert hors ligne, mascotte sans icône ou quand l'image échoue, réessayée à la prochaine ouverture de la feuille), le titre (« Nom pas encore connu » pour un groupe repris sans copie), puis « Ce lien ne marche plus » en gris pour une entrée `notFound`, sinon mon solde par `standing` : « Je dois » en rouge, « On me doit » en bleu, « À jour » en gris, rien tant que « qui je suis » est inconnu.

Toucher un autre groupe navigue vers `~/g/<jeton>`, qui l'ouvre depuis sa copie, hors ligne compris ; toucher le groupe affiché referme la feuille sans changer d'écran ; quitter l'écran par le retour arrière, ou « Qui es-tu ? » redemandé, la referme aussi, sans qu'elle se rouvre au retour sur l'écran. « Rejoindre ou créer un groupe » mène à la page de base, `/lien`.

« Archiver ce groupe », dans « Sur ce téléphone » de l'onglet Moi juste au-dessus de « Retirer ce groupe du téléphone », archive le groupe affiché (`setArchived`) sans confirmation ni requête, hors ligne compris, et laisse l'écran où il est ; pour un groupe archivé, la ligne dit « Désarchiver ce groupe ».

L'archivage ne touche ni la copie ni l'abonnement aux notifications.

Un groupe archivé porte en tête des écrans qui ont le menu du bas (liste, soldes et remboursements suggérés, statistiques), sous le bandeau d'un navigateur intégré, la ligne « Ce groupe est archivé » avec « Désarchiver », qui le remet parmi les autres, sur la liste parmi les cartes de tête, après mon solde et mes dépenses à compléter (`ArchivedLine`) ; le détail d'une opération, les formulaires et Moi ne l'ont pas.

Un groupe archivé s'ouvre comme un autre et reste archivé ([telephone.md](telephone.md)).

Un groupe de la liste dont la lecture répond `group_not_found` sans copie à montrer (repris d'une app plus ancienne, copie illisible) ouvre l'écran « groupe introuvable » : le nom que la liste garde dans le bandeau, la mascotte, le message d'erreur, puis en bas de l'écran « Ouvrir un autre lien », « Mes groupes », qui ouvre la feuille, et « Retirer ce groupe du téléphone », qui mène à la confirmation d'un lien mort (saisies perdues dites) ; sans ces deux derniers, `/`, qui rouvre le dernier groupe ouvert, y ramènerait sans fin.

Une page inconnue hors d'un groupe (« Cette page n'existe pas. »), un lien invalide et un groupe que le téléphone ne connaît pas prennent le même écran (`DeadEnd`), sans le retrait : « Ouvrir un autre lien », et « Mes groupes » quand le téléphone en a, une app installée n'ayant pas de barre d'adresse pour en sortir.

L'écran « groupe introuvable » reste en place pendant que le magasin relit le lien (toutes les 30 secondes, au retour au premier plan), sans passer par « Chargement du groupe… », pour qu'une feuille ouverte ne se ferme pas ; une relecture qui échoue faute de réseau montre l'erreur du réseau à sa place.

Un groupe au lien mort qui garde sa copie s'affiche avec l'erreur au-dessus et garde la feuille et Moi.

## Page de base

La page de base, à `/lien` et à `/` quand le téléphone n'a aucun groupe, ouvre un groupe par son lien collé : le logo en grand, « Partage les frais, garde tes amis », le champ « Colle le lien du groupe » et « Ouvrir » ; un texte d'où `tokenFromLink` ne tire aucun jeton est refusé sous le champ, sans appel, un lien valide navigue vers `/g/<jeton>`.

Sa variante se lit dans la liste des groupes du téléphone (`listPhoneGroups`), pas dans l'adresse, et change sur place quand une autre fenêtre ouvre ou retire un groupe, le lien en cours de saisie gardé.

Sous le formulaire, sur les deux variantes : « Pas encore de groupe ? » et « Créer un groupe », qui mène à `/nouveau-groupe` ([groupe.md](groupe.md), section Création).

Sans groupe : le bandeau de l'app (logo et « La Pince »), le lien « Installer l'app » sous le formulaire et la proposition d'installation ([installation.md](installation.md)).

Avec au moins un groupe, archivé compris : le bandeau « Ajouter un groupe » avec une flèche vers le dernier groupe ouvert (`lastOpened`), sans lien ni proposition d'installation, que portent l'écran du groupe (proposition, à l'arrivée) et son onglet Moi (lien).

Un texte en cours de saisie retient la mise à jour de l'app (`useHoldUpdate`).

## Tests

`GroupsSheet.test.tsx` rend un groupe avec une liste posée dans `localStorage` : ordre et coche, trois libellés du solde, ligne sans « qui je suis », lien mort, titre absent, mascotte et image d'emoji du groupe, Archivés repliés puis dépliés, dépliés d'office pour un groupe affiché archivé, touche qui navigue ou referme, retour arrière qui la referme sans la rouvrir au retour.

`Me.test.tsx` : « Archiver ce groupe » au-dessus du retrait, archivage sans requête ni changement d'écran, bandeau sur la liste et pas sur Moi, « Désarchiver » du bandeau et de Moi, hors ligne compris. `GroupScreen.test.tsx` : groupe introuvable sans copie ouvert par `/`, feuille ouverte et refermée, nom du groupe et feuille gardés pendant une relecture, retrait malgré une saisie en attente, perte dite, puis groupe suivant ; lien jamais connu et lien invalide, sans feuille ni retrait sur un téléphone sans groupe, avec la feuille seule sur un téléphone qui en a.

Bout en bout (`groupes-du-telephone.spec.ts`) : deux groupes ouverts dans le même navigateur, passage de l'un à l'autre par la feuille, le solde de la ligne égal au centime à celui de l'onglet Soldes, puis passage hors ligne, et un groupe archivé caché sous « Archivés · 1 » jusqu'au toucher.

Bout en bout, même fichier : archivage depuis Moi, groupe archivé rouvert hors ligne depuis « Archivés » avec son bandeau, puis désarchivé par le bandeau ; groupe de la liste au lien inconnu de l'instance, ouvert par `/` : feuille avec « Ce lien ne marche plus », retrait, puis l'autre groupe.

Captures : `mes-groupes`, `mes-groupes-archives` et `mes-groupes-sombre`, trois autres groupes créés par la route ouverte avec des prénoms du corpus, l'un archivé dans la liste du téléphone.

`App.test.tsx` : page de base sans groupe à `/` et à `/lien`, variante « Ajouter un groupe » (groupes archivés compris) et son retour au dernier groupe ouvert, lien refusé puis lien valide qui navigue, lien en cours de saisie gardé quand la variante change ; `InstallOffer.test.tsx` : ni proposition ni lien d'installation sur la page de base d'un téléphone qui a un groupe, le lien revenu après le retrait du dernier.

Bout en bout (`groupes-du-telephone.spec.ts`) : page de base ouverte par « Rejoindre ou créer un groupe », sans « Installer l'app », retour au groupe, puis lien d'un autre groupe collé qui l'ouvre.

Bout en bout (`install.spec.ts`) : guide relancé de la page de base sans groupe, absent une fois un groupe ouvert.

Captures de la page de base : `coller-le-lien` (sans groupe), `page-de-base-sombre`, `page-de-base-depuis-feuille` et `installation-sans-groupe` (lien « Installer l'app » sur un téléphone).

Captures de l'archivage et du lien mort : `moi-fin` (les deux entrées), `groupe-archive` (bandeau) et `groupe-introuvable-connu` (feuille et retrait).
