# Aperçu des liens

Repères : balises d'aperçu, `apps/server/src/preview.ts` ; route des pages d'un groupe, `/g/*` de `apps/server/src/index.ts` ; image commune, `apps/app/public/apercu.png` ; image du groupe, contrat `packages/core/src/preview.ts`, serveur `apps/server/src/previews.ts`, dessin `apps/app/src/screens/drawPreview.ts`, `useGroupPreview.ts` et `src/model/preview.ts` ; tests, `apps/server/src/api-preview.test.ts`, `previews.test.ts` et `preview.test.ts`, `apps/app/src/screens/drawPreview.browser.test.ts`, `tools/e2e/tests/apercu.spec.ts`.

## Serveur

Le lien d'un groupe collé dans Discord ou une messagerie montre un aperçu qui nomme le groupe : les robots qui le dessinent n'exécutent pas l'app, ils lisent les balises Open Graph du HTML servi pour l'adresse.

Les pages `/g/*` (`/g/` seul compris) passent par le Worker (`run_worker_first` de `wrangler.production.example.jsonc`, avec le binding `ASSETS` de l'app construite) : il demande aux assets la page de l'app, lit le titre du groupe du jeton et ajoute dans son `<head>` titre (`og:title`), phrase d'invitation (`og:description` et `description`), nom du site, type, image et format `summary_large_image`.

Un jeton mal formé, qui ne nomme aucun groupe, une lecture D1 en échec (ligne `{"preview":"not_read",…}` des logs du serveur) laissent la page de l'app telle quelle, et une réponse en échec des assets passe sans changement ; sans binding `ASSETS` (exécution locale, où Vite sert l'app), la route répond 404.

Le titre du groupe est échappé avant d'entrer dans l'attribut, un titre étant une saisie libre des membres.

L'image est celle du groupe quand un téléphone l'a envoyée et que l'instance garde des photos, sinon `apercu.png` (1200×630, le logo seul sur le fond de l'app), toujours à l'adresse absolue de l'instance, comme l'exigent les robots ; le service worker ne précharge pas `apercu.png` (`globIgnores` de `apps/app/vite.config.ts`).

`apercu.png` se tire de `logo.svg`, en 510 px posé en (345, 60) sur le fond clair de l'app, depuis `apps/app/public` : `rsvg-convert -w 510 -h 510 --page-width 1200 --page-height 630 --left 345 --top 60 -b '#faefd8' logo.svg -o apercu.png`. Rien ne le refait seul : à relancer quand le logo ou ce fond change.

## Image du groupe

Le téléphone dessine l'image, le Worker ne fait que la garder : la dessiner côté serveur (`@resvg/resvg-wasm`) coûte 22 ms de CPU à 1200×630 (mesure du 20/12/2026), pour 10 ms permises par requête dans l'offre gratuite.

Le dessin suit la piste C du canevas (page Marque) : sur le fond clair de l'app, le logo centré en grand, l'emoji du groupe dans une pastille blanche bordée de sable posée en bas à droite du logo, le nom du groupe en gras dessous ; sans icône, ni pastille ni emoji. `PREVIEW_LAYOUT` place chaque élément, l'artboard de 400×210 agrandi trois fois.

Un emoji d'Unicode s'écrit avec la police du téléphone qui dessine, à l'encre du nom pour une police qui le donne d'une seule couleur, un emoji du groupe se dessine par son image.

Le numéro du dessin, `PREVIEW_DRAWING`, se relève à chaque changement du logo ou de la mise en page : aucun test ne le rappelle, et sans ce relèvement un groupe garde l'image déjà envoyée jusqu'à ce que son nom ou son icône change.

Le logo vient de `/logo.svg`, sa taille écrite dans le SVG avant le dessin, sans quoi Firefox ne le dessine pas.

Un nom trop large se dessine plus petit, jusqu'à 42 px, puis se coupe par des points de suspension, jamais au milieu d'un emoji ou d'un accent.

Le dessin passe par `OffscreenCanvas` et rend un PNG de 70 à 100 Ko (relevé sur quatre groupes en Chromium et WebKit le 20/12/2026).

Un navigateur sans `OffscreenCanvas`, ou un logo ou une image d'emoji qui ne charge pas, ne dessine rien et n'envoie rien.

