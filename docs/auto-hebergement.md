# Héberger sa propre instance

La Pince n'est pas un service en ligne : chaque groupe héberge sa propre instance, sur son propre compte Cloudflare, dans l'offre gratuite. Ce guide mène d'un compte vide à une adresse à partager au groupe.

Une instance, c'est un Worker Cloudflare (le serveur, qui sert aussi l'app) et une base D1 (SQLite gérée par Cloudflare), gardée dans l'Union européenne. L'offre gratuite donne notamment 100 000 requêtes par jour et une base de 500 Mo, très au-delà de ce qu'un groupe d'amis consomme ; ces limites évoluent, les pages de Cloudflare font foi : https://developers.cloudflare.com/workers/platform/limits/ et https://developers.cloudflare.com/d1/platform/limits/.

## Ce qu'il faut

- Git, Node à la version de `.node-version` (installable avec un gestionnaire de versions comme fnm ou nvm) et pnpm (https://pnpm.io/installation), sur macOS ou Linux.
- Un compte Cloudflare, créé sur https://dash.cloudflare.com/sign-up, offre gratuite. Activer la double authentification (Profile, Authentication) : le compte gardera les dépenses du groupe.
- Un sous-domaine `workers.dev`, choisi dans le tableau de bord : Compute, Workers & Pages, encadré Account details, ligne Subdomain. L'app sera servie à `https://la-pince.<sous-domaine>.workers.dev`.
- Facultatif : un export du groupe Tricount à reprendre (étape 6) ; sans lui, le groupe se crée depuis l'app.

## 1. Récupérer le code

```sh
git clone https://github.com/lou-theo/la-pince.git
cd la-pince
pnpm install
```

Toutes les commandes qui suivent se lancent depuis ce dossier.

## 2. Relier sa machine à son compte

```sh
pnpm --filter @la-pince/server exec wrangler login
```

La commande ouvre le navigateur pour autoriser Wrangler, l'outil en ligne de commande de Cloudflare. Sur une machine sans navigateur, un jeton d'API fait la même chose :

1. My Profile, API Tokens, Create Token, modèle « Edit Cloudflare Workers ».
2. Dans la carte Account policy, qui porte déjà le compte, ajouter D1 et Queues en cochant Edit pour chacun, et Workers KV Storage si l'instance gardera les photos des membres (section 5, « Photos des membres »).
3. Le récapitulatif doit montrer « D1: Edit », « Queues: Edit » et « Workers Scripts: Edit », plus « Workers KV Storage: Edit » pour les photos.
4. Donner le jeton à Wrangler par les variables d'environnement `CLOUDFLARE_API_TOKEN` et `CLOUDFLARE_ACCOUNT_ID` (l'identifiant du compte s'affiche dans Workers & Pages, Account details), ou par un fichier qui les contient, passé à chaque commande `wrangler` par `--env-file <fichier>`.

## 3. Créer la base et la file

```sh
pnpm --filter @la-pince/server exec wrangler d1 create la-pince --jurisdiction eu --update-config=false
pnpm --filter @la-pince/server exec wrangler queues create la-pince-notifications
cp apps/server/wrangler.production.example.jsonc apps/server/wrangler.production.jsonc
```

`--jurisdiction eu` garde les données et leurs copies dans l'Union européenne ; ce choix ne se change plus après la création. `--update-config=false` empêche Wrangler d'écrire la base dans `wrangler.jsonc`, qui reste la config du développement local et des tests. La commande affiche un extrait de config : n'en prendre que l'identifiant de la base (`database_id`) et le coller dans `apps/server/wrangler.production.jsonc` à la place de `<database id>`. Ce fichier est propre à l'instance et ignoré par git : il ne se publie pas. La file `la-pince-notifications` porte les notifications d'une dépense vers les téléphones (section 5) ; le déploiement échoue tant qu'elle n'existe pas.

## 4. Déployer

```sh
pnpm --filter @la-pince/server run deploy
```

`run` est nécessaire : `pnpm deploy` est une autre commande, propre à pnpm. Le script construit l'app, applique à la base les migrations qu'elle n'a pas encore, puis publie le Worker, et affiche l'adresse de l'instance. Au tout premier déploiement, l'adresse peut répondre « 404 Not Found » pendant une minute ou deux, le temps que Cloudflare la propage.

Le script donne aussi au Worker la version de l'app qu'il sert, pour qu'une page restée ouverte sur un téléphone voie la nouvelle version dans les 30 secondes : un Worker publié par `wrangler deploy` lancé seul n'en a pas, et l'app ne se met alors à jour qu'à son lancement ou à son retour au premier plan.

Pour mettre à jour l'instance : `git pull`, `pnpm install`, puis comparer sa config au modèle, qui a pu changer (`diff apps/server/wrangler.production.example.jsonc apps/server/wrangler.production.jsonc` ne doit montrer que l'identifiant de la base, celui de l'espace des photos s'il est posé, et l'heure des rappels si elle a été changée), reporter les changements, et relancer le déploiement. Une instance installée avant l'aperçu des liens voit apparaître `"/g/*"` dans `run_worker_first` et `"binding": "ASSETS"` dans le bloc `assets` : les reporter ensemble : `"/g/*"` sans le binding fait répondre 404 aux pages d'un groupe, le binding seul les laisse sans aperçu. Une instance installée avant les notifications voit apparaître le bloc `queues` : avant de le reporter, ajouter « Queues: Edit » au jeton du déploiement (section 2, celui de la CI compris), créer la file (section 3), puis poser les clés (section 5, « Clés des notifications ») ; sans le bloc, l'instance continue de tourner, sans notifications. Une instance installée avant les rappels automatiques voit apparaître la ligne `triggers` : la reporter, dans le secret de la CI aussi si elle déploie, met les rappels en route (section 5, « Rappels des dépenses à compléter »).

### Déployer à chaque fusion sur `main` (facultatif)

Sur un repo GitHub à soi (un fork, par exemple, dont les workflows sont à activer d'abord dans l'onglet Actions), la CI peut déployer l'instance après chaque arrivée sur `main`, une fois les tests et les tests de bout en bout passés : c'est le job `deployer` de `.github/workflows/verifier.yml`. Il lit trois secrets de l'environnement GitHub `production` et ne fait rien tant qu'ils manquent. Aucune validation n'est demandée : ce qui arrive sur `main` est en ligne quelques minutes après, migrations de la base comprises ; en cas de problème, la base se restaure par la section Sauvegarde.

1. Créer l'environnement `production`, réservé à `main` pour qu'aucune autre branche ne lise ses secrets (Settings, Environments, New environment, puis Deployment branches and tags, Selected branches and tags, `main`), ou en ligne de commande, `<compte>/<repo>` étant le repo GitHub :

   ```sh
   gh api -X PUT repos/<compte>/<repo>/environments/production -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true'
   gh api -X POST repos/<compte>/<repo>/environments/production/deployment-branch-policies -f name=main
   ```

2. Y poser les secrets : le jeton d'API de la section 2 (« D1: Edit », « Queues: Edit » et « Workers Scripts: Edit », plus « Workers KV Storage: Edit » avec les photos), l'identifiant du compte, et le contenu de `apps/server/wrangler.production.jsonc` encodé en base64, sur une seule ligne, pour que GitHub ne masque pas chacune de ses lignes dans les journaux. `gh secret set` sans valeur demande de la coller, sans l'afficher :

   ```sh
   gh secret set CLOUDFLARE_API_TOKEN --env production -R <compte>/<repo>
   gh secret set CLOUDFLARE_ACCOUNT_ID --env production -R <compte>/<repo>
   base64 < apps/server/wrangler.production.jsonc | gh secret set WRANGLER_PRODUCTION_JSONC_BASE64 --env production -R <compte>/<repo>
   ```

Le déploiement suivant part à la prochaine arrivée sur `main`. Son résultat est dans l'onglet Actions du repo, sans la sortie de Wrangler : les journaux d'un repo public sont publics, et elle contient l'adresse de l'instance ; en cas d'échec, elle s'affiche sans adresses ni identifiants. Un déploiement ne part que si son commit est encore le dernier de `main`, pour qu'un ancien passage relancé ne remette pas un code plus ancien sur une base déjà migrée. Quand le modèle de config change (comparaison ci-dessus), reposer `WRANGLER_PRODUCTION_JSONC_BASE64` avec la config à jour, après avoir donné au jeton les droits que le changement demande. Si les migrations passent mais que la publication du Worker échoue, l'ancien code tourne sur la nouvelle base jusqu'au déploiement suivant : relancer le job `deployer` du dernier passage sur `main`.

## 5. Poser le secret d'administration

La route d'administration, qui crée et remplace un groupe à l'import d'un export Tricount, refuse tout tant que son secret n'est pas posé ; il n'est nécessaire que pour importer. Le générer, le garder dans un gestionnaire de mots de passe, puis le donner à Cloudflare :

```sh
openssl rand -base64 32
pnpm --filter @la-pince/server exec wrangler secret put ADMIN_TOKEN --config wrangler.production.jsonc
```

La seconde commande demande la valeur sans l'afficher.

### Clés des notifications

Les notifications partent du Worker vers le service de notifications de chaque téléphone (Google, Apple, Mozilla, Microsoft), signées par une paire de clés VAPID propre à l'instance. Les créer et les donner à Cloudflare sans qu'elles s'écrivent dans un fichier ni s'affichent :

```sh
keys=$(node apps/server/scripts/vapid-keys.ts)
printf '%s' "${keys%% *}" | pnpm --filter @la-pince/server exec wrangler secret put VAPID_PUBLIC_KEY --config wrangler.production.jsonc
printf '%s' "${keys##* }" | pnpm --filter @la-pince/server exec wrangler secret put VAPID_PRIVATE_KEY --config wrangler.production.jsonc
unset keys
```

Une seule fois par instance : changer de clés désabonne tous les téléphones, qui doivent réactiver les notifications. Sans ces deux secrets, ou sans la file, l'instance tourne sans notifications et l'app ne les propose pas. Avec eux, chaque personne active les notifications sur sa page, ouverte par son avatar en haut de l'écran du groupe ; sur iPhone (iOS 16.4 ou plus), l'app doit d'abord être ajoutée à l'écran d'accueil et ouverte depuis là.

### Rappels des dépenses à compléter

Une dépense à compléter peut être rappelée à ceux qu'elle attend, par le bouton « Relancer » de son détail, et automatiquement, deux fois par personne tant qu'elle l'attend sans interruption, par une tâche planifiée que cette ligne de la config déclare. Une personne reçoit au plus un rappel par jour et par groupe, toutes dépenses comprises.

```jsonc
"triggers": { "crons": ["0 17 * * *"] },
```

L'heure est en UTC et ne suit pas l'heure d'été : 17:00 UTC font 18 h à Paris en hiver et 19 h en été. Pour une autre heure, changer les deux premiers nombres (minute, puis heure : `30 8 * * *` pour 8 h 30 UTC) et redéployer. Garder un seul passage par jour : un second ne rappellerait personne deux fois, mais relirait la base pour rien.

Pour arrêter les rappels automatiques, écrire `"crons": []` et redéployer. Retirer la ligne ne suffit pas : un déploiement sans elle laisse en place la planification que Cloudflare a déjà. Un changement met jusqu'à 15 minutes à prendre effet (https://developers.cloudflare.com/workers/configuration/cron-triggers/, lu le 17/12/2026).

Si la CI déploie, elle publie la config du secret `WRANGLER_PRODUCTION_JSONC_BASE64`, pas celle du disque : activer, changer l'heure ou arrêter demande de reposer ce secret (section 4), sans quoi l'arrivée suivante sur `main` remet la planification qu'il porte.

Sur une instance qui n'a jamais eu cette ligne, le bouton « Relancer » marche et aucun rappel ne part seul, sans erreur. Le jeton du déploiement n'a besoin d'aucun droit de plus que « Workers Scripts: Edit ». Les rappels suivent les notifications : sans la file ou les clés, il n'y a ni bouton ni rappel.

### Photos des membres (facultatif)

Chaque membre peut avoir une photo à la place de son initiale, posée depuis l'app par n'importe qui dans le groupe. Les photos vivent dans un espace KV (stockage clé-valeur de Cloudflare), à part de la base. Sans cet espace, l'instance tourne sans photos et l'app n'en propose pas. Pour l'activer :

1. Donner au jeton du déploiement le droit « Workers KV Storage: Edit » (section 2) : avec `wrangler login`, rien à faire ; pour un jeton existant, My Profile, API Tokens, Edit sur le jeton, sans que sa valeur change.
2. Créer l'espace :

   ```sh
   pnpm --filter @la-pince/server exec wrangler kv namespace create la-pince-photos --jurisdiction eu --update-config=false
   ```

   `--jurisdiction eu` garde les photos stockées dans l'Union européenne, comme la base ; Cloudflare peut en garder des copies en cache hors de l'Union pour les servir plus vite, et ce choix ne se change plus après la création (https://developers.cloudflare.com/kv/reference/data-location/, lu le 25/11/2026). La doc de Cloudflare ne dit pas si l'offre gratuite y a droit : si la commande refuse l'option, l'espace se crée sans elle, les photos étant alors stockées hors de l'Union.

3. Dans `apps/server/wrangler.production.jsonc`, reporter le bloc `kv_namespaces` du modèle et y coller l'identifiant affiché (`id`) à la place de `<kv namespace id>`. L'identifiant est indispensable : sans lui, `wrangler deploy` crée de lui-même un autre espace, sans qu'on en choisisse la juridiction (https://developers.cloudflare.com/changelog/2025-10-24-automatic-resource-provisioning/).
4. Redéployer (section 4), ou, si la CI déploie, reposer `WRANGLER_PRODUCTION_JSONC_BASE64` avec la config à jour (section 4, « Déployer à chaque fusion sur `main` »), le jeton de la CI ayant reçu le droit de l'étape 1.

L'offre gratuite de KV permet par jour 1 000 écritures, 1 000 suppressions et 100 000 lectures, pour tout le compte, et 1 Go stocké ; au-delà, l'opération échoue jusqu'à la remise à zéro de 00:00 UTC (01:00 heure de Paris en hiver, 02:00 en été) (https://developers.cloudflare.com/kv/platform/pricing/, lu le 25/11/2026). Changer une photo coûte une écriture et au plus une suppression, la retirer au plus une suppression, l'annuler rien dans KV. Quota épuisé, le serveur refuse l'envoi d'une photo (`503 photos_unavailable`), à refaire plus tard. Une photo pèse au plus 200 Ko, et chaque membre en garde deux (l'actuelle et la précédente, pour « Annuler »), soit 40 Mo pour un groupe de 100 membres ; une suppression refusée (quota, panne) ou un envoi interrompu entre KV et la base laisse des photos que plus rien ne désigne, jamais lues, jusqu'à la suppression de l'espace.

Le même espace garde les captures des tickets de commande d'une dépense avec ticket : 400 Ko au plus chacune, 10 par dépense, une écriture par capture sur le même quota ; quota épuisé, le serveur refuse les captures, jamais la dépense, et sans l'espace aucune capture n'est gardée. Une capture n'est jamais effacée, suppression de la dépense comprise, qu'une restauration ramène avec ses captures : environ 6 Mo par an pour une commande par semaine (estimation). Elle montre ce que montrait l'écran de la commande, adresse de livraison et nom de qui a commandé compris, à tout porteur du lien du groupe.

Les photos et les captures ne sont pas dans la sauvegarde (section Sauvegarde), qui ne copie que la base. Après une restauration de la base, un membre dont la photo a changé deux fois depuis l'instant restauré montre son initiale, sa photo d'alors n'étant plus gardée, jusqu'à ce qu'on lui en pose une, la même comprise. Retirer le bloc `kv_namespaces` de la config arrête les photos et les captures : les membres retrouvent leur initiale, et l'espace garde photos et captures jusqu'à sa suppression dans le tableau de bord.

## 6. Créer le groupe

Ouvrir l'adresse de l'instance (`https://la-pince.<sous-domaine>.workers.dev`), toucher « Créer un groupe », donner le nom du groupe, son prénom et, si on veut, ceux des autres, puis « Créer le groupe » : le groupe s'ouvre à son nom, et « Partager le lien » envoie le lien aux autres. C'est ce lien qu'on partage : quiconque l'a peut lire et écrire dans le groupe, et chacun peut s'y ajouter en l'ouvrant. La création demande une connexion.

### Reprendre un groupe Tricount (facultatif)

Un groupe Tricount se reprend en important son export avec `tools/import-tricount` ; `docs/cadrage/export/lire_tricount.py` lit un groupe Tricount par le lien de partage, au moyen de l'API non officielle de l'app. Pour essayer l'instance avant, le corpus de démonstration du repo, anonymisé, fait un groupe complet :

```sh
read -rs ADMIN_TOKEN && export ADMIN_TOKEN
export LA_PINCE_URL=https://la-pince.<sous-domaine>.workers.dev
export LA_PINCE_APP_URL=$LA_PINCE_URL
LA_PINCE_NEW_LINK=1 pnpm --filter @la-pince/import-tricount start "$PWD/packages/core/fixtures/tricount-demo.json"
```

`read -rs` attend le secret d'administration, collé sans qu'il s'affiche ni reste dans l'historique du shell. L'import affiche le lien du groupe : c'est lui qu'on partage, et quiconque l'a peut lire et écrire dans le groupe. Il s'affiche une seule fois et n'est écrit nulle part ; le garder dans le gestionnaire de mots de passe. Pour réimporter le même groupe en gardant ce lien, donner son jeton (la fin du lien, après `/g/`) de la même façon, `read -rs LA_PINCE_GROUP_TOKEN && export LA_PINCE_GROUP_TOKEN`, puis relancer la dernière commande sans `LA_PINCE_NEW_LINK=1` ; dans un nouveau terminal, redonner d'abord `ADMIN_TOKEN`, `LA_PINCE_URL` et `LA_PINCE_APP_URL` comme ci-dessus. Un lien perdu se redemande à un membre du groupe, qui le partage depuis l'app (bouton de partage en haut de l'écran du groupe) ; si plus personne ne l'a, un import avec `LA_PINCE_NEW_LINK=1` en donne un nouveau, à renvoyer à tous.

## Création ouverte

Le serveur accepte la création d'un groupe sans aucun secret (`PUT /api/groups/<jeton>`) : quiconque connaît l'adresse de l'instance peut y créer des groupes, et cette adresse circule avec chaque lien partagé. Aucun réglage ne ferme la création : la fermer demande un changement du code.

Chaque création écrit dans la base une ligne pour le groupe et une par membre, chacune comptant aussi une ligne par index qu'elle remplit, soit quelques centaines de lignes écrites pour un groupe de 100 membres, le plafond (estimation). L'offre gratuite de D1 permet 100 000 lignes écrites et 5 millions de lignes lues par jour, pour tout le compte ; au-delà, la base refuse toute requête jusqu'à la remise à zéro de 00:00 UTC (01:00 heure de Paris en hiver, 02:00 en été), et tout échoue sur l'instance jusque-là : les dépenses saisies restent dans la file d'envoi du téléphone, les autres changements (membre ajouté, renommage, photo) sont à refaire (https://developers.cloudflare.com/d1/platform/pricing/, lu le 05/12/2026).

La base ne garde que le SHA-256 du jeton de chaque lien, mais le propriétaire de l'instance voit tout ce que les groupes créés par d'autres y écrivent, en clair, et le jeton de leur lien dans les lignes des requêtes que gardent les logs (section Logs du serveur). Il peut les compter :

```sh
pnpm --filter @la-pince/server exec wrangler d1 execute la-pince --remote --config wrangler.production.jsonc --command "SELECT COUNT(*) FROM groups"
```

Chaque création écrit aussi dans les logs du serveur (section Logs du serveur) une ligne `{"creation":"group","members":<nombre>}`, sans titre ni nom.

## Logs du serveur

Le bloc `observability` du modèle de config active Workers Logs : Cloudflare garde une ligne par requête à l'API (méthode et adresse ; les pages de l'app, servies sans passer par le Worker, n'en font pas, sauf les pages d'un groupe demandées au réseau : première visite d'un navigateur, robot qui dessine l'aperçu d'un lien) et par message de la file des notifications, ce que le serveur écrit dans la console (essais d'envoi des notifications, une ligne par passage des rappels automatiques et une par groupe pour la relance des remboursements, en nombres seulement) et les erreurs non gérées, sans autre réglage. Ils se lisent dans le tableau de bord Cloudflare : Compute, Workers & Pages, Worker `la-pince`, onglet Observability, chaque champ des lignes pouvant servir de filtre. `pnpm --filter @la-pince/server exec wrangler tail --config wrangler.production.jsonc` les montre aussi en direct, sans les garder.

Sur l'offre gratuite, jusqu'au 30 novembre 2026, les logs sont gardés 3 jours, dans la limite de 200 000 lignes par jour ; à partir du 1er décembre 2026, 7 jours, dans la limite de 0,5 Go reçus par jour, partagés entre tous les produits d'observabilité du compte, au-delà de laquelle Cloudflare cesse d'enregistrer jusqu'à 00:00 UTC (01:00 heure de Paris en hiver, 02:00 en été), sans rien facturer ; la doc de Cloudflare ne mentionne aucun effet sur le Worker lui-même. Un groupe d'amis en reste très loin : quelques centaines de requêtes par jour font de l'ordre de 1 % du quota (estimation).

Toutes les adresses de l'API d'un groupe portent le jeton de son lien (`/api/groups/<jeton>/…`), comme ses pages (`/g/<jeton>`) : il apparaît donc dans les lignes des requêtes, le temps de leur conservation, visible dans le compte Cloudflare, dont le propriétaire a de toute façon accès à la base. Chaque ligne garde aussi les en-têtes de la requête, l'adresse IP de l'appelant (`cf-connecting-ip`) et sa géolocalisation (ville, coordonnées, opérateur), visibles de même ; Cloudflare masque en revanche les en-têtes `Authorization` (le secret d'administration de l'import) et `Cookie` (constaté le 24/11/2026 sur un appel aux valeurs factices). Pour ne garder que la console et les erreurs, sans les lignes par requête, ajouter `"logs": { "invocation_logs": false }` dans le bloc `observability`.

Une instance déjà installée l'active comme tout changement du modèle (section 4) ; si la CI déploie, elle publie la config du secret `WRANGLER_PRODUCTION_JSONC_BASE64`, pas le modèle du repo : sans ce secret reposé, la fusion seule n'active rien. Le jeton du déploiement n'a besoin d'aucun droit de plus.

## Sauvegarde

Restauration et copie ne portent que sur la base : les photos des membres et les captures des tickets, dans KV, n'en font pas partie (section 5, « Photos des membres »). D1 garde de quoi restaurer la base à la minute près sur les 7 derniers jours (Time Travel, inclus dans l'offre gratuite, sans réglage : la base distante rend des points de restauration pour des instants passés, constaté le 19/11/2026) :

```sh
pnpm --filter @la-pince/server exec wrangler d1 time-travel info la-pince --config wrangler.production.jsonc
pnpm --filter @la-pince/server exec wrangler d1 time-travel restore la-pince --timestamp=<date ISO 8601> --config wrangler.production.jsonc
```

Après une fusion qui a abîmé la base, avec le déploiement automatique : annuler d'abord la PR fautive sur `main` (revert), puis restaurer, sans relancer entre-temps de passage qui contient encore la migration : la restauration efface aussi la trace de son passage, et tout déploiement de ce code la rejouerait.

### Copie quotidienne, au-delà de 7 jours

Au-delà de 7 jours, Cloudflare ne garde rien, et une copie qui protège aussi de la perte du compte doit vivre ailleurs. `tools/sauvegarde/sauvegarde.yml` est une tâche planifiée GitHub qui exporte la base chaque nuit et commite une copie dans un repo privé, seulement si la base a changé : l'historique du repo donne la base à toute date passée. Le fichier est compressé puis chiffré avec age (https://age-encryption.org) vers une clé publique : la tâche et le repo ne peuvent pas le relire, seule la clé privée, gardée dans un gestionnaire de mots de passe, l'ouvre. Cette clé perdue, aucune copie ne se restaure plus. À côté de la copie, la tâche commite la clé publique utilisée et l'empreinte SHA-256 de l'export en clair, qui lui sert à voir si la base a changé : deux exports d'une base inchangée sont identiques, mais deux chiffrements du même export diffèrent (constaté le 19/11/2026) ; cette empreinte ne permet que de confirmer qu'une base entière qu'on détient déjà est celle de la copie. Elle tient dans les minutes gratuites de GitHub Actions pour un repo privé ; l'export bloque la base le temps qu'il tourne, quelques secondes pour un groupe.

1. Créer un jeton d'API réservé à la sauvegarde, pour que GitHub ne garde pas celui du déploiement : My Profile, API Tokens, Create Token, Custom token, permission Account, D1, Edit (l'export est refusé en lecture seule, constaté le 19/11/2026) ; le récapitulatif doit montrer « D1: Edit » seul.
2. Créer le repo privé à côté du dossier du code, pas dedans, et y mettre la tâche (`<compte>` étant son compte GitHub) :

   ```sh
   cd ..
   gh repo create <compte>/la-pince-sauvegardes --private --clone
   mkdir -p la-pince-sauvegardes/.github/workflows
   cp la-pince/tools/sauvegarde/sauvegarde.yml la-pince-sauvegardes/.github/workflows/
   git -C la-pince-sauvegardes add .github && git -C la-pince-sauvegardes commit -m "Tâche de sauvegarde" && git -C la-pince-sauvegardes push -u origin HEAD
   cd la-pince
   ```

3. Y poser le jeton et l'identifiant du compte (section 2) ; une base qui ne s'appelle pas `la-pince` se nomme en plus par la variable `D1_DATABASE` (dernière commande) :

   ```sh
   gh secret set CLOUDFLARE_API_TOKEN -R <compte>/la-pince-sauvegardes
   gh secret set CLOUDFLARE_ACCOUNT_ID -R <compte>/la-pince-sauvegardes
   gh variable set D1_DATABASE --body <nom de la base> -R <compte>/la-pince-sauvegardes
   ```

4. Installer age (`brew install age` sur macOS, le paquet `age` de la distribution sur Linux), puis créer la paire de clés sans que la clé privée s'écrive dans un fichier ni s'affiche : la clé publique part en secret `AGE_RECIPIENT` du repo, la clé privée dans le presse-papiers (`pbcopy` sur macOS ; sur Linux, `wl-copy` ou `xclip -selection clipboard`). Un historique du presse-papiers (celui de Spotlight sur macOS, Raycast, Maccy, Klipper sous KDE) garderait la clé : le mettre en pause avant, ou y effacer l'entrée après.

   ```sh
   cle=$(age-keygen) && printf '%s\n' "$cle" | pbcopy && printf '%s\n' "$cle" | age-keygen -y | gh secret set AGE_RECIPIENT -R <compte>/la-pince-sauvegardes
   unset cle
   ```

   `age-keygen` affiche la clé publique, qui n'a rien de secret. Coller aussitôt le presse-papiers dans une entrée du gestionnaire de mots de passe (par exemple dans ses notes : trois lignes, dont celle qui commence par `AGE-SECRET-KEY-`), l'enregistrer, puis vider le presse-papiers en y copiant autre chose. C'est le seul exemplaire de la clé : sans elle, les copies sont illisibles. Une clé changée plus tard (même commandes) rechiffre la copie au passage suivant ; les copies plus anciennes ne s'ouvrent qu'avec l'ancienne clé, à garder.

5. Lancer une première copie sans attendre la nuit, suivre son passage (`gh run watch` le propose quelques secondes après le lancement, le temps que GitHub le crée), puis vérifier que la copie `la-pince.sql.gz.age` est arrivée dans le repo :

   ```sh
   gh workflow run sauvegarde.yml -R <compte>/la-pince-sauvegardes
   gh run watch -R <compte>/la-pince-sauvegardes
   git -C ../la-pince-sauvegardes pull && git -C ../la-pince-sauvegardes log --oneline -- la-pince.sql.gz.age
   ```

6. Vérifier que la clé gardée ouvre la copie, sans rien écrire en clair : copier la clé depuis le gestionnaire de mots de passe, puis comparer l'empreinte de la copie déchiffrée à celle que la tâche a commitée ; les deux lignes affichées doivent être identiques. Vider ensuite le presse-papiers.

   ```sh
   pbpaste | age -d -i - ../la-pince-sauvegardes/la-pince.sql.gz.age | gunzip | shasum -a 256 | cut -d ' ' -f 1
   cat ../la-pince-sauvegardes/la-pince.sql.sha256
   ```

GitHub prévient par mail d'une copie en échec la personne qui a poussé la tâche, selon ses réglages de notifications. Une tâche planifiée peut partir en retard, ou plus rarement sauter un jour, quand GitHub est chargé : planifiée la nuit, elle est partie en journée chaque jour du 20 au 24/11/2026 sur une instance.

### Restaurer une copie

Une copie se rejoue dans une base neuve, vers laquelle l'instance bascule ensuite ; l'ancienne reste intacte tant qu'on ne la supprime pas. Les copies sont commitées par GitHub : rapatrier d'abord l'historique, puis choisir `<commit>`, celui de la copie voulue, et copier la clé privée depuis le gestionnaire de mots de passe : `age` la lit dans le presse-papiers (`pbpaste` sur macOS ; sur Linux, `wl-paste` ou `xclip -selection clipboard -o`), sans fichier. Le fichier déchiffré contient tous les groupes en clair : il va dans `temp/`, que git ignore, jamais ailleurs dans le dossier du code. Déchiffrer d'abord, puis vider le presse-papiers en y copiant autre chose :

```sh
git -C ../la-pince-sauvegardes pull && git -C ../la-pince-sauvegardes log --oneline -- la-pince.sql.gz.age
mkdir -p temp && git -C ../la-pince-sauvegardes show <commit>:la-pince.sql.gz.age > "$PWD/temp/la-pince-restauree.sql.gz.age"
pbpaste | age -d -i - "$PWD/temp/la-pince-restauree.sql.gz.age" | gunzip > "$PWD/temp/la-pince-restauree.sql" && test -s "$PWD/temp/la-pince-restauree.sql" && echo "Copie déchiffrée"
```

Ne continuer que si « Copie déchiffrée » s'affiche : une mauvaise clé, un presse-papiers vide ou une copie abîmée laissent un fichier vide ou partiel, qui donnerait une base fausse, et qu'on supprime alors (`rm` de la dernière ligne ci-dessous). Puis rejouer la copie dans une base neuve et supprimer le fichier en clair :

```sh
pnpm --filter @la-pince/server exec wrangler d1 create la-pince-restauree --jurisdiction=eu --update-config=false
pnpm --filter @la-pince/server exec wrangler d1 execute la-pince-restauree --remote --file="$PWD/temp/la-pince-restauree.sql"
rm "$PWD/temp/la-pince-restauree.sql" "$PWD/temp/la-pince-restauree.sql.gz.age"
```

Enfin, dans `apps/server/wrangler.production.jsonc`, remplacer seulement `database_id` par celui de la base neuve (donné par `d1 create`), en gardant `database_name` à `la-pince` : le déploiement et les commandes Time Travel trouvent la base par ce nom dans la config, et viseraient sinon l'ancienne base ou échoueraient ; redéployer (section 4, et reposer `WRANGLER_PRODUCTION_JSONC_BASE64` si la CI déploie), et donner `la-pince-restauree` à la variable `D1_DATABASE` du repo de sauvegarde. Les téléphones voient que la base a changé et relisent leur groupe en entier ; ce qui a été saisi après la copie est perdu, sauf ce qui attendait encore dans la file d'envoi d'un téléphone.

Ce qui a été vérifié de la restauration, le 19/11/2026 sur le groupe de démo : un export rejoué dans une D1 locale, puis dans une base D1 neuve sur Cloudflare, redonne les mêmes nombres de versions et d'opérations et le même compteur `sqlite_sequence`, dont dépend la détection d'une base restaurée par les téléphones (`docs/architecture/synchronisation.md`) ; une copie chiffrée, déchiffrée par `age -d -i -` avec la clé lue dans le presse-papiers, redonne l'export à l'octet près et, rejouée dans une D1 locale, les mêmes nombres que la base en ligne.
