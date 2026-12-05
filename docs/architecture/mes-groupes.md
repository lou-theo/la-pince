# Mes groupes

Repères : feuille ouverte du titre du bandeau d'un groupe, `src/screens/GroupsSheet.tsx`, décision [Plusieurs groupes par téléphone](../decisions/plusieurs-groupes.md).

## Écran

Le titre du bandeau des écrans d'un groupe qui le montrent (liste, détail d'une dépense, soldes, statistiques, adresse inconnue sous le groupe) est un bouton suivi d'un chevron (`onTitle` de `Layout`), qui ouvre la feuille « Mes groupes » ; les formulaires, Moi, Le groupe et ses emoji, la fiche d'un membre et les remboursements suggérés, qui mettent leur propre barre dans le bandeau, ne l'ont pas, ni « Qui suis-je ? », sans titre de groupe.

La feuille lit la liste des groupes du téléphone (`listPhoneGroups`, décrite dans [telephone.md](telephone.md)) et n'ouvre aucune copie : titre, icône et solde de chaque ligne sont ceux que l'entrée garde, le groupe affiché compris, son entrée se mettant à jour à chaque publication de son magasin.

Ordre de la liste : le dernier ouvert en tête, le groupe affiché coché (`aria-current`) ; les groupes archivés sous « Archivés · N », repliés, dépliés d'office quand le groupe affiché en est un.

Une ligne : l'icône (emoji Unicode, image d'un emoji du groupe par son adresse, que le cache des images sert hors ligne, mascotte sans icône ou quand l'image échoue, réessayée à la prochaine ouverture de la feuille), le titre (« Nom pas encore connu » pour un groupe repris sans copie), puis « Ce lien ne marche plus » en gris pour une entrée `notFound`, sinon mon solde par `standing` : « Je dois » en rouge, « En positif de » en bleu, « À jour » en gris, rien tant que « qui je suis » est inconnu.

Toucher un autre groupe navigue vers `~/g/<jeton>`, qui l'ouvre depuis sa copie, hors ligne compris ; toucher le groupe affiché referme la feuille sans changer d'écran ; quitter l'écran par le retour arrière, ou « Qui suis-je ? » redemandé, la referme aussi, sans qu'elle se rouvre au retour sur l'écran. « Rejoindre ou créer un groupe » mène à `/lien`.

## Tests

`GroupsSheet.test.tsx` rend un groupe avec une liste posée dans `localStorage` : ordre et coche, trois libellés du solde, ligne sans « qui je suis », lien mort, titre absent, mascotte et image d'emoji du groupe, Archivés repliés puis dépliés, dépliés d'office pour un groupe affiché archivé, touche qui navigue ou referme, retour arrière qui la referme sans la rouvrir au retour.

Bout en bout (`groupes-du-telephone.spec.ts`) : deux groupes ouverts dans le même navigateur, passage de l'un à l'autre par la feuille, le solde de la ligne égal au centime à celui de l'onglet Soldes, puis passage hors ligne, et un groupe archivé caché sous « Archivés · 1 » jusqu'au toucher.

Captures : `mes-groupes`, `mes-groupes-archives` et `mes-groupes-sombre`, trois autres groupes créés par la route ouverte avec des prénoms du corpus, l'un archivé dans la liste du téléphone.
