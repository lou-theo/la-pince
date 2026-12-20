# Aperçu des liens

Repères : balises d'aperçu, `apps/server/src/preview.ts` ; route des pages d'un groupe, `/g/*` de `apps/server/src/index.ts` ; image commune, `apps/app/public/apercu.png` ; tests, `apps/server/src/api-preview.test.ts` et `preview.test.ts`.

## Serveur

Le lien d'un groupe collé dans Discord ou une messagerie montre un aperçu qui nomme le groupe : les robots qui le dessinent n'exécutent pas l'app, ils lisent les balises Open Graph du HTML servi pour l'adresse.

Les pages `/g/*` (`/g/` seul compris) passent par le Worker (`run_worker_first` de `wrangler.production.example.jsonc`, avec le binding `ASSETS` de l'app construite) : il demande aux assets la page de l'app, lit le titre du groupe du jeton et ajoute dans son `<head>` titre (`og:title`), phrase d'invitation (`og:description` et `description`), nom du site, type, image et format `summary_large_image`.

Un jeton mal formé, qui ne nomme aucun groupe, une lecture D1 en échec (ligne `{"preview":"not_read",…}` des logs du serveur) laissent la page de l'app telle quelle, et une réponse en échec des assets passe sans changement ; sans binding `ASSETS` (exécution locale, où Vite sert l'app), la route répond 404.

Le titre du groupe est échappé avant d'entrer dans l'attribut, un titre étant une saisie libre des membres.

L'image est `apercu.png` (1200×630, le logo seul sur le fond de l'app), à l'adresse absolue de l'instance, comme l'exigent les robots ; le service worker ne la précharge pas (`globIgnores` de `apps/app/vite.config.ts`).

## Coût

Un téléphone qui a déjà ouvert l'app prend les pages d'un groupe à son service worker, sans requête au Worker ; seuls la première visite d'un navigateur et chaque robot d'aperçu en coûtent une, plus une lecture D1.
