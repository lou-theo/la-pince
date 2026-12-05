# Import Tricount

## Conversion

Repères : `convertTricount`.

Lit l'export d'un tricount (format de l'API de son app Android, champs utiles seulement, schéma zod) et rend le groupe, ses membres et ses opérations, sous les identifiants de Tricount (celui du groupe compris, jamais son jeton de lien) pour qu'un nouvel import écrase le même groupe.

Une dépense (`NORMAL`) ou un remboursement (`BALANCE`, du propriétaire vers le seul autre membre à qui le montant est alloué) devient une saisie en montants fixes égaux aux allocations de Tricount, le total saisi contrôlant leur somme ; la date garde le jour affiché par Tricount.

L'heure de saisie de l'opération dans Tricount (`created`, UTC à la microseconde) devient son heure d'enregistrement (`recordedAt`), coupée à la milliseconde comme celle d'un téléphone, JavaScript ne définissant la lecture que de trois chiffres ; l'heure de sa dernière modification (`updated`) n'est pas lue, et l'auteur reste vide, l'export ne disant ni qui a saisi ni qui a modifié. Une heure absente laisse l'opération sans heure (le corpus de démo ne la garde pas).

Refusés plutôt qu'approchés : revenu ou part positive, autre devise que l'euro, opération supprimée, membre inconnu du groupe ou en double, opération en double, membre alloué deux fois, allocations qui ne tombent pas juste, remboursement à plusieurs membres ou au payeur, jour inexistant, heure de saisie mal formée, titre ou nom vide, trop long ou mal formé (bornes du contrat de synchronisation), export qui annonce une autre page ; l'erreur donne le chemin de l'opération en cause.

Les dépenses importées de Tricount entrent en montants fixes égaux aux parts calculées par Tricount, dont la règle du centime restant diffère de la nôtre, une part nulle étant omise (le schéma refuse un montant fixe nul).

Tricount peut afficher 0,00 € là où La Pince montre ±0,01 €, conforme aux parts que Tricount enregistre (constaté sur le groupe de démo, PR #26) : La Pince n'affiche jamais 0,00 € sous un centime, qui masquerait un centime réellement dû, et recalculer les parts au prorata exact ne redonnerait pas Tricount (9 ou 10 membres sur 13 s'en écarteraient).

## Import

Chronologie d'un import (`tools/import-tricount`, lancé sur la machine du mainteneur) :

1. L'outil lit le fichier d'export et le convertit (`convertTricount`) ; l'identifiant du groupe est celui du tricount, jamais son jeton de lien, qui n'est pas lu.

2. Il crée ou met à jour le groupe par la route d'administration, l'import écrivant ensuite les opérations par l'API de synchronisation pour qu'il n'y ait qu'un chemin d'écriture ; son secret `ADMIN_TOKEN` donne la main sur tous les groupes de l'instance. Elle pose le titre, les membres, et jeton du lien de La Pince, redonné à chaque import pour garder le lien ; un nouveau jeton, qui remplace le lien sur-le-champ, n'est tiré que sur demande explicite, et s'affiche avant tout appel au serveur, pour ne pas se perdre si l'import s'arrête.

3. Il lit tous les changements du groupe depuis 0, puis n'envoie que ce qui diffère de l'export, des plus anciennes opérations aux plus récentes pour que `createdSeq` suive l'ordre de saisie : une opération nouvelle, modifiée ou supprimée puis remise reçoit une version, et une opération absente de l'export, créée dans La Pince comprise, est marquée supprimée.

   L'identifiant de version est le SHA-256 du groupe, du contenu envoyé (heure d'enregistrement comprise), du `seq` de la version remplacée et de l'identifiant de la version qui précède dans l'import (au départ, celle du dernier changement du groupe) : un import identique n'envoie rien, deux imports du même export lancés ensemble envoient les mêmes versions, comptées une fois, un retour à un état antérieur fait une nouvelle version au lieu d'être pris pour un renvoi, et après une restauration de la base, un import qui diffère quelque part donne d'autres identifiants à toutes les versions qui suivent, si bien qu'un curseur de téléphone ne nomme jamais une version d'un historique qu'il n'a pas lu.

   Chaque opération part avec l'emoji que donne son titre (`importedEmoji`) : 🤝 sur un remboursement, sinon le premier que suggèrent les mots maison et le catalogue de Unicode, le dernier mot comparé entier et sans l'historique du groupe, pour qu'un même export donne toujours le même emoji et qu'un ré-import identique n'écrive rien ; un titre qui ne donne rien part sans emoji. Avant les opérations, l'emoji du tricount devient l'icône d'un groupe qui n'en a pas (`PATCH /api/groups/:token`), jamais celle d'un groupe qui en a une ; les emoji du groupe ne sont jamais touchés.

   L'heure d'enregistrement reste hors de la comparaison : une opération importée sans heure n'est pas réécrite pour l'heure seule, ce qui ajouterait à son historique une version sans changement, et n'en reçoit une que si son contenu change. La relecture de l'étape 4 l'ignore de même. Une suppression écrite par l'import n'a ni auteur ni heure.

   Aucun garde-fou contre un export vide : un fichier valide sans opération marque supprimée chaque opération du groupe, ce que répare un import du bon export.

4. Il relit le groupe et s'arrête en erreur au moindre écart avec l'export, heure d'enregistrement exceptée : version refusée, opération en trop ou différente, solde d'un membre différent au centime du calcul fait par le cœur depuis l'export.

5. Il affiche les totaux. Le jeton du lien ne s'affiche que dans le terminal : qui l'a peut écrire dans le groupe.

## Tests

L'import tourne de bout en bout contre le Worker des tests du serveur (workerd et D1 locale, [synchronisation.md](synchronisation.md)) sur le corpus de démo : 10 226,89 € de dépenses et 1 131,19 € de remboursements relus, soldes égaux au centime, ré-import identique sans version, opération retirée de l'export marquée supprimée, opération modifiée en une version, heure de saisie posée sur chaque version d'un export qui la donne (heures fixées à la main, le corpus ne la gardant pas), aucune version écrite pour la seule heure sur un groupe importé sans elle, arrêt sur un serveur qui refuse, perd un centime ou acquitte sans écrire.
