# Moteur graphique

[![CI](https://github.com/bzhaiforge29-gif/moteur-graphique/actions/workflows/ci.yml/badge.svg)](https://github.com/bzhaiforge29-gif/moteur-graphique/actions/workflows/ci.yml)
[![Pages](https://github.com/bzhaiforge29-gif/moteur-graphique/actions/workflows/pages.yml/badge.svg)](https://bzhaiforge29-gif.github.io/moteur-graphique/)

Petit moteur génératif WebGL2 : champ de gradient animé et bruit fBm, palette multi-arrêts, dithering ordonné de Bayer, bloom, grain et déformation du domaine. HTML + modules ES, zéro dépendance, zéro build.

**Démo en ligne :** https://bzhaiforge29-gif.github.io/moteur-graphique/

![Moteur graphique — rendu et panneau de contrôle](docs/screenshot.png)

## Paramètres

Les 13 paramètres sont normalisés par `clampParams` (`src/params.js`) : toute valeur absente, non numérique ou hors bornes est ramenée dans la plage ou remplacée par le défaut ; un select texte hors options (ex. `symmetry`, `renderMode`) retombe sur son défaut.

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
| `symmetry` | Repliement des coordonnées avant le champ : `aucune`, `miroir H` (gauche↔droite, repli sur x), `miroir V` (haut↔bas, repli sur y), `quatre` (les deux) | 4 valeurs | `aucune` |
| `renderMode` | Mode d'affichage : `dither` (v1, passe finale WebGL) ou `ascii` (grille de glyphes sur un overlay 2D) | 2 valeurs | `dither` |
| `asciiSize` | Taille d'une cellule de caractère en px CSS (mode `ascii` uniquement ; curseur désactivé en mode `dither`) | 6 – 24 (pas 1 px) | `10` |

## Mode ASCII

En `renderMode: "ascii"`, le rendu devient une grille de caractères monospace tirée de la rampe ` .:-=+*#%@` (`src/ascii.js`) : une passe « cellule » lit `t` après bloom dans une petite cible `cols × rows` (un texel par cellule, `readPixels` de quelques dizaines de Ko), puis chaque glyphe est tracé sur un overlay canvas 2D au-dessus du canvas WebGL, coloré par `mapPalette(t, palette)` sur le fond `palette[0]`. La grille est déduite de la taille CSS du canvas, de `asciiSize` et du DPR (l'avance est mesurée par `measureText`, plafond 60 000 cellules), le jitter Bayer de cellule est piloté par `ditherAmount` et `bayerSize`, et la cadence de l'overlay est adaptative (50–500 ms). Le canvas WebGL continue de tourner : c'est lui qui fournit `t`. L'export PNG en mode ASCII compose le fond et l'overlay. En mode `dither`, l'overlay est masqué et le rendu reste strictement celui de la v1.

## Presets

Le sélecteur « Preset » applique d'un coup les 13 paramètres. Toute retouche manuelle remet le sélecteur sur « Personnalisé ».
`renderMode` / `asciiSize` : `ascii` / `8` pour Terminal 1-bit (vitrine ASCII), `dither` / `10` pour les quatre autres.

| Preset | Palette | `speed` | `noiseScale` | `bloomIntensity` | `bayerSize` | `ditherAmount` | `grainIntensity` | `gradientDistortion` | `zoom` | `rotation` | `symmetry` |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Terminal 1-bit | `#060a06` `#57ff8a` | 0,8 | 5,0 | 0,9 | 4 | 1,0 | 0,3 | 0,4 | 1,2 | 0 | `aucune` |
| Braise | `#14060a` `#7a1f0a` `#ff7a1a` `#ffe6a0` | 1,2 | 2,5 | 0,8 | 8 | 0,75 | 0,35 | 1,1 | 1,15 | 30 | `aucune` |
| Nuit froide | `#05070f` `#12203f` `#2f5d8a` `#7fb2c9` `#dfeef2` | 0,6 | 6,0 | 0,5 | 16 | 0,65 | 0,2 | 0,8 | 1,3 | 100 | `miroir H` |
| Papier | `#3a3428` `#b8a98a` `#f2ead8` | 0,5 | 1,8 | 0,15 | 8 | 0,9 | 0,45 | 0,2 | 1 | 17 | `quatre` |
| Aurore | `#0b0620` `#2a1a5e` `#7b2b6b` `#e0525e` `#ffb86b` `#f4f4c0` | 1,0 | 3,2 | 0,7 | 8 | 0,8 | 0,22 | 1,4 | 0,9 | 200 | `miroir V` |

## Interface

Panneau latéral masquable (drawer en bas sous 720 px), construit depuis `PARAM_SCHEMA`.

- **Contrôles** : sélecteur de preset, palette éditable (2 à 6 couleurs : color input, code hexadécimal, ajout/retrait), 9 curseurs avec valeur affichée, 3 selects (taille de Bayer, symétrie, mode de rendu) ; « Taille ASCII » est désactivé en mode `dither`.
- **Boutons** : Pause/Lecture, Aléatoire (palette à clarté croissante + paramètres dans des plages lisibles), Réinitialiser (`DEFAULT_PARAMS`), Exporter PNG (scène seule, sans l'interface, lu dans le framebuffer puis encodé en PNG), Masquer/Afficher le panneau.
- **Persistance** : les derniers réglages sont enregistrés en `localStorage` (clé `moteur-graphique:params:v1`) et relus au chargement ; une sauvegarde absente ou invalide retombe sur `DEFAULT_PARAMS`.
- **Nom d'export** : `moteur-graphique-AAAAMMJJ-HHmmss.png` (horodatage local).

## Raccourcis clavier

| Touche | Action |
|---|---|
| `Espace` | Pause / Lecture |
| `R` | Paramètres aléatoires |
| `S` | Exporter PNG |
| `H` | Masquer / Afficher le panneau |

Les raccourcis sont ignorés quand un champ de saisie, un select ou un bouton a le focus, et quand `Ctrl`, `Meta` ou `Alt` est enfoncé.

## Architecture technique

HTML + ES modules natifs, aucun bundler, aucune dépendance. Le rendu se fait en 7 passes WebGL2 sur des cibles hors écran, plus une 8e passe « cellule » en mode ASCII.

| Passe | Cible | Rôle |
|---|---|---|
| ① scène | FBO pleine résolution (RGBA8) | gradient animé + fBm 5 octaves (échelle `noiseScale`), déformation du domaine par fBm 4 octaves (`gradientDistortion`) → `t ∈ [0,1]` en alpha, couleur de rampe en RGB |
| ② bright-pass | FBO ½ résolution | `max(t − 0,60, 0) · smoothstep(0,55, 0,65, t)` |
| ③–⑥ flou | FBO ½ résolution, ping-pong | gaussien séparable 9 prises (σ = 2,5), H puis V, 2 itérations |
| ⑦ finale | canvas | `t′ = t + bloomIntensity · bloom`, dithering de Bayer sur l'index (`bayerSize`, `ditherAmount`), palette, encodage gamma 2.2, grain (`grainIntensity`) |
| ⑧ cellule (ASCII) | FBO `cols × rows` | `t′ = t + bloomIntensity · bloom` au centre de chaque cellule ; lu par `readPixels` et tracé en glyphes sur l'overlay 2D |

Le temps scène est accumulé (`T += dt · speed`), donc le mouvement est indépendant du framerate. Le `DPR` est plafonné à 2 et les cibles sont recréées à chaque changement de taille du canvas (`ResizeObserver` + `resize`).

### Modules

```
index.html        canvas plein écran + overlay ASCII (#ascii-overlay) + conteneur du panneau
styles.css        thème sombre, drawer mobile sous 720 px, overlay ASCII au-dessus du canvas
src/params.js     PARAM_SCHEMA, BAYER_SIZES, SYMMETRY_OPTIONS, RENDER_MODES, DEFAULT_PARAMS, PRESETS, clampParams
src/bayer.js      makeBayerMatrix(size), bayerAt(matrix, size, x, y), ditherIndex(...)
src/palette.js    hexToRgb, rgbToHex, mapPalette(t, palette)
src/ascii.js      ASCII_RAMP, asciiGlyph/asciiGlyphIndex, asciiGrid, asciiColorCss, asciiFrameInterval
src/shaders.js    vertex shader plein écran + 5 shaders de passe (scène, bright, flou, finale, cellule ASCII)
src/engine.js     Engine(canvas, params, { overlay }) : WebGL2, cibles FBO, resize DPR ≤ 2, boucle rAF, overlay ASCII, exportPNG()
src/panel.js      panneau de contrôle : DOM, presets, actions, raccourcis clavier
src/ui-model.js   libellés, ids, valeurs affichées, aléatoire, localStorage, nom d'export
src/main.js       point d'entrée
tests/            node --test (params, Bayer, palette, ASCII, câblage des shaders, interface)
docs/             capture et texte d'annonce
```

## Lancement en local

```bash
python3 -m http.server 8177
# puis ouvrir http://127.0.0.1:8177/
```

Les modules ES ne se chargent pas en `file://` : un serveur local est requis. Navigateur avec WebGL2 (Chrome, Firefox, Safari 15+).

## Tests

```bash
node --test
```

62 tests, sans dépendance : normalisation des paramètres, matrices et index de Bayer, palette, grille et glyphes ASCII, câblage des shaders (uniformes, constantes de seuil et de flou) et contrat DOM de l'interface.

## Licence

MIT — voir [LICENSE](LICENSE).

## Crédits

Conception, code et captures : [bzhaiforge29-gif](https://github.com/bzhaiforge29-gif). Implémentation originale, sans dépendance ni asset externe : shaders GLSL écrits pour WebGL2, matrice de Bayer récursive `M_1 = [0]`, `M_2n = [4M_n, 4M_n+2 ; 4M_n+3, 4M_n+1]`, palette et dithering calculés dans `src/bayer.js` et `src/palette.js`.
