# Saisie d'une dépense ou d'un revenu

Routes sous `/g/:token` : `/operations/:id/modifier`, `/nouvelle-depense` et `/nouveau-revenu`.

L'app écrit la version 1 tant qu'elle suffit, la version 2 sinon (co-payeur, montant à part ou part à virgule), et ouvre le formulaire sur toute saisie, remises comprises ; elle lit la version 2 partout (liste, détail avec ses montants à part et le montant de chaque payeur, soldes, filtres).

## Deux étapes

`OperationForm.tsx` montre l'étape de la dépense ou, sous `?etape=repartition` sur la même adresse, celle de la répartition (`SplitStep.tsx`), une entrée de l'historique que le retour du navigateur quitte, le formulaire restant monté (wouter ne lit que le chemin) ; une adresse ouverte sur cette étape (rechargement) retombe sur la première.

`directSplit` (`useSplitStep.ts`) donne l'adresse et l'état d'historique qui ouvrent un formulaire droit sur la répartition, rechargement compris : la flèche et l'enregistrement mènent alors au détail sans revenir d'une entrée, qui serait un autre écran, et le rappel de la dépense remplace l'entrée par celle de la première étape. « Compléter » s'en sert ([depense-a-completer.md](depense-a-completer.md), Écrans).

À l'ajout, la première étape finit toujours par les deux mêmes boutons (`StepActions.tsx`, décision [Saisie version 2](../decisions/saisie-version-2.md), Boutons de la première étape) : le vert ajoute à parts égales et dit la part de chacun (« Ajouter · 15,00 € chacun », « Ajouter · 3,33 ou 3,34 € » quand le centime restant les sépare, « Ajouter » seul pour une seule personne), « Modifier la répartition » ouvre la seconde étape.

Ce que le bouton vert enregistre vient de `addedEqually` (`incomeForm.ts`), passé à `useOperationForm` par `saves` : la saisie à parts égales entre les cochés, sans montants tapés, parts, montants à part ni remises. Le total est le montant tapé ; seule exception, un revenu dont une part négative de sa dépense a relevé le montant affiché (`raised`, `typedShares`) garde ce qui a été reçu tant qu'on ne retape pas le montant. L'état du formulaire, lui, ne change pas : la seconde étape retrouve ce qu'elle tenait, après un retour comme après un envoi refusé.

`addedEqually` laisse telle quelle une dépense à compléter, dont les réponses de chacun seraient perdues, et un revenu qui suit encore sa dépense, dont la répartition est celle de cette dépense.

Les erreurs montrées sont celles de la forme que la dernière tentative voulait enregistrer (`judged`) : renvoyé de la seconde étape à la première, on y lit les erreurs de la saisie entière, remises comprises, et non celles des parts égales ; dès qu'on y corrige quelque chose, ce sont celles des parts égales.

À la modification, « Enregistrer » garde la répartition enregistrée. Quand les montants tapés ne font plus le total (`splitGap`, `split.ts`), le bas de l'étape dit « Il reste 4,61 € à attribuer » ou « Dépasse le total de 15,39 € », « Modifier la répartition » passe en vert et « Remettre à parts égales » vient dessous.

Enregistrée depuis la seconde étape, la saisie revient d'une entrée avant que le détail remplace le formulaire, pour que le retour depuis le détail ne rouvre pas un formulaire vide ; une erreur montre l'étape de son champ avant d'y porter le focus.

Pendant l'enregistrement (`sending`), le formulaire d'une dépense comme d'un remboursement est inerte (`inert`) : la version est lue au toucher du bouton, une retouche faite ensuite manquerait à la dépense sans le dire. Si le téléphone ne peut pas garder la saisie, tout redevient modifiable, avec l'erreur.

Une question restée sans réponse (abandon de la saisie, retrait d'un ticket ou d'une capture) se cache pendant l'enregistrement : sa réponse ne changerait rien à ce qui est enregistré.

Les tests d'écran tournent sur l'emplacement mémoire de wouter, sans retour : `src/testing/render.tsx` lui en donne un.

