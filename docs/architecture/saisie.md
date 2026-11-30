# Saisie d'une dépense

Routes sous `/g/:token` : `/operations/:id/modifier` et `/nouvelle-depense`.

L'app écrit la version 1 tant qu'elle suffit, la version 2 sinon, et ouvre le formulaire sur toute saisie sauf une version 2 à co-payeurs ; elle lit la version 2 partout (liste, détail avec ses montants à part et le montant de chaque payeur, soldes, filtres).

## Deux étapes

`OperationForm.tsx` montre l'étape de la dépense ou, sous `?etape=repartition` sur la même adresse, celle de la répartition (`SplitStep.tsx`), une entrée de l'historique que le retour du navigateur quitte, le formulaire restant monté (wouter ne lit que le chemin) ; une adresse ouverte sur cette étape (rechargement) retombe sur la première.

Enregistrée depuis la seconde étape, la saisie revient d'une entrée avant que le détail remplace le formulaire, pour que le retour depuis le détail ne rouvre pas un formulaire vide ; une erreur montre l'étape de son champ avant d'y porter le focus.

Les tests d'écran tournent sur l'emplacement mémoire de wouter, sans retour : `src/testing/render.tsx` lui en donne un.

## Montants à part et parts à virgule

`SplitStep.tsx`, `ItemSheet.tsx` et `operationForm.ts` écrivent la version 1 de la saisie tant qu'elle suffit (aucun montant à part, poids entiers), la version 2 sinon, avec le total toujours donné ; une dépense à parts entières reste lisible par un téléphone pas encore rouvert.

Un montant à part se saisit dans une feuille (`<dialog>` modal rendu par un portail dans `document.body`, hors du formulaire de la dépense) : React faisant remonter les événements d'un portail à ses ancêtres de composants, son envoi est arrêté (`stopPropagation`), sans quoi « OK » enregistrerait la dépense.

Les membres d'un montant à part se choisissent parmi les cochés ; décocher un membre le retire des montants à part.

La part grisée d'une ligne est toujours le centime enregistré : sans montant à part, le champ d'une ligne libre l'affiche en placeholder ; avec, sa part du reste tombe en fractions de centime et le champ reste vide, une colonne « total » donnant la part enregistrée de chacun et le bandeau le reste et un « chacun » arrondi, simple indice.

Les poids se tapent en décimales (centièmes, `weightHundredths`), les boutons − et + allant d'une part entière.

Une dépense s'ouvre sous la première forme candidate dont `previewEffect` redonne les mêmes parts au centime (parts égales, puis montants à part avec poids égaux, puis parts sans montant fixé), sinon en saisie de chaque part en montants fixés, les montants à part perdus : enregistrer sans rien changer redonne toujours les mêmes parts (propriété vérifiée par fast-check sur des versions 2 tirées au hasard).

Une version 2 à co-payeurs ne s'ouvre pas encore et garde le message « Saisie avec une version plus récente de l'app ».

## Modèle

Formulaire d'une opération (`operationForm.ts` : réducteur, lecture en entrée par les schémas du cœur, parts provisoires de l'étape de la répartition et aperçu des parts par le même `computeEffect` que l'enregistrement, ouverture d'une opération sous la forme qui redonne ses parts au centime, changement depuis l'ouverture, version de modification et de suppression ; `split.ts` : ce que l'étape de la répartition et sa carte disent) et ordre des membres à choisir (`members.ts`, décision [Ordre des membres à la sélection](../decisions/ordre-des-membres.md)).
