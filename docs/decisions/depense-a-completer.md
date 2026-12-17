# Dépense à compléter

16/12/2026, demandé par le mainteneur : « pouvoir enregistrer une dépense incomplète », quand qui enregistre ne sait pas qui a pris quoi ; elle remplit le titre, le montant, les participants et « ce qu'elle sache », « que les autres participants remplisse à leur tour leur truc ». Points 1 à 12 dits ou acceptés par lui, l'assistant ayant proposé ce que chaque point signale ; points 13 à 24 choisis par l'assistant les 16 et 17/12/2026, révisables. Ce fichier dit les règles ; ce qui est déjà en place se lit dans l'issue [Dépense à compléter](https://github.com/lou-theo/la-pince/issues/236) et dans le doc d'architecture, et une règle au futur n'est pas encore codée.

## Ce que le mainteneur a décidé

1. **Elle ne compte pas tant qu'elle n'est pas complète**, ni dans les soldes ni dans les statistiques.
2. **Chacun remplit ses plats** quand la dépense a des lignes, **son montant** sinon (« oui il faut gérer les 2 »). Écarté : l'un des deux seul.
3. **Elle est complète quand il ne reste rien à attribuer** (« la 1 est mieux ») **et que chaque participant a au moins un plat ou un montant à lui, hors frais communs** (précision de l'assistant, confirmée : « oui chaque participant doit avoir au moins une dépense hors frais (ça peut etre une dépense partagée) »). Qui n'a rien pris se décoche. Cela se déduit de la saisie, aucun statut « a répondu » n'est gardé. Écartés : attendre que chacun ait répondu (« ça va être courant de remplir pour quelqu'un d'autre ») ; une clôture à la main (« pas dingue »).
4. **Des frais communs** (une livraison) seront dits au départ, par le ticket, et partagés à parts égales ; sinon « Partager à N » partagera le montant restant, pour n'importe qui (« oui la 1ere »). Des frais tapés à la main comptent comme un plat. Écarté : partager d'office ce qui reste, un plat oublié passant alors pour des frais.
5. **« À compléter » prendra la place de « Payé par moi »** parmi les filtres rapides ; « Payé par moi » restera dans « Filtres », par le choix du payeur. Le filtre montrera toutes les dépenses à compléter du groupe et se croisera avec « Me concerne », qui garde celles dont je suis participant ou payeur (proposé par l'assistant, « ok avec la reco »).
6. **Liste** : chaque dépense à compléter gardera sa date, et un bandeau replié en haut, « Je dois compléter N dépenses », activera les deux filtres. Écartés : les remonter toutes, un bloc à part, « il va y avoir des listes très longues ».
7. **Compléter passera par le formulaire de modification**, ouvert sur la répartition (idée du mainteneur). Écartés : un écran par personne, des boutons « Je prends » dans la dépense.
8. **Enregistrer avec un reste** : « Ajouter » posera la question dès qu'il reste quelque chose, au lieu d'un bouton à part ; corriger un titre ne rendra jamais une dépense incomplète.
9. **Qui sera prévenu** (« on prévient au début et à la fin ») : à la création, ceux à qui il manque quelque chose ; une fois complète, tous les participants et payeurs sauf l'auteur ; rien entre les deux.
10. **Relance** (« je veux les 2 : bouton et relance auto ») : un rappel à 2 jours puis à 7 jours, et un bouton ouvert à n'importe qui, une fois par jour et par personne au plus. Délais au jugé de l'assistant.
11. **Les réponses s'additionneront** (« ok avec ka reco d'aditionner les réponses ») : une réponse n'enverra que ce qu'elle change et le serveur l'ajoutera aux autres, pour les dépenses à compléter seules ; partout ailleurs, la dernière version arrivée remplace tout (décision [Conflits et refus hors ligne](conflits-hors-ligne.md)). Deux personnes qui prennent le même plat ne s'additionnent pas.
12. **Une réponse qui ne s'additionne pas sera refusée et dite** (« il faut prévenir l'utilisateur ») : en ligne, retour sur la dépense à jour avec la raison ; hors ligne, rien de plus, la dépense reste à compléter (« ok avec la proposition pour faire simple »).

## Ce que l'assistant a choisi

13. **Une version 3 de la saisie** (`entryV3Schema`), pour la dépense seule : payeurs et total comme en version 2 ; les participants, écrits explicitement, sans quoi rien ne dirait qu'il manque quelqu'un ; un montant fixé par membre, facultatif ; des montants à part dont les membres peuvent manquer. Aucun poids : un poids prend tout ce qui reste, plus rien ne manquerait. Écarté : un drapeau « à compléter » sur la version 2, dont chaque lecteur aurait calculé des parts fausses.
14. **Le schéma ne refuse jamais ce qui manque**, c'est `completionOf` qui le dit, et lui seul. Il refuse ce qui ne peut pas être vrai : plus attribué que le total, les montants à part que personne n'a pris compris ; un membre servi sans être participant ; un participant, un payeur ou un identifiant en double ; une remise ou un montant sans membre marqués frais communs.
15. **Une version 3 qui ne manque de rien est acceptée et compte**, lue comme la version 2 qui dit la même chose (`completedEntry`), au même centime. Aucun lecteur ne déduit « à compléter » du numéro de version. Écarté : la refuser, ce qui ferait rejeter au téléphone la page de changements entière.
16. **Deux listes dans l'app**, les opérations qui comptent et celles en attente : un lecteur qui oublie la seconde cache une ligne, il ne fausse jamais un solde. Écarté : un effet facultatif sur toutes les opérations, à vérifier par chaque lecteur.
17. **Chaque montant à part a un identifiant stable**, tiré à sa création et gardé par toute modification : sans lui, le serveur ne distinguerait pas un prix changé d'un plat retiré. Il est obligatoire en version 3, facultatif en version 2 pour ne pas se perdre quand la dépense devient complète.
18. **La marque « frais communs » se garde une fois la dépense complète** (`common`, facultative en version 2) : sans elle, retirer un plat d'une dépense complète ferait attendre aussi ceux qui n'ont que la livraison. Ni elle ni l'identifiant ne changent une part, et l'historique ne les compare pas.
19. **Lire avant d'écrire** : un téléphone resté sur une app d'avant refuse entière la page de changements qui contient une version 3, ou une version 2 dont un montant à part porte un identifiant ou la marque ; il garde sa copie et sa file, continue d'envoyer, et relit tout une fois à jour. De même un service worker d'avant perd le message entier pour un genre d'avis qu'il ne connaît pas et n'ouvre que l'accueil. La lecture de tout ce contrat part donc seule, rien ne l'écrivant.
20. **Une remise que personne n'a prise laisse la dépense à compléter**, même sans rien à payer : la partager d'office donnerait à tous la promo du plat d'un seul. Une remise lue sur un ticket reste donnée à tous les cochés. Écarté : obliger une remise à avoir des membres.
21. **Il reste de l'argent alors que chacun a quelque chose** (4,70 €) : la dépense attend tous ses participants et payeurs, sinon personne ne serait prévenu.
22. **Un revenu lié à une dépense à compléter attend avec elle** : hors des soldes, il y entre en même temps qu'elle. Supprimer la dépense le supprime aussi, comme pour toute dépense (décision [Revenus](revenus.md), point 4).
23. **Personne n'a de montant à 0,00 €** : qui n'a rien pris se décoche, et n'est alors plus prévenu.
24. **Restaurer une version à compléter par-dessus une complète sera permis**, la feuille disant que la dépense sort des soldes : l'annulation d'une restauration se sert du même geste.

Textes des avis (choix de l'assistant), lus par l'app et que rien n'envoie encore : « Basile me laisse « Pizzas » à compléter », « « Pizzas » est complète et compte dans les soldes », et pour le rappel, sans auteur puisque personne n'a rien écrit, « « Pizzas » attend que je la complète ».

## Question ouverte

Une dépense faite seulement de frais communs (une livraison de 4,00 € partagée à quatre) n'est jamais complète avec la règle du point 3 prise à la lettre : rien ne reste, mais personne n'a rien à lui. La règle est appliquée telle quelle, à un seul endroit (`withoutOwn`, `packages/core/src/completion.ts`), jusqu'à la réponse du mainteneur.

## Coût si faux

Dès la première version 3 enregistrée, sa lecture ne se retire plus : les téléphones refuseraient la page entière. Un champ oublié demanderait une version 4. Une règle « complète » trop stricte laisse une dépense hors des soldes, ce que la liste montrera ; trop large, elle fait compter des parts que personne n'a dites. La règle elle-même peut changer sans migration, rien de ce qu'elle déduit n'étant enregistré, mais chaque dépense en attente serait alors relue avec la nouvelle.
