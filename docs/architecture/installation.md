# Installation, PWA et icônes

## Installation sur téléphone

Repères : décision [Installation sur téléphone](../decisions/installation.md).

`src/model/install.ts` déduit le contexte de l'agent utilisateur, du nombre de points tactiles (un iPad qui demande le site d'ordinateur se dit Mac) et du mode d'affichage (`display-mode: standalone`, `navigator.standalone` sur iOS) : app installée, ordinateur, navigateur intégré (marques de Facebook, Instagram et autres, WebView Android `; wv`, vue web iOS sans `Safari/`), iPhone (Safari avant 26, Safari 26 ou plus, Chrome, autre) ou Android (Chrome, autre Chromium, Firefox, autre), puis le guide qui lui va.

La génération de Safari se lit sur `Version/NN`, jamais sur `OS NN_`, que Safari laisse à `18_6` sous iOS 26 ; la disposition de sa barre (Compacte, En bas, En haut), réglage de Safari, ne se lit nulle part, d'où l'écran de choix en tête du guide de Safari 26.

`src/install/platform.ts` retient `beforeinstallprompt` dès le démarrage, avant React (`main.tsx`), et l'empêche d'afficher la barre de Chrome ; sans lui au bout de 3 s, Chrome passe par son menu et un autre Chromium est tenu pour un navigateur qui ne sait pas installer.

La proposition (`src/screens/InstallOffer.tsx`) se monte sur la page de base d'un téléphone sans groupe et dans l'écran du groupe dès sa lecture, hors des écrans du groupe eux-mêmes ; elle est notée dans `localStorage` dès qu'elle s'affiche.

À l'arrivée dans un groupe, elle vient en premier, par-dessus « Qui es-tu ? » (décision [Plusieurs groupes par téléphone](../decisions/plusieurs-groupes.md), point k), ou par-dessus le groupe quand le choix précède la décision du navigateur, qu'un Chromium d'Android peut prendre jusqu'à 3 s après l'ouverture de la page, la grille ne l'attendant pas ; pour un groupe que le téléphone vient de créer, elle attend la fermeture de « Invite les autres », jamais deux feuilles l'une sur l'autre.

Elle passe aussi par-dessus « Salut <prénom> ! » et « Ajoute-toi au groupe », les écrans qui suivent la grille, quand elle arrive après le choix.

À l'ouverture, le focus va au titre de la proposition, sans contour, et non à son premier bouton : ouverte sans geste préalable, le navigateur entourerait ce bouton (`:focus-visible`).

