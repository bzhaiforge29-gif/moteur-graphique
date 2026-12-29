import test from "node:test";
import assert from "node:assert/strict";

import { hexToRgb, rgbToHex, mapPalette } from "../src/palette.js";
import { DEFAULT_PARAMS, PRESETS } from "../src/params.js";

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test("hexToRgb : couleurs primaires et conversions 0..1", () => {
  assert.deepEqual(hexToRgb("#ff0000"), [1, 0, 0]);
  assert.deepEqual(hexToRgb("#00ff00"), [0, 1, 0]);
  assert.deepEqual(hexToRgb("#0000ff"), [0, 0, 1]);
  assert.deepEqual(hexToRgb("#000000"), [0, 0, 0]);
  assert.deepEqual(hexToRgb("#ffffff"), [1, 1, 1]);
  const [r, g, b] = hexToRgb("#0b0f1a");
  assert.ok(near(r, 11 / 255) && near(g, 15 / 255) && near(b, 26 / 255));
  assert.deepEqual(hexToRgb("#FF8000"), [1, 128 / 255, 0], "casse acceptée");
});

test("hexToRgb rejette les entrées invalides", () => {
  for (const bad of ["#fff", "ff0000", "#gggggg", "", null, 12, undefined, "#1234567"]) {
    assert.throws(() => hexToRgb(bad), TypeError, `hex ${bad}`);
  }
});

test("rgbToHex : écrêtage, arrondi et aller-retour sans perte", () => {
  assert.equal(rgbToHex([1, 0, 0]), "#ff0000");
  assert.equal(rgbToHex([0, 0, 0]), "#000000");
  assert.equal(rgbToHex([2, -1, 0.5]), "#ff0080", "écrêtage à [0,1]");
  assert.equal(rgbToHex([128 / 255, 255 / 255, 0]), "#80ff00");
  assert.equal(rgbToHex([128 / 255, 0, 0]), "#800000");

  const colors = ["#000000", "#ffffff", "#0b0f1a", "#1f3b6b", "#e08b4a", "#f7f1d8", "#57ff8a"];
  for (const hex of colors) {
    assert.equal(rgbToHex(hexToRgb(hex)), hex, `aller-retour ${hex}`);
  }
  for (const preset of Object.values(PRESETS)) {
    for (const hex of preset.palette) assert.equal(rgbToHex(hexToRgb(hex)), hex);
  }
  assert.throws(() => rgbToHex([1, 2]), TypeError);
});

test("mapPalette : extrémités et écrêtage hors bornes", () => {
  const pal = DEFAULT_PARAMS.palette; // 4 arrêts
  assert.deepEqual(mapPalette(0, pal), hexToRgb(pal[0]));
  assert.deepEqual(mapPalette(1, pal), hexToRgb(pal[pal.length - 1]));
  assert.deepEqual(mapPalette(-1, pal), hexToRgb(pal[0]), "t < 0 → premier arrêt");
  assert.deepEqual(mapPalette(2, pal), hexToRgb(pal[pal.length - 1]), "t > 1 → dernier arrêt");

  const two = ["#000000", "#ffffff"];
  assert.deepEqual(mapPalette(0, two), [0, 0, 0]);
  assert.deepEqual(mapPalette(1, two), [1, 1, 1]);
});

