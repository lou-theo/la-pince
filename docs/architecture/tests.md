# Tests

Tests par l'interface publique ; simulations seulement hors de notre code. Cinq niveaux, chacun créé avec le code qu'il couvre :

- **Cœur** : [calcul.md](calcul.md).
- **Serveur, base et import** : [synchronisation.md](synchronisation.md) et [import-tricount.md](import-tricount.md).
- **App** : [interface.md](interface.md) et [telephone.md](telephone.md) ; dans un vrai navigateur, ci-dessous.
- **Bout en bout** et **performance** : ci-dessous ; les scénarios d'une fonction sont décrits dans son fichier.

## Dans un navigateur

Repères : `apps/app/vitest.browser.config.ts`, Vitest en mode navigateur, Chromium et WebKit par Playwright.

Les tests de l'app qui demandent un vrai navigateur (`*.browser.test.ts`) : décoder, dessiner ou lire une image, ce que happy-dom ne fait pas ; écartés de `pnpm verifier`, ils passent au début de `pnpm e2e`, dans l'image Docker de Playwright en CI, sur le serveur de développement de Vite, qui sert `public/` comme l'instance.

## Bout en bout

Repères : `tools/e2e`, Playwright, Chromium et WebKit.

L'app construite comme à la livraison, service worker compris, servie depuis le disque à chaque requête avec `/api` passé au Worker dans workerd sur une D1 locale ; un groupe de démo par scénario et par navigateur, tiré du corpus sous d'autres identifiants et importé par l'outil d'import.

Le Worker reçoit la version de l'app construite (`APP_VERSION`), comme au déploiement, et la reçoit de nouveau, republié avec sa D1, avant la réponse suivante de l'API quand un test réécrit le service worker (`publishBuilt` de `src/stack.ts`).

Le serveur de l'app attend avant de répondre le nombre de millisecondes que donne `e2e-delay` dans la requête (`delayFor` de `src/serve.ts`) : seul moyen de ralentir une requête du service worker, que les routes de Playwright ne voient pas, même avec `PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS`.

Les projets tournent en appareils de bureau (`Desktop Chrome`, `Desktop Safari`) : un test de mise en page qui dépend d'un retour à la ligne ou de la place disponible pose d'abord une largeur de téléphone étroit par `page.setViewportSize` (360 px, comme `soldes-dans-le-temps.spec.ts` et `filters.spec.ts`), sans quoi il passe dans la colonne de 40 rem (640 px) que l'app garde sur ordinateur et laisse filer le défaut du téléphone.

Trois tests à la fois, un runner de repo public ayant 4 cœurs : les groupes par scénario et par navigateur les isolent.

Trois fichiers passent seuls, une fois tous les autres finis (projets `chromium-alone` puis `webkit-alone`) : les budgets, qui mesurent une machine calme ; la restauration de la base, qui remet toutes les tables ; la nouvelle version, qui réécrit le service worker servi à toutes les pages. Un échec d'un autre test les fait sauter.

Un de ces trois fichiers lancé à part prend `--no-deps`, sans quoi Playwright rejoue d'abord tous les autres tests.

Chaque test en échec garde sa trace (`retain-on-failure`), que la CI publie en artefact `e2e-<navigateur>` pendant 14 jours, à ouvrir par `npx playwright show-trace` ou sur trace.playwright.dev ; les budgets n'en enregistrent pas, une trace pouvant ralentir la page que l'un d'eux chronomètre et leurs limites ayant été fixées sans elle.

## Tests instables

Repères : `.github/scripts/instables.sh`, job `instables` de `.github/workflows/verifier.yml`.

Aucune relance automatique : un test qui passe à la seconde tentative cacherait un défaut de l'app ou du test.

Un test instable, de bout en bout ou unitaire, a son issue, ouverte par la CI avec le type `Instable` : quand un test échoue sur `main`, où sa PR passait (instabilité supposée, une régression échouant aussi à la relance), ou quand un job de tests d'une PR (`controles`, `e2e`) passe à la relance après un échec ou un dépassement de délai, l'autre pouvant échouer encore.

Une issue par test, les deux moteurs ensemble ; chaque nouvel échec du même test la commente, avec le lien du run et, pour un test de bout en bout, de sa trace.

Les tests en échec se lisent dans les annotations du job : celles du reporter de Playwright, et celles de Vitest pour les tests de l'app dans un navigateur, lancés seuls avant ; les autres tests de Vitest, dans le journal du job, le préfixe que pnpm met devant chaque ligne d'un paquet lancé avec d'autres empêchant leurs annotations.

