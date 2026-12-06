# Soldes et remboursements

Routes sous `/g/:token` : `/soldes` avec `/soldes/virements`, et `/nouveau-remboursement` (page libre : `?de=` ou `?a=` y mettent un membre d'un côté, `?a=` seul laissant à choisir qui donne, et `?retour=` l'écran des soldes ou la fiche où la croix ramène).

Le calcul des soldes et des remboursements suggérés est dans [calcul.md](calcul.md), le bandeau « Annuler » dans [interface.md](interface.md), les pastilles et la feuille « Rembourser Gaspard » de mes lignes à payer dans [groupe.md](groupe.md), section Moyens de remboursement.

## Modèle

« C'est payé » (`settle.ts` : remboursement d'un virement suggéré lu par le même formulaire, lignes « Payé » gardées tant que leur opération vit, ordre des débiteurs figé à l'ouverture de l'écran, membres offerts par la page libre dans l'ordre des soldes).

## Tests

### Bout en bout

« C'est payé » hors ligne, puis soldes d'un second navigateur égaux au centime, « Annuler » d'un paiement déjà envoyé qui les ramène, et remboursement saisi par la page libre.
