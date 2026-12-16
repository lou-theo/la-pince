# Revenus

16/12/2026, demandé par le mainteneur : de l'argent reçu pour le groupe (une location annulée et rendue, un geste commercial) ne s'enregistrait que comme une dépense corrigée ou un remboursement détourné. Points 1 à 4 dits par lui, point 4 sur proposition de l'assistant ; points 5 à 9 choisis par l'assistant et révisables.

1. **Un revenu ne compte pas dans les statistiques** (« plus simple si on ne retranche pas les revenus des dépenses dans les stats comme ça pas de pb et pas d'étiquette sur les revenus ») : il ne change que les soldes ; total dépensé, part de chacun, mois et étiquettes l'ignorent, comme un remboursement. Écarté : le retrancher, ce qui demandait des étiquettes sur le revenu et pouvait donner des mois négatifs.
2. **Aucune étiquette sur un revenu** (même phrase), lié à une dépense ou non.
3. **Lien facultatif vers la dépense d'origine** (« je ne veux pas qu'un revenu soit forcément lié à une autre dépense mais il faut inciter »).
4. **Un revenu suit sa dépense** (« ok avec la reco ») : tant que la dépense désignée est supprimée, il est lu comme supprimé, dans la liste, les soldes et les chiffres ; il revient quand elle est restaurée. Rien n'est écrit : supprimer une dépense n'envoie que sa suppression, et l'ordre d'arrivée du revenu et de la suppression ne change rien. Son détail dit « Supprimé avec « Chalet » » et mène à la dépense, à la place de « Restaurer ». Une dépense inconnue du téléphone laisse compter le revenu. Écartés : le compter quand même (soldes faux jusqu'à une suppression à la main) ; le laisser visible hors des soldes (la liste ne dirait plus les soldes).
5. **Une nature de plus, de même forme qu'une dépense** : les payeurs sont ceux qui ont reçu l'argent, les parts ce qui revient à chacun ; l'effet porte le sens (`direction`), seul lu par les soldes, montants et parts restant positifs. Écarté : une dépense à montant négatif, dont chaque lecteur aurait dû connaître le signe.
6. **Le montant rendu peut dépasser celui de la dépense** (frais ou dédommagement compris, deux téléphones hors ligne) : le refuser perdrait une saisie hors ligne.
7. **« Payé par » et « Payé par moi » n'en gardent aucun** : qui a reçu n'a pas payé. Le type « Revenus » les garde seuls.
8. **Au-dessus d'une liste filtrée, une somme par nature** : les dépenses seules dès qu'il y en a une, sinon remboursements et revenus côte à côte, jamais additionnés.
9. **Emoji fixe 💰**, comme 🤝 pour un remboursement.

Raison du lien hors de la saisie, à la racine de la version : il décide si le revenu compte, jamais de son montant.

Coût si faux : une dépense annulée et entièrement rendue compte toujours pour son montant payé dans les statistiques ; le lien étant enregistré, un calcul net reste possible sans changer les données. Une dépense saisie deux fois dont on supprime la copie liée emporte le revenu, à noter de nouveau.
