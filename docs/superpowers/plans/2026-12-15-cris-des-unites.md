# Cris des unités — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** jouer un cri synthétisé (troupe ou général) chaque fois que le joueur valide un ordre, un cri par action.

**Architecture:** les cris sont des recettes SFX de plus (même banque pré-rendue que les autres sons) produites par un synthétiseur de voix à formants en chœur (`voice.js`). Un module pur (`orderCries.js`) traduit une action envoyée au serveur en nom de cri + unité ; `gameAudio.js` le branche sur `wsSend` (seul point de passage des ordres du joueur, modes classique et simultané) et joue le cri spatialisé.

**Tech Stack:** Web Audio API (OfflineAudioContext via `Bank`), ES modules navigateur, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-15-cris-des-unites-design.md`

## Global Constraints
- Aucun fichier audio : tout est synthétisé (`public/js/audio/`).
- Volume via le bus « Effets » existant (`audio.play`), aucune nouvelle option.
- Seulement les ordres du joueur local ; aucun cri pour les IA, les adversaires, la résolution du mode simultané.
- Pas de commit automatique (préférence de l'utilisateur) : attendre « commit ».

## Review Focus
- Ordres en rafale (pivots répétés, ordres simultanés retouchés) : pas de mitraillage — `minInterval` / `maxVoices` sur chaque cri.
- Annulation d'un ordre en simultané (`order: null`) : aucun cri.
- Ordre simultané renvoyé sans changement (même ordre) : aucun cri.
- Unité inconnue côté client (id absent de l'état) : cri de troupe neutre, pas d'erreur.
- Son pas encore déverrouillé / pré-rendu en cours : `audio.play` est déjà silencieux, aucune erreur.

---

### Task 1: Synthèse des cris + page d'écoute

**Files:**
- Create: `public/js/audio/voice.js`
- Modify: `public/js/audio/recipes.js` (ajout des cris dans `SFX`)

**Interfaces:**
- Produces: `CRIES` (objet de recettes au format `SFX`, clés ci-dessous), fusionné dans `SFX`, donc visible automatiquement dans `audio-demo.html` et jouable par `audio.play(name, { pan, distance, volume, rate })`.
- Noms : `cry_move`, `cry_attack`, `cry_stance`, `cry_turn`, `cry_motivate`, `cry_ability`, `cry_work`, `cry_army`, et pour le général seul `cry_move_gen`, `cry_attack_gen`, `cry_stance_gen`, `cry_turn_gen`, `cry_work_gen` (`cry_motivate` et `cry_ability` sont déjà des voix de général).

- [ ] **Step 1: `shout(k, t, o)` dans `voice.js`** — une voix : source en dents de scie (hauteur de cri masculin ~170–260 Hz, chute en fin de syllabe, gigue aléatoire), souffle aspiré, attaque consonantique (`h` : souffle filtré par les formants ; `sh` : bruit passe-bande 2,5–5 kHz), voyelle par 4 filtres passe-bande en parallèle (formants « a » ≈ 750/1200/2550/3500 Hz, « e » ≈ 500/1800/2500/3500), légère saturation. Options : `{ syl: 'ha'|'he'|'sha'|'hei'|'hm'|'wo', f0, dur, amp, dest }`.
- [ ] **Step 2: `troop(k, t, o)`** — 6 à 10 voix `shout` décalées de 0–70 ms, hauteurs ±8 %, panoramique réparti (recette rendue en stéréo si `Kit` le permet, sinon mono).
- [ ] **Step 3: recettes `CRIES`** selon la table du spec ; niveaux : `cry_turn` ≈ -26 dB (`minInterval` 0,25 s), autres -14 à -10 dB ; `cry_army` = 20+ voix, plus long ; `cry_motivate` = appel « wo » du général puis réponse « ha » de la troupe ; 3 variantes chacun, `maxVoices` 2.
- [ ] **Step 4: vérifier** — `npm test` passe ; ouvrir http://localhost:3000/audio-demo.html, chaque `cry_*` se joue sans erreur console ; « Lancer l'analyse » : pas d'écrêtage sur les cris.
- [ ] **Step 5: écoute par l'utilisateur** — l'utilisateur valide le rendu (sinon : retouche, ou repli sur des enregistrements libres de droits).

### Task 2: Choix du cri selon l'ordre

**Files:**
- Create: `public/js/audio/orderCries.js`
- Test: `tests/orderCries.test.js`

**Interfaces:**
- Produces: `cryFor(action, data, ctx) -> { name: string, unitId: string|null } | null` (ES module). `ctx = { unitById(id) -> unit|undefined, prevOrder(unitId) -> order|null }`. Le nom renvoyé tient déjà compte du général (`_gen`) ; `rateFor(unit) -> number` exporté aussi.

- [ ] **Step 1: tests** (`await import('../public/js/audio/orderCries.js')`) :
  - `move_unit {unitId}` → `cry_move` ; pour un général → `cry_move_gen`
  - `attack_unit` → `cry_attack` ; `change_stance` → `cry_stance` ; `rotate_facing` → `cry_turn`
  - `motivate_unit` → `cry_motivate` ; `use_ability` → `cry_ability`
  - `unit_build`, `unit_sabotage` → `cry_work` ; `unit_vanish` → `null`
  - `end_turn`, `commit_orders` → `{ name: 'cry_army', unitId: null }`
  - `set_orders {orders:{u1: null}}` → `null` ; ordre identique au précédent → `null`
  - `set_orders` type `attack` ou `charge` → `cry_attack` ; `motivate` → `cry_motivate` ; `ability` nouveau → `cry_ability` ; `path` changé → `cry_move` ; seulement `stance`/`stanceSteps` changés → `cry_stance` ; seulement `facing` changé → `cry_turn`
  - action inconnue (`ping`, `chat_message`, `tick`…) → `null` ; unité inconnue → nom de troupe, pas d'erreur
  - `rateFor` : phalange, cavalier_lourd, char → 0.88 ; pietaille, archer, archer_elite, espion → 1.06 ; autres → 1
- [ ] **Step 2:** `npm test` → échec (module absent).
- [ ] **Step 3:** implémenter `cryFor` et `rateFor` (comparaison des ordres simultanés par `JSON.stringify` des champs `type, path, targetId, stance, stanceSteps, facing, ability, unitAbility`).
- [ ] **Step 4:** `npm test` → tout passe.

### Task 3: Branchement en jeu

**Files:**
- Modify: `public/js/audio/gameAudio.js` (définit `window.kbOrderCry`)
- Modify: `public/js/game.js:4` (`wsSend` appelle `window.kbOrderCry?.(action, data)` avant l'envoi)

**Interfaces:**
- Consumes: `cryFor`, `rateFor` (Task 2) ; noms de cris (Task 1) ; `spatial(q, r)` et `unitById` déjà dans `gameAudio.js`.

- [ ] **Step 1:** `window.kbOrderCry(action, data)` : ne fait rien hors de la phase `battle` ; mémorise le dernier ordre simultané envoyé par unité (remis à zéro quand `data.turn` change) pour `prevOrder` ; joue `audio.play(name, { ...spatial(u.q, u.r), rate: rateFor(u) })` (sans spatialisation pour `cry_army`).
- [ ] **Step 2: vérifier** — `npm test` passe ; redémarrer le serveur ; partie solo contre l'IA en mode classique puis simultané : chaque action du tableau du spec crie, l'IA ne crie pas, disparaître ne crie pas.
- [ ] **Step 3:** mettre à jour `docs/audio.md` (liste des sons + branchement des cris) et `TODO.txt` (FAIT).