Le guide (`InstallGuide.tsx`) dessine chaque étape en SVG (`InstallScene.tsx`, téléphone et écrans du navigateur, mis à l'échelle de la place libre), La Pince étant `public/logo.svg` tel quel ; ses animations s'arrêtent sous `prefers-reduced-motion`, La Pince posée sur le geste.

En tête, le retour à l'étape d'avant (caché, sa place gardée, quand il ne mène nulle part), les points des étapes et la croix ; en bas, la consigne puis un seul bouton. Le titre et « Étape N sur M » ne se disent qu'aux lecteurs d'écran, et la consigne précède la scène dans le document, la scène remontée au-dessus par `order`.

Le choix de la barre de Safari 26 (`SafariBarChoice`) n'a pas de « Suivant » : toucher une image choisit la barre et ouvre l'étape suivante, le focus revenant au titre du guide.

Le retour à la première étape, où « Précédent » est caché, rend de même le focus au titre du guide.

Guides faits :

- Android par le bouton de l'app et par le menu de Chrome.
- Firefox sur Android par ⋮, « Plus » et « Ajouter l'application à l'écran d'accueil » (libellés lus dans le code de Firefox 161, l'entrée ne prenant ce nom que sur une page à manifeste), puis la fenêtre d'Android qui pose l'icône.
- Navigateur qui ne sait pas installer (`CannotInstall.tsx`) : Chrome recommandé, ouvert sur la page par un lien `intent:` au paquet `com.android.chrome` dont le repli `S.browser_fallback_url`, sans Chrome, est sa fiche du Play Store (la page elle-même rechargerait l'app sans la proposition, déjà notée), le lien à copier en plus, « Déjà installée ? » pour un autre Chromium, qui a pu installer l'app par son menu, puis le raccourci par le menu du navigateur, libellés génériques.
- iPhone par Partager, dans la barre du bas de Safari avant 26, dans le menu « … » ou la barre de Safari 26 selon la barre choisie, au bout de l'adresse de Chrome et des autres navigateurs de l'iPhone.
- Dans un navigateur intégré, rien n'est proposé et la proposition reste à faire.

`InstallGuideLink` ouvre le même guide sans la proposition, aussi souvent qu'on le demande et quelle qu'ait été l'issue de la proposition, depuis un écran qui a besoin de l'app installée (les notifications sur iPhone hors écran d'accueil) et pour relancer le guide : entrée « Installer l'app » en tête du bloc « Sur ce téléphone » de l'onglet Moi, lien sous le formulaire de la page de base d'un téléphone sans groupe ; rien sur ordinateur, dans l'app installée ni dans un navigateur intégré, le navigateur qui ne sait pas installer y ouvrant son écran.

Son guide se ferme à tout changement d'adresse (retour arrière) : l'écran du lien peut rester monté, caché (bloc « Sur ce téléphone »), et un `dialog` modal laissé ouvert sous lui rendrait toute la page inerte.

Dans un navigateur intégré, ni proposition (qui reste à faire pour le vrai navigateur) ni guide : un bandeau (`InAppBanner.tsx`) au-dessus des écrans du menu du bas (liste, soldes, statistiques) dit d'ouvrir le lien dans le navigateur et copie le lien du groupe, montré à copier à la main si le presse-papiers est refusé ; masqué, il le reste pour la session de la page (`sessionStorage`) et revient à la prochaine ouverture d'un lien.

## PWA

Manifeste par vite-plugin-pwa, service worker écrit à la main (`src/sw/sw.ts`, stratégie `injectManifest`, sa propre config TypeScript aux types d'un worker) pour recevoir les notifications en TypeScript, avec les schémas du cœur et les textes de Paraglide.

Il met en cache la coquille de l'app, les photos des membres, les captures des tickets ([ticket.md](ticket.md)), les images des emoji des groupes, le catalogue des emoji et les fichiers du lecteur des tickets (section Lecteur des tickets), jamais une autre réponse de l'API.

Le nouveau service worker prend la main dès qu'il est installé, et la page se recharge alors pour exécuter le nouveau code (section Mise à jour de l'app).

`Referrer-Policy: no-referrer` par une balise de la page, le jeton du lien étant dans l'adresse.

## Lecteur des tickets

Repères : décision [Import de ticket](../decisions/import-de-ticket.md), point 3 ; `scripts/readerFiles.ts`, `src/model/readerFiles.ts`, `src/storage/readerCache.ts`, `src/storage/readerPreload.ts`.

Le lecteur est Tesseract.js 7 (Apache-2.0) : sa bibliothèque, chargée par la page, et son worker, qui charge un cœur WebAssembly de `tesseract.js-core` 7 (Apache-2.0) puis les données françaises.

Les données françaises sont le modèle compact de tessdata (`4.0.0_best_int`, Apache-2.0), empaqueté par `@tesseract.js-data/fra` (MIT), servi compressé tel quel (`fra.traineddata.gz`) : le worker le décompresse en reconnaissant ses premiers octets.

Les cœurs servis sont les trois variantes LSTM seul (relaxed SIMD, SIMD, sans SIMD), celle sans SIMD pour Safari avant 16.4 ; un téléphone n'en télécharge qu'une.

`pnpm generate` copie ces fichiers et les licences de Tesseract.js et de ses cœurs dans `public/lecteur/<empreinte>/` (ignoré par git), y construit la lecture des captures de l'app, sous un nom à sa propre empreinte ([ticket.md](ticket.md)), retire les versions précédentes de ce dossier et écrit les empreintes dans `src/ocr/readerDigest.generated.ts` : une nouvelle version des fichiers a une nouvelle adresse.

Vite sert ce dossier en développement et le copie tel quel dans le build, hors de `assets/`, et le précache de la coquille l'écarte (`globIgnores` de `vite.config.ts`).

La page choisit le cœur, par `wasm-feature-detect` et `coreFileFor`, qui reprend la règle que le worker de Tesseract.js appliquerait seul.

Le cœur gardé n'est celui que le worker demande que si la page lui passe ce fichier (`corePath`), avec `workerBlobURL: false` (le worker chargé à son adresse, sous le service worker) et `cacheMethod: 'none'` (sans seconde copie des données françaises dans IndexedDB), comme le font le moteur de lecture ([ticket.md](ticket.md)) et le test de bout en bout.

Le cache `la-pince-lecteur` est propre au téléphone, sans groupe : le service worker y sert les fichiers du lecteur d'abord, à la page comme au worker du lecteur, qu'il contrôle aussi.

Il n'y range qu'une réponse 200 qui n'est pas du HTML, l'instance répondant la page de l'app, en 200, à une adresse inconnue (un fichier absent pendant un déploiement).

Une fois rangé un fichier de l'empreinte de l'app qui sert, il retire ceux des autres empreintes : jamais avant de l'avoir rangé (une réponse coupée ou un stockage plein ferait échouer le rangement), ni pour le fichier d'une ancienne empreinte qu'une page pas encore rechargée demande encore.

De même, une fois rangée la lecture des captures de l'app qui sert, il retire les autres lectures du cache, le reste du lecteur restant.

La page remplit ce cache en arrière-plan, une fois le service worker prêt et la page au repos (`requestIdleCallback`, une seconde là où il manque) : les cinq fichiers du téléphone (bibliothèque, worker, son cœur, données françaises, lecture des captures), l'un après l'autre, environ 4,8 Mo gardés (poids transféré : [tests.md](tests.md), Performance).

Elle ne le fait qu'en ligne et quand la personne n'a pas demandé à économiser les données (`navigator.connection.saveData`, Chromium seul) ; un fichier en échec se redemande au retour du réseau (évènement `online`) ou au lancement suivant, ceux déjà gardés non.

Les fichiers du lecteur gardent les en-têtes par défaut de l'instance (revalidation par `ETag`), sans `immutable` dans un `_headers` : ses règles portent sur l'adresse demandée, et la page de l'app répondue pour un fichier absent serait gardée un an par le cache HTTP du navigateur.

### Test de bout en bout

Sous Chromium et WebKit (`tools/e2e/tests/lecteur.spec.ts`), depuis la page de base : les cinq fichiers du téléphone gardés après le premier chargement, un seul cœur (relaxed SIMD sous le Chromium et le WebKit de Playwright), puis, hors ligne, la lecture des captures et la bibliothèque importées par la page et un worker du lecteur démarré, cœur et données françaises servis par le service worker.

## Mise à jour de l'app

Repères : `src/update/appUpdate.ts`, `src/model/skipWaiting.ts`, `src/screens/UpdateScreen.tsx`, `apps/server/scripts/deploy.ts`, `appVersionOf` du cœur ; décisions [Écran de mise à jour](../decisions/ecran-de-mise-a-jour.md), [Version de l'app dans l'API](../decisions/version-de-l-app-dans-l-api.md).

Le navigateur cherche une nouvelle version au lancement de l'app, et la page la redemande à chaque retour au premier plan, une app installée pouvant rester ouverte en arrière-plan des jours.

Chaque réponse de l'API nomme la version de l'app que sert l'instance (en-tête `App-Version`) : les 16 premiers octets du SHA-256 du `sw.js` de la construction, en base64url, que le script de déploiement donne au Worker (`APP_VERSION`). Un Worker publié sans elle (développement, tests du serveur, `wrangler deploy` lancé seul) n'envoie pas l'en-tête.

L'app retient la première version lue après son chargement, sur les réponses que reçoit son client de l'API (`watchAppVersion`) ; quand une réponse en nomme une autre, la page cherche une nouvelle version, une fois par version lue. Une page restée affichée la trouve ainsi à la relecture du groupe qui suit le déploiement, au plus tard 30 secondes après.

La recherche se refait à la réponse suivante quand le serveur n'a pas répondu, ou quand elle n'a rien trouvé alors qu'aucune nouvelle version n'est en route (instance qui sert encore l'ancien `sw.js` juste après un déploiement), au plus quatre fois par version (`MAX_LOOKS`, quatre relectures d'une page restée affichée) ; une nouvelle version déjà trouvée, qui attend la fin d'une saisie, n'en relance aucune. Une installation qui échoue ne se retente qu'au lancement ou au retour au premier plan suivants, comme le veut la décision de l'écran de mise à jour.

Une app lancée hors ligne, dont la première réponse arrive après un déploiement, retient la nouvelle version comme la sienne : elle ne la trouve qu'au retour au premier plan suivant. À l'inverse, une page dont la première réponse vient encore de l'ancien Worker cherche quatre fois une version qu'elle exécute déjà, sans écran.

Dès qu'un nouveau service worker s'installe alors que la page est déjà contrôlée par l'ancien (`updatefound`, ou un service worker déjà en cours d'installation ou installé quand la page démarre), l'écran « La Pince se met à jour » couvre toute l'app jusqu'au rechargement ; passé 5 secondes (`SLOW_UPDATE_MS`), il dit que la connexion est lente.

L'écran est un dialogue modal, pour couvrir aussi une feuille restée ouverte : la touche Échap ne le ferme pas, et il se rouvre aussitôt si le navigateur le ferme quand même (geste retour d'Android sans toucher préalable de la page).

