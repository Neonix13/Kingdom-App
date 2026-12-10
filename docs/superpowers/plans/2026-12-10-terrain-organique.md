# Terrain 3D organique — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sol 3D dont pentes, falaises et berges suivent des tracés organiques (≤ 0,22 case du bord d'hexagone), falaises raides non verticales, hauteur visible d'un niveau 0,6.

**Architecture:** Les fonctions pures (déformation, flou par niveaux, raffinement sans fissure) vont dans un nouveau module testable sous Node, `public/js/map3d/terrainField.js`. `world.js` garde le maillage par hexagone comme source de hauteurs, le rasterise finement, relit ce champ à des positions déformées, adoucit pentes et falaises, puis applique le résultat au maillage affiché raffiné.

**Tech Stack:** three.js 0.162 (navigateur), Node 22 `node:test` (détection ESM des `.js` sans `type`).

**Spec:** `docs/superpowers/specs/2026-12-10-terrain-organique-design.md`

## Global Constraints
- `HEX_HEIGHT_STEP = 0.6` (au lieu de 1.0).
- Déformation : amplitude ≤ 0.22 case, longueur d'onde ≈ 1 à 1,5 case, deux octaves ; nulle dans les zones rigides.
- Zones rigides : maisons, remparts, portes, escaliers, échelles, ponts, cases à décor (`decor.props`). Les cases d'eau ne sont plus rigides.
- Pentes : flou qui ne mélange pas plus de 1,5 niveau (`1.5 * HEX_HEIGHT_STEP`). Falaises (≥ 2 niveaux) : flou étroit ≈ 0,1–0,15 case + bruit de roche, paroi ≈ 70–80°.
- Bords de falaise portant escalier, échelle ou mur : paroi verticale conservée (maillage des falaises actuel).
- Triangles du sol ≤ 1,5 × l'actuel.
- `terrainField.js` n'importe rien d'autre que `./noise.js` (testable sous Node).
- Pas de commit sans accord de l'utilisateur (préférence du projet) : les étapes « Commit » deviennent « montrer le diff ».

