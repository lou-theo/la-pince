# Remboursements suggérés

18/11/2026, proposé par l'assistant, accepté par le mainteneur ; invités ajoutés le 05/12/2026, à la demande du mainteneur (décision [Moyens de remboursement et invités](moyens-de-remboursement.md)).

Algorithme glouton de Spliit (créanciers puis débiteurs, dans un ordre fixe par identifiant), stable : un virement suggéré une fois fait laisse les suivants inchangés, quel que soit l'ordre dans lequel les membres remboursent. Sur les soldes de l'export du 16/11 (13 membres à solde non nul, dans l'ordre des identifiants Tricount ; le nombre dépend de cet ordre ; l'import garde les identifiants de Tricount, le corpus de démo en a d'autres, PR #5), 12 virements contre 11 pour le plus gros créancier contre le plus gros débiteur d'abord et pour le minimum exact (script local du 18/11, non contre-vérifié), deux alternatives écartées pour leur instabilité.

## Invités

Un invité règle avec un seul membre permanent (`settlesWith`). Avant le glouton, le solde de chaque invité s'ajoute à celui de ce membre, et l'invité sort du glouton ; le glouton tourne sur ces soldes, qui somment toujours à zéro. S'y ajoute, pour chaque invité à solde non nul, un seul remboursement suggéré entre lui et ce membre, de tout son solde : de l'invité vers le membre si l'invité doit de l'argent, du membre vers l'invité si l'invité est créancier, le membre recevant alors du groupe ce qui revenait à l'invité. Les soldes affichés restent ceux de chacun, l'invité compris.

Un groupe sans invité a les mêmes remboursements suggérés qu'avec le glouton seul. Un « Règle avec » se juge sur la liste des membres, jamais sur les soldes : un « Règle avec » qui désigne un membre inconnu est ignoré, et, en chaîne (A règle avec B, B règle avec C, que le serveur refuse à l'écriture), A entre dans le glouton comme un membre ordinaire tandis que B garde C ; l'app n'en affiche rien.

La stabilité est gardée : un remboursement entre l'invité et son membre, entier ou partiel, change leurs deux soldes de sens opposés et laisse leur somme, donc le glouton, inchangée, seul le remboursement suggéré de l'invité diminuant ; un virement du glouton fait reste stable comme sans invité (déduit, testé au centime par le cœur des moyens de remboursement, en enregistrant chaque virement suggéré un par un, dans plusieurs ordres).

Écartés : plusieurs membres au choix pour un invité, l'app réglant avec celui au solde le plus haut ou le plus bas, parce que ce choix bouge quand d'autres remboursent. Exemple vérifié à la main le 05/12 : un invité G à -10 € règle avec A (+60 €) ou B (+55 €), C est à -105 € ; suggérés : G→A 10, C→A 50, C→B 55 ; une fois C→A 50 enregistré, A tombe à 10 € et B devient le plus haut, d'où G→B 10, C→A 10, C→B 45 au lieu de G→A 10 et C→B 55 inchangés. Écarté aussi : le solde de l'invité partagé à égalité entre plusieurs membres. Écartée enfin : la règle jouant seulement pour un invité débiteur, instable, un invité qui rend trop devenant créancier : traité comme les autres, il sortirait du solde de son membre et les virements du groupe bougeraient ; avec la règle symétrique, ils restent inchangés.

La saisie d'un remboursement reste libre : le « Règle avec » ne contraint que les remboursements suggérés. Un invité qui paie directement un autre membre que le sien est accepté sans garde (choix de l'assistant) : les soldes changent, et les remboursements suggérés se recalculent sur eux.

Coût si faux : un virement de plus que le minimum, algorithme isolé et remplaçable ; avec invités, des virements suggérés faux, jamais les soldes, d'où les tests au centime et de stabilité.
