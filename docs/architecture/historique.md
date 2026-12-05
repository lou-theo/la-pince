# Historique

Historique des modifications d'une opération : ce que chaque version a changé, résumé en libellés, avec la part du membre « qui je suis » avant et après (décision [Détail et historique](../decisions/detail-et-historique.md)). Le téléphone garde toutes les versions de chaque opération (`synchronisation.md`, `telephone.md`) ; l'historique les compare sans rien calculer de neuf : le calcul des parts reste celui de l'effet (`calcul.md`).

## Différence entre deux versions, dans le cœur

`compareRevisions` (`packages/core/src/revisionDiff.ts`) compare deux versions d'une opération pour un membre ; pure, couverte à 100 %.

Elle rend la sorte de la version (`added` pour la première, `changed`, `deleted` pour une suppression, `undeleted` pour une version vivante qui suit une suppression), les libellés qui ont changé, dans l'ordre du résumé (`SUMMARY_ORDER` : titre, emoji, date, montant, qui a payé, répartition), la part du membre (`myShare`) et ce qu'il a payé (`myPayment`), chacun avant et après, 0 sans version, sans part ou sur une suppression.

Une version vivante qui suit une suppression ne rend ici aucun libellé, faute de version vivante juste avant elle : `revisionHistory` la compare à la dernière.

Titre et date se comparent comme textes, l'emoji par son JSON aux clés triées (`canonicalJson`), le montant par le total de l'effet. L'emoji se compare tel que la version le porte : remplacer l'emoji d'un emoji du groupe supprimé par son remplaçant revient à l'appelant.

Qui a payé et la répartition se comparent sur les montants calculés par membre, jamais sur la forme de la saisie : passer de parts égales aux montants qu'elles donnaient, de poids entiers aux mêmes poids en centièmes, ou de poids 1, 1 à 2, 2 ne change rien. La rotation du centime restant ne fait pas de fausse différence, sa graine étant l'identifiant de l'opération, le même dans toutes ses versions.

Un montant changé seul ne dit que « le montant » : la version d'avant est d'abord remise au nouveau total, sa façon de répartir gardée, puis comparée à la nouvelle. Une saisie en montants seuls, sans montant à part, qu'un partage égal de son total redonne au centime (une dépense importée, ou une seule ligne, comme un remboursement) est remise au nouveau total à parts égales : c'est la forme sous laquelle le formulaire de modification rouvre une telle dépense (`editForm`), et donc celle qu'il écrit quand seul le montant change ; pour une seule ligne, cela revient à lui donner tout le nouveau total, ce que le formulaire écrit pour un remboursement. Toute autre saisie ne change que son total, les poids se partageant le reste ; le payeur paie ce que les co-payeurs laissent du nouveau total.

Une saisie que le nouveau total rendrait invalide (des montants qui ne s'additionnent plus au total, des poids à qui il ne reste rien) se compare telle quelle, et la répartition change alors .

Limite connue : quand seul le montant change et qu'un reste à partager apparaît ou disparaît à côté des montants à part (montant porté au-delà des montants à part qui le couvraient, ou ramené à leur somme), le formulaire ajoute ou retire des lignes à poids et l'historique dit « la répartition » en plus du montant ; aucun montant n'est faux, et la fréquence de ce cas n'est pas mesurée.

La répartition change aussi quand un montant à part est ajouté, retiré, renommé ou donné à d'autres membres, même sans effet sur les parts ; les montants à part se comparent par leur nom, leur montant et leurs membres triés, chacun apparié une seule fois. Un centime restant qui passe d'un membre à un autre change la répartition, les soldes bougeant.

Le détail de chaque libellé reste brut : paiements ou parts de la version d'avant contre ceux de la nouvelle, seulement les membres dont le montant bouge, triés par identifiant ; pour la répartition, les montants à part ajoutés et retirés, dans l'ordre de leur saisie, un montant à part modifié comptant pour un retiré et un ajouté.

La nature de l'opération (dépense ou remboursement) ne se compare pas : seul un import peut la changer. Deux versions sans aucune différence rendent une liste vide, ce qu'un enregistrement sans modification produit.

`revisionHistory` rend la différence de chaque version d'une opération à la précédente ; une version vivante qui suit une suppression compare ses libellés à la dernière version vivante d'avant la suppression, sa part et son paiement partant de 0. Comparer une version à restaurer à la version courante, supprimée ou non, revient à prendre la dernière différence de l'historique suivi de cette version.

`sameContent` dit si deux versions ont le même contenu (titre, jour, emoji et saisie, ou deux suppressions de même titre et de même jour), quels qu'en soient l'auteur, l'identifiant, l'heure et la version restaurée : restaurer une version égale à la courante ne changerait rien. Une restauration se reconnaît à son champ `restoredFrom`, jamais à l'égalité de contenu, qu'une modification faite à la main peut aussi retrouver.

## Tests

`revisionDiff.test.ts` : un cas par règle, le dîner des maquettes au centime, le corpus anonymisé (chaque opération comparée à elle-même, puis réécrite à parts égales, sans libellé quand elle redonne ses parts et avec la seule répartition sinon, et réécrite à parts égales à un autre montant, avec le seul montant dans le premier cas), et des propriétés (fast-check) sur des saisies tirées au hasard.
