# Saisie d'une dépense

Routes sous `/g/:token` : `/operations/:id/modifier` et `/nouvelle-depense`.

L'app n'écrit que la version 1 et n'ouvre le formulaire que sur elle ; elle lit la version 2 partout ailleurs (liste, détail avec ses montants à part et le montant de chaque payeur, soldes, filtres).

## Deux étapes

`OperationForm.tsx` montre l'étape de la dépense ou, sous `?etape=repartition` sur la même adresse, celle de la répartition (`SplitStep.tsx`), une entrée de l'historique que le retour du navigateur quitte, le formulaire restant monté (wouter ne lit que le chemin) ; une adresse ouverte sur cette étape (rechargement) retombe sur la première.

Enregistrée depuis la seconde étape, la saisie revient d'une entrée avant que le détail remplace le formulaire, pour que le retour depuis le détail ne rouvre pas un formulaire vide ; une erreur montre l'étape de son champ avant d'y porter le focus.

Les tests d'écran tournent sur l'emplacement mémoire de wouter, sans retour : `src/testing/render.tsx` lui en donne un.

## Modèle

Formulaire d'une opération (`operationForm.ts` : réducteur, lecture en entrée par les schémas du cœur, parts provisoires de l'étape de la répartition et aperçu des parts par le même `computeEffect` que l'enregistrement, ouverture d'une opération sous la forme qui redonne ses parts au centime, changement depuis l'ouverture, version de modification et de suppression ; `split.ts` : ce que l'étape de la répartition et sa carte disent) et ordre des membres à choisir (`members.ts`, décision [Ordre des membres à la sélection](../decisions/ordre-des-membres.md)).
