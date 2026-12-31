# Historique des versions

Format inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.0.0/) ; versions selon [SemVer](https://semver.org/lang/fr/).

## 2.0.1 — 2026-12-31

### Ajouté

- **Stop rotation** — interrupteur `stopRotation` (« Stop rotation »), désactivé par défaut : fige la rotation automatique du champ (`0,6 · dt · speed` rad/s). La phase est tenue par le moteur (`Engine.rotationPhase`) et reprend exactement où elle s'était arrêtée au dégel, sans saut. `rotationPhaseStep(dtScene, stopRotation)` dans `src/params.js`.
- **Flou du rendu** — interrupteur `blurEnabled` (« Flou »), **désactivé par défaut**, plus deux curseurs : `blurAmount` (« Intensité du flou », 0 – 1, défaut 0,5, portée 26 px CSS en mode `dither`) et `blurOpacity` (« Transparence du flou », 0 – 1, défaut 0,5, mélange `mix(net, flou, blurOpacity)`). En mode `dither`, deux passes WebGL2 supplémentaires (⑨ flou gaussien séparable RGB, 6 prises par côté, 1 itération H puis V ; ⑩ composition sur le canvas) ; en mode `ascii`, l'overlay 2D est flouté par `ctx.filter` (rayon `blurAmount × 10 px CSS × DPR`) puis recomposé avec `globalAlpha`. Sans `blurEnabled`, aucune passe n'est exécutée et aucune cible n'est allouée : le rendu reste strictement celui de la 2.0.0.
- Le panneau expose 17 réglages : 2 interrupteurs de plus, curseurs du flou grisés tant que « Flou » est éteint ; les 5 presets intègrent les 4 nouveaux réglages à leurs valeurs par défaut ; le partage par URL encode les 17 réglages.

### Modifié

- **Mode ASCII optimisé** (`src/ascii.js`, `src/engine.js`) — mesuré sous Chrome headless + SwiftShader, 1440 × 900, `renderMode` `ascii`, `asciiSize` 10, grille 288 × 90 = 25 920 cellules :
  - temps de tracé CPU par frame : **309 → 29 ms (×10,6)** ;
  - boucle `requestAnimationFrame` : **3,05 → 11,3 i/s**, **319 → 88 ms par frame** ;
  - part 2D + JS d'un tick forcé : 79,5 → 44,1 ms (×1,8) ; tick forcé complet : 310 → 238 ms (×1,3, le reste étant la rasterisation logicielle de la scène et du bloom, inchangée).
  - Passe finale plein écran supprimée en mode ASCII (l'overlay opaque la masque) ; tick complet throttlé sur la cadence adaptative ; lecture de la cible « cellule » par PBO asynchrone + barrière GPU en scrutation (contre-pression à un tick en vol, chemin synchrone conservé pour mode, réglage, grille et export PNG) ; tracé groupé par (glyphe, octet `t`) avec table de 256 couleurs par palette et seuils de Bayer précalculés ; tampons réutilisés.
  - Sortie **identique à l'octet près** : empreintes SHA-256 des captures `dither`, `ascii` et `ascii` flouté inchangées avant/après.

### Vérifications

- `node --test` : 102 tests, 102 succès (98 avant).

## 2.0.0 — 2026-12-29

### Ajouté

- **Zoom** (`zoom`, 0,5 – 6) et **rotation** (`rotation`, 0 – 360°) du champ, appliqués avant déformation, gradient et fBm ; rotation automatique de la phase.
- **Symétrie** (`symmetry`) : `aucune`, `miroir H`, `miroir V`, `quatre` — coordonnées repliées avant le champ.
- **Mode ASCII** (`renderMode`, `asciiSize` 6 – 24 px) : grille de glyphes monospace colorés par la palette sur un overlay 2D, cadence adaptative.
- **Export WebM** (bouton « Enregistrer », touche `V`) : `MediaRecorder` sur `canvas.captureStream(30)`, VP9 puis VP8 en repli, composite fond + overlay en mode ASCII.
- **Partage par URL** : état complet encodé dans le fragment `#p=` (base64url de JSON), réécrit à chaque changement et prioritaire sur `localStorage`.
- **Presets personnalisés** : enregistrement nommé, suppression, export/import JSON (20 presets maximum), groupe « Mes presets ».
- 13 réglages au total, 5 raccourcis clavier, 95 tests.

### Modifié

- Panneau reconstruit depuis `PARAM_SCHEMA` (palette éditable, curseurs, selects), `localStorage` pour les presets.

## 1.0.0

- Rendu WebGL2 en 7 passes : scène (gradient animé + fBm + déformation), bright-pass, flou gaussien séparable ½ résolution (2 itérations), passe finale (dithering de Bayer, palette 2 à 6 arrêts, encodage gamma, grain 24 Hz).
- 8 paramètres, 5 presets intégrés, bouton Aléatoire, export PNG, raccourcis clavier, CI et GitHub Pages.
