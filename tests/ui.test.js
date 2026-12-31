import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { BAYER_SIZES, DEFAULT_PARAMS, PARAM_SCHEMA, clampParams } from "../src/params.js";
import {
  PALETTE_ADD_COLOR,
  STORAGE_KEY,
  UI_LABELS,
  addPaletteColor,
  controlId,
  exportFilename,
  formatValue,
  hslToHex,
  loadStoredParams,
  randomParams,
  removePaletteColor,
  saveStoredParams,
  valueId,
} from "../src/ui-model.js";

const HEX_RE = /^#[0-9a-f]{6}$/;

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const panelSrc = readFileSync(new URL("../src/panel.js", import.meta.url), "utf8");
const engineSrc = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
const stylesSrc = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

// Générateur déterministe pour les tests de l'aléatoire.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
  };
}

test("UI_LABELS : libellés français exacts pour les 17 paramètres", () => {
  assert.deepEqual(UI_LABELS, {
    palette: "Couleurs de la palette",
    speed: "Vitesse du mouvement",
    noiseScale: "Échelle du bruit",
    bloomIntensity: "Intensité du bloom",
    bayerSize: "Taille de la matrice Bayer",
    ditherAmount: "Quantité de dithering",
    grainIntensity: "Intensité du grain",
    gradientDistortion: "Déformation des gradients",
    zoom: "Zoom",
    rotation: "Rotation",
    stopRotation: "Stop rotation",
    symmetry: "Symétrie",
    renderMode: "Mode de rendu",
    asciiSize: "Taille ASCII",
    blurEnabled: "Flou",
    blurAmount: "Intensité du flou",
    blurOpacity: "Transparence du flou",
  });
  assert.deepEqual(Object.keys(UI_LABELS).sort(), Object.keys(PARAM_SCHEMA).sort());
  for (const key of Object.keys(PARAM_SCHEMA)) {
    assert.ok(UI_LABELS[key].length > 0, key);
  }
  assert.deepEqual(
    Object.keys(UI_LABELS).slice(-9),
    [
      "zoom",
      "rotation",
      "stopRotation",
      "symmetry",
      "renderMode",
      "asciiSize",
      "blurEnabled",
      "blurAmount",
      "blurOpacity",
    ],
    "ordre du panneau",
  );
});

test("controlId et valueId : 17 ids de contrôle uniques, préfixés par le nom du paramètre", () => {
  const ids = Object.keys(PARAM_SCHEMA).map(controlId);
  assert.equal(new Set(ids).size, 17);
  assert.deepEqual(ids, [
    "param-palette",
    "param-speed",
    "param-noiseScale",
    "param-bloomIntensity",
    "param-bayerSize",
    "param-ditherAmount",
    "param-grainIntensity",
    "param-gradientDistortion",
    "param-zoom",
    "param-rotation",
    "param-stopRotation",
    "param-symmetry",
    "param-renderMode",
    "param-asciiSize",
    "param-blurEnabled",
    "param-blurAmount",
    "param-blurOpacity",
  ]);
  for (const key of Object.keys(PARAM_SCHEMA)) {
    assert.match(controlId(key), /^param-[a-zA-Z]+$/);
    assert.equal(valueId(key), `value-${key}`);
  }
});

