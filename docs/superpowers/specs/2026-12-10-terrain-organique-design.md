# Terrain 3D organique — conception

## Intention
Le relief 3D suit aujourd'hui les bords des hexagones : les limites entre deux hauteurs forment des dents de scie, les
falaises sont des murs verticaux posés pile sur les bords des cases, les berges des fleuves sont hexagonales.
L'utilisateur veut un paysage crédible : limites de pentes et de falaises sur des tracés irréguliers, falaises
irrégulières et pas toutes verticales, pentes moins raides.

## Objectifs
- Plus de tracé hexagonal visible dans le relief : pentes, falaises et berges des fleuves suivent des lignes organiques.
- Falaises : pentes rocheuses très raides (≈ 70–80°), irrégulières (saillies, strates), plus des parois verticales.
- Hauteur visible d'un niveau de règle réduite : `HEX_HEIGHT_STEP` passe de 1,0 à 0,6.

## Non-objectifs
- Les règles (niveaux, falaises entre cases, déplacements, vue) ne changent pas.
- La vue 2D, l'éditeur de cartes et le format des cartes ne changent pas.
- La grille hexagonale dessinée au sol reste exacte (elle montre les règles).

## Anti-objectifs (échec même si ça « marche »)
- Une case qui paraît à cheval sur deux niveaux : l'écart entre tracé et bord d'hexagone reste léger (≤ ¼ de case,
  choix de l'utilisateur).
- Unités, bâtiments ou décors qui flottent ou s'enfoncent.
- Maisons, remparts, portes, escaliers, échelles, ponts déformés ou décollés du sol.
- Une falaise qui a l'air franchissable (elle doit rester une paroi de roche nettement raide).
- Une baisse de fluidité notable : le maillage du sol ne doit pas dépasser ≈ 1,5 fois sa taille actuelle.

## Contraintes (code existant)
- `world.js` construit le sol hexagone par hexagone (centre, anneau, coins, sommets dédoublés aux falaises), le
  subdivise deux fois puis l'adoucit (flou des hauteurs sur une grille, qui ne mélange pas plus d'1,5 niveau d'écart).
  Les falaises sont un maillage à part (`cliffMesh`, parois verticales bosselées).
- Soldats (`obstacles.js`), promeneur (`walker.js`), caméra (`cameraGuard.js`) et tracés lisent la hauteur du sol
  affiché (champ de hauteur rasterisé depuis le maillage) et repèrent les falaises par les écarts de hauteur : ils
  suivront le nouveau sol sans changement.
- Bâtiments, remparts, portes, escaliers (`fortifications.js`, `buildings.js`) se posent à `niveau × HEX_HEIGHT_STEP`
  et certains escaliers s'appuient contre une paroi verticale au bord de la case.
- Le shader du terrain met déjà de la roche sur les pentes raides ; l'aspect « paroi de falaise » (strates, fissures,
  mousse sur le rebord) est réservé au maillage des falaises (`cliffK`).

## Approches envisagées
- **A. Onduler les bords du maillage actuel** et incliner les parois séparées : plus petit changement, mais ondulation
  grossière (un segment par bord) et paroi « plaquée » sur le sol.
- **B. Sol continu à partir d'un champ de hauteur déformé** (retenue par l'utilisateur) : le maillage par hexagone ne
  sert plus qu'à fournir les hauteurs ; le sol affiché lit ces hauteurs à des positions légèrement déformées (bruit),
  les falaises deviennent des pentes raides du sol lui-même. Règle pentes, falaises et berges d'un coup ; plus gros
  chantier, rendu des falaises à régler à l'œil.
- **C. Déformation dans le shader seulement** : écartée, le relief resterait hexagonal.

## Conception retenue (B)
1. **Hauteur visible** : `HEX_HEIGHT_STEP = 0,6`. Tout ce qui l'utilise suit (bâtiments, remparts, unités). Les
   seuils de hauteur absolus du shader (prairie d'altitude, neige du décor lointain) et le niveau des fleuves sont
   revus à l'œil.
2. **Champ de base** : le maillage par hexagone actuel est rasterisé sur une grille fine (pas ≈ 1/16 de case), sans
   sommets dédoublés : une falaise y est un saut de hauteur d'une cellule à l'autre.
3. **Déformation** : chaque point du sol lit le champ de base en `p + d(p)`, où `d` est un bruit vectoriel doux
   (amplitude ≤ 0,22 case, longueur d'onde ≈ 1 à 1,5 case, deux octaves). La déformation s'annule près des zones
   rigides : maisons, remparts, portes, escaliers, échelles, ponts, cases à décor (tours, tentes…). Les cases d'eau
   ne sont plus rigides : leurs berges deviennent organiques ; les ponts le restent.
4. **Pentes** (écart d'un niveau) : adoucies comme aujourd'hui, flou qui ne mélange pas plus d'1,5 niveau.
5. **Falaises** (écart ≥ 2 niveaux) : un second flou étroit (≈ 0,1–0,15 case), appliqué seulement autour des sauts,
   donne une paroi raide mais pas verticale ; un bruit de relief (saillies, strates horizontales) et un rebord
   légèrement arrondi la rendent irrégulière. Les bords de falaise qui portent un escalier, une échelle ou un mur
   gardent une paroi verticale nette (zone rigide).
6. **Maillage affiché** : le maillage actuel subdivisé deux fois, avec une troisième subdivision seulement là où le
   sol n'est pas plat (sans fissure entre zones fines et grossières). Le bord du plateau reste identique, donc le
   raccord avec le paysage lointain aussi. Le maillage séparé des falaises disparaît, sauf pour les parois rigides.
7. **Textures** : couleurs et mélanges de terrain lus eux aussi à la position déformée, pour que les limites de
   texture suivent le relief. Le rendu « paroi de falaise » du shader (strates, fissures, mousse) s'applique aux
   pentes très raides du sol, et plus seulement au maillage des falaises.
8. **Éboulis, ruisseaux** : les éboulis se posent au pied réel des pentes rocheuses (là où la pente retombe) ; les
   ruisseaux se creusent comme aujourd'hui, après la déformation.

## Laissé au constructeur
- Valeurs exactes du bruit, des flous, du pas de grille et du seuil de troisième subdivision (réglées sur captures).
- Détails de raccord des zones rigides (largeur du fondu de la déformation).

## Vérification
- `npm test` vert.
- Captures avant/après (script Edge sans fenêtre) sur les 4 cartes : vue d'ensemble, colline de Kokuyou, falaises
  et ruisseau de la carte par défaut, fleuve et forteresse de Kankoku (murs, portes, escaliers), village.
- Contrôles : unités posées au sol près d'une falaise et sur une pente ; bâtiments et remparts ni flottants ni
  enterrés ; nombre de triangles du sol ≤ 1,5 × l'actuel.
