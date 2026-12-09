# Suivi dans les issues

08 et 09/12/2026, demandé par le mainteneur : les orchestrateurs menés en parallèle se bloquaient sur des conflits git dans le plan du cadrage (« douleur importante »), les numéros d'étape ne lui parlaient pas (« pas parlant »), et depuis une PR il ne savait pas « où ça en est dans l'orchestration et merge, il faudrait un indicateur d'étape x/n dans le titre ou description ». Issues et sous-issues retenues par lui (« ça semble tacler les différentes problematiques »), kanban demandé par lui (« faire un projet sur github pour avoir un kanban »).

L'avancement vit dans des issues GitHub, jamais dans un fichier du repo : une issue par fonction, nommée par son sujet, créée dès la demande, et une sous-issue par morceau (une PR ou plus), créées au découpage. Les issues des fonctions sont rangées par statut (À cadrer, À faire, En cours, Fait) dans le kanban public [La Pince](https://github.com/users/lou-theo/projects/2) ; les sous-issues n'y ont pas de carte, leur avancement s'affiche sur l'issue de la fonction.

Une PR qui avance une fonction porte son nom en tête de titre et ferme la sous-issue du morceau qu'elle finit ; sa place dans le découpage se lit sur l'issue (sous-issues fermées sur le total), sans indicateur x/n dans le titre, que les issues rendent inutile (le mainteneur, 09/12 : « tu parles encore du niveau d'avancement sur x/n titre des pr mais du coup plus besoin avec les issues »). L'application (création des issues, mouvements des cartes, `Closes` ou `Refs`) est la règle « Où écrire » d'`AGENTS.md`.

Forme d'une issue, demandée par le mainteneur le 09/12 (« la mainiere dont sont ecrit les issues ne me va pas », « avec notamment parties contexte et objectif. ne pas parler de ce qui a déjà été fait, pas de sens, c'est les sous issues qui font ça », « avoir type "feature" et "run" ») : l'issue d'une fonction porte le type `Feature` ou `Run` et son corps tient en Contexte, Objectif et au plus une Approche (macro) ; ce qui est fait se lit dans les sous-issues fermées.

Raisons : aucune PR ne touche plus un fichier commun pour dire son statut, donc deux PR menées en parallèle n'entrent plus en conflit pour cela ; l'issue d'une fonction montre son avancement en direct (sous-issues fermées sur le total), à jour à chaque fusion.

Écartés : un indicateur x/n dans le titre des PR (figé à l'ouverture, redondant avec l'issue) ; garder le plan dans `docs/cadrage/README.md` avec une ligne par morceau séparée par une ligne vide (moins de conflits entre fonctions, mais toujours un fichier commun que chaque PR modifie, et un statut figé dans le titre) ; un fichier par fonction (plus de conflit entre fonctions, mais pas d'avancement visible depuis une PR ni de vue d'ensemble).

Coût si faux : le statut sort du repo et se lit par GitHub ou `gh` ; un clone hors ligne ne le voit plus, et changer d'hébergeur demanderait de l'exporter.