test("formatValue : décimales alignées sur le pas du schéma", () => {
  assert.equal(formatValue("speed", 1), "1.00");
  assert.equal(formatValue("speed", 1.75), "1.75");
  assert.equal(formatValue("noiseScale", 3), "3.0");
  assert.equal(formatValue("noiseScale", 12), "12.0");
  assert.equal(formatValue("bloomIntensity", 0.6), "0.60");
  assert.equal(formatValue("ditherAmount", 0.7), "0.70");
  assert.equal(formatValue("grainIntensity", 0), "0.00");
  assert.equal(formatValue("gradientDistortion", 2), "2.00");
  assert.equal(formatValue("speed", NaN), "1.00");
  assert.equal(formatValue("bayerSize", 8), "8");
  // v2 : zoom (pas 0.05) demande 2 décimales, rotation (pas 1°) 0 décimale.
  assert.equal(formatValue("zoom", 1), "1.00");
  assert.equal(formatValue("zoom", 1.25), "1.25");
  assert.equal(formatValue("zoom", 6), "6.00");
  assert.equal(formatValue("zoom", NaN), "1.00");
  assert.equal(formatValue("rotation", 17), "17");
  assert.equal(formatValue("rotation", 360), "360");
  assert.equal(formatValue("rotation", NaN), "17");
  assert.equal(formatValue("symmetry", "miroir H"), "miroir H", "select texte rendu tel quel");
  // v2 : taille ASCII (pas 1 px) → entier sans décimale ; mode de rendu rendu tel quel.
  assert.equal(formatValue("asciiSize", 10), "10");
  assert.equal(formatValue("asciiSize", 6), "6");
  assert.equal(formatValue("asciiSize", 24), "24");
  assert.equal(formatValue("asciiSize", NaN), "10");
  assert.equal(formatValue("renderMode", "ascii"), "ascii");
  assert.equal(formatValue("renderMode", "dither"), "dither");
  // v2.0.1 : sliders du flou (pas 0.01) → 2 décimales ; toggles rendus tels quels.
  assert.equal(formatValue("blurAmount", 0.5), "0.50");
  assert.equal(formatValue("blurAmount", 0), "0.00");
  assert.equal(formatValue("blurAmount", 1), "1.00");
  assert.equal(formatValue("blurAmount", NaN), "0.50");
  assert.equal(formatValue("blurOpacity", 0.35), "0.35");
  assert.equal(formatValue("blurOpacity", NaN), "0.50");
  assert.equal(formatValue("blurEnabled", true), "true");
  assert.equal(formatValue("stopRotation", false), "false");
});

test("exportFilename : motif moteur-graphique-<horodatage>.png", () => {
  const fixed = new Date(2026, 11, 29, 3, 7, 5);
  assert.equal(exportFilename(fixed), "moteur-graphique-20261229-030705.png");
  assert.match(exportFilename(new Date()), /^moteur-graphique-\d{8}-\d{6}\.png$/);
  assert.match(exportFilename(new Date(2027, 0, 1, 0, 0, 0)), /^moteur-graphique-20270101-000000\.png$/);
});

