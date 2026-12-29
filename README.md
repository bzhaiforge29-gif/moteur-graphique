# Moteur graphique

Petit moteur génératif WebGL2 : champ de gradient animé + bruit fBm, palette multi-arrêts,
dithering ordonné de Bayer, bloom, grain et déformation du domaine.
HTML + modules ES, zéro dépendance, zéro build.

## Lancement

```bash
python3 -m http.server 8177
# puis ouvrir http://127.0.0.1:8177/
```

Les modules ES ne se chargent pas en `file://` : passer par un serveur local est requis.

## Paramètres

`palette`, `speed`, `noiseScale`, `bloomIntensity`, `bayerSize`, `ditherAmount`,
`grainIntensity`, `gradientDistortion` (voir `src/params.js` pour bornes, défauts et presets).

## Structure

```
index.html        canvas plein écran + conteneur du panneau de contrôle
styles.css        thème sombre
src/params.js     PARAM_SCHEMA, BAYER_SIZES, DEFAULT_PARAMS, PRESETS, clampParams
src/bayer.js      makeBayerMatrix(size), bayerAt(matrix, size, x, y)
src/palette.js    hexToRgb, rgbToHex, mapPalette(t, palette)
src/shaders.js    vertex shader plein écran + fragment shader de base
src/engine.js     Engine(canvas, params) : WebGL2, resize DPR ≤ 2, boucle rAF
src/main.js       point d'entrée
tests/            node --test
```

## Tests

```bash
node --test
```