## Participants probables

« Pour qui » de l'étape de la dépense, à l'ajout comme à la modification, coupe la grille en deux sections, « Participants probables » puis « Les autres », dans un groupe de plus de 10 membres (décision [Ordre des membres à la sélection](../decisions/ordre-des-membres.md)) ; plus petit, le groupe garde une seule grille, la section n'y apprenant rien. Rien n'y est coché d'office.

Chaque grille a un seul bouton (`GroupChoice`, `groupChoice` de `members.ts`), qui n'agit que sur ses membres : « Tous » les coche, moi compris ; dès qu'un autre que moi y est coché, « Effacer » les décoche sans toucher à ma case. Un membre décoché ainsi perd son montant, ses parts et sa place dans les montants à part, comme par son avatar. La feuille d'un montant à part a le même bouton.

`probableMembers` (`apps/app/src/model/members.ts`) donne moi, puis au plus 9 membres (`PROBABLE_MEMBERS`, deux rangées de cinq avatars sur un téléphone) classés par les dépenses partagées avec moi (payeur ou part) sur les 90 jours jusqu'au jour de la dépense, la dépense modifiée exclue de son propre historique : chacune compte 1, plus 4 si elle est du même jour, plus 2 si elle porte une des étiquettes que la saisie enregistrerait (`tags.saved`, présélections comprises) ; à égalité, et pour « Les autres », l'ordre de `selectionOrder`. Un membre qui n'a rien partagé avec moi n'entre pas dans la section.

Les sections se relisent à chaque changement du jour ou des étiquettes, jusqu'au premier toucher de « Pour qui » (avatar, « Tous », « Effacer ») : `OperationForm` garde alors les probables tels quels (`keptSections`), ou la grille unique d'un groupe qui passerait ensuite à 11 membres, retour de l'étape de la répartition compris, pour que rien ne bouge sous le doigt ; un membre ajouté depuis va dans « Les autres ».

Le choix du payeur, le revenu et le remboursement gardent la grille unique.