test("localStorage : sauvegarde, relecture, valeurs invalides et absence de stockage", () => {
  const storage = fakeStorage();
  assert.deepEqual(loadStoredParams(storage), DEFAULT_PARAMS, "premier chargement → défauts");

  const custom = {
    palette: ["#010203", "#445566", "#aabbcc"],
    speed: 2.5,
    noiseScale: 8.4,
    bloomIntensity: 1.2,
    bayerSize: 16,
    ditherAmount: 0.35,
    grainIntensity: 0.9,
    gradientDistortion: 1.75,
    zoom: 2.35,
    rotation: 300,
    stopRotation: true,
    symmetry: "quatre",
    renderMode: "ascii",
    asciiSize: 14,
    blurEnabled: true,
    blurAmount: 0.8,
    blurOpacity: 0.35,
  };
  assert.equal(saveStoredParams(storage, custom), true);
  assert.equal(storage.getItem(STORAGE_KEY), JSON.stringify(clampParams(custom)));
  assert.deepEqual(loadStoredParams(storage), clampParams(custom));
  assert.equal(loadStoredParams(storage).symmetry, "quatre");
  assert.equal(loadStoredParams(storage).zoom, 2.35);
  assert.equal(loadStoredParams(storage).renderMode, "ascii", "mode d'affichage persisté");
  assert.equal(loadStoredParams(storage).asciiSize, 14, "taille ASCII persistée");
  assert.equal(loadStoredParams(storage).stopRotation, true, "Stop rotation persisté");
  assert.equal(loadStoredParams(storage).blurEnabled, true, "flou persisté");
  assert.equal(loadStoredParams(storage).blurAmount, 0.8);
  assert.equal(loadStoredParams(storage).blurOpacity, 0.35);

  // Réglages v1 enregistrés (8 clés, sans zoom/rotation/symmetry) : complétés par les défauts,
  // ce qui rend un état v2 valide sans perdre les réglages du visiteur.
  const v1Saved = fakeStorage({
    [STORAGE_KEY]: JSON.stringify({
      palette: ["#000000", "#ffffff"],
      speed: 3,
      noiseScale: 4,
      bloomIntensity: 0.4,
      bayerSize: 4,
      ditherAmount: 0.2,
      grainIntensity: 0.1,
      gradientDistortion: 1.2,
    }),
  });
  const fromV1 = loadStoredParams(v1Saved);
  assert.equal(fromV1.speed, 3);
  assert.equal(fromV1.zoom, DEFAULT_PARAMS.zoom);
  assert.equal(fromV1.rotation, DEFAULT_PARAMS.rotation);
  assert.equal(fromV1.symmetry, DEFAULT_PARAMS.symmetry);
  assert.equal(fromV1.renderMode, "dither", "état v1 → mode dither");
  assert.equal(fromV1.asciiSize, 10, "état v1 → taille ASCII par défaut");

  // Symétrie stockée corrompue → « aucune » (jamais de valeur hors options).
  const badSym = fakeStorage({ [STORAGE_KEY]: JSON.stringify({ symmetry: "diagonale", zoom: 99 }) });
  const fromBad = loadStoredParams(badSym);
  assert.equal(fromBad.symmetry, "aucune");
  assert.equal(fromBad.zoom, 6);

  // JSON cassé, valeur scalaire, hors bornes : jamais d'exception, retombe sur les défauts.
  for (const raw of ["{", "null", "42", '"texte"', "[]"]) {
    const broken = fakeStorage({ [STORAGE_KEY]: raw });
    assert.deepEqual(loadStoredParams(broken), DEFAULT_PARAMS, raw);
  }
  const partial = fakeStorage({ [STORAGE_KEY]: JSON.stringify({ speed: 3 }) });
  const merged = loadStoredParams(partial);
  assert.equal(merged.speed, 3);
  assert.deepEqual(merged.palette, DEFAULT_PARAMS.palette, "clé absente → défaut");
  assert.equal(merged.bayerSize, DEFAULT_PARAMS.bayerSize);

  const wild = fakeStorage({
    [STORAGE_KEY]: JSON.stringify({ speed: 99, bayerSize: 7, palette: ["rouge"], grainIntensity: -2 }),
  });
  const clamped = loadStoredParams(wild);
  assert.equal(clamped.speed, 4);
  assert.equal(clamped.bayerSize, 8);
  assert.equal(clamped.grainIntensity, 0);
  assert.deepEqual(clamped.palette, DEFAULT_PARAMS.palette, "palette invalide → défauts");

  const throwing = {
    getItem() {
      throw new Error("SecurityError");
    },
    setItem() {
      throw new Error("QuotaExceededError");
    },
  };
  assert.deepEqual(loadStoredParams(throwing), DEFAULT_PARAMS);
  assert.equal(saveStoredParams(throwing, custom), false);
  assert.deepEqual(loadStoredParams(null), DEFAULT_PARAMS);
  assert.deepEqual(loadStoredParams(undefined), DEFAULT_PARAMS);
  assert.equal(saveStoredParams(null, custom), false);
});

