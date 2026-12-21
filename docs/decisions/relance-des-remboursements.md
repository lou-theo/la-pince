# Relance des remboursements

20/12/2026, besoin dit par le mainteneur le 17/12 : « notifier automatiquement une personne qui passe en dessous de 50€ afin de l'inviter à rembourser » ; le 20/12 : l'argent dû traîne « sur plusieirs semaines voire mois », « c'est de l'oubli souvent ou pas envi de relancer directement », « pour moi il faut les 2 » (cette relance et la demande de remboursement). Points a et c dits par le mainteneur le 20/12, point b proposé par l'assistant et accepté (« ok avec la reco pour le seuil à fixer »), point d proposé par l'assistant. Mise en œuvre : `docs/architecture/relance-remboursements.md`.

- (a) une vérification quotidienne par la tâche planifiée, pas à chaque écriture, et deux avis réglables séparément : le passage au-dessus du seuil et un rappel par semaine tant que la dette y reste (« on peut mettre le check avec la tache plannifiée déjà existante ou en faire une autre », « prévoyons 2 réglages dans les notifs : quand passe en dessous du seuil et rappel toutes les semaines »).
- (b) un seuil par groupe, 50 € par défaut, que tout membre peut changer, à côté des autres réglages du groupe.
- (c) le premier soir où les avis partent, toute dette déjà au-dessus du seuil reçoit l'avis de passage, sans traitement particulier (« ok ça me va de relancer tout ceux à 50€ le 1er soir après mise en place »).
- (d) la dette d'un membre est le total de ses remboursements suggérés, comparée strictement au seuil : 50,00 € ne relance pas, 50,01 € relance ; l'avis dit ce total et à qui, comme le toucher qui ouvre ces remboursements suggérés.

Écartés : un seuil fixe pour l'instance, qu'aucun autre groupe ne pourrait adapter ; un seuil choisi par chacun, qui laisserait le débiteur décider quand on le relance ; une vérification à chaque écriture, qui ajouterait le calcul des soldes à chaque envoi d'opérations.

Coût si faux : le seuil est un champ du groupe à retirer ; la règle de la dette et de la relance est isolée dans le cœur (`debtsOf`, `refundReminderStep`), sans toucher au calcul des soldes.