Tests : `members.test.ts` (fenêtre, poids, plafond, sections gardées), `OperationForm.test.tsx` (sections relues avec le jour, gardées après un toucher et au retour de la répartition, dépense modifiée exclue, grille unique d'un petit groupe).

## Type de la dépense

À l'ajout seulement, le bandeau d'une nouvelle dépense, d'un nouveau revenu et d'un nouveau remboursement porte, après la croix et à la place du titre, les onglets Dépense, Remboursement et Revenu (`TypeTabs.tsx`, passés à `FormBar` par `type`) ; « Modifier » garde son titre, sans onglets, et l'étape de la répartition garde sa flèche et « Répartition ».

Les onglets sont un `nav` nommé « Type », fait de boutons et non de liens (un passage peut demander d'abord et porte la saisie dans l'historique), l'onglet en cours marqué `aria-current="page"` ; le titre (« Nouvelle dépense », « Nouveau revenu », « Nouveau remboursement ») reste dans un `h1` caché pour les lecteurs d'écran.

L'onglet en cours ne fait rien quand on le touche : le second toucher d'un double appui retombe au même endroit du formulaire suivant, sur son onglet en cours. Les onglets sont désactivés pendant l'enregistrement, comme la croix.

Atteint par un onglet, le formulaire suivant met le focus sur son onglet en cours (`FROM_TAB`, écrit dans l'état de l'entrée de l'historique), au lieu de le laisser tomber sur la page ; une fois seulement, la marque retirée de l'état aussitôt, pour que le retour de l'étape de la répartition ne reprenne pas le focus.

Les onglets s'écrivent à 15 px, 14 px sous 380 px de large ; trop larges à côté de la croix, ils passent sur une ligne à eux sous elle, par le retour à la ligne du bandeau (`flex-wrap`), sans être tronqués ; à 320 px, cela dépend de la police du téléphone (`system-ui`) : sous la croix avec celle d'Apple, à côté avec une plus étroite, comme celle des machines Linux de la CI.

Le ticket n'est pas un type : il remplit une dépense depuis la carte « Remplir depuis un ticket », en tête de l'étape d'une nouvelle dépense ([ticket.md](ticket.md), App : lecture sur l'étape de la dépense).

Depuis une dépense, « Remboursement » reprend le montant tapé, s'il se lit et dépasse 0 (`typedTotal`), et rien d'autre : titre, date, emoji, étiquettes, payeurs, répartition et captures sont perdus.

Dès qu'autre chose que le montant a changé (captures choisies comprises), ou que le montant tapé est illisible ou à 0, une feuille demande « Passer en remboursement ? » avant de quitter le formulaire (`ChangeTypeSheet.tsx`, sur `ConfirmSheet.tsx`, [interface.md](interface.md)), et dit « Seul le montant sera gardé. » ou « Rien de cette dépense ne sera gardé. ».

D'une dépense à un revenu, ou l'inverse, le titre, le montant, le jour, les payeurs et les membres cochés passent à l'autre formulaire (`carriedFields`), par l'état de l'entrée de l'historique, qu'un rechargement garde, sauf à l'étape de la répartition ; une question n'est posée que si autre chose se perdrait (`losesByCarrying`) : emoji, étiquettes, captures, répartition précisée, dépense d'origine.

La feuille de la question ignore le second toucher d'un double appui sur un onglet, qui tombe sur son fond (`question` de `ConfirmSheet`), et met le focus sur son titre.

Depuis un nouveau remboursement, « Dépense » et « Revenu » ne reprennent que le montant, s'il se lit (`amountCarried`) : les autres champs sont ceux d'une dépense neuve de qui je suis.

Une question (« Passer en dépense ? », « Passer en revenu ? ») ne se pose que si qui donne, qui reçoit ou le jour ont changé depuis l'ouverture de la page, ou si le montant tapé est illisible : « Seul le montant sera gardé. » ou « Rien de ce remboursement ne sera gardé. », « Garder le remboursement » pour rester.

Le formulaire de l'autre type remplace le formulaire quitté dans l'historique : le retour du téléphone mène à l'écran d'avant, pas à un formulaire vidé.

La croix du formulaire atteint ramène à l'écran d'où le premier formulaire s'est ouvert : l'écran du menu d'où « + Ajouter » a été touché (liste, soldes, remboursements suggérés ou statistiques) pour une dépense, la fiche du membre ou les remboursements suggérés pour un remboursement ouvert de là. Ce retour passe par `?retour=` vers la page de remboursement et, vers une dépense ou un revenu, par `retour` dans l'état de l'entrée de l'historique, relu par `carriedBack` (`back.ts`) avec les mêmes écrans admis que `?retour=`.

Un revenu ouvert depuis la fiche d'une dépense se ferme vers cette fiche, mais un passage vers une dépense ou un remboursement ramène à la liste : la fiche d'une opération n'est pas un écran de départ admis par `?retour=`.

Rechargé sur l'étape de la répartition, le formulaire perd l'écran de départ comme il perd la saisie (`useSplitStep`) : sa croix mène alors à la liste.

Tests : `TypeTabs.test.tsx`, `OperationForm.test.tsx`, `IncomeForm.test.tsx` et `ReimbursementForm.test.tsx` (onglets à l'ajout et absents à la modification, passages, questions, focus, croix vers l'écran de départ), `back.test.ts` et `incomeForm.test.ts` (`carriedBack`, `amountCarried`) ; bout en bout dans `type-de-depense.spec.ts` (groupes `expense-type`, `expense-to-reimbursement`, `reimbursement-to-expense`) : passages hors ligne puis soldes au centime, double appui, retour du navigateur, et onglets entiers et touchables à 360 et 320 px.

## Montants à part et parts à virgule

`SplitStep.tsx`, `ItemSheet.tsx` et `operationForm.ts` écrivent la version 1 de la saisie tant qu'elle suffit (aucun montant à part, poids entiers), la version 2 sinon, avec le total toujours donné ; une dépense à parts entières reste lisible par un téléphone pas encore rouvert.

Un montant à part se saisit dans une feuille (`<dialog>` modal rendu par un portail dans `document.body`, hors du formulaire de la dépense) : React faisant remonter les événements d'un portail à ses ancêtres de composants, son envoi est arrêté (`stopPropagation`), sans quoi « OK » enregistrerait la dépense.

Sous « Quoi » et le montant, la feuille porte « Description (facultatif) », 200 caractères au plus (`MAX_ITEM_DESCRIPTION_LENGTH` du cœur).

La description s'écrit espaces de bord retirés et reste absente si elle est vide (`itemOf`) ; elle compte comme un changement (`hasChanged`), et la bascule « À payer / Remise », qui reconstruit le brouillon champ par champ, la garde.

Plus de 100 montants à part (`MAX_ENTRY_ITEMS` du cœur) sont refusés avant l'envoi : erreur `too_many_items` du formulaire, dite sur l'étape de la répartition avec le nombre à retirer.

Ce que la répartition laisse à personne ne bloque pas « Ajouter » : une feuille demande quoi en faire ([depense-a-completer.md](depense-a-completer.md), Question à l'enregistrement).

Les membres d'un montant à part se choisissent parmi les cochés ; décocher un membre le retire des montants à part, et cocher un membre ne l'ajoute à aucun, remises comprises.

La part grisée d'une ligne est toujours le centime enregistré : sans montant à part, le champ d'une ligne libre l'affiche en placeholder ; avec, sa part du reste tombe en fractions de centime et le champ reste vide, une colonne « total » donnant la part enregistrée de chacun et le bandeau le reste et un « chacun » arrondi, simple indice.

Les poids se tapent en décimales (centièmes, `weightHundredths`), les boutons − et + allant d'une part entière.

Une dépense s'ouvre sous la première forme candidate dont `previewEffect` redonne les mêmes parts au centime (parts égales, puis montants à part avec poids égaux, puis parts sans montant fixé), sinon en saisie de chaque part en montants fixés, les montants à part perdus : enregistrer sans rien changer redonne toujours les mêmes parts (propriété vérifiée par fast-check sur des versions 2 tirées au hasard, remises comprises).

« + Montant à part ou remise » ouvre la feuille d'un montant à part, dont la bascule « À payer / Remise » fait une remise ; pour un montant à part nouveau, tant qu'aucun membre n'y a été touché, une remise est pour tous les cochés, un montant à payer pour personne, et la bascule les change avec elle ; un montant à part rouvert garde ses membres, même aucun (`isNew`).

Une remise se saisit et se rouvre en montant à part marqué remise (`ItemDraft.discount`), son montant tapé sans signe, le signe posé à l'écriture (`itemOf`) ; sa feuille s'intitule « Remise » et rappelle que le reste se partage comme sans elle.

Le montant d'une remise s'affiche en couleur d'accent, dans sa feuille comme sur sa ligne, qui dit « 5,00 € de moins chacun », ou « 15,00 € de moins pour Isidore » (« pour moi ») quand elle n'a qu'un membre, rien quand chaque part s'arrondit à 0 (`eachText`), le mot « remise » étant réservé à un lecteur d'écran ; sa croix se lit « Retirer la remise … ».

La ligne d'un montant à part met son libellé, sur deux lignes au plus, entre les avatars de ses membres et son montant, et dessous son « chacun », ou le prénom de la seule personne qu'il concerne ; le bouton « + Montant à part ou remise » est sous les lignes des membres.

À la suite du libellé, ou de « Sans nom » quand il n'y en a pas, la ligne d'un montant à part met sa description, en petit et en gris, sur la même ligne si elle y tient, sinon dessous, sur deux lignes au plus avec « … ».

Avec une remise, le rappel en haut de la répartition dit ce qui a été payé (« 5,00 € payés »), sous le montant saisi ; ce rappel ne nomme pas les payeurs, et le toucher ramène à la dépense.

Ce que les payeurs ont payé compte aussi, sur une dépense, les remises sans membre (`paidDiscounts`), comme la dépense enregistrée à compléter le fera.

Quand les co-payeurs couvrent ce qui a été payé après les remises, la case « Payé par » le dit (« Les autres payeurs font les 5,00 € payés après remise »), une remise saisie à la répartition pouvant faire tomber le payé sous leurs montants ; des remises qui atteignent le montant ne s'y disent pas, l'étape de la répartition le disant.

Des remises qui atteignent le montant saisi ne laisseraient rien à payer, ce que le cœur refuse (`discounts_reach_total`) : l'app les arrête avant tout envoi (`reachedByDiscounts`, remises sans membre d'une dépense comprises), la feuille grisant « OK » et le disant sous le montant, l'étape de la répartition au-dessus des lignes quand le montant baisse après coup (erreur `discounts_reach_total` du formulaire, qui y ramène).

Le montant de l'étape 1 est le montant saisi, avant remise : les payeurs paient ce montant moins les remises (`payersTotal`), une remise ne compte pas dans ce que les montants à part prennent au total (`takenOf`), et « rien ne reste » se juge sur le montant moins les remises (`nothing_left`).

Un membre d'une remise n'a pas d'erreur « Part à 0 » ; une part en dessous de zéro s'affiche « −5,00 » à côté de sa ligne (`signedCentsText`), « on lui doit » (« on me doit » pour moi) sous son prénom, avec ce qu'il a payé en plus (`owedTo`, [detail.md](detail.md)).

Le repli en montants fixés garde les parts en dessous de zéro : chacune devient une remise de son seul membre, à son montant exact, et le montant saisi devient le montant payé plus ces remises.

## Plusieurs payeurs

`OperationForm.tsx` et `operationForm.ts` : « Plusieurs payeurs », sous la grille de la feuille « Payé par », la passe en sélection multiple, où chaque appui ajoute ou retire un payeur sans la fermer ; le premier payeur (`payer`) paie le reste du total, montré grisé et jamais tapé, les autres (`coPayers`) tapent leur montant. La feuille rouvre en mode multiple tant qu'il y a des co-payeurs, en mode simple sinon. Le premier retiré passe le reste au suivant, dont le montant tapé est effacé ; un seul payeur restant redonne la version 1, plus personne laisse « Choisir » en erreur.

Un co-payeur demande la version 2, même à parts égales (poids de 100). La case « Payé par » dit les payeurs, moi en dernier (« Joséphine et moi »), et porte leurs erreurs, dites après la première tentative d'enregistrement comme les autres : le montant d'un co-payeur vide, illisible ou à 0, dit aussi sur sa ligne ; des co-payeurs au total ou au-delà, refusés par le cœur (`copayers_reach_total`), dit aussi sur la ligne du premier payeur, qui passe à 0,00 en rouge dès la frappe.

Sans total tapé, le total des payeurs est la somme des montants une fois toutes les lignes et tous les montants à part lisibles, comme à l'enregistrement. Les parts affichées ne dépendent pas des payeurs (`previewShares`). Une dépense à co-payeurs s'ouvre avec ses payeurs tels quels : la propriété d'ouverture vérifie aussi les paiements. Un remboursement vers celui qui le donne ne s'ouvre pas dans le formulaire, où seul un autre bénéficiaire lèverait son erreur, et se supprime seulement.

## Revenu

Décision [Revenus](../decisions/revenus.md). `IncomeForm.tsx` reprend les champs et les deux étapes d'une dépense (`FormTop.tsx`, `PayerSheet.tsx`, `SplitField.tsx`, `SplitStep.tsx`, `useSplitStep.ts`), « Reçu par » à la place de « Payé par », sans emoji, étiquettes ni ticket ; le modèle est dans `src/model/incomeForm.ts`.

« Pour quelle dépense ? » (`RefundLink.tsx`), sous le titre, propose au plus deux dépenses dont le titre ressemble à celui du revenu (`refundSuggester`, dans core), jamais une dépense entièrement remboursée, et « Une autre », qui ouvre la feuille de toutes les dépenses avec une recherche par titre ; la section n'existe pas dans un groupe sans dépense.

Dans cette feuille, une dépense entièrement remboursée est grisée et le dit, mais se choisit encore : il peut revenir plus que son montant.

Choisir une dépense remplit ce que la personne n'a pas touché : le titre s'il est vide ou n'est que le début de celui de la dépense, casse et accents ignorés (« cha » devient « Chalet »), qui a reçu, et la répartition ; un champ touché garde sa valeur (`payerTouched`, `splitTouched`). Retirer la dépense d'un nouveau revenu vide ce qu'elle avait rempli ; d'un revenu enregistré, elle ne change aucun champ. Un début de titre complété revient dans les deux cas.

Sur un revenu déjà enregistré, choisir ou changer la dépense ne change jamais qui a reçu.

Le montant d'un revenu est le montant saisi, avant remise, comme celui d'une dépense. Quand une part négative tapée disparaît (« Répartir comme », « Remettre à parts égales », changement de type), il redevient ce qui a été reçu (`receivedAmount`).

Tant que la répartition n'est pas touchée, elle suit la dépense (`follows`) : `resolveIncome` recalcule les parts à chaque rendu depuis les opérations du groupe ([calcul.md](calcul.md), Argent rendu sur une dépense), et le bouton vert les enregistre, inégales comprises.

L'étape de la répartition montre ces parts comme des montants tapés (`splitStepState`) : l'ouvrir ne change rien, y changer un montant, ou toucher un avatar de « Pour qui », en fait la répartition de la personne (`incomeActions`). « Répartir comme « Chalet » » la fait suivre de nouveau.

Un revenu qui suit sa dépense s'enregistre en montants fixés, une part négative en remise de son seul membre (`incomeEntry`) : des parts égales recalculées sous l'identifiant du revenu ne donneraient pas le centime restant aux mêmes membres.

À la modification, un revenu suit encore sa dépense si ses parts sont celles de la règle, à un centime près par membre (`followsRefund`) ; tant que son montant ne change pas, ses parts enregistrées restent telles quelles, même si la dépense change sur un autre téléphone pendant que le formulaire est ouvert (`apart`, « Répartir comme » se proposant alors).

Une répartition tapée autrement que la règle ne l'écrit (montant à part, remise, nombres de parts inégaux) reste celle de la personne à la modification, même quand elle donne les mêmes parts : suivre la dépense l'effacerait.

Une dépense supprimée pendant que le formulaire est ouvert se dit « dépense supprimée », celle que le téléphone ne connaît pas « dépense introuvable » ; l'une et l'autre gardent le lien enregistré. Supprimée, le formulaire dit aussi « Ce revenu ne comptera pas tant qu'elle est supprimée. ».

« Modifier la dépense » dit, quand des revenus lui sont liés, « Les 40,00 € déjà rendus gardent leur répartition. » : la modifier ne réécrit aucun revenu.

Tests : `incomeForm.test.ts` (champs touchés, parts suivies, ouverture et enregistrement au centime), `IncomeForm.test.tsx` (avec et sans dépense, hors ligne, changement de type, modification) ; bout en bout (`revenu-saisie.spec.ts`, groupes `income-form` et `income-form-other`) : saisie hors ligne puis modification sur un second téléphone, soldes comparés au centime à ceux du cœur.

Captures : `nouveau-revenu`, `nouveau-revenu-depense`, `nouveau-revenu-recherche`, `revenu-modifier`, `depense-rendue-suppression`.

## Modèle

Formulaire d'une opération (`operationForm.ts` : réducteur, lecture en entrée par les schémas du cœur, parts provisoires de l'étape de la répartition et aperçu des parts par le même `computeEffect` que l'enregistrement, ouverture d'une opération sous la forme qui redonne ses parts au centime, changement depuis l'ouverture, version de modification et de suppression ; `split.ts` : ce que l'étape de la répartition et le bas de la première disent) et ordre des membres à choisir (`members.ts`, décision [Ordre des membres à la sélection](../decisions/ordre-des-membres.md)).