test("randomParams : cohérent, dans les bornes, idempotent sur clampParams", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const p = randomParams(mulberry32(seed));
    assert.deepEqual(clampParams(p), p, `seed ${seed} : déjà dans les bornes`);
    assert.deepEqual(Object.keys(p).sort(), Object.keys(PARAM_SCHEMA).sort());
    assert.ok(p.palette.length >= 3 && p.palette.length <= 5, `seed ${seed} : ${p.palette.length} arrêts`);
    for (const hex of p.palette) assert.match(hex, HEX_RE, `seed ${seed} : ${hex}`);
    assert.ok(BAYER_SIZES.includes(p.bayerSize), `seed ${seed} : bayerSize`);
    for (const key of ["speed", "noiseScale", "bloomIntensity", "ditherAmount", "grainIntensity", "gradientDistortion", "zoom", "rotation", "asciiSize", "blurAmount", "blurOpacity"]) {
      const { min, max } = PARAM_SCHEMA[key];
      assert.ok(p[key] >= min && p[key] <= max, `seed ${seed}.${key} = ${p[key]}`);
    }
    assert.ok(PARAM_SCHEMA.symmetry.options.includes(p.symmetry), `seed ${seed}.symmetry = ${p.symmetry}`);
    assert.equal(p.renderMode, "dither", `seed ${seed} : l'aléatoire ne change pas le mode d'affichage`);
    assert.equal(p.asciiSize, Math.trunc(p.asciiSize), `seed ${seed} : asciiSize entier (pas 1 px)`);
    assert.ok(p.asciiSize >= 8 && p.asciiSize <= 16, `seed ${seed} : asciiSize ${p.asciiSize} dans 8..16`);
    assert.equal(p.rotation, Math.trunc(p.rotation), `seed ${seed} : rotation entière (pas 1°)`);
    // v2.0.1 : les toggles ne sont jamais tirés (false) ; les sliders du flou le sont.
    assert.equal(p.stopRotation, false, `seed ${seed} : Stop rotation non tiré`);
    assert.equal(p.blurEnabled, false, `seed ${seed} : flou non tiré`);
    assert.ok(p.blurAmount >= 0.2 && p.blurAmount <= 0.9, `seed ${seed} : blurAmount ${p.blurAmount} dans 0.2..0.9`);
    assert.ok(p.blurOpacity >= 0.2 && p.blurOpacity <= 0.9, `seed ${seed} : blurOpacity ${p.blurOpacity} dans 0.2..0.9`);
    assert.ok(Math.abs(p.zoom / 0.05 - Math.round(p.zoom / 0.05)) < 1e-9, `seed ${seed} : zoom multiple de 0.05`);
    // v2 : noiseScale suit le zoom (fréquence effective = noiseScale / zoom bornée).
    assert.ok(p.noiseScale / p.zoom <= 7.001, `seed ${seed} : noiseScale/zoom ≤ 7`);
    assert.ok(p.noiseScale / p.zoom >= 1.499, `seed ${seed} : noiseScale/zoom ≥ 1.5`);
    // Cohérence de la palette : rampe de clarté HSL strictement croissante, du sombre au clair.
    const lightness = p.palette.map((hex) => {
      const n = Number.parseInt(hex.slice(1), 16);
      const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
      return (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
    });
    for (let i = 1; i < lightness.length; i++) {
      assert.ok(lightness[i] > lightness[i - 1], `seed ${seed} : clarté croissante (${lightness.join(", ")})`);
    }
    assert.ok(lightness[0] < 0.15 && lightness[lightness.length - 1] > 0.85, `seed ${seed} : sombre → clair`);
  }

  // Déterministe avec un générateur fixe, varié entre graines.
  assert.deepEqual(randomParams(mulberry32(42)), randomParams(mulberry32(42)));
  const render = (seed) => JSON.stringify(randomParams(mulberry32(seed)));
  const distinct = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(render));
  assert.equal(distinct.size, 10, "10 graines → 10 réglages distincts");
  assert.ok(randomParams().palette.length >= 3, "rng par défaut");
});

test("palette : ajout si < 6, retrait si > 2, entrées non mutées", () => {
  const two = ["#000000", "#ffffff"];
  assert.deepEqual(addPaletteColor(two), [...two, PALETTE_ADD_COLOR]);
  assert.deepEqual(two, ["#000000", "#ffffff"], "entrée non mutée");
  assert.deepEqual(addPaletteColor(two, "#ABCDEF"), ["#000000", "#ffffff", "#abcdef"], "minuscules");
  assert.deepEqual(addPaletteColor(two, "rouge"), two, "couleur invalide ignorée");

  const six = ["#000000", "#111111", "#222222", "#333333", "#444444", "#555555"];
  assert.deepEqual(addPaletteColor(six), six, "6 couleurs : ajout refusé");
  assert.equal(PARAM_SCHEMA.palette.max, 6);
  assert.equal(PARAM_SCHEMA.palette.min, 2);

  assert.deepEqual(removePaletteColor(two, 0), two, "2 couleurs : retrait refusé");
  assert.deepEqual(removePaletteColor(["#000000", "#ffffff", "#ff0000"], 1), ["#000000", "#ff0000"]);
  assert.deepEqual(removePaletteColor(six, 5), six.slice(0, 5));
  assert.deepEqual(removePaletteColor(six, 9), six, "index hors bornes ignoré");
  assert.deepEqual(removePaletteColor(six, 1.5), six, "index non entier ignoré");
  assert.deepEqual(removePaletteColor(null, 0), []);
});

