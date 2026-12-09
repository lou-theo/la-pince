---
name: captures
description: "Captures des écrans de La Pince pour une PR, sur le groupe de démo (planche avant/après des seuls écrans que la PR change, en format téléphone, ordinateur seulement quand son rendu diffère). À utiliser pour toute PR qui touche un écran, un style ou un texte de l'app, et pour voir l'app sans la lancer à la main. Triggers : « captures », « planche », « avant/après », « montre l'écran », PR qui modifie `apps/app`."
---

# Captures

`pnpm captures` (outil `tools/captures`) démarre son propre serveur (Worker dans workerd sur une D1 locale neuve), y importe le corpus de démo par `tools/import-tricount`, lance l'app par Vite, puis photographie chaque écran demandé de `tools/captures/src/screens.ts` (tous sans `--ecrans`) en téléphone, et aussi en ordinateur avec `--ordinateur` (tailles dans `tools/captures/src/run.ts`), compose les planches en HTML et les capture, et, sans `--ecrans`, filme en GIF (ffmpeg) le parcours de `journey` et ceux de l'installation (`installJourney`, Chrome de téléphone simulé, et ses variantes iPhone, Firefox et navigateur qui ne sait pas installer). Il n'utilise jamais l'export réel de `temp/` : seulement le corpus anonymisé.

## Quand

- Toute PR qui change ce qu'un écran montre (composant, style, texte, nouvel écran) porte, juste avant sa section repliée « Vérification » et hors d'elle, la planche avant/après des seuls écrans qu'elle change, nommés par `--ecrans` : une planche de tous les écrans noie le changement et ne se relit pas.
- Six écrans au plus, choisis parmi ce que l'utilisateur voit changer ; les autres états (erreurs, variantes d'un même écran) sont nommés en une ligne dans « Vérification », sans image. Un changement qui touche beaucoup d'écrans (thème, composant partagé) se montre sur quelques écrans qui le représentent, cités comme tels.
- Téléphone seul par défaut : la planche ordinateur (`--ordinateur`) seulement quand la PR change ce que l'ordinateur montre autrement que le téléphone (mise en page large, élément propre à l'ordinateur) : sinon l'ordinateur montre la colonne du téléphone, centrée.
- Aucun GIF sur une PR, même quand elle change un parcours : l'outil ne filme qu'au cours de la passe complète, sans `--ecrans`, qui photographie tous les écrans et qu'aucune PR ne lance.
- Un nouvel écran s'ajoute à `screens` dans la même PR, sans s'appuyer sur les textes de l'interface, pour que la version d'avant se photographie aussi.
- Un écran propre au téléphone (proposition d'installer l'app et son guide) se force par `asAndroidChrome` de `screens.ts` (agent utilisateur et fenêtre d'installation de Chrome simulés avant le démarrage de l'app ; `asIphone` simule un iPhone, `asOtherAndroid` Firefox ou un navigateur qui ne sait pas installer) : le format téléphone de l'outil garde l'agent utilisateur d'ordinateur de Playwright, pour que la proposition ne couvre pas les autres écrans.

## Comment

1. `pnpm captures --avant origin/main --ecrans <écrans>` (noms de `screens.ts` séparés par des virgules, par exemple `soldes,remboursements-suggeres`) depuis la copie de travail de la branche (worktree compris) : quelques dizaines de secondes. La version d'avant est extraite dans un worktree temporaire, installée, photographiée, puis retirée ; un écran qu'elle n'a pas va dans le tableau « Nouveaux écrans » de la planche, sans colonne vide, et un écran que la branche n'a plus reste marqué « absent ».
2. Sorties dans `temp/captures/<branche>-ecrans/` de la copie principale (survit au worktree), ou dans `--sortie <dossier>` : `planche-telephone.png`, `planche-ordinateur.png` avec `--ordinateur`, et les captures unitaires dans `avant/<format>/` et `apres/<format>/`. L'outil ne vide qu'un dossier qu'il a lui-même écrit, et sort en erreur s'il manque un écran à la branche.
3. Relire les planches avant de les joindre : un écran absent ou vide côté « après » est un bug de l'écran ou de son entrée dans `screens` ; un écran rangé dans « Nouveaux écrans » alors qu'il existait déjà a échoué sur la version d'avant (ligne `<format>/<écran>: absent` sous `version before` dans la sortie), souvent parce que son entrée de `screens` dépend d'un texte que la PR change.
4. Joindre les images à la PR : GitHub refuse une image de plus de 10 Mo : vérifier la taille (`ls -l`) et, au-dessus de 10 Mo, réduire la copie à joindre par ffmpeg (`ffmpeg -i planche-telephone.png -vf scale=iw*0.7:-1 planche-telephone-reduite.png`, facteur à ajuster) avant `--attach`. Écrire la description avec `![planche téléphone](./planche-telephone.png)` dans un fichier du dossier des sorties, puis `gh pr edit <numéro> --body-file <fichier> --attach <image>` pour chaque image (`--attach` répétable) : gh téléverse chaque image et réécrit la référence vers l'image en ligne. Les images d'une PR publique sont publiques : groupe de démo seulement.

Prérequis : Chromium de Playwright (`pnpm --filter @la-pince/captures exec playwright install chromium`, une fois par version de Playwright) et ffmpeg sur la machine. La CI ne lance pas les captures.