Un job en échec sans test nommé (délai dépassé, ou échec hors d'un test : format, lint, types, couverture) a son issue à lui ; un job annulé à la main ou par un push plus récent n'en a pas.

Le type `Instable` se crée à la main, une fois, dans les types d'issue du propriétaire du repo : sans lui, la création de l'issue échoue et le job `instables` avec.

L'issue, créée avec son type par le jeton de la CI, va dans la colonne « À cadrer » du kanban « La Pince » (projet 2 du propriétaire du repo), par le secret `KANBAN_TOKEN` : le jeton de la CI n'a pas accès aux projets GitHub.

`KANBAN_TOKEN` est un secret du repo (Settings, Secrets and variables, Actions), pas de l'environnement `production` : un jeton « classic » du compte propriétaire du kanban, aux seuls droits `project` et `read:org`, à renouveler avant son expiration.

`read:org` sert à `gh project` : pour savoir si le propriétaire est un compte ou une organisation, il interroge les deux, et sans ce droit la question sur l'organisation est refusée au lieu de répondre « introuvable », ce qui l'arrête sur « unknown owner type ».

Chaque raté laisse l'issue ouverte, avec un avertissement dans le job `instables` : secret absent, refusé ou expiré (issue hors du kanban), ajout ou colonne refusés ; la carte se range alors à la main.

## Performance

Repères : `tools/e2e/tests/budgets.spec.ts`, Chromium seul.

Sur le corpus répété 10 fois (environ 2 700 opérations, chacune à deux versions : importée d'abord sous un autre titre, comme la plupart des opérations du groupe de démo), soldes et remboursements suggérés, JS de la coquille compressé, catalogue des emoji compressé, lecteur des tickets précaché compressé, rattrapage depuis 0, ouverture hors ligne jusqu'aux soldes, saisie visible ; l'ouverture hors ligne jusqu'à la liste est mesurée sans budget ; en échec au-delà de leur budget, mesures écrites dans le journal de la CI (lignes `MESURE`), limites et mesures qui les fondent dans la PR #14.

Les temps d'écran se lisent dans la page, pas dans le pilote de test : `toBeVisible` revérifie l'écran à 0, 20, 70, 170 et 270 ms puis toutes les 500 ms (Playwright 1.65), et une mesure prise autour de lui tombe sur ces paliers, allers-retours du pilote en plus.

Le rattrapage depuis 0 et les deux ouvertures hors ligne vont du début de la navigation de la page (origine de `performance.now()` : le chargement du lien, ou le rechargement hors ligne) à la première image qui porte ce que la mesure attend : un `MutationObserver` posé avant les scripts de l'app date chaque nœud ajouté par la fin du rendu de l'image qui suit son ajout (styles, mise en page et dessin faits par la page, sans l'affichage par le compositeur), plus les tâches déjà en attente, ce qui ne peut que l'allonger.

La saisie visible va du clic à l'opération à l'écran, vérifiée à chaque image ; ses budgets portent sur la médiane de 9 saisies faites dans le même test, après deux premières saisies écartées comme chauffe, et la ligne `MESURE` donne chaque valeur.

La saisie visible se compare à celle de sa base, l'app de `E2E_BASE_DIST` servie à côté sur le même Worker : deux téléphones hors ligne saisissent tour à tour sur la même machine, chacun le premier une fois sur deux, et la nouvelle version échoue à partir de 25 % de plus.

Cet écart tient au bruit mesuré : la même version comparée à elle-même, 40 fois sur dix machines de la CI, a donné de -15 à +16 %, alors que sa médiane allait de 26 à 42 ms d'une machine à l'autre.

Une limite fixe de 80 ms garde en plus ce que l'écart ne voit pas, un ralentissement réparti sur plusieurs changements ; elle reste seule sans base en local, ou quand le test n'arrive pas à conduire la base, le plus souvent parce qu'un changement a déplacé ou renommé ce qu'il touche (avertissement de la CI et ligne `MESURE saisie visible de la base : non mesurée`).

La limite de l'ouverture hors ligne jusqu'aux soldes repose sur des mesures prises autour de `toBeVisible`, plus hautes que la mesure dans la page.

Cibles : ouverture hors ligne jusqu'aux soldes sous 1 s, saisie visible sous 100 ms, rattrapage depuis 0 sous 3 s.

Chaque limite se justifie par le parcours qu'elle protège, et avant de la serrer ou de la relever on se demande si un autre mécanisme ou parcours ne vaut pas mieux qu'un chiffre (décision [Budgets de performance](../decisions/budgets-de-performance.md), qui passe chaque budget en revue).

Chaque limite vaut environ deux fois la mesure de la CI sans dépasser sa cible, sauf celle des soldes et remboursements suggérés, posée à 100 ms par le mainteneur (« un seuil si bas ne me semble pas avoir de sens », le 29/11/2026 ; mesures de la CI entre 5 et 9 ms, la limite de 8 ms échouant sur le seul bruit de la machine) ; une limite qui échoue sans régression se relève après plusieurs passages de la CI, jamais au-delà de la cible.

Le rattrapage depuis 0, première ouverture d'un groupe sur un téléphone, fait seul exception à cette règle avec les soldes et remboursements suggérés : sa limite vaut 3 000 ms, environ 1,5 fois le maximum de la CI (2 002 ms), sa mesure variant de 630 à 2 002 ms d'un passage à l'autre sur le même code.

Le JS de la coquille compressé n'a pas de plafond mais un écart : il ne grossit pas de plus de 10 Ko par rapport à sa base, l'app du premier parent du commit vérifié, que la CI construit à part avant `pnpm e2e` (`E2E_BASE_DIST`), un passage local sans elle mesurant sans comparer (décision [Budget du JS de la coquille](../decisions/budget-de-la-coquille.md)).

Le lecteur des tickets précaché ([installation.md](installation.md), Lecteur des tickets) se mesure tel qu'il est transféré, scripts compressés, données françaises comptées telles quelles, avec le plus lourd des trois cœurs : limite 2 300 Ko, pour 2 166 Ko mesurés ; il protège le téléchargement fait sans que la personne le demande, une fois par version de ces fichiers, et la première lecture d'un téléphone qui ne l'a pas encore, et arrête un passage au modèle français complet (7 600 Ko) ou à un cœur avec l'ancien moteur (2 455 Ko).

Sa limite, environ 1,06 fois la mesure, ne suit pas la règle des deux fois, faite pour des temps : un poids ne varie pas d'un passage à l'autre, et une limite plus haute laisserait passer l'ancien moteur.

La bibliothèque du lecteur et la lecture des captures, servies sous `/lecteur/` et non dans `assets/`, n'entrent pas dans l'écart du JS de la coquille : ni précachées avec elle ni chargées au démarrage, elles font partie du lecteur, chargé à part.
