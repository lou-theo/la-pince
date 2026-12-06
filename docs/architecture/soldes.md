# Soldes et remboursements

Routes sous `/g/:token` : `/soldes` avec `/soldes/virements`, et `/nouveau-remboursement` (page libre : `?de=` ou `?a=` y mettent un membre d'un côté, `?a=` seul laissant à choisir qui donne, et `?retour=` l'écran des soldes ou la fiche où la croix ramène).

Le calcul des soldes et des remboursements suggérés est dans [calcul.md](calcul.md), le bandeau « Annuler » dans [interface.md](interface.md), les pastilles et la feuille « Rembourser Gaspard » de mes lignes à payer dans [groupe.md](groupe.md), section Moyens de remboursement.

## Modèle

« C'est payé » (`settle.ts` : remboursement d'un virement suggéré lu par le même formulaire, lignes « Payé » gardées tant que leur opération vit, ordre des débiteurs figé à l'ouverture de l'écran, membres offerts par la page libre dans l'ordre des soldes).

Les remboursements suggérés de l'app tiennent compte des invités : `transfers` (`group.ts`) passe au cœur le « Règle avec » de chaque membre tel que `honouredReferents` le retient (décision [Remboursements suggérés](../decisions/remboursements-suggeres.md), section Invités).

La carte d'un invité qui doit suit celle du membre avec qui il règle quand ce membre doit aussi (`transfersByDebtor`), à sa place selon son total sinon.

La carte d'un membre qui règle pour des invités (`debtorCards`) a pour en-tête son propre solde quand il doit par lui-même et qu'une de ses lignes va au groupe, la somme de ses lignes sinon (invité créancier de plus que sa dette : toutes ses lignes vont à l'invité), et sous ses lignes une phrase par invité : « J'avance aussi 3,84 € pour Isidore, qui me les rend » pour un invité qui doit, « Je dois aussi 35,48 € à Joséphine, que le groupe me rend » pour un invité créancier, à la troisième personne sur la carte d'un autre (décision [Moyens de remboursement et invités](../decisions/moyens-de-remboursement.md), point 16).

La phrase part avec le remboursement de l'invité, payé ou réglé ailleurs : l'en-tête redevient la somme des lignes, les autres virements restant inchangés.

« invité » suit le nom sur la carte d'un invité et sur la ligne vers un invité créancier, sauf quand l'invité est moi, dit « Je dois » ou « à moi » ; un nom trop long est coupé avant l'étiquette, qui reste entière.

## Tests

### Bout en bout

« C'est payé » hors ligne, puis soldes d'un second navigateur égaux au centime, « Annuler » d'un paiement déjà envoyé qui les ramène, et remboursement saisi par la page libre.

`invites.spec.ts` : Isidore règle avec Agathe, posé depuis sa fiche ; remboursements suggérés égaux à ceux du cœur au centime, carte d'Agathe à 99,10 € avec « J'avance aussi 3,84 € », carte d'Isidore ensuite ; son remboursement payé, les autres virements inchangés.

### Écrans

`Transfers.test.tsx` (invités : en-tête au solde propre ou à la somme des lignes, phrases à la première et à la troisième personne, carte de l'invité après celle de son membre, étiquette sur la ligne d'un invité créancier) ; captures `remboursements-suggeres-invite`, `remboursements-suggeres-invite-creancier`.
