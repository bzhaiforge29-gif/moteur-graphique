# Moteur graphique

[![CI](https://github.com/bzhaiforge29-gif/moteur-graphique/actions/workflows/ci.yml/badge.svg)](https://github.com/bzhaiforge29-gif/moteur-graphique/actions/workflows/ci.yml)
[![Pages](https://github.com/bzhaiforge29-gif/moteur-graphique/actions/workflows/pages.yml/badge.svg)](https://bzhaiforge29-gif.github.io/moteur-graphique/)

Moteur génératif WebGL2 : champ de gradient animé et bruit fBm, palette multi-arrêts, dithering ordonné de Bayer, bloom, grain et déformation du domaine. La v2 ajoute le zoom, la rotation, la symétrie, un mode ASCII en glyphes, l'export vidéo WebM, le partage par URL et les presets personnalisés ; la v2.0.1 ajoute l'arrêt de la rotation, le flou du rendu et accélère le mode ASCII. HTML + modules ES, zéro dépendance, zéro build.

**Démo en ligne :** https://bzhaiforge29-gif.github.io/moteur-graphique/

![Moteur graphique — rendu et panneau de contrôle](docs/screenshot.png)

## Nouveautés v2.0.1

- **Stop rotation** (`stopRotation`, interrupteur) : fige la rotation automatique du champ (`0,6 · dt · speed` rad/s). La phase est tenue par le moteur et reprend exactement où elle s'était arrêtée au dégel, sans saut.
- **Flou du rendu** (`blurEnabled`, `blurAmount`, `blurOpacity`) : interrupteur « Flou », **désactivé par défaut**, plus deux curseurs « Intensité du flou » (portée 26 px CSS en mode `dither`, 6 prises par côté pour un pas sous-pixel ; rayon 10 px CSS en mode `ascii`) et « Transparence du flou » (mélange `mix(net, flou, blurOpacity)`, 0 = image nette). En mode `dither`, la passe finale écrit dans une cible nette, un flou gaussien séparable RGB la copie, puis la composition pose le flou par-dessus le canvas ; en mode `ascii`, le même flou est appliqué à l'overlay 2D (`ctx.filter`). Sans `blurEnabled`, aucune passe n'est exécutée et aucune cible n'est allouée : le chemin reste celui de la v2.0.0.
- **Mode ASCII optimisé** : temps de tracé CPU par frame 309 → 29 ms (×10,6), boucle 3,05 → 11,3 i/s et 319 → 88 ms par frame sur la grille de 288 × 90 cellules (25 920 cellules), mesuré sous Chrome headless + SwiftShader en 1440 × 900 ; sortie identique à l'octet près. Détail dans la section [Mode ASCII](#mode-ascii).

## Nouveautés v2

- **Zoom** (`zoom`, 0,5 – 6) : grossit le motif avant la déformation et le bruit.
- **Rotation** (`rotation`, 0 – 360°) : oriente les bandes du gradient système.
- **Symétrie** (`symmetry`) : `aucune`, `miroir H` (gauche↔droite), `miroir V` (haut↔bas) ou `quatre` ; les coordonnées sont repliées avant le champ, donc le motif se referme sur l'axe.
- **Mode ASCII** (`renderMode`, `asciiSize`) : le rendu devient une grille de caractères monospace colorés par la palette, de 6 à 24 px par cellule.
- **Export WebM** (bouton « Enregistrer » ou touche `V`) : capture la scène en vidéo, 30 i/s, VP9 puis VP8 en repli, fichier `moteur-graphique-<horodatage>.webm`. En mode ASCII, le fond et la grille de glyphes sont composés dans la vidéo.
- **Partage par URL** (bouton « Copier le lien ») : l'état complet des 17 réglages est encodé dans le fragment `#p=…` (base64url de JSON). Le fragment est réécrit à chaque changement de réglage et reste prioritaire sur `localStorage` à l'ouverture.
- **Presets personnalisés** : enregistrer les réglages courants sous un nom (1 à 40 caractères, 20 presets maximum, groupe « Mes presets »), les supprimer, les exporter en JSON et les réimporter.

## Paramètres

Les 17 paramètres sont normalisés par `clampParams` (`src/params.js`) : toute valeur absente, non numérique ou hors bornes est ramenée dans la plage ou remplacée par le défaut ; un select texte hors options (ex. `symmetry`, `renderMode`) retombe sur son défaut, et un interrupteur n'accepte qu'un booléen strict.

| Paramètre | Rôle | Plage | Défaut |
|---|---|---|---|
| `palette` | Couleurs de la rampe (2 à 6 arrêts `#rrggbb`, interpolation linéaire en sRGB) | 2 à 6 couleurs | `#0b0f1a` `#1f3b6b` `#e08b4a` `#f7f1d8` |
| `speed` | Vitesse d'accumulation du temps scène (`T += dt · speed`), indépendante du framerate | 0 – 4 (pas 0,01) | `1.00` |
| `noiseScale` | Échelle spatiale du fBm (fréquence du bruit) | 0,5 – 12 (pas 0,1) | `3.0` |
| `bloomIntensity` | Poids du halo flouté ajouté à `t` avant la palette | 0 – 2 (pas 0,01) | `0.60` |
| `bayerSize` | Taille de la matrice de Bayer (`2`, `4`, `8`, `16`) | 2 – 16 (4 valeurs) | `8` |
| `ditherAmount` | Amplitude du seuil de Bayer sur l'index de palette (0 = postérisation franche, 1 = trame pleine) | 0 – 1 (pas 0,01) | `0.70` |
| `grainIntensity` | Amplitude du grain, 24 Hz, pondéré par la luminance (plancher 0,35) | 0 – 1 (pas 0,01) | `0.25` |
| `gradientDistortion` | Amplitude de la déformation du domaine par fBm (`p' = p + gd · 0,6 · (fbm − ½)`) | 0 – 2 (pas 0,01) | `0.50` |
| `zoom` | Zoom du motif (`p /= zoom`, zoom > 1 grossit ; appliqué avant déformation, gradient et fBm) | 0,5 – 6 (pas 0,05) | `1.00` |
| `rotation` | Offset d'angle du gradient système en degrés (converti en radians pour `uRotation` ; n'agit que sur les bandes, pas sur le fBm) | 0 – 360 (pas 1°) | `17` |
| `stopRotation` | Fige la rotation automatique du champ (`rotationPhaseStep`, 0,6 rad/s de temps scène) ; la phase reprend sans saut au dégel | interrupteur | désactivé |
| `symmetry` | Repliement des coordonnées avant le champ : `aucune`, `miroir H` (gauche↔droite, repli sur x), `miroir V` (haut↔bas, repli sur y), `quatre` (les deux) | 4 valeurs | `aucune` |
| `renderMode` | Mode d'affichage : `dither` (v1, passe finale WebGL) ou `ascii` (grille de glyphes sur un overlay 2D) | 2 valeurs | `dither` |
| `asciiSize` | Taille d'une cellule de caractère en px CSS (mode `ascii` uniquement ; curseur désactivé en mode `dither`) | 6 – 24 (pas 1 px) | `10` |
| `blurEnabled` | Active le flou du rendu (passe ⑨–⑩ en `dither`, `ctx.filter` sur l'overlay en `ascii`) ; sans lui, aucune passe ni cible supplémentaire | interrupteur | désactivé |
| `blurAmount` | Intensité du flou : portée du gaussien (0 = pas de flou ; curseur désactivé si `blurEnabled` est faux) | 0 – 1 (pas 0,01) | `0.50` |
| `blurOpacity` | Transparence du flou : poids du flou recomposé par-dessus l'image nette (`mix(net, flou, blurOpacity)`, 0 = net ; curseur désactivé si `blurEnabled` est faux) | 0 – 1 (pas 0,01) | `0.50` |

Les réglages sont soit enregistrés dans `localStorage` sous la clé `moteur-graphique:params:v1`, soit lus depuis le fragment d'URL `#p=…` d'un lien partagé, qui prime.

## Mode ASCII

En `renderMode: "ascii"`, le rendu devient une grille de caractères monospace tirée de la rampe ` .:-=+*#%@` (`src/ascii.js`) : une passe « cellule » lit `t` après bloom dans une petite cible `cols × rows` (un texel par cellule), puis chaque glyphe est tracé sur un overlay canvas 2D opaque au-dessus du canvas WebGL, coloré par `mapPalette(t, palette)` sur le fond `palette[0]`. La grille est déduite de la taille CSS du canvas, de `asciiSize` et du DPR (l'avance est mesurée par `measureText`, plafond 60 000 cellules), le jitter Bayer de cellule est piloté par `ditherAmount` et `bayerSize`, et la cadence de l'overlay est adaptative (50–500 ms). L'export PNG et l'export WebM en mode ASCII composent le fond et l'overlay. Avec `blurEnabled`, l'overlay net est copié hors écran, flouté par `ctx.filter = blur(…)` (rayon `blurAmount × 10 px CSS × DPR`) puis redessiné par-dessus avec `globalAlpha = blurOpacity`. En mode `dither`, l'overlay est masqué et le rendu reste strictement celui de la v1.

Optimisation du mode ASCII (v2.0.1) : l'overlay étant opaque, la passe finale plein écran n'est pas exécutée en ASCII et scène + bloom + passe « cellule » ne tournent qu'à la cadence adaptative (un tick complet par intervalle, la boucle `requestAnimationFrame` ne fait que l'horloge entre deux ticks). La lecture de la cible « cellule » passe par un PBO asynchrone et une barrière GPU (`fenceSync` / `clientWaitSync` en scrutation, WebGL2 interdisant les attentes bloquantes) : le thread CPU n'attend jamais le GPU, une barrière non signalée sert de contre-pression (un seul tick en vol), et les changements de mode, de réglage, de grille ou l'export PNG passent par une lecture synchrone immédiate. Le tracé regroupe les cellules par (glyphe, octet `t`) — un `fillStyle` par seau, un `fillText` par cellule — avec une table de 256 couleurs par palette, une table de seuils de Bayer précalculée par grille et des tampons réutilisés : aucun `mapPalette`, aucun formatage de chaîne et aucune allocation par frame. Le résultat visible est identique à l'octet près (mêmes glyphes, mêmes couleurs).

Mesures (Chrome headless + SwiftShader, 1440 × 900, mode `ascii`, `asciiSize` 10, grille 288 × 90 = 25 920 cellules, avant/après dans les mêmes conditions) :

| Indicateur | Avant | Après | Gain |
|---|---|---|---|
| Tracé CPU par frame | 309 ms | 29 ms | ×10,6 |
| Boucle `requestAnimationFrame` | 3,05 i/s (319 ms/frame) | 11,3 i/s (88 ms/frame) | ×3,7 |
| Part 2D + JS d'un tick forcé | 79,5 ms | 44,1 ms | ×1,8 |
| Tick forcé complet | 310 ms | 238 ms | ×1,3 |

Le tick forcé reste borné par la rasterisation logicielle de la scène et du bloom (~200 ms en SwiftShader), inchangée à dessein puisque l'image doit rester identique ; sur GPU matériel, scène et bloom pèsent quelques millisecondes et la cadence pleine (13–20 i/s selon la grille) est atteinte sans jamais bloquer la boucle. Les empreintes SHA-256 des captures `dither`, `ascii` et `ascii` flouté sont identiques avant et après.


## Presets

Le sélecteur « Preset » applique d'un coup les 17 paramètres. Toute retouche manuelle remet le sélecteur sur « Personnalisé ».
`renderMode` / `asciiSize` : `ascii` / `8` pour Terminal 1-bit (vitrine ASCII), `dither` / `10` pour les quatre autres. Les quatre réglages v2.0.1 sont aux valeurs par défaut dans les cinq presets : `stopRotation` faux, `blurEnabled` faux, `blurAmount` 0,5, `blurOpacity` 0,5.

| Preset | Palette | `speed` | `noiseScale` | `bloomIntensity` | `bayerSize` | `ditherAmount` | `grainIntensity` | `gradientDistortion` | `zoom` | `rotation` | `symmetry` |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Terminal 1-bit | `#060a06` `#57ff8a` | 0,8 | 5,0 | 0,9 | 4 | 1,0 | 0,3 | 0,4 | 1,2 | 0 | `aucune` |
| Braise | `#14060a` `#7a1f0a` `#ff7a1a` `#ffe6a0` | 1,2 | 2,5 | 0,8 | 8 | 0,75 | 0,35 | 1,1 | 1,15 | 30 | `aucune` |
| Nuit froide | `#05070f` `#12203f` `#2f5d8a` `#7fb2c9` `#dfeef2` | 0,6 | 6,0 | 0,5 | 16 | 0,65 | 0,2 | 0,8 | 1,3 | 100 | `miroir H` |
| Papier | `#3a3428` `#b8a98a` `#f2ead8` | 0,5 | 1,8 | 0,15 | 8 | 0,9 | 0,45 | 0,2 | 1 | 17 | `quatre` |
| Aurore | `#0b0620` `#2a1a5e` `#7b2b6b` `#e0525e` `#ffb86b` `#f4f4c0` | 1,0 | 3,2 | 0,7 | 8 | 0,8 | 0,22 | 1,4 | 0,9 | 200 | `miroir V` |

### Presets personnalisés

En dessous du sélecteur, un champ « Nom du preset », le bouton « Enregistrer le preset… » (ou la touche `Entrée` dans le champ) et les boutons « Supprimer le preset », « Exporter JSON », « Importer JSON ». Les presets enregistrés apparaissent dans un groupe « Mes presets » du sélecteur.

- Stockage : `localStorage`, clé `moteur-graphique:presets:v2`.
- Limites : nom de 1 à 40 caractères après normalisation des espaces, 20 presets maximum, réenregistrer sous le même nom met le preset à jour.
- Import : accepte un tableau de presets ou un objet `{ "version": 2, "presets": [...] }` ; chaque entrée est revalidée par `clampParams`, les entrées invalides sont ignorées et comptées dans le message de statut.
- Export : `moteur-graphique-presets-AAAAMMJJ-HHmmss.json`.

## Interface

Panneau latéral masquable (drawer en bas sous 720 px), construit depuis `PARAM_SCHEMA`.

- **Contrôles** : sélecteur de preset (intégrés + « Mes presets »), palette éditable (2 à 6 couleurs : color input, code hexadécimal, ajout/retrait), 11 curseurs avec valeur affichée, 3 selects (taille de Bayer, symétrie, mode de rendu), 2 interrupteurs (« Stop rotation », « Flou ») ; « Taille ASCII » est désactivé en mode `dither`, et « Intensité du flou » / « Transparence du flou » sont désactivés (grisés) tant que « Flou » est éteint, leurs valeurs restant dans les paramètres.
- **Boutons** : Pause/Lecture, Aléatoire (palette à clarté croissante + paramètres dans des plages lisibles), Réinitialiser (`DEFAULT_PARAMS`), Exporter PNG (scène seule, sans l'interface, lu dans le framebuffer puis encodé en PNG), Enregistrer / Arrêter la vidéo WebM, Copier le lien, Masquer/Afficher le panneau.
- **Ligne de statut** : enregistrement vidéo, copie du lien (repli sur « le lien est dans la barre d'adresse » si le presse-papiers est refusé) et opérations sur les presets personnalisés.
- **Nom d'export** : `moteur-graphique-AAAAMMJJ-HHmmss.png` pour l'image, `moteur-graphique-AAAAMMJJ-HHmmss.webm` pour la vidéo, `moteur-graphique-presets-AAAAMMJJ-HHmmss.json` pour les presets (horodatage local).

## Raccourcis clavier

| Touche | Action |
|---|---|
| `Espace` | Pause / Lecture |
| `R` | Paramètres aléatoires |
| `S` | Exporter PNG |
| `V` | Démarrer / arrêter l'enregistrement WebM |
| `H` | Masquer / Afficher le panneau |

Les raccourcis sont ignorés quand un champ de saisie, un select ou un bouton a le focus, et quand `Ctrl`, `Meta` ou `Alt` est enfoncé.

## Architecture technique

HTML + ES modules natifs, aucun bundler, aucune dépendance. Le rendu se fait en 7 passes WebGL2 sur des cibles hors écran, plus une 8e passe « cellule » en mode ASCII, plus deux passes optionnelles ⑨–⑩ pour le flou du rendu (`blurEnabled`).

| Passe | Cible | Rôle |
|---|---|---|
| ① scène | FBO pleine résolution (RGBA8) | gradient animé + fBm 5 octaves (échelle `noiseScale`), déformation du domaine par fBm 4 octaves (`gradientDistortion`) → `t ∈ [0,1]` en alpha, couleur de rampe en RGB |
| ② bright-pass | FBO ½ résolution | `max(t − 0,60, 0) · smoothstep(0,55, 0,65, t)` |
| ③–⑥ flou | FBO ½ résolution, ping-pong | gaussien séparable 9 prises (σ = 2,5), H puis V, 2 itérations |
| ⑦ finale | canvas (ou cible nette si `blurEnabled` en `dither`) | `t′ = t + bloomIntensity · bloom`, dithering de Bayer sur l'index (`bayerSize`, `ditherAmount`), palette, encodage gamma 2.2, grain (`grainIntensity`) |
| ⑧ cellule (ASCII) | FBO `cols × rows` | `t′ = t + bloomIntensity · bloom` au centre de chaque cellule ; lu par PBO asynchrone (chemin synchrone pour les ticks forcés) et tracé en glyphes sur l'overlay 2D ; pas de passe ⑦ dans ce mode |
| ⑨ flou du rendu (optionnel) | FBO pleine résolution, ping-pong | gaussien séparable RGB, `RENDER_BLUR_TAPS` = 6 prises par côté pour une portée de `blurAmount × 26 px CSS × DPR`, H puis V, 1 itération |
| ⑩ composition (optionnel) | canvas | `out = mix(net, flou, blurOpacity)` : le flou est posé par-dessus l'image nette |

Le temps scène est accumulé (`T += dt · speed`), donc le mouvement est indépendant du framerate. La rotation automatique du champ est une phase propre au moteur (`0,6 · dt · speed` rad/s, ajoutée à `rotationRadians(rotation)` pour `uRotation`) que `stopRotation` fige sans remise à zéro. Le `DPR` est plafonné à 2 et les cibles sont recréées à chaque changement de taille du canvas (`ResizeObserver` + `resize`) ; les cibles du flou ne sont créées qu'à la demande, quand `blurEnabled` est vrai.

Enregistrement vidéo (`src/recorder.js`) : `MediaRecorder` sur `canvas.captureStream(30)`, type MIME choisi par `isTypeSupported` (VP9 → VP8 → `video/webm` → défaut), tranches d'une seconde ; en mode ASCII un canvas composite 2D (fond `asciiBackground(palette)` + `drawImage(overlay)`) est pompé en `requestAnimationFrame` et fournit le flux vidéo, puis les pistes sont arrêtées et le composite libéré.

Partage (`src/share.js`) : `encodeState` produit `#p=` + base64url de `JSON.stringify(params)` (encodeur maison sur `TextEncoder`, sans `btoa`, identique en navigateur et sous Node) ; `decodeState` renvoie `null` si le préfixe manque, si le base64url est tronqué, si le JSON est invalide ou n'est pas un objet. `writeShareHash` met à jour le fragment par `history.replaceState` à chaque changement. L'état décodé repasse toujours par `clampParams`.

### Modules

```
index.html        canvas plein écran + overlay ASCII (#ascii-overlay) + conteneur du panneau
styles.css        thème sombre, drawer mobile sous 720 px, overlay ASCII au-dessus du canvas
src/params.js     PARAM_SCHEMA, BAYER_SIZES, SYMMETRY_OPTIONS, RENDER_MODES, DEFAULT_PARAMS, PRESETS, ROTATION_SPEED, rotationPhaseStep, clampParams, rotationRadians, symmetryIndex
src/bayer.js      makeBayerMatrix(size), bayerAt(matrix, size, x, y), ditherIndex(...)
src/palette.js    hexToRgb, rgbToHex, mapPalette(t, palette)
src/ascii.js      ASCII_RAMP, asciiGlyph/asciiGlyphIndex/asciiGlyphIndexByte, asciiGrid, asciiColorCss/asciiColorTable, asciiCellKey, asciiThresholdTable, asciiBackground, asciiFrameInterval
src/shaders.js    vertex shader plein écran + 7 shaders de passe (scène, bright, flou de bloom, finale, cellule ASCII, flou du rendu, composition net/flou) et constantes RENDER_BLUR_REACH/TAPS/ITERATIONS
src/engine.js     Engine(canvas, params, { overlay }) : WebGL2, cibles FBO, resize DPR ≤ 2, boucle rAF, phase de rotation, overlay ASCII (+ flou 2D), exportPNG()
src/recorder.js   MediaRecorder (captureStream 30 i/s), choix du type MIME, composite ASCII, nom de fichier WebM
src/share.js      encodeState/decodeState (#p= base64url), buildShareUrl, writeShareHash, copie presse-papiers et repli
src/user-presets.js  presets personnalisés sur storage injecté : list, get, save, remove, export, import
src/panel.js      panneau de contrôle : DOM, presets et presets personnalisés, interrupts et curseurs du flou, actions, enregistrement vidéo, raccourcis clavier
src/ui-model.js   libellés, ids, valeurs affichées, aléatoire, localStorage, noms de fichiers d'export
src/main.js       point d'entrée : état partagé par l'URL ou localStorage, puis instanciation du moteur et du panneau
tests/            node --test (params, Bayer, palette, ASCII, shaders, interface, share, user-presets, recorder)
docs/             capture, annonces v1/v2/v2.0.1
CHANGELOG.md      historique des versions
```

## Lancement en local

```bash
python3 -m http.server 8177
# puis ouvrir http://127.0.0.1:8177/
```

Les modules ES ne se chargent pas en `file://` : un serveur local est requis. Navigateur avec WebGL2 (Chrome, Firefox, Safari 15+). L'export WebM nécessite `MediaRecorder` et `canvas.captureStream` ; le bouton est désactivé et la touche `V` sans effet si le navigateur ne les fournit pas.

## Tests

```bash
node --test
```

102 tests, sans dépendance : normalisation des paramètres (17 clés, toggles booléens stricts, `rotationPhaseStep`), matrices et index de Bayer, palette, grille et glyphes ASCII (dont les tables précalculées couleur/seuils introduites en v2.0.1), câblage des shaders (uniformes, constantes de seuil et de flou, flou séparable + composition de la v2.0.1), contrat DOM de l'interface, encodage/décodage du partage par URL, presets personnalisés (stockage, import/export) et enregistrement WebM (choix du type MIME, composite ASCII, nom de fichier).

## Historique

Les versions sont détaillées dans [CHANGELOG.md](CHANGELOG.md) ; les annonces publiées sont dans `docs/`.

## Licence

MIT — voir [LICENSE](LICENSE).

## Crédits

Conception, code et captures : [bzhaiforge29-gif](https://github.com/bzhaiforge29-gif). Implémentation originale, sans dépendance ni asset externe : shaders GLSL écrits pour WebGL2, matrice de Bayer récursive `M_1 = [0]`, `M_2n = [4M_n, 4M_n+2 ; 4M_n+3, 4M_n+1]`, palette et dithering calculés dans `src/bayer.js` et `src/palette.js`.
