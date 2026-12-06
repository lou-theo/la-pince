# Import de ticket : dépense avec ticket

05/12/2026, demande du mainteneur : « importer un ticket/facture dans l'app et que ça préremplisse les différentes lignes en tant que "dépense à part" », « notamment pour le cas de factures deliveroo et uber eat ». Cadrée avec lui les 05 et 06/12 : d'abord un banc de lecture sur les captures de commandes du groupe, à sa demande (« fais d'abord les tests avec tesseract ou autres qui pourraient éventuellement changer la donne avant qu'on code, ensuite faisons les maquettes puis fais le code »), puis des maquettes, puis le plan, validé le 06/12 (« je valide »). Points dits par le mainteneur, sauf mention. Sort la lecture des tickets de « Plus tard » (`docs/cadrage/README.md`, Périmètre), et des pièces jointes les seules captures d'une commande. Mise en œuvre : étape 23 du plan.

Besoin sous la demande : quand le groupe commande sur Deliveroo ou Uber Eats, celui qui a payé partage la commande en captures d'écran, et saisir chaque plat en montant à part est long. Voulu : importer ces captures dans la saisie d'une dépense, qui pré-remplit les montants à part et les frais, retouchables à la main, « même si idéalement il faut qu'il y ait le moins de retouche possible » ; « distinguer pour chaque ligne un libellé clair, pas trop long et unique, un prix et une quantité » ; « réussir à distinguer des frais commun et préremplir automatiquement ».

Hors du périmètre : le PDF de facture (Uber Eats en donne un dans son app, Deliveroo aucun, constaté par le mainteneur le 05/12 ; à revoir quand un vrai PDF aura été vu) ; les autres plateformes ; la commande complétée par chacun de ses membres (« à termes mais c'est un autre chantier et pas spécifique à l'import par ticket, à traiter à part ») ; le retour à une répartition par parts après un import. Le calcul des parts ne change que par la remise et la part négative (points 13 et 14) : ce qui reste après les montants à part se répartit déjà entre les cochés.

## Ce que le banc a mesuré

Banc du 05/12 sur les captures réelles du groupe, gardées hors du repo : 23 captures, 20 commandes (14 Deliveroo, 6 Uber Eats), 18 avec des prix à l'écran ; chiffres non contre-vérifiés.

- **Captures** : captures d'app nettes ; une commande souvent coupée sur plusieurs captures qui se chevauchent ; Deliveroo écrit « 1 x Nom prix » puis des options sans prix, Uber Eats « 1 Nom prix » puis des options au prix déjà inclus dans celui du plat ; frais en bas (service, livraison, pourboire, « Offert ») ; « Payé avec bon » est un moyen de paiement, pas une remise.
- **Total à l'écran** : 7 commandes sur 20 seulement (35 %) en montrent un ; avec une lecture tolérante des prix, 6 retombent au centime et la septième est signalée par l'écart ; les 13 autres sont invérifiables.
- **Moteur** : sur les 18 commandes à prix, l'OCR de macOS en lit 17 justes, Tesseract.js 15 ; ses deux erreurs sont deux commandes Uber Eats fausses de 20,00 €, un chiffre perdu ou doublé dans un prix, sans total pour le signaler. Une seconde lecture de la seule colonne des prix agrandie les répare, mais en casse ailleurs : la justesse se joue dans le lecteur, qui garde les deux lectures, plus que dans le choix du moteur. Le modèle français complet (6 Mo) n'apporte rien ; PaddleOCR n'a pas tourné ; aucun navigateur essayé n'a d'OCR natif (`TextDetector`).
- **Durée et poids** : Tesseract.js lit une capture en 0,3 à 0,5 s dans Safari (simulateur iOS, processeur du Mac) et en 0,7 à 2,6 s dans Chrome (émulateur Android à 4 cœurs) ; téléphone réel non mesuré. Il pèse 2,1 Mo compressés (moteur 1,4 Mo, français 0,7 Mo).

## Décisions

### Entrée et parcours

1. **Le type se choisit en premier, par le titre de l'étape 1** (« que la 1ere chose à choisir soit un "type" (voir le bon terme) : dépense, ticket de livraison. à termes il y aura d'autres choix : remboursement, revenu ») : le « + » ouvre l'étape 1 comme aujourd'hui ; son titre « Nouvelle dépense ▾ » se touche et ouvre une feuille des types : Dépense, Dépense avec ticket (sous-titre « Détails importés du ticket »), Remboursement et Revenu estompés « bientôt ». Contrainte : zéro geste de plus pour une dépense. Parcours : type, galerie, lecture sur l'étape 1, étape 1 pré-remplie à vérifier, répartition. Écartés : une feuille au « + » (« ça ajoute 1 clic de plus sur un choix qui est quasi toujours "dépense" »), des boutons à côté du « + » (« on ne peut pas se permettre 4 boutons plus tard »), des pastilles en haut de l'étape 1, un lien, des onglets, le partage depuis la galerie (« il faut que l'action commence de l'app »), les noms « Ticket de livraison », « Dépense détaillée » et « Import de commande ».

