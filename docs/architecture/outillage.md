# Outillage, développement et production

## Dépôt et CI

GitHub Actions gratuit sur les runners standard parce que le repo est public ; pas de CI payante (choix du mainteneur).

pnpm avec catalogue de versions (une version par dépendance pour tout le repo) ; Node et pnpm épinglés (`.node-version`, `packageManager`) ; pas d'orchestrateur de monorepo tant que `pnpm --recursive` suffit.

TypeScript strict, en 6.0 tant que typescript-eslint ne prend pas en charge la 7 ; dépendances publiées depuis plus d'un jour seulement (défaut de pnpm 11) ; le code se lit en source, sans étape de build entre paquets (Vite et Wrangler compilent à la livraison) ; seuls les textes de l'app, le catalogue des emoji et les fichiers du lecteur des tickets sont générés (`pnpm generate`).

ESLint avec les règles strictes et typées de typescript-eslint, plus des règles choisies pour le projet, et pour l'app les règles strictes et typées d'eslint-plugin-react-x et celles d'eslint-plugin-react-hooks ; pas de lint d'accessibilité, eslint-plugin-jsx-a11y ne prenant pas en charge ESLint 10 (lu le 19/11) ; Prettier en largeur 150.

`pnpm verifier` (textes compilés, format, lint, typecheck, tests) tourne avant chaque push par lefthook, limité à ce que la branche change (ci-dessous) ; GitHub Actions le rejoue sur chaque PR (job `controles`) et lance en même temps `pnpm e2e` (navigateurs de l'image Docker de Playwright à la version du catalogue, d'où son absence du hook), un job par moteur sur sa propre machine (`e2e (chromium)`, `e2e (webkit)`, choisi par `E2E_BROWSER`). Le job `verifier`, requis pour fusionner dans `main`, n'est vert que si chacun des autres l'est ou a été écarté.

Le lint tourne sur deux fils (`--concurrency 2`), pour le hook avant push : ses règles lisent les types, chaque fil monte ses propres programmes TypeScript (environ 1,5 Go de mémoire de plus), et sur un poste de 14 cœurs sa durée passe d'environ 30 s à 18 s ; sur le runner de la CI, elle reste d'environ 70 s, à deux fils comme à quatre.

Sur une PR, le job `perimetre` (`.github/scripts/perimetre.sh`, testé par `perimetre.test.sh` au début du job) écarte ce que le changement ne peut pas casser ; chaque push sur `main`, qui précède le déploiement, lance tout.

`.github/scripts/controles.sh`, testé par `perimetre.test.sh` lui aussi, tire de ce tri les vérifications à lancer : le job `controles` sur le diff d'une PR, et le hook avant push sur le diff de la branche depuis son point de départ sur `origin/main` (`git merge-base`), ou `pnpm verifier` entier quand ce point est introuvable. Le hook vérifie la copie de travail, modifications non commitées comprises, pas seulement ce qui est poussé.

Une PR de Markdown ou de `docs/` seuls ne passe que le format et la longueur des lignes du doc d'architecture.

Une PR qui ne touche que des paquets garde le format et le lint entiers, et limite typecheck et tests aux paquets qu'elle change et à ceux qui en dépendent (`pnpm --filter "...[<base>]"`), plus deux qui lisent par chemin ce qu'aucune dépendance ne déclare : `tools/docs` (lignes de `docs/`) et `tools/import-tricount` (le Worker du serveur) ; le bout en bout ne tourne que si `apps/`, `packages/`, l'import ou `tools/e2e` changent.

Un fichier hors des paquets (lockfile, configs, workflows) relance tout.

Sur `main`, le job `deployer` publie ensuite l'instance dont les secrets sont posés (décision [Déploiement à chaque fusion](../decisions/deploiement-continu.md)).

Le doc d'architecture est plafonné à 800 caractères par ligne par le test de `tools/docs`, qui tourne avec `pnpm verifier` : au-delà, un paragraphe porte plusieurs faits, et deux PR qui en ajoutent chacune un se heurtent sur la même ligne (décision [Doc d'architecture](../decisions/doc-d-architecture.md)).

## Développement

Le proxy de Vite passe `/api` au serveur local (`wrangler dev`, port 8787).

## Production

Le Worker sert aussi l'app construite (assets de Workers) : `/api/*` va au Worker, tout autre chemin à l'app, et un chemin sans fichier (`/g/:token`) reçoit `index.html` ; une seule adresse, l'app appelant `/api` sur sa propre origine comme en développement.

Chaque instance est hébergée par son groupe, avec sa propre config ignorée par git ; config et commandes : `docs/auto-hebergement.md`.

Workers Logs, activé par la config (`observability`), garde les lignes par requête à l'API et par message de la file, la console et les erreurs non gérées (Hono les écrit par `console.error` avant de répondre 500), lisibles dans le tableau de bord Cloudflare, sans code de journalisation en plus, ni outil externe (Sentry, Axiom), qui demanderait un compte de plus à chaque instance ; durée et quota : `docs/auto-hebergement.md`, Logs du serveur.