Le téléphone envoie l'image (`PUT /api/groups/:token/preview?drawing=<n>&source=<empreinte>`, corps `image/png` brut, 1200×630 et 400 Ko au plus, sinon `400 invalid_request`) avec ce dont il l'a dessinée : `drawing`, le numéro du dessin de l'app (`PREVIEW_DRAWING`), et `source`, l'empreinte du nom et de l'icône telles que l'app les montre (22 caractères hexadécimaux du SHA-256 du nom et des caractères de l'emoji ou de la version de son image) ; la réponse est le groupe entier.

L'empreinte ne prend ni l'adresse de l'image d'un emoji, qui contient le jeton du lien, ni la forme des données du dessin : un nouveau lien ou une autre version de l'app qui montre le même groupe garde la même empreinte, et deux téléphones ne redessinent jamais l'image tour à tour.

Le serveur range les octets dans le KV des photos sous `preview/<version>`, la version tirée au hasard à chaque image, puis le champ `preview` du groupe (`{ drawing, source, version }`, colonne JSON `preview` de `groups`) dans un lot D1 qui lit l'ancienne version en même temps, et efface ses octets après la réponse.

Une image du même dessin et de la même empreinte que celle du groupe n'écrit rien (plusieurs membres qui ouvrent le groupe avant que la réponse du premier ne leur arrive) : le serveur répond le groupe tel quel ; seuls des envois strictement simultanés, qui lisent tous l'ancienne ligne, écrivent chacun.

La réponse du groupe porte `preview` sur une instance qui garde des photos, une fois une image envoyée ; une valeur que l'app ne sait pas lire compte comme absente.

L'image se lit par `GET /api/previews/:version`, adresse qui ne nomme que la version, tirée au hasard sur 16 octets : le jeton du lien, qui donne l'écriture dans le groupe, ne suit pas l'image dans les relais et les journaux des robots, et la route ne lit pas D1.

Elle se sert en `Cache-Control: public, max-age=31536000, immutable`, pour que les relais des robots la gardent au lieu de redemander le Worker, l'image ne montrant que ce que dit déjà l'aperçu.

Une version inconnue reçoit `apercu.png` en `Cache-Control: no-store`, plutôt qu'un aperçu sans image : le KV peut ne pas encore montrer, au lieu où passe le robot, une image tout juste écrite ailleurs (KV est cohérent à terme, délai non mesuré ici), et l'image remplacée est effacée. Sans `apercu.png` dans les assets, ou sans assets (exécution locale), elle répond `404 preview_not_found`.

Sans liaison `PHOTOS`, l'envoi et la lecture de l'image répondent `404 photos_disabled`.

Dans l'app, l'écran du groupe redessine l'image dès qu'un groupe lu depuis son ouverture (jamais la copie du téléphone) n'en a pas, en a une d'une autre empreinte ou d'un dessin plus ancien ; une image d'un dessin plus récent et de la même empreinte reste, pour qu'une ancienne version de l'app ne redessine pas en boucle derrière la nouvelle. Renommer le groupe ou changer son icône la redessine donc à la réponse, tout comme l'ouverture du groupe par un membre quand elle n'est plus à jour.

Chaque contenu s'essaie une fois par ouverture : un échec (hors ligne, quota de KV du jour) attend l'ouverture suivante ; après un envoi réussi, un contenu quitté puis remontré (renommage annulé) se redessine.

Un seul dessin à la fois, le dernier groupe vu jugé à la fin du précédent.

## Coût

Un téléphone qui a déjà ouvert l'app prend les pages d'un groupe à son service worker, sans requête au Worker ; seuls la première visite d'un navigateur et chaque robot d'aperçu en coûtent une, plus une lecture D1.

Un robot qui lit l'image du groupe coûte une requête de plus et une lecture de KV, jusqu'à ce que son relais la garde.

Chaque image envoyée coûte une requête, une écriture de KV (1 000 par jour dans l'offre gratuite) et, quand elle en remplace une, une suppression ; une image identique à celle du groupe ne coûte que la requête et ses lectures D1.

Un téléphone n'envoie qu'une image manquante ou périmée : une écriture par changement de nom ou d'icône, ou par numéro de dessin relevé, et une par groupe au premier passage après le déploiement.
