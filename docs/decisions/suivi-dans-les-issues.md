# Suivi dans les issues

09/12/2026, demandé par le mainteneur : les orchestrateurs menés en parallèle se bloquaient sur des conflits git dans le plan du cadrage (« douleur importante »), les numéros d'étape n'étaient « pas parlants », et depuis une PR il ne savait pas « où ça en est dans l'orchestration et merge, il faudrait un indicateur d'étape x/n dans le titre ou description ». Issues et sous-issues retenues par lui (« ça semble tacler les différentes problematiques »), kanban demandé par lui (« faire un projet sur github pour avoir un kanban »).

L'avancement vit dans des issues GitHub, jamais dans un fichier du repo : une issue par fonction, nommée par son sujet, et une sous-issue par morceau (une PR ou plus), créées dès le découpage. Les issues des fonctions sont rangées par statut (À cadrer, À faire, En cours, Fait) dans le kanban public [La Pince](https://github.com/users/lou-theo/projects/2) ; les sous-issues n'y ont pas de carte, leur avancement s'affiche sur l'issue de la fonction.

Une PR qui avance une fonction se titre « <fonction> (x/n) : <ce que fait la PR> », x étant le rang de son morceau parmi les n sous-issues de la fonction ; x/n dit la place du morceau dans le découpage, pas l'ordre de fusion, deux morceaux menés en parallèle pouvant fusionner dans le désordre. Sa description s'ouvre sur le lien de l'issue de la fonction, et `Closes #<sous-issue>` ferme le morceau à la fusion de la PR qui le finit.

Raisons : aucune PR ne touche plus un fichier commun pour dire son statut, donc deux PR menées en parallèle n'entrent plus en conflit pour cela ; l'issue d'une fonction montre son avancement en direct (sous-issues fermées sur le total), à jour à chaque fusion.

Écartés : garder le plan dans `docs/cadrage/README.md` avec une ligne par morceau séparée par une ligne vide (moins de conflits entre fonctions, mais toujours un fichier commun que chaque PR modifie, et un statut figé dans le titre) ; un fichier par fonction (plus de conflit entre fonctions, mais pas d'avancement visible depuis une PR ni de vue d'ensemble).

Coût si faux : le statut sort du repo et se lit par GitHub ou `gh` ; un clone hors ligne ne le voit plus, et changer d'hébergeur demanderait de l'exporter.