2. **Entrées de la première version** : des images seules, plusieurs captures d'une même commande lues ensemble « en dédupliquant correctement ». Une seconde entrée, la ligne des captures d'une dépense enregistrée, ajoute une capture après coup (point 20).

3. **Lecture dans le navigateur, sans IA** (proposé par l'assistant après le banc, « ok pour tes propositions ») : Tesseract.js servi par l'instance, sans CDN, ses fichiers téléchargés en arrière-plan après le premier chargement de l'app, sous réserve des budgets de poids des tests de bout en bout ; un téléphone hors ligne juste après l'installation a un message. Aucune capture ne quitte le téléphone pour être lue.

4. **Ticket, pas reçu** (choix de l'assistant) : le document de la commande s'appelle « ticket » dans les textes, « Reçu » désignant déjà dans l'app de l'argent reçu. Aucune étiquette d'origine sur les lignes importées : l'origine se lit dans la feuille d'un plat, « Lu sur la capture N », et dans la visionneuse.

5. **Ce qui est lu remplit l'étape 1 sans écraser** : le titre et le total lus ne remplissent que des champs vides ; la date de la commande (« il faudra lire la date aussi ») remplace la date du jour par défaut, sauf si la personne l'a déjà changée (règle de l'assistant). Sans total lu, le montant de l'étape 1, tapé et obligatoire, sert de total (« c5.3 qui demande le montant total n'a pas de sens car c'est déjà demandé en step 1 ») ; les lignes s'importent quand même et l'écran dit que la lecture n'a pas pu être contrôlée (choix de l'assistant : 65 % des commandes du banc n'ont pas de total à l'écran). Écarté : refuser l'import sans total.

6. **Pas de bascule « En montants / En parts » pendant un import** (« le switch montants vs part prend de la place alors que pas pertinent dans le cadre import facture, je pense mieux à supprimer »).

7. **Téléphones pas à jour ignorés** (« les apps pas à jour ne sont pas à prendre en compte, ça se maj tout de suite. pour moi ça n'est pas censé être un problème et si c'est le cas, il faudrait que les apps non à jour prévoient un écran pour indiquer que l'app doit se maj, chantier à part ») : aucune compatibilité avec un téléphone sur un code antérieur n'est à prévoir pour la remise ni pour les captures ; l'écran « mettez l'app à jour » est un autre chantier.

### Lecture d'une commande

8. **Un produit commandé N fois donne N lignes, au même libellé** (« si plusieurs fois le même produit on le fait apparaitre en plusieurs fois », « ne pas indiquer (1) ou (x) si plusieurs fois le même item ») : option comprise (« Burger maison (bacon) » deux fois) ; le libellé est unique seulement entre plats différents. Rien dans le modèle n'empêche deux montants à part de même libellé. Un montant à part n'a pas de quantité ; une commande garde ses 100 montants à part au plus.

9. **Options** (choix de l'assistant) : une option à 0,00 € ou incluse dans le prix d'un plat n'est pas une ligne ; elle peut entrer dans le libellé du plat.

10. **Doublons entre captures retirés par le lecteur** (« oui ok ») : une ligne de la capture suivante identique, même prix et même début de libellé, à une ligne du bas de la précédente est la même ; puis, si les lignes dépassent encore le total et que l'excédent vaut exactement le prix d'une ligne vue sur deux captures, cette ligne est retirée une fois ; sans total, la fusion seule.

11. **Prix mal lu corrigé par la seconde lecture** (reco de l'assistant, « ok reco ») : chaque capture est lue deux fois, page entière puis colonne des prix agrandie ; si une ligne a deux lectures différentes et que l'autre fait retomber pile sur le total, elle est retenue sans rien demander. Un écart non résolu garde son affichage dédié (« dans le cas où le total n'est pas cohérent il faut garder un affichage dédié »), sans désigner de ligne fautive ni marquer de « lecture incertaine », qui pouvait désigner une ligne juste et laisser la vraie erreur sans signe.

12. **Captures de deux commandes** (question du mainteneur : comment savoir à quelle commande appartient une capture de bas de facture ?) : une telle capture n'a souvent ni restaurant ni numéro de commande (vérifié sur les trois commandes à plusieurs captures du banc : seule une Uber Eats à en-tête fixe porte son numéro sur chaque capture). Deux commandes se reconnaissent à deux restaurants, deux numéros ou deux totaux lus ; un encadré nomme les deux commandes et demande de retirer les captures de trop par leur croix, sans rattacher les captures (« go reco ») ; la lecture reprend quand il reste une commande. Une capture où rien n'est reconnu se réduit à un message : elle n'est pas valide et n'a pas été gardée (« si on ne reconnaît rien, juste informer que pas valide et qu'on n'a pas gardé la capture par conséquent »).

### Remise et part négative

13. **Remise en montant à part, pour toute dépense** (« la saisie d'un montant à part doit aussi permettre de renseigner une promo (un montant négatif finalement), il faut adapter les libellés dans ce sens. ça n'est pas propre à l'import par facture ») : une remise est un montant à part qui réduit le total au lieu de s'y ajouter. Dans la feuille du montant à part, une bascule « À payer / Remise », sous le bouton « + Montant à part ou remise » ; une remise s'affiche sans signe moins, par sa couleur et le mot « Remise » (« pas besoin de mettre signe "-" quand c'est une remise, c'est induit ») ; une remise nouvelle part attribuée à tous les cochés (« par défaut remise c'est aussi tout le monde par défaut »). Une promo lue sur une commande devient une remise. Sa forme dans le contrat (montant négatif ou drapeau, version de saisie) est choisie au point 2 de l'étape 23 et consignée dans sa PR.

14. **Part négative autorisée** (« autoriser d'avoir une part négative, ça fait comme une participation finalement ? », puis « oui on autorise ») : une remise peut faire passer la part d'un membre sous zéro, la dépense lui devant alors la différence ; elle se voit dans « Part de chacun » dépliée. Le cœur arrondit aujourd’hui une part en tronquant vers zéro, ne garde que les parts positives et n’a pas de type signé pour une part : il passe à l'arrondi par le bas avec un reste ramené entre zéro et le dénominateur, ce qui ne change aucune part déjà stockée (la troncature et l'arrondi par le bas ne diffèrent que sur une part négative), à prouver par un test de non-régression sur le corpus. La règle du centime restant, que la décision [Saisie version 2](saisie-version-2.md) dit figée, se réécrit dans ce fichier avec ce changement. Testé au centime, propriétés comprises, avec la revue renforcée d'un calcul d'argent.

### Attribution et frais

15. **Les plats arrivent comme montants à part « à attribuer »** (« la plus souple et coller le mieux à ce qu'on a actuellement sans faire des choses très spécifiques ») : dans la répartition existante, celui qui importe attribue chaque plat avec la feuille « Montant à part » d'aujourd'hui, refermée après chaque plat. Écartés : une rangée de visages par plat avec un écran d'attribution propre à l'import ; une attribution par personne ; un parcours plat par plat avec « suivant » (« on verra plus tard si on ajoute cet usage mais je ne pense pas car la cible va rapidement être que chacun indique ce qu'il a pris »).

16. **Règles de la répartition d'un import** (« ça me semble bien ») : la feuille d'un plat ne propose que les membres cochés à l'étape 1 (« en aucun cas on propose tout le groupe dans l'écran répartition »), un plat pour un non-coché passant par un retour à l'étape 1. En tête de liste, « N plats à attribuer » en orange tant qu'il en reste, avec « Partager les N à M » (M : les cochés) quand une partie est déjà attribuée, sinon « Tout est attribué ». « Ajouter » est grisé tant qu'un plat n'a personne, reste touchable et affiche « À attribuer avant d'ajouter » sous chaque plat concerné, comme les autres erreurs de la saisie (proposé par l'assistant, « ok »). Un écart en plus avec le total bloque ; un écart en moins est permis et versé au reste. « Part de chacun » est une ligne repliée sous la liste, qui absorbe la ligne du reste et se déplie au toucher (« go v3 », reco de l'assistant écartée ; écartés aussi : un bloc sans champs, une ligne compacte toujours visible, les parts sous les avatars).

17. **Frais : des montants à part comme les autres** (« pour moi les frais doivent être des lignes de dépenses à part comme les autres pas un truc spécial ») : chaque frais lu (service, livraison, pourboire) devient un montant à part à son libellé, attribué d'avance à tous les cochés, jamais « à attribuer » ; le reste ne reçoit plus que l'écart en moins avec le total. Effet sur l'argent (déduit) : chaque frais se partage seul, d'où au plus un centime d'écart par membre avec un partage des frais réunis ; la somme des parts reste égale au total.

### Captures gardées

18. **Captures gardées dans La Pince** (« enregistrer les images dans la pince aussi pour permettre de les revisualiser, en les compressant/optimisant ») : réglage de l'assistant, JPEG de 720 px de large, qualité 60, réduit sur le téléphone après la lecture, qui se fait sur l'original (la version réduite changeait la lecture de 20 % des commandes du banc) ; mesuré sur les 23 captures : 101 Ko en moyenne, 125 Ko au plus, texte lisible à l'œil (non contre-vérifié). Stockage sur le modèle des photos des membres (décision [Photos des membres : stockage et contrat](photos-stockage.md)) : KV, clé par empreinte, captures rattachées à la version de la dépense, envoi hors ligne par la file.

19. **Seules les captures utiles sont gardées, jugées sur l'ensemble** (« la 3eme rend la 2nde inutile tout en apportant plus d'info. aucune raison de garder la 2eme ») : à l'enregistrement, pas à chaque ajout, une capture dont toutes les lignes lues (plats, frais, total) figurent sur les autres captures gardées n'est ni envoyée ni gardée ; de deux identiques, celle qui a le plus de lignes, à égalité la première. Une capture où rien n'a été lu n'est pas gardée (« pour le moment ne garder que les photos utiles, on verra plus tard si on change ça »).

20. **Capture ajoutée à une dépense enregistrée** (validé avec les maquettes) : elle est lue et fusionnée avec les lectures précédentes, le recouvrement retiré ; seuls les plats nouveaux arrivent « à attribuer », les plats attribués et les retouches restent ; le total est recontrôlé s'il apparaît.

21. **Instance sans KV, plafonds et quota** (reco de l'assistant, « ok reco » le 06/12) : la liaison KV est facultative (décision [Photos des membres : stockage et contrat](photos-stockage.md)) ; sans elle, l'import marche, la visionneuse sert pendant l'import sur les captures gardées en mémoire, et rien n'est gardé après l'ajout. Les captures gardées sont plafonnées à 720 px de large, hauteur libre, 400 Ko par capture et 10 par dépense, les plafonds des photos (256 px, 200 Ko) ne convenant pas. Quota gratuit de 1 000 écritures KV par jour, partagé avec les photos et les emoji du groupe, épuisé : la dépense s'enregistre sans ses captures, et l'app le dit. Écartés : l'import bloqué sans KV, fonction perdue pour un réglage d'hébergement ; les captures dans D1, base de 500 Mo copiée chaque nuit.

### Bandeau et visionneuse

22. **Bandeau des captures en haut de l'étape 1 et de toute répartition d'import** (« remonter la preview des screens, mettre tout en haut », « il faut plutôt cliquer sur les captures pour suivre le parcours ») : le même bandeau, sous le titre, porte l'état du total (contrôlé, il manque X, X de trop) au lieu d'encadrés ; le toucher ouvre la visionneuse. Écarté : un bouton « Comparer une ligne à sa capture ».

23. **Visionneuse : chaque capture et ce qui y a été lu** (« il faudrait pouvoir visualiser les screens et voir ce qui a été lu pour chaque photo ») : par capture, les lignes lues surlignées sur l'image et listées dessous, avec des couleurs séparées pour les plats, les frais, le total, les informations générales et ce qui était « Déjà lu » sur une autre capture ; image grande et liste allégée (« compresser en bas en retirant les infos superflues, probablement pas besoin de savoir quoi est attribué à qui ici »).

### Tests et données

24. **Aucune vraie capture dans le repo ni hors de la machine** (reco de l'assistant, « go reco ») : les maquettes redessinent les captures comme de vrais écrans, mise en page tirée des vraies, contenus inventés, sans logo ni marque ; les cas de test du lecteur sont inventés à la forme des vraies captures. Écartées : les vraies captures masquées, qui feraient sortir des données réelles de la machine.

## Question ouverte

Renvoyées à plus tard par le mainteneur : le retour à une répartition par parts après un import ; la vue des captures dans le détail de la dépense.

## Coût si faux

- Lecture sans IA trop fausse sur un vrai téléphone : le lecteur, en fonctions pures, garde son contrat si le moteur change ; un moteur plus lourd pèse sur le téléchargement.
- Commande sans total : une ligne mal lue passe sans alerte, la personne voit les prix et les retouche.
- Promo ou option mal classée : une retouche à la main, cas absent du banc.
- Frais partagés chacun seul : au plus un centime d'écart par membre, la somme des parts restant juste.
- Part négative : touche le calcul des parts de toute dépense à remise ; une erreur fausse des soldes, d'où les tests au centime et la revue renforcée.
- Captures gardées : stockage KV de l'offre gratuite ; une instance sans KV ou au quota épuisé garde l'import, sans les captures après l'ajout ; 10 captures de 400 Ko au plus par dépense.
