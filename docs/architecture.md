# Architecture

État de l'architecture et raisons de chaque choix. Les décisions qui contraignent le projet vivent dans `docs/decisions/`, les choix d'implémentation dans la description de la PR qui les a faits ; ce document décrit ce qui tient aujourd'hui.

Ce fichier donne la vue d'ensemble et l'index ; le détail vit sous `docs/architecture/`, un fichier par socle ou par fonction.

## Vue d'ensemble

La Pince est une PWA installable (iPhone, Android, ordinateur), sans compte, utilisable hors ligne. Un Worker Cloudflare sert l'app et l'API de synchronisation, et envoie les notifications ; D1 (SQLite géré, juridiction UE) garde les données, KV (stockage clé-valeur), facultatif, les photos des membres. Le tout tient dans l'offre gratuite de Cloudflare et reste portable vers un serveur Node.

| Paquet                  | Rôle                                                                                                                                                      | Dépend de    |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `packages/core`         | calcul des effets et des soldes, types, schémas zod, contrat de synchronisation, conversion Tricount                                                      | aucun paquet |
| `packages/config`       | configs partagées : TypeScript, ESLint, Prettier, Vitest                                                                                                  | aucun paquet |
| `apps/app`              | PWA React et Vite : groupe par son lien et « qui je suis », liste, soldes, saisie, copie locale IndexedDB et file d'envoi                                 | core         |
| `apps/server`           | Worker Hono, accès D1 par Drizzle, API de synchronisation et route d'administration ; Web Push à venir                                                    | core         |
| `tools/import-tricount` | script local : convertit un export Tricount, écrase le groupe par la route d'administration et l'API de synchronisation, puis relit ses soldes au centime | core         |
| `tools/captures`        | script local : captures des écrans sur le groupe de démo, planche avant/après des écrans qu'une PR change ; GIF des parcours en passe complète, hors PR   | core, import |
| `tools/e2e`             | tests de bout en bout et budgets de performance (Playwright) sur l'app construite et le Worker local                                                      | core, import |
| `tools/docs`            | test qui plafonne la longueur des lignes du doc d'architecture                                                                                            | aucun paquet |

Le même cœur de calcul tourne sur le téléphone et sur le serveur : le téléphone calcule tout pour afficher hors ligne, le serveur valide chaque saisie par les mêmes schémas pour refuser une saisie incohérente.

Les frontières tiennent par les dépendances déclarées : ESLint refuse l'import d'un paquet absent du `package.json` le plus proche (pnpm ne suffit pas, Node trouvant les outils installés à la racine).

Un paquet n'est créé qu'avec son premier code.

## Index

Une ligne par fichier, dans l'ordre alphabétique de chaque groupe.

### Socles

Mécanismes communs, que plusieurs fonctions appellent, et ce qui vaut pour tout le dépôt (outillage, tests, import).

- [calcul.md](architecture/calcul.md) : modèle de données, schémas de saisie, effet, soldes, remboursements suggérés, centime restant.
- [import-tricount.md](architecture/import-tricount.md) : conversion d'un export Tricount et import dans un serveur.
- [interface.md](architecture/interface.md) : routes communes, feuilles et grille des membres, bandeau d'annulation, mise en page, textes.
- [outillage.md](architecture/outillage.md) : dépôt, CI, développement et production.
- [synchronisation.md](architecture/synchronisation.md) : chronologie hors ligne, contrat commun, tables des opérations, base restaurée.
- [telephone.md](architecture/telephone.md) : lecture, magasin du groupe, file d'envoi, ce que le téléphone retient.
- [tests.md](architecture/tests.md) : niveaux de tests, bout en bout, budgets de performance.

### Fonctions

Chaque fichier réunit le contrat, le serveur, l'écran et les tests d'une fonction.

- [apercu-des-liens.md](architecture/apercu-des-liens.md) : aperçu d'un lien de groupe dans Discord et les messageries, balises écrites par le Worker.
- [demande-de-remboursement.md](architecture/demande-de-remboursement.md) : demande d'un créancier à un débiteur, règle de ce qui compte dans les soldes, montant demandé.
- [depense-a-completer.md](architecture/depense-a-completer.md) : saisie version 3, ce qui manque à une dépense, opérations en attente, hors des soldes.
- [detail.md](architecture/detail.md) : détail d'une opération, ligne « Ajoutée par » ou « Modifiée par », suppression.
- [emoji.md](architecture/emoji.md) : emoji des dépenses, suggestion d'emoji, emoji du groupe.
- [etiquettes.md](architecture/etiquettes.md) : types d'étiquette et étiquettes du groupe, étiquettes d'une dépense, type « Catégorie ».
- [filtres.md](architecture/filtres.md) : filtres de la liste et chiffre au-dessus d'elle.
- [groupe.md](architecture/groupe.md) : groupe et membres, création depuis l'app, édition, partage du lien.
- [historique.md](architecture/historique.md) : historique des modifications d'une opération, différence entre deux versions.
- [installation.md](architecture/installation.md) : installation sur téléphone, PWA, mise à jour de l'app, icônes.
- [mes-groupes.md](architecture/mes-groupes.md) : feuille « Mes groupes », ouverte du titre du bandeau.
- [notifications.md](architecture/notifications.md) : envoi par le serveur, abonnement et réception sur le téléphone.
- [photos.md](architecture/photos.md) : photos des membres.
- [relance-remboursements.md](architecture/relance-remboursements.md) : seuil de relance du groupe, passe quotidienne, avis de dette et rappel de la semaine.
- [saisie.md](architecture/saisie.md) : écran de saisie d'une dépense ou d'un revenu en deux étapes, modèle du formulaire.
- [soldes.md](architecture/soldes.md) : routes des soldes, « C'est payé », remboursement libre.
- [statistiques.md](architecture/statistiques.md) : onglet Stats.
- [ticket.md](architecture/ticket.md) : dépense avec ticket, lecture des captures d'une commande Deliveroo ou Uber Eats.