## Review Focus
- Unités près d'une falaise : posées sur le sol, pas en l'air ni dans la roche (capture units-demo près d'une falaise).
- Escaliers et portes de Kankoku : marches toujours appuyées contre une paroi, sans trou (capture forteresse).
- Bord du plateau : raccord sans fente avec le paysage lointain (capture vue d'ensemble).
- Ponts sur les fleuves : culées toujours sur la berge après déformation des berges (capture pont carte par défaut).
- Une case sur une pente d'un niveau : son centre reste au niveau attendu à ±0,15 près (test `centerLevels`).

---

### Task 1: Module `terrainField.js` (fonctions pures + tests)

**Files:**
- Create: `public/js/map3d/terrainField.js`
- Test: `tests/terrainField.test.js`

**Interfaces:**
- Produces:
  - `makeWarp(seed: number, { amp = 0.22, wavelength = 1.25 } = {}) -> (x: number, z: number) => [dx, dz]`, `Math.hypot(dx, dz) <= amp`.
  - `blurLevels(src: Float32Array, wgt: Float32Array, GW: number, GH: number, R: number, sig: number, maxDiff: number) -> Float32Array` (flou séparable ; un échantillon dont l'écart à la cellule centrale dépasse `maxDiff` est ignoré).
  - `refineWhere(indices: number[], want: (a, b, c) => boolean, midpoint: (a, b) => number) -> number[]` : un triangle voulu est coupé en 4 ; ses voisins qui partagent une arête coupée sont coupés en 2 ou 3 (pas de sommet en T).

- [ ] **Step 1: Tests**

```js
test('makeWarp reste dans son amplitude', () => { const w = makeWarp(7, { amp: 0.22 }); for (let i = 0; i < 2000; i++) { const [dx, dz] = w(i * 0.37, i * 0.91); assert.ok(Math.hypot(dx, dz) <= 0.22 + 1e-9); } });
test('blurLevels garde une falaise et adoucit une marche', () => { /* grille 40×1 : 0 | 1.2 (falaise 2 niveaux à 0.6) ; 0 | 0.6 (marche) */ /* falaise : cellules 19 et 20 restent à 0 et 1.2 à 0.05 près ; marche : cellule 19 > 0.1 et cellule 20 < 0.5 */ });
test('refineWhere ne laisse aucune arête en T', () => { /* bande de 4 triangles, want vrai pour le 1er seulement : toute arête du résultat est partagée par ≤ 2 triangles et aucun sommet milieu ne se trouve sur l'arête d'un triangle qui ne l'utilise pas */ });
test('centerLevels : centre de case sur une pente', () => { /* rampe en escalier de 5 marches de 0.6, largeur de marche 16 cellules, blurLevels(R=10, sig=3.2, maxDiff=0.9) : la valeur au milieu de chaque marche intérieure reste à ±0.15 de sa hauteur */ });
```

- [ ] **Step 2: `node --test tests/terrainField.test.js`** → échec (module absent).
- [ ] **Step 3: Implémenter les trois fonctions.** `makeWarp` : somme de deux `makeNoise2D` (fréquences 1/wavelength et 2/wavelength, poids 0,7/0,3) par composante, puis bornée par `amp` (mise à l'échelle si la norme dépasse). `refineWhere` : marquer les arêtes des triangles voulus ; 3 arêtes marquées → 4 triangles, 2 → 3, 1 → 2, 0 → inchangé.
- [ ] **Step 4: `npm test`** → tout vert (189 + 4).
- [ ] **Step 5: Montrer le diff.**

### Task 2: Sol déformé dans `world.js`

**Files:**
- Modify: `public/js/map3d/world.js` (constantes l.23-27 ; bloc « Rounder relief » et rasterisation ; construction des faces de falaise)

**Interfaces:**
- Consumes: `makeWarp`, `blurLevels`, `refineWhere` (Task 1).
- Produces: `cliffFeet` remplacé par `rockFeet: [{ x, z, ox, oz, drop }]` (pied réel des pentes rocheuses, pour les éboulis, Task 3) ; `isRigidAt(x, z) -> number` (0 libre … 1 rigide, fondu sur 0,3 case).

- [ ] **Step 1: `HEX_HEIGHT_STEP = 0.6`** ; `STREAM_DEPTH = 0.22`.
- [ ] **Step 2: Champ de base fin** : rasteriser le maillage par hexagone (sommets de falaise dédoublés compris : le triangle le plus haut l'emporte) sur une grille de pas `HEX_SIZE / 16`, hauteur et attributs (couleur, poids de textures, identifiants au plus proche).
- [ ] **Step 3: Lecture déformée** : pour chaque cellule de la grille de travail, `p + warp(p) * (1 - isRigidAt(p))`, lecture bilinéaire des hauteurs (plus proche voisin pour les identifiants de texture).
- [ ] **Step 4: Pentes puis falaises** : `blurLevels(…, R=10, sig=3.2, maxDiff=1.5*HEX_HEIGHT_STEP)` sur la grille de pas `HEX_SIZE/4` ; puis, sur la grille fine, flou étroit sans limite (sig ≈ 0,12 case) seulement là où l'écart local dépasse `1.5*HEX_HEIGHT_STEP`, plus un bruit de roche (saillies ± 0,06, strates tous les ≈ 0,25 de hauteur) dans ces zones.
- [ ] **Step 5: Maillage affiché** : deux subdivisions comme aujourd'hui, puis `refineWhere` là où l'écart de hauteur d'un triangle dépasse 0,05 ; chaque sommet libre prend la hauteur du champ ; les sommets dédoublés d'une falaise non rigide prennent la même hauteur (la falaise devient pente) ; les parois de `cliffMesh` ne sont gardées que pour les bords rigides (escalier, échelle, mur, porte).
- [ ] **Step 6: Vérifier** : `npm test` vert ; captures (script Edge) des 4 cartes : vue d'ensemble, colline de Kokuyou, falaises de la carte par défaut, forteresse de Kankoku ; compter les triangles du sol (≤ 1,5 × l'actuel).
- [ ] **Step 7: Montrer le diff et les captures.**

### Task 3: Rendu des falaises, eau, éboulis, ruisseaux

**Files:**
- Modify: `public/js/map3d/world.js` (shader du terrain : branche `cliffK` et seuils de hauteur ; éboulis ; creusement des ruisseaux)

**Interfaces:**
- Consumes: `rockFeet` (Task 2).

- [ ] **Step 1: Shader** : l'aspect « paroi » (strates, fissures, mousse sur le rebord, pied humide) s'applique dès que la pente du sol dépasse ≈ 60° (en plus des parois rigides) ; seuils de hauteur absolus (prairie d'altitude, neige) multipliés par `HEX_HEIGHT_STEP`.
- [ ] **Step 2: Éboulis** posés le long de `rockFeet` ; ruisseaux creusés après la déformation (inchangé sinon).
- [ ] **Step 3: Eau** : vérifier `WATER_LEVEL`/`RIVERBED_HEIGHT` avec la nouvelle échelle (berges qui affleurent, ponts appuyés).
- [ ] **Step 4: Vérifier** : `npm test` ; captures falaises, ruisseau, fleuve et pont, units-demo près d'une falaise.
- [ ] **Step 5: Montrer le diff et les captures.**
