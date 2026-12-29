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

## Pipeline de rendu (WebGL2, multi-passes)

| Passe | Cible | Rôle |
|---|---|---|
| ① scène | FBO pleine résolution (RGBA8) | champ gradient animé + fBm (échelle `noiseScale`), déformation du domaine (`gradientDistortion`) → `t ∈ [0,1]` en alpha, couleur de rampe en RGB |
| ② bright-pass | FBO ½ résolution | `max(t − 0.60, 0) · smoothstep(0.55, 0.65, t)` |
| ③–⑥ flou | FBO ½ résolution, ping-pong | gaussien séparable 9 prises (σ = 2.5), H puis V, 2 itérations |
| ⑦ finale | canvas | `t′ = t + bloom × bloomIntensity`, dithering de Bayer sur l'index (`bayerSize`, `ditherAmount`), palette, grain (`grainIntensity`), encodage gamma |

Le temps scène est accumulé (`T += dt · speed`), donc le mouvement est indépendant du framerate.
`DPR` est plafonné à 2 ; les cibles sont recréées à chaque changement de taille du canvas.

## Structure

```
index.html        canvas plein écran + conteneur du panneau de contrôle
styles.css        thème sombre
src/params.js     PARAM_SCHEMA, BAYER_SIZES, DEFAULT_PARAMS, PRESETS, clampParams
src/bayer.js      makeBayerMatrix(size), bayerAt(matrix, size, x, y), ditherIndex(...)
src/palette.js    hexToRgb, rgbToHex, mapPalette(t, palette)
src/shaders.js    vertex shader plein écran + 4 shaders de passe (scène, bright, flou, finale)
src/engine.js     Engine(canvas, params) : WebGL2, cibles FBO, resize DPR ≤ 2, boucle rAF
src/main.js       point d'entrée
tests/            node --test (params, bayer, palette, câblage des shaders)
```

## Tests

```bash
node --test
```