test("mapPalette : interpolation linéaire sRGB multi-arrêts", () => {
  const two = ["#000000", "#ffffff"];
  const mid = mapPalette(0.5, two);
  assert.ok(mid.every((v) => near(v, 0.5)), `milieu ${mid}`);
  const quarter = mapPalette(0.25, two);
  assert.ok(quarter.every((v) => near(v, 0.25)));

  // 4 arrêts : les nœuds tombent exactement sur les couleurs de la palette
  const pal = ["#000000", "#ff0000", "#00ff00", "#ffffff"];
  assert.deepEqual(mapPalette(1 / 3, pal), [1, 0, 0]);
  assert.deepEqual(mapPalette(2 / 3, pal), [0, 1, 0]);
  const between = mapPalette(0.5, pal); // u = 1.5 → mix(rouge, vert, 0.5)
  assert.ok(near(between[0], 0.5) && near(between[1], 0.5) && near(between[2], 0), `milieu ${between}`);

  // Segment non trivial : rouge → bleu à mi-parcours d'une palette 2 arrêts
  const rb = mapPalette(0.5, ["#ff0000", "#0000ff"]);
  assert.ok(near(rb[0], 0.5) && near(rb[1], 0) && near(rb[2], 0.5));
});

test("mapPalette : palette 2 à 6 arrêts, résultats dans [0,1]", () => {
  for (const preset of Object.values(PRESETS)) {
    for (const t of [0, 0.01, 0.2, 0.37, 0.5, 0.75, 0.99, 1]) {
      const c = mapPalette(t, preset.palette);
      assert.equal(c.length, 3);
      for (const v of c) assert.ok(v >= 0 && v <= 1, `${preset.palette.length} arrêts t=${t} → ${c}`);
    }
    // monotonie de la rampe sur une palette claire : t croissant → luminance croissante
  }
  const ramp = ["#000000", "#222222", "#444444", "#888888", "#cccccc", "#ffffff"];
  let prev = -1;
  for (let i = 0; i <= 20; i++) {
    const luma = mapPalette(i / 20, ramp)[0];
    assert.ok(luma >= prev, `monotone en t=${i / 20}`);
    prev = luma;
  }
});

test("mapPalette : les nœuds i/(n−1) tombent exactement sur chaque arrêt", () => {
  for (const preset of Object.values(PRESETS)) {
    const pal = preset.palette;
    const n = pal.length;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      assert.deepEqual(mapPalette(t, pal), hexToRgb(pal[i]), `${n} arrêts, nœud ${i}`);
    }
  }
});

test("mapPalette : interpolation linéaire exacte entre deux arrêts consécutifs", () => {
  const pal = ["#000000", "#204060", "#ff8000", "#ffffff"];
  const n = pal.length;
  for (let i = 0; i < n - 1; i++) {
    const a = hexToRgb(pal[i]);
    const b = hexToRgb(pal[i + 1]);
    for (const f of [0.25, 0.5, 0.75]) {
      const t = (i + f) / (n - 1);
      const got = mapPalette(t, pal);
      const expected = a.map((v, k) => v + (b[k] - v) * f);
      for (let k = 0; k < 3; k++) assert.ok(near(got[k], expected[k], 1e-12), `segment ${i} f=${f} canal ${k}`);
    }
  }
});

test("mapPalette : palette à un arrêt, entrée non mutée, t fractionnaire", () => {
  assert.deepEqual(mapPalette(0.37, ["#336699"]), hexToRgb("#336699"));
  assert.deepEqual(mapPalette(0, ["#336699"]), hexToRgb("#336699"));

  const pal = ["#000000", "#ffffff"];
  const copy = [...pal];
  mapPalette(0.5, pal);
  assert.deepEqual(pal, copy, "la palette n'est pas mutée");
  assert.deepEqual(mapPalette(0.5, ["#000000", [1, 1, 1]]), [0.5, 0.5, 0.5], "arrêts en triplets acceptés");
  assert.notEqual(mapPalette(0, ["#000000", "#ffffff"]), mapPalette(1, ["#000000", "#ffffff"]));
});

test("mapPalette : entrées invalides", () => {
  assert.throws(() => mapPalette(0.5, []), TypeError);
  assert.throws(() => mapPalette(0.5, null), TypeError);
  assert.throws(() => mapPalette(0.5, ["pas-une-couleur", "#ffffff"]), TypeError);
  assert.deepEqual(mapPalette(NaN, ["#000000", "#ffffff"]), [0, 0, 0], "t non numérique → 0");
});