test("hslToHex : teintes primaires, gris et normalisation", () => {
  assert.equal(hslToHex(0, 1, 0.5), "#ff0000");
  assert.equal(hslToHex(120, 1, 0.5), "#00ff00");
  assert.equal(hslToHex(240, 1, 0.5), "#0000ff");
  assert.equal(hslToHex(0, 0, 0), "#000000");
  assert.equal(hslToHex(0, 0, 1), "#ffffff");
  assert.equal(hslToHex(-60, 1, 0.5), "#ff00ff");
  assert.equal(hslToHex(420, 1, 0.5), "#ffff00");
  for (const h of [0, 37, 180, 359]) {
    for (const l of [0.1, 0.5, 0.9]) assert.match(hslToHex(h, 0.7, l), HEX_RE);
  }
});

test("panneau : contrat DOM (index.html + panel.js + styles.css)", () => {
  // Conteneur et bouton de bascule présents dans le document.
  assert.match(indexHtml, /<aside id="panel" aria-label="Contrôles"><\/aside>/);
  assert.match(indexHtml, /<button id="btn-panel"[^>]*aria-expanded="true"[^>]*aria-controls="panel"/);
  assert.match(indexHtml, /<p id="status" role="status" aria-live="polite"><\/p>/);

  // Les 4 boutons d'action et les ids de contrôle sont générés par panel.js.
  for (const id of ["btn-pause", "btn-random", "btn-reset", "btn-export", "preset-select", "palette-list", "palette-add"]) {
    assert.ok(panelSrc.includes(`id: "${id}"`), `panel.js : bouton #${id}`);
  }
  assert.ok(panelSrc.includes("Object.keys(PARAM_SCHEMA)"), "panel.js : champs construits depuis PARAM_SCHEMA");
  assert.ok(panelSrc.includes("controlId(key)"), "panel.js : id de champ via controlId");
  assert.ok(panelSrc.includes("UI_LABELS[key]"), "panel.js : libellé via UI_LABELS");
  assert.ok(panelSrc.includes('h("label", { for: id'), "panel.js : label relié par for/id");
  assert.ok(panelSrc.includes("onKeyDown"), "panel.js : raccourcis clavier");
  assert.ok(panelSrc.includes('toggleButton.addEventListener("click", togglePanel)'), "panel.js : bouton de bascule câblé");
  for (const key of ['lower === "r"', 'lower === "s"', 'lower === "h"', 'event.code === "Space"']) {
    assert.ok(panelSrc.includes(key), `panel.js : raccourci ${key}`);
  }
  assert.ok(panelSrc.includes("isTextEntry(event.target)"), "panel.js : saisie au clavier ignorée dans les champs");
  assert.ok(panelSrc.includes("engine.exportPNG()"), "panel.js : export via Engine.exportPNG");
  assert.ok(panelSrc.includes("exportFilename(new Date())"), "panel.js : nom de fichier horodaté");

  // v2 : les 5 nouveaux contrôles sont générés depuis PARAM_SCHEMA (range → slider,
  // select → options du schéma) et passent par le chemin générique onRangeInput/onSelectChange.
  for (const key of ["zoom", "rotation", "symmetry", "renderMode", "asciiSize"]) {
    assert.ok(PARAM_SCHEMA[key], `schéma ${key}`);
    assert.ok(panelSrc.includes("UI_LABELS[key]"), `panel.js : libellé ${key} via UI_LABELS`);
  }
  assert.ok(panelSrc.includes("schema.options"), "panel.js : options du select lues dans le schéma");
  assert.ok(panelSrc.includes("onSelectChange(key, event.target.value)"), "panel.js : select générique câblé");
  assert.ok(panelSrc.includes("function onSelectChange(key, raw)"), "panel.js : handler de select générique");
  assert.match(panelSrc, /typeof schema\.default === "number" \? Number\(raw\) : raw/, "bayerSize numérique, symmetry texte");
  assert.ok(!panelSrc.includes("BAYER_SIZES"), "panel.js : plus de liste Bayer codée en dur");
  assert.equal(PARAM_SCHEMA.symmetry.options.length, 4, "4 options de symétrie offertes par le select");
  assert.match(indexHtml, /<canvas id="scene"/, "index.html : canvas de scène présent");

  // Export : lecture directe du framebuffer (pas de toBlob sur le canvas WebGL).
  assert.ok(engineSrc.includes("async exportPNG()"), "engine.js : exportPNG");
  assert.ok(engineSrc.includes("gl.readPixels("), "engine.js : readPixels");
  assert.ok(engineSrc.includes('toBlob(resolve, "image/png")'), "engine.js : encodage PNG");

  // Accessibilité et responsive.
  assert.ok(stylesSrc.includes(":focus-visible"), "styles.css : focus visible");
  assert.ok(stylesSrc.includes("@media (max-width: 720px)"), "styles.css : adaptation mobile");
  assert.ok(stylesSrc.includes("#panel[hidden] { display: none; }"), "styles.css : panneau masquable");
  assert.ok(stylesSrc.includes("overflow-y: auto"), "styles.css : panneau défilant sans débordement");

  // v2 ASCII : « Taille ASCII » désactivé en mode dither, overlay 2D déclaré dans le document.
  assert.ok(panelSrc.includes("function syncRenderMode()"), "panel.js : synchronisation mode de rendu");
  assert.match(panelSrc, /entry\.input\.disabled = !ascii/, "panel.js : asciiSize désactivé hors mode ascii");
  assert.ok(panelSrc.includes("syncRenderMode()"), "panel.js : syncRenderMode appelé après changement");
  assert.match(indexHtml, /<canvas id="ascii-overlay"[^>]*hidden/, "index.html : overlay ASCII masqué au chargement");
  assert.ok(stylesSrc.includes("#ascii-overlay"), "styles.css : overlay positionné au-dessus du canvas");
  assert.ok(stylesSrc.includes("pointer-events: none"), "styles.css : overlay transparent aux clics");
  assert.ok(stylesSrc.includes("#ascii-overlay[hidden] { display: none; }"), "styles.css : overlay masquable");
  assert.ok(engineSrc.includes("options.overlay"), "engine.js : overlay transmis par main.js");
  assert.match(engineSrc, /p\.renderMode === "ascii"/, "engine.js : branche ASCII du rendu");
  assert.match(engineSrc, /this\.overlay\.hidden = true/, "engine.js : overlay masqué en mode dither");
  assert.ok(engineSrc.includes("drawImage(this.overlay"), "engine.js : export PNG ASCII = composite overlay");

  // v2.0.1 : les deux toggles (checkbox #param-<clé>, libellé cliquable) et les deux
  // sliders du flou, désactivés (et grisés) tant que blurEnabled est faux.
  for (const key of ["stopRotation", "blurEnabled"]) {
    assert.equal(PARAM_SCHEMA[key].type, "toggle", `schéma ${key}`);
  }
  assert.ok(panelSrc.includes('type: "checkbox"'), "panel.js : input checkbox pour les toggles");
  assert.ok(panelSrc.includes("function buildToggleField(key)"), "panel.js : constructeur de champ toggle");
  assert.ok(panelSrc.includes("function onToggleChange(key, checked)"), "panel.js : handler de toggle");
  assert.ok(panelSrc.includes('schema.type === "toggle"'), "panel.js : toggles ajoutés depuis PARAM_SCHEMA");
  assert.ok(panelSrc.includes("h(\"label\", { for: id, class: \"toggle-label\" }"), "panel.js : libellé cliquable des toggles");
  assert.ok(panelSrc.includes("function syncBlurControls()"), "panel.js : synchronisation des sliders du flou");
  assert.ok(panelSrc.includes("entry.input.disabled = !enabled"), "panel.js : sliders du flou désactivés si blurEnabled faux");
  assert.match(panelSrc, /for \(const key of \["blurAmount", "blurOpacity"\]\)/, "panel.js : blurAmount et blurOpacity suivent blurEnabled");
  assert.ok(panelSrc.includes("syncBlurControls();"), "panel.js : syncBlurControls appelé (init, toggle, applyParams)");
  assert.ok(stylesSrc.includes(".field-toggle"), "styles.css : style des toggles");
  assert.ok(stylesSrc.includes('.field.is-disabled input[type="range"]'), "styles.css : sliders désactivés grisés");
});
