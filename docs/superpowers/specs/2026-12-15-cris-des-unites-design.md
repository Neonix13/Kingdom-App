# Cris des unités quand on donne un ordre — design (petit changement)

## Pourquoi
Quand le joueur valide une action, l'unité répond par un cri : on sent que l'ordre est pris, et la bataille gagne en ambiance. Aujourd'hui rien ne sonne au moment de l'ordre (seulement la marche et le combat ensuite).

## Ce qu'on fait
- Cris courts de soldats, couleur chinoise (« Hā ! », « Hē ! », « Shā ! » 杀…), pas de phrases.
- Un cri différent par action, joué au moment où le joueur valide (mode classique : à l'envoi de l'ordre ; mode simultané : quand l'ordre est posé, pas à la résolution).
- Seulement pour ses propres ordres (pas ceux des adversaires ni des IA).

| Action | Cri |
|---|---|
| Déplacement / marche | « Hā ! » court de la troupe |
| Attaque (y compris approche puis attaque) | « Shā ! » fort et agressif |
| Changement de posture | « Hē ! » bref, plus discret |
| Se tourner | grognement très court et doux (action fréquente : ne doit pas lasser) |
| Motiver (général) | le général lance un appel, la troupe répond « Hā ! » |
| Capacité de général | grand cri du général seul |
| Construire / saboter | « Hēi ! » d'effort |
| Disparaître (assassin) | aucun cri (discrétion) |
| Fin de manche / valider les ordres (simultané) | clameur de toute l'armée |

- Voix selon l'unité : troupe = plusieurs voix ensemble ; unités lourdes plus graves ; général = une seule voix, plus forte.
- Plusieurs variantes par cri (pas deux fois exactement le même), placé à gauche/droite et plus ou moins loin selon la position de l'unité à l'écran.
- Volume réglé par le curseur « Effets » existant.

## Comment (choix de Claude, validé par l'utilisateur : « fais au mieux »)
Approches envisagées :
1. **Cris fabriqués par le programme** comme tous les autres sons du jeu (plusieurs voix synthétiques ensemble) — **retenue** : aucun fichier, variantes faciles, cohérent avec le reste ; risque d'un rendu un peu artificiel, vérifié à l'écoute avant branchement.
2. Enregistrements libres de droits trouvés en ligne — solution de repli si l'écoute ne convainc pas (cris chinois rares, droits à vérifier).
3. Enregistrements par l'utilisateur — écartée par l'utilisateur.

## Étapes
1. Fabriquer les cris et les ajouter à la page d'écoute (audio-demo.html) ; l'utilisateur écoute et valide.
2. Les brancher sur les ordres en jeu (modes classique et simultané).

## Hors sujet
- Pas de cris des ennemis ni des IA, pas de voix pendant les combats (ils ont déjà leurs sons).
- Aucune règle ni statistique modifiée.
