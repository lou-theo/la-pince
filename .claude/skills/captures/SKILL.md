---
name: captures
description: "Captures des écrans de La Pince pour une PR, sur le groupe de démo (planche avant/après des seuls écrans que la PR change, en format téléphone et ordinateur, GIF d'un parcours). À utiliser pour toute PR qui touche un écran, un style ou un texte de l'app, et pour voir l'app sans la lancer à la main. Triggers : « captures », « planche », « avant/après », « GIF du parcours », « montre l'écran », PR qui modifie `apps/app`."
---

# Captures

`pnpm captures` (outil `tools/captures`) démarre son propre serveur (Worker dans workerd sur une D1 locale neuve), y importe le corpus de démo par `tools/import-tricount`, lance l'app par Vite, puis photographie chaque écran de `tools/captures/src/screens.ts` en téléphone et en ordinateur (tailles dans `tools/captures/src/run.ts`), compose les planches en HTML et les capture, et filme en GIF (ffmpeg) le parcours de `journey` et celui de l'installation (`installJourney`, Chrome de téléphone simulé). Il n'utilise jamais l'export réel de `temp/` : seulement le corpus anonymisé.

## Quand

- Toute PR qui change ce qu'un écran montre (composant, style, texte, nouvel écran) porte dans sa section Vérification la planche avant/après des seuls écrans qu'elle change, nommés par `--ecrans` : une planche de tous les écrans noie le changement et ne se relit pas. Un changement qui touche beaucoup d'écrans (thème, composant partagé) se montre sur quelques écrans qui le représentent, cités comme tels dans la description.
- La passe complète, sans `--ecrans`, ne sert qu'à une PR qui change un parcours filmé, pour son GIF : la PR porte alors le GIF, pas les planches de tous les écrans.
- Un nouvel écran s'ajoute à `screens` (et au parcours s'il en fait partie) dans la même PR, sans s'appuyer sur les textes de l'interface, pour que la version d'avant se photographie aussi.
- Un écran propre au téléphone (proposition d'installer l'app et son guide) se force par `asAndroidChrome` de `screens.ts` (agent utilisateur et fenêtre d'installation de Chrome simulés avant le démarrage de l'app ; `asIphone` simule un iPhone, `asOtherAndroid` Firefox ou un navigateur qui ne sait pas installer) : le format téléphone de l'outil garde l'agent utilisateur d'ordinateur de Playwright, pour que la proposition ne couvre pas les autres écrans.

## Comment

1. `pnpm captures --avant origin/main --ecrans soldes,remboursements-suggeres` (noms de `screens.ts`, séparés par des virgules) depuis la copie de travail de la branche (worktree compris) : une vingtaine de secondes. La version d'avant est extraite dans un worktree temporaire, installée, photographiée, puis retirée ; un écran qu'elle n'a pas est marqué « absent ».
2. Sorties dans `temp/captures/<branche>-ecrans/` de la copie principale (survit au worktree), ou dans `--sortie <dossier>` : `planche-telephone.png`, `planche-ordinateur.png`, et les captures unitaires dans `avant/<format>/` et `apres/<format>/`. L'outil ne vide qu'un dossier qu'il a lui-même écrit, et sort en erreur s'il manque un écran à la branche.
3. Pour le GIF d'un parcours changé, la même commande sans `--ecrans` : une dizaine de minutes, tous les écrans photographiés, `parcours.gif` et `installation.gif` dans `temp/captures/<branche>/`.
4. Relire les planches avant de les joindre : un écran absent ou vide côté « après » est un bug de l'écran ou de son entrée dans `screens`.
5. Joindre les images à la PR : GitHub refuse une image de plus de 10 Mo : vérifier la taille (`ls -l`) et, au-dessus de 10 Mo, réduire la copie à joindre par ffmpeg (`ffmpeg -i planche-telephone.png -vf scale=iw*0.7:-1 planche-telephone-reduite.png`, facteur à ajuster) avant `--attach`. Écrire la description avec `![planche téléphone](./planche-telephone.png)` dans un fichier du dossier des sorties, puis `gh pr edit <numéro> --body-file <fichier> --attach <image>` pour chaque image (`--attach` répétable) : gh téléverse chaque image et réécrit la référence vers l'image en ligne. Les images d'une PR publique sont publiques : groupe de démo seulement.

Prérequis : Chromium de Playwright (`pnpm --filter @la-pince/captures exec playwright install chromium`, une fois par version de Playwright) et ffmpeg sur la machine. La CI ne lance pas les captures.
