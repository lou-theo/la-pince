# App : routes, écrans communs et mise en page

`apps/app` est une PWA React servie par Vite, en français seul, sans dépendance à `apps/server` : elle lit le contrat de synchronisation de `packages/core`.

## Routes

Routeur wouter. `/g/:token` ouvre un groupe par le jeton de son lien, contrôlé par `groupTokenSchema` avant tout appel, avec ses routes imbriquées : ici `/` (dépenses), les autres dans le fichier de leur fonction.

`/lien` est la page de base, qui ouvre un groupe dont on colle le lien : repli d'une app installée qui démarre sans son lien, et ajout d'un groupe depuis la feuille « Mes groupes » ([mes-groupes.md](mes-groupes.md)).

`/` revient au dernier groupe ouvert sur le téléphone, ou montre la page de base sans changer d'adresse.

`/nouveau-groupe` crée un groupe ([groupe.md](groupe.md), section Création).

## Feuilles et grille des membres

Les feuilles de la saisie, des filtres et de leur calendrier, du choix de la personne des statistiques, de l'ajout d'un membre et du menu de la photo sont des `dialog` modaux natifs, fermés par Échap et par un toucher de l'arrière-plan (`src/screens/useBackdropClose.ts`, un appui commencé dans la feuille ne comptant pas), le focus rendu au bouton qui les a ouvertes.

`MemberGrid.tsx` est la grille d'avatars à toucher de la saisie d'une dépense, dans l'ordre de la décision [Ordre des membres à la sélection](../decisions/ordre-des-membres.md) (une grille par section quand « Pour qui » est coupé, [saisie.md](saisie.md), Participants probables), cochés en clair : « Pour qui » (plusieurs cochés), la feuille « Payé par » et celle « Les statistiques de qui ? » (un seul, un appui choisit et referme ; « Plusieurs payeurs » passe la feuille « Payé par » en plusieurs cochés).

`AvatarStack.tsx` superpose les avatars de quelques membres, les quatre premiers puis « +n » : rappel de l'étape de la répartition et montants à part de la saisie, montants à part du détail et de l'historique ; un écran règle leur taille par `--stack-avatar-size`.

