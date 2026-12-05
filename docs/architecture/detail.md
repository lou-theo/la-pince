# Détail d'une opération

Repères : `src/screens/OperationDetail.tsx`, `Operations.module.css`, décision [Détail d'une dépense et historique des modifications](../decisions/detail-et-historique.md).

## Écran

Route `/operations/:id` sous `/g/:token`. L'écran prend tout l'écran, sans menu du bas (`chromeOf`) : sa barre porte la flèche de retour à la liste (« Retour aux dépenses »), le titre « Dépense » ou « Remboursement » et le bouton « Modifier », un lien vers `/operations/:id/modifier`.

De haut en bas : la tuile de l'emoji, le titre, le jour (`formatDayShort`, « sam. 21 novembre 2026 ») et le montant sur une ligne ; « En attente d'envoi » tant que sa version attend dans la file ; qui a payé ; la répartition et les montants à part ; la ligne de qui l'a ajoutée ou modifiée ; « Supprimer la dépense » (ou « le remboursement ») au pied.

Une dépense à plusieurs payeurs a sa section « Paiements », une ligne par payeur (avatar, prénom ou « Moi », montant payé), dans l'ordre des membres et moi en dernier, ma ligne surlignée.

Une dépense à un seul payeur dit « Payé par Basile » et le montant sur une seule ligne, sans titre de section.

Un remboursement garde sa phrase « qui rembourse qui » (`whoReimbursed`), sans ligne de payeur.

La répartition liste la part de chaque membre concerné, tirée de l'effet, dans l'ordre des membres ; les montants à part d'une saisie en version 2 suivent avec leurs participants. Un remboursement à un seul membre n'a pas de répartition, sa phrase disant tout.

## Ligne « Ajoutée par » ou « Modifiée par »

« Ajoutée par » quand la version courante est la première de l'opération, « Modifiée par » sinon, avec l'auteur de la version courante (« moi » pour qui je suis) ; au masculin pour un remboursement.

Elle lit la version courante seule, pas l'historique, et tient donc aussi quand le téléphone n'a pas encore relu toutes les versions.

`OperationView.edited` le dit : une version du serveur dont le `seq` diffère du `createdSeq` de l'opération, ou une version de la file qui suit une autre version de la même opération, sur le serveur ou dans la file (`overlay`). Une opération supprimée puis restaurée est donc « Modifiée ».

Une version de la file que le serveur a déjà, relue avant qu'elle quitte la file, garde ce que dit la version du serveur : la dépense qu'on vient d'ajouter ne passe pas à « Modifiée » pendant son envoi.

Une version sans auteur vient de l'import Tricount : « Ajoutée dans Tricount » ou « Modifiée dans Tricount », la mascotte de l'app (`public/icon.svg`) à la place de l'horloge.

L'heure est celle où le téléphone a enregistré la version (`recordedAt`), sur l'horloge du téléphone qui l'affiche : « dim. 22 nov. à 18:30 », avec l'année quand elle n'est pas celle du jour du téléphone (`formatRecorded`, `useToday`). Une version sans heure (import, version écrite avant ce champ) n'affiche aucun jour, le jour de la dépense n'étant pas celui de sa saisie.

## Suppression

« Supprimer la dépense » demande une confirmation en ligne, « Supprimer « titre » pour tout le groupe ? », puis met en file la version de suppression (`deletionOf`) et revient à la liste en remplaçant l'entrée de l'historique du navigateur, sauf si la personne a déjà quitté l'écran ; une erreur de mise en file s'affiche sous la confirmation.

Une opération inconnue ou supprimée affiche « Cette dépense n'existe pas, ou elle a été supprimée. » sous la même barre, sans « Modifier ».

## Tests

- Modèle : `edited` et `recordedAt` d'une opération (`group.test.ts`), formats des jours et de l'heure d'enregistrement (`dates.test.ts`).
- Écran (`OperationDetail.test.tsx`, `App.test.tsx`) : barre et retour, payeur seul ou plusieurs payeurs avec ma ligne, première et dernière version, moi, import avec et sans heure, remboursement, opération inconnue.
- Bout en bout (`detail.spec.ts`) : une dépense ajoutée dans un navigateur, modifiée dans un second, dit « Modifiée par Basile » et l'heure dans le premier.
- Captures : `depense` (import), `depense-version-2` (un payeur, modifiée par moi), `depense-deux-payeurs`, `depense-sombre`, `remboursement-detail`, `depense-suppression`.
