# Soldes et remboursements

Routes sous `/g/:token` : `/soldes` avec `/soldes/remboursements` (l'ancienne adresse `/soldes/virements` y redirige), et `/nouveau-remboursement` (page libre : `?de=` ou `?a=` y mettent un membre d'un côté, `?a=` seul laissant à choisir qui donne, et `?retour=` l'écran des soldes ou la fiche où la croix ramène).

Ouverte depuis l'onglet Remboursement d'une nouvelle dépense ou d'un nouveau revenu ([saisie.md](saisie.md), Type de la dépense), la page reçoit aussi `?montant=`, le montant déjà tapé, et `?retour=` l'écran où sa croix ramenait.

Neuve, la page porte les onglets du type dans son bandeau, à la place du titre ; modifiée, elle garde le titre « Remboursement ». Son bouton est en bas du formulaire, comme ceux de la dépense et du revenu : « Ajouter le remboursement » à l'ajout, « Enregistrer » à la modification.

`?montant=` est en centimes entiers, relu par `linkedAmount` (`back.ts`) : absent, à 0, au-delà du plafond ou mal écrit, le champ s'ouvre vide, sans erreur.

Un montant venu ainsi compte comme une saisie commencée : fermer la page demande « Abandonner cette saisie ? ».

La grille des membres ignore les touchers pendant 0,4 s à son ouverture : sur un petit écran elle s'ouvre sous le doigt, et le second toucher d'un double appui sur le lien qui l'ouvre y choisirait quelqu'un.

Le calcul des soldes et des remboursements suggérés est dans [calcul.md](calcul.md), le bandeau « Annuler » dans [interface.md](interface.md), les pastilles et la feuille « Rembourser Gaspard » de mes lignes à payer dans [groupe.md](groupe.md), section Moyens de remboursement.

## Écran Soldes

Repères : `Balances.tsx` (`MyBalance`), `model/balances.ts`.

En tête, sans carte, mon solde en une phrase (`myBalanceSentence`) : « Je dois 99,10 € » en rouge, « On me doit 139,23 € » en bleu ou « Je suis à jour » ; dessous, « 12 remboursements suggérés » mène à `/soldes/remboursements`, et « Tout est soldé » le remplace quand le groupe n'a aucun remboursement suggéré.

Le classement porte tous les membres, moi compris : ma ligne, « Moi », est à sa place parmi les autres, en gras sur un fond à part. Le sac ou le boulet de chacun suit l'échelle de tous les soldes (`decorScale`), pour qu'il ait la même taille sur tous les téléphones.

## Remboursements suggérés

Repères : `Transfers.tsx`, `model/settle.ts`.

Un débiteur autre que moi qui n'a qu'une ligne tient sur une seule entrée (`SingleTransfer`), « Léandre », « doit à Eulalie », le montant et « C'est payé » ; une fois payée, l'entrée reste à sa place, barrée, sur le vert pâle des lignes payées. Moi, ou un débiteur à plusieurs lignes, garde une carte : son total en tête, une ligne par remboursement.

Sous 375 px de large, un nom passe à la ligne au lieu d'être coupé, « invité » sous lui, et les pastilles d'une ligne à payer passent sous le nom et le montant (`Balances.module.css`).

## Formulaire du remboursement

Repères : `ReimbursementForm.tsx`.

Dans l'ordre : le solde de qui donne, à défaut de qui reçoit (`balanceContext`), puis le montant et la date, puis « De » et « À », et la grille des membres.

## Modèle

« C'est payé » (`settle.ts` : enregistrement d'un remboursement suggéré lu par le même formulaire, lignes « Payé » gardées tant que leur opération vit, ordre des débiteurs figé à l'ouverture de l'écran, membres offerts par la page libre dans l'ordre des soldes).

Les remboursements suggérés de l'app tiennent compte des invités : `transfers` (`group.ts`) passe au cœur le « Règle avec » de chaque membre tel que `honouredReferents` le retient (décision [Remboursements suggérés](../decisions/remboursements-suggeres.md), section Invités).

La carte d'un invité qui doit suit celle du membre avec qui il règle quand ce membre doit aussi (`transfersByDebtor`), à sa place selon son total sinon.

La carte d'un membre avec qui des invités règlent (`debtorCards`) a pour en-tête la somme de ses lignes, comme toute carte : ce qu'il passe au groupe pour un invité qui doit y est compris, ce qu'il doit à un invité créancier aussi ; aucune phrase ne le redit (décision [Moyens de remboursement et invités](../decisions/moyens-de-remboursement.md), point 16).

L'étiquette accessible de ma carte dit « au groupe » seulement quand toutes mes lignes vont au groupe (`toGroup`), « Je dois 35,48 € » sinon : invité, ou ligne vers un invité créancier.

« invité » suit le nom sur la carte d'un invité comme sur la ligne vers un invité créancier ; sauf quand l'invité est moi, dit « Je dois » ou « à moi ».

## Tests

### Bout en bout

« C'est payé » hors ligne, puis soldes d'un second navigateur égaux au centime, « Annuler » d'un paiement déjà envoyé qui les ramène, et remboursement saisi par la page libre.

`invites.spec.ts` : Isidore règle avec Agathe, posé depuis sa fiche ; remboursements suggérés égaux à ceux du cœur au centime, carte d'Agathe à 102,94 €, carte d'Isidore ensuite ; son remboursement payé, les autres remboursements suggérés inchangés.

### Écrans

`Transfers.test.tsx` (invités : en-tête à la somme des lignes, « au groupe » seulement pour des lignes au groupe, carte de l'invité après celle de son membre, étiquette sur la ligne d'un invité créancier) ; captures `remboursements-suggeres-invite`, `remboursements-suggeres-invite-creancier`.