`ConfirmSheet.tsx` est la feuille du bas qui demande confirmation avant un retrait ou un abandon (décision [Principes d'interface](../decisions/principes-d-interface.md)), commune à la suppression d'une opération, d'une étiquette, d'un type ou d'un emoji du groupe, au retrait d'un groupe du téléphone, au changement de type et à l'abandon d'une saisie : titre, précédé au besoin d'une image (`image`, l'emoji à supprimer), contenu donné par l'appelant, puis `ConfirmButtons`, le bouton rouge, au besoin ce qui peut se faire à la place (`other`), et « Annuler » ; elle reste ouverte pendant que l'action s'exécute (`busy`).

Quand chaque bouton d'une feuille est une réponse, sans « Annuler », `question` donne le focus au titre à l'ouverture, pour qu'Entrée gardée enfoncée sur le bouton qui ouvre ne réponde pas, et le second appui d'un double appui ne la ferme pas par l'arrière-plan.

La feuille de l'argent rendu et la liste des revenus d'une dépense ([detail.md](detail.md)) prennent le cadre de `ConfirmSheet`, sans `ConfirmButtons`.

Le bouton est à la couleur d'accent, et non rouge, quand rien d'enregistré ne disparaît (`tone`), et « Annuler » peut dire ce qui reste (`cancel`, « Garder la dépense »).

Le bouton se grise sans fermer la feuille quand l'action n'est pas possible (`blocked`, hors ligne ou remplaçant d'un emoji à choisir), `describedBy` désignant la phrase qui dit pourquoi.

Une feuille ouverte depuis une autre (le sélecteur d'emoji depuis la suppression d'un emoji) se ferme sans fermer celle d'en dessous : seule la fermeture de la feuille elle-même appelle `onClosed`.

Le retrait d'une capture depuis la visionneuse et la restauration d'une version ([ticket.md](ticket.md), [historique.md](historique.md)) ont leur propre feuille du bas, sans `ConfirmSheet`.

`DiscardSheet.tsx` pose les questions avant d'abandonner ce qui n'est pas encore enregistré (saisie modifiée, ticket lu, capture perdue d'une dépense enregistrée), ouverte à son montage comme une `question`, bouton à la couleur d'accent, rouge pour retirer une capture perdue comme dans la visionneuse.

« Annuler », le fond et Échap de `DiscardSheet` gardent la saisie ; chaque réponse part dans le toucher qui la donne, un navigateur n'ouvrant la galerie qu'alors.

Elle peut s'ouvrir sous le doigt, un de ses boutons à la place de celui qui l'a ouverte : ceux qui agissent ignorent les touchers pendant 0,4 s, le second toucher d'un double appui n'y répondant donc pas (une animation CSS, l'iPhone comptant ce toucher comme un premier) ; le focus va d'abord à « Annuler », pour qu'Entrée maintenue n'y réponde pas non plus.

La feuille « Mes groupes », ouverte du titre du bandeau, est un `dialog` modal du bas de même, aux classes de feuille de `src/styles/sheet.module.css` ([mes-groupes.md](mes-groupes.md)).

## Bandeau d'annulation

Repères : `src/screens/Band.tsx`.

Après « C'est payé » ou un changement de photo, un bandeau en bas de l'écran propose d'annuler ; il part au bout de 15 s, en quittant l'écran ou remplacé par un nouveau, celui d'un paiement comme celui d'une photo sur la même fiche (décision [Édition du groupe](../decisions/edition-du-groupe.md)).

Il est fixé au-dessus du menu ou, sans menu, au bas de l'écran, même quand la page est courte, et `Layout` lui laisse sa place à la fin de la page (`data-band`), où qu'un écran le rende, pour que la dernière ligne défile au-dessus de lui. Un bandeau qui ne fait que dire (captures non gardées) monte au-dessus de celui qui propose d'annuler.

## Modèle

Fonctions pures de `src/model/`, couvertes à 100 % ; celles d'une fonction sont décrites dans son fichier.

Opérations vivantes et leur ordre, ma part (pour un payeur ou un co-payeur, ce qu'il a payé moins sa part), soldes triés et remboursements suggérés, tous calculés par le cœur à partir de la saisie.

Une part en dessous de zéro, qu'une remise donne à un membre qui n'a pas payé, se lit comme ce que j'ai avancé au bout de la ligne de la liste (`MyPart` de sorte `owed`) : signe plus, même bleu.

Au bout d'une ligne de la liste, ma part est un montant sans libellé visible : rouge et moins ce que je dois, bleu et plus ce qu'on me doit, gris sans signe ma propre part ou un remboursement, rien quand l'opération ne me concerne pas. Le libellé reste dans la page pour un lecteur d'écran, le signe lui étant caché.

Montants formatés par `Intl.NumberFormat` sur une chaîne décimale tirée des centimes entiers, jours formatés en UTC pour ne jamais glisser selon le fuseau du téléphone.

## Mise en page

CSS modules et variables CSS, sans bibliothèque ; une colonne à la largeur d'un téléphone, centrée sur ordinateur.

Les formes communes sont des classes partagées, prises par `composes: <classe> from '../styles/shapes.module.css'` : boutons en relief (`primary`, `danger`, `bandAction`, `secondary`, `raised`, `raisedIcon`, `pill`, `chip`), réponse qui ferme une feuille sans rien changer (`dismiss`), choix entre deux ou trois vues (`segmented` et `segment`), titre d'un jour ou d'une section (`heading`), rangée qui défile sans rogner l'ombre de ses boutons (`scrollRow`), boutons fixes au bas d'un écran (`bottomActions`), cartes collées (`lines` et `line`, `lineLink`, `lineAction`, `lineDanger`), chiffre de tête (`figure`, `figureLarge`, `figureLabel`), coche (`tick`) et étiquette d'état (`badge`).

La feuille du bas (`sheet`, `sheetContent`, `handle`, `sheetHead`, `sheetTitle`, `close`) est dans `src/styles/sheet.module.css`, importé par chaque écran qui en ouvre une.

Le relief dit ce qui se touche : une ombre dure sous le bouton, haute de `--lift` et de la couleur `--edge`, qu'un appui enfonce ; un bouton dessiné plus bas que 44 px se touche quand même sur 44 px ; une carte et un champ restent à plat. Les couleurs de ces ombres, du bouton éteint et l'ombre du bandeau sont des variables de `global.css`, claires et sombres.

`shapes.module.css` et `sheet.module.css` posent leurs règles dans une couche CSS (`@layer reset, shapes`), et la remise à zéro des boutons de `global.css` dans celle d'en dessous : une règle d'un écran, hors de toute couche, l'emporte donc sur la forme commune quel que soit l'ordre des modules dans la feuille. Une règle hors couche sur `button` ou `input` écraserait ces formes.

Entre deux modules d'écran, une règle qui en surcharge une autre vit dans le même CSS module qu'elle, écrite après elle (par `composes`, comme `.touchedReading` sur `.reading` dans `BalanceCurves.module.css`) : à spécificité égale, la dernière règle de la feuille gagne, et l'ordre des modules dans la feuille suit celui où le code les importe, que rien ne fixe ; une surcharge posée dans le module d'un autre écran, même après un `composes: x from './Autre.module.css'`, peut rester sans effet dans l'app construite.

« + Ajouter » est dans le menu du bas (`BottomNav.tsx`), donc sur chaque écran qui a ce menu, sous le nom accessible « Ajouter une dépense » ; il passe l'écran d'où il part à la saisie, dont la croix y ramène ([saisie.md](saisie.md)).

`Layout` colle le bandeau du haut et isole l'écran en dessous (`isolation: isolate` sur `.page`) : ce qu'un écran met au premier plan (case de la semaine du curseur, ligne touchée) ne vaut que dans l'écran, sous le bandeau, ses barres fixes du bas comprises, et ce qui doit couvrir le bandeau passe par un `dialog` modal ; `soldes-semaine-par-semaine.spec.ts` le vérifie dans Chromium et WebKit.

Thème du téléphone, ou clair ou sombre au choix dans le bloc « Sur ce téléphone » de l'onglet Moi, retenu par navigateur pour tous ses groupes (`localStorage`) : `src/screens/theme.ts` pose `data-theme` sur la racine, que lisent les styles, et suit le système tant que « Auto » est choisi ; un script de `index.html` le pose avant le premier affichage, sans quoi le thème sombre passerait par un écran clair.

## Textes

Paraglide compile `messages/fr.json` en fonctions typées (`pnpm generate`, lancé par `pnpm install` et `pnpm verifier` ; son greffon Vite sert les mêmes fonctions au serveur de développement, au build et aux tests) ; le greffon de format des messages est lu dans `node_modules`, pas sur un CDN, pour que la compilation ne dépende pas du réseau.

Chaque code d'erreur passe par une table exhaustive (`src/i18n/errors.ts`).

## Tests

Vitest, happy-dom, Testing Library.

Écrans rendus par leurs routes avec un faux transport dont les réponses passent par les schémas du cœur, fonctions pures de `src/model/` couvertes à 100 %.

Le jour du téléphone est fixé au 20/12/2026 avant chaque test, l'heure avançant de là (`src/test-setup.ts`, seule `Date` simulée) : la liste et les statistiques partant des 12 derniers mois, les opérations datées des tests y restent quel que soit le jour où ils tournent ; un test qui dépend d'un autre jour fixe le sien.

Cette heure simulée avance d'une milliseconde à la fois, comme l'horloge réelle : au pas de 20 ms de Vitest, deux événements qui se suivent liraient le même `Date.now()`, et une comparaison stricte de deux instants les croirait simultanés (photo d'un membre ressayée après une lecture du groupe).

Deux projets Vitest (`apps/app/vitest.config.ts`) : la plupart des fichiers partagent les modules de leur worker (`isolate: false`), ce qui évite de recharger React, Testing Library et happy-dom pour chacun ; un fichier qui remplace un module ou un global du navigateur (`vi.mock`, `vi.stubGlobal`, `Object.defineProperty`, `vi.spyOn` sur `navigator`, `window`, `document`) est reconnu à la lecture de sa source et garde les siens ; un global remplacé par une aide de `src/testing/` est remis après chaque test (`unstubGlobals`). Un test ne dépend pas de l'ordre des autres : un module qui garde un état pour la vie de la page est remis entre deux tests, rechargé (`vi.resetModules`) ou ramené à son état de départ.

Un focus ou un état qu'un effet pose après une mise à jour asynchrone survenue pendant un geste de `user-event` (presse-papiers refusé) s'attend par `waitFor`, même quand l'élément est déjà dans la page : hors `act`, que Testing Library coupe pendant le geste, React lance cet effet dans une tâche à part, après l'affichage, et le geste rend la main au test par des `setTimeout` qui ne l'attendent pas, si bien que sur une machine chargée le test peut reprendre avant l'effet (bandeau du navigateur intégré, `InAppBanner.test.tsx`).

Pour reproduire cet échec à coup sûr, le temps d'un essai local : un `MutationObserver` sur `document.body` qui, à l'arrivée de l'élément, fait avancer `vi.spyOn(performance, 'now')` de plus de 5 ms à chaque lecture (10 ms suffisent), ce qui fait céder le scheduler de React dès le début de la tâche de l'effet, repoussé alors après la fin du geste ; l'espion se retire ensuite à la main, rien ne le remettant seul.