Il ne s'affiche pas tant qu'une saisie retient le rechargement (ci-dessous), et apparaît si elle finit avant l'installation ; le premier service worker, installé par une page sans contrôleur, n'en montre aucun.

Un nouveau service worker qui tombe à `redundant` (fichier de la coquille introuvable, réseau coupé pendant l'installation) retire l'écran, la page restant sur sa version.

Une fois le nouveau service worker activé, la page se recharge ; avant, les requêtes de la page attendent la fin de son activation, une page blanche d'environ une seconde sous Chromium (mesuré à la main ; les tests de bout en bout imposent un premier affichage sous 500 ms une fois le service worker activé).

Ce qui serait perdu retient le rechargement (`useHoldUpdate`, `holdUpdate`) jusqu'à sa fin : un formulaire d'opération modifié et pas encore enregistré, une feuille d'ajout de membre ou un champ renommé ouverts, un lien collé, une écriture ou un envoi de photo en cours, une file d'envoi gardée en mémoire faute de stockage tant que l'écran du groupe est ouvert ; la file d'envoi et la copie locale dans IndexedDB traversent le rechargement.

Le rechargement perd en revanche les bandeaux « Annuler » et les filtres de la liste, gardés en mémoire.

Les requêtes que la page envoie pour remplir elle-même un cache (`loadInTurn` : lecteur de tickets, photos, captures des tickets, images des emoji du groupe) portent l'en-tête `X-La-Pince-Preload`, et le service worker les laisse au réseau, ce qui l'occupe sans doute moins longtemps (supposé, non mesuré) : un nouveau service worker trouvé pendant que l'ancien répond lui-même à de telles requêtes reste « installed » sous Chromium (mesuré : 15 essais sur 15, fichiers du lecteur ralentis à 100 ms ; aucun quand elles vont au réseau).

Sous Chromium, une requête de la page envoyée à l'instant où l'ancien service worker est arrêté pour céder la place, quelle qu'elle soit, le fait redémarrer et laisse le nouveau « installed », malgré `skipWaiting`, jusqu'à ce que le navigateur lâche l'ancien (mesuré : plus de 48 s, cinq minutes lors d'un préchargement ; arrivé aussi sur les lectures du groupe qu'envoie un retour au premier plan ; cause interne au navigateur non établie) ; un nouveau `skipWaiting` l'active aussitôt. La page suit donc chaque nouveau service worker : resté « installed » une seconde, alors qu'il est activé en quelques millisecondes d'ordinaire, elle lui demande de reprendre la main (`skipWaitingMessage`), puis chaque seconde tant qu'il le reste.

### Test de bout en bout

Nouvelle version trouvée par une page restée affichée, sans retour au premier plan, à la relecture du groupe qui suit le déploiement, qui recharge la page.

Nouvelle version trouvée au retour au premier plan, qui attend la fin d'une saisie en cours sans écran de mise à jour puis recharge la page, et recharge aussitôt hors saisie, premier affichage sous 500 ms ; nouvelle version dont un fichier répond en 1,5 s (`e2e-delay`, [tests.md](tests.md)), qui montre l'écran de mise à jour puis recharge la page, ou le retire sans recharger quand ce fichier manque ; sous Chromium, nouvelle version trouvée pendant le préchargement du lecteur, ralenti à 100 ms par fichier, qui recharge la page en moins de 10 secondes, et nouvelle version trouvée pendant que la page envoie des requêtes à l'installation du nouveau service worker, qui recharge la page en moins de 10 secondes, trois fois de suite.

## Icônes

Repères : décision [Logo et couleurs](../decisions/logo-et-couleurs.md).

`public/icon.svg` est la source de l'icône, ses PNG tirés par `rsvg-convert` (`-w 192` et `-w 512` ; `apple-touch-icon.png` en 180 px sur fond blanc cassé plein par `-w 180 -b '#f6f1e9'`, iOS arrondissant lui-même) ; le € du billet est tracé et non écrit, pour que l'icône ne dépende d'aucune police.

L'en-tête montre `public/logo.svg`, le même dessin sans son carré de fond et à manche courte, sur les écrans sans groupe ; dans un groupe, il cède la place à l'icône du groupe, et reste pour un groupe sans icône ([emoji.md](emoji.md), Emoji affichés).

Le manifeste déclare aussi deux PNG `purpose: 'maskable'` (192 et 512 px) tirés de même de `public/icon-maskable.svg` : le même dessin sur un carré blanc cassé plein, sans coins arrondis, réduit (viewBox de 1290 de côté au lieu de 1070) pour que la pince, les yeux et le billet tiennent dans la zone sûre (le cercle central de 80 % du diamètre).

Les trois SVG en couleurs partagent le même tracé, dans les mêmes unités : seuls changent la viewBox, qui cadre le personnage, le carré de fond et la manche, prolongée jusqu'au bord des carrés, courte et à bout arrondi dans `logo.svg`. Un changement de dessin se reporte dans les trois, dont les PNG se tirent à nouveau, refait `apercu.png` et relève `PREVIEW_DRAWING` ([apercu-des-liens.md](apercu-des-liens.md)).

La petite icône des notifications a son propre dessin, `public/badge.svg` ([notifications.md](notifications.md), Petite icône de la barre d'état).

Le guide d'installation pose le bout du billet de `logo.svg` sur le point à toucher (`pointer` de `InstallScene.tsx`) : ce repère se recale quand le dessin ou sa viewBox change.

La barre du navigateur prend la couleur du bandeau, celle du fond des écrans : une balise `theme-color` par thème dans `index.html`, toutes deux remises à la couleur du thème affiché par `src/screens/theme.ts`, puisqu'un thème choisi peut différer de celui du téléphone.

Le `theme_color` du manifeste, lui, n'a qu'une valeur, le vert très sombre du menu du bas en thème sombre (#26322b), que Chrome donne à la barre de navigation d'Android quel que soit le thème, l'app installée le gardant jusqu'à sa mise à jour par Chrome (décision [Logo et couleurs](../decisions/logo-et-couleurs.md), point e).

## Icône d'une app déjà installée (Chrome sur Android)

Chrome vérifie le manifeste au plus une fois par 24 h, à l'ouverture de l'app.

Le passage à une icône maskable affiche une fenêtre « Review icon update » (ancienne et nouvelle icône, « OK » ou « Uninstall app ») (constaté sur un émulateur Android 15 avec Chrome 158, vérification forcée par `chrome://webapks`), mais un dessin qui change de 11 % ou plus est écarté de la mise à jour avant même cette fenêtre, et « OK » garde l'ancien dessin (code de `WebApkUpdateManager` ; sur l'émulateur, aucune nouvelle version en dix minutes) ; sans passage à maskable, un tel changement est ignoré sans rien dire (nouvelle icône du 23/11/2026 restée l'ancienne sur un téléphone).

Désinstaller l'app puis la réinstaller depuis Chrome donne toujours l'icône du moment et garde les données du groupe, qui appartiennent au site et non à l'app (constaté sur un téléphone le 24/11/2026) : c'est la consigne à donner au groupe à chaque changement d'icône.
