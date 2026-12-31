import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  ASCII_RAMP,
  ASCII_MAX_CELLS,
  ASCII_FONT_STACK,
  ASCII_INTERVAL_MIN,
  ASCII_INTERVAL_MAX,
  ASCII_COLOR_LEVELS,
  ASCII_BUCKET_COUNT,
  asciiFrameInterval,
  asciiFont,
  asciiGlyphIndex,
  asciiGlyphIndexByte,
  asciiGlyph,
  asciiColorCss,
  asciiColorTable,
  asciiCellKey,
  asciiThresholdTable,
  asciiBackground,
  asciiCellOffset,
  asciiGrid,
} from "../src/ascii.js";
import { ditherIndex, makeBayerMatrix, bayerAt } from "../src/bayer.js";
import { mapPalette } from "../src/palette.js";
import { DEFAULT_PARAMS } from "../src/params.js";

const engineSrc = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
const asciiSrc = readFileSync(new URL("../src/ascii.js", import.meta.url), "utf8");

test("ASCII_RAMP : 10 glyphes monospace, index 0 = vide, du sombre au clair", () => {
  assert.equal(ASCII_RAMP, " .:-=+*#%@");
  assert.equal(ASCII_RAMP.length, 10);
  assert.equal(ASCII_RAMP[0], " ", "index 0 = espace (cellule non tracée)");
  assert.equal(ASCII_RAMP[9], "@", "index 9 = glyphe le plus dense");
  assert.equal(new Set(ASCII_RAMP).size, 10, "aucun glyphe en double");
  assert.equal(ASCII_MAX_CELLS, 60000);
  assert.equal(ASCII_INTERVAL_MIN, 50);
  assert.equal(ASCII_INTERVAL_MAX, 500);
  assert.equal(ASCII_FONT_STACK, 'ui-monospace, "DejaVu Sans Mono", Menlo, Consolas, monospace');
});

test("asciiFont : police monospace système à la taille de cellule", () => {
  assert.equal(asciiFont(10), `10px ${ASCII_FONT_STACK}`);
  assert.equal(asciiFont(6), `6px ${ASCII_FONT_STACK}`);
  assert.equal(asciiFont(24), `24px ${ASCII_FONT_STACK}`);
  assert.equal(asciiFont(NaN), `10px ${ASCII_FONT_STACK}`, "taille invalide → 10 px");
  assert.equal(asciiFont(0), `10px ${ASCII_FONT_STACK}`);
});

test("asciiGlyphIndex : même dithering que le mode dither, appliqué aux 10 glyphes", () => {
  // Sans jitter (ditherAmount = 0) : postérisation franche floor(t · 9).
  assert.equal(asciiGlyphIndex(0, 0.5, 0), 0);
  assert.equal(asciiGlyphIndex(1 / 9 - 1e-9, 0.5, 0), 0);
  assert.equal(asciiGlyphIndex(0.5, 0.5, 0), 4, "floor(4.5) = 4 → '='");
  assert.equal(asciiGlyphIndex(1, 0.5, 0), 9, "t = 1 → '@'");
  assert.equal(asciiGlyphIndex(0.999, 0.5, 0), 8);
  // Le seuil de Bayer déplace l'index de ±½ (B − ½) · amount.
  assert.equal(asciiGlyphIndex(0.5, 1, 1), 5, "seuil fort → glyphe plus dense");
  assert.equal(asciiGlyphIndex(0.5, 0, 1), 4, "seuil nul : floor(4.5 − 0.5) = 4");
  assert.equal(asciiGlyphIndex(0.05, 0, 1), 0, "jamais négatif");
  assert.equal(asciiGlyphIndex(0.99, 1, 1), 9, "jamais au-delà du dernier glyphe");
  // Identique à ditherIndex(count = longueur de la rampe) — une seule formule.
  const matrix = makeBayerMatrix(8);
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const B = bayerAt(matrix, 8, i % 8, (i * 3) % 8);
    for (const amount of [0, 0.35, 0.7, 1]) {
      assert.equal(asciiGlyphIndex(t, B, amount), ditherIndex(t, B, amount, ASCII_RAMP.length), `t=${t} a=${amount}`);
    }
  }
  // t hors bornes écrêté, valeurs non finies tolérées.
  assert.equal(asciiGlyphIndex(-3, 0.5, 0.7), 0);
  assert.equal(asciiGlyphIndex(7, 0.5, 0.7), 9);
  assert.equal(asciiGlyphIndex(NaN, 0.5, 0.7), 0);
  // Rampe personnalisée / numérique.
  assert.equal(asciiGlyphIndex(1, 0.5, 0, "ab"), 1);
  assert.equal(asciiGlyphIndex(0.5, 0.5, 0, 4), 1, "floor(0.5 · 3) = 1");
});

test("asciiGlyph : caractère tracé, index 0 → espace", () => {
  assert.equal(asciiGlyph(0, 0.5, 0), " ");
  assert.equal(asciiGlyph(0.5, 0.5, 0), "=");
  assert.equal(asciiGlyph(1, 0.5, 0), "@");
  assert.equal(asciiGlyph(0.34, 0.5, 0), "-", "floor(0.34 · 9) = 3 → '-'");
  for (let i = 0; i <= 100; i++) {
    const g = asciiGlyph(i / 100, 0.5, 0.7);
    assert.equal(g.length, 1);
    assert.ok(ASCII_RAMP.includes(g), `glyphe ${g} issu de la rampe`);
  }
  // Monotone (jitter nul) : la densité ne décroît jamais quand t croît.
  let previous = 0;
  for (let i = 0; i <= 100; i++) {
    const idx = ASCII_RAMP.indexOf(asciiGlyph(i / 100, 0.5, 0));
    assert.ok(idx >= previous, `t=${i / 100} : ${idx} ≥ ${previous}`);
    previous = idx;
  }
  // Jitter Bayer : sur une matrice 8×8, les 64 seuils d'un t constant couvrent la rampe
  // sans en sortir (moyenne proche de t · 9).
  const matrix = makeBayerMatrix(8);
  for (const t of [0.2, 0.5, 0.8]) {
    let sum = 0;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const i = ASCII_RAMP.indexOf(asciiGlyph(t, bayerAt(matrix, 8, x, y), 1));
        assert.ok(i >= 0 && i <= 9, `index ${i} dans la rampe`);
        sum += i;
      }
    }
    const mean = sum / 64;
    assert.ok(Math.abs(mean - (t * 9 - 0.5)) < 0.6, `t=${t} : moyenne ${mean} ≈ ${t * 9 - 0.5}`);
  }
});

test("asciiColorCss : couleur du glyphe = mapPalette(t, palette) en rgb()", () => {
  const bw = ["#000000", "#ffffff"];
  assert.equal(asciiColorCss(0, bw), "rgb(0,0,0)");
  assert.equal(asciiColorCss(1, bw), "rgb(255,255,255)");
  assert.equal(asciiColorCss(0.5, bw), "rgb(128,128,128)", "même interpolation que le mode dither");
  assert.equal(asciiColorCss(0, DEFAULT_PARAMS.palette), "rgb(11,15,26)", "t = 0 → arrêt le plus sombre");
  assert.equal(asciiColorCss(1, DEFAULT_PARAMS.palette), "rgb(247,241,216)", "t = 1 → arrêt le plus clair");
  assert.equal(asciiColorCss(-2, bw), "rgb(0,0,0)", "t écrêté");
  assert.equal(asciiColorCss(9, bw), "rgb(255,255,255)");
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    const [r, g, b] = mapPalette(t, DEFAULT_PARAMS.palette);
    assert.equal(
      asciiColorCss(t, DEFAULT_PARAMS.palette),
      `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`,
      `t=${t}`,
    );
  }
  assert.match(asciiColorCss(0.3, DEFAULT_PARAMS.palette), /^rgb\(\d{1,3},\d{1,3},\d{1,3}\)$/);
});

test("asciiColorTable : les 256 niveaux de l'octet t → même couleur que asciiColorCss", () => {
  assert.equal(ASCII_COLOR_LEVELS, 256);
  for (const palette of [["#000000", "#ffffff"], DEFAULT_PARAMS.palette, ["#0a0a0a", "#ff2a6d", "#f9f871"]]) {
    const table = asciiColorTable(palette);
    assert.equal(table.length, 256);
    for (let k = 0; k < 256; k++) {
      assert.equal(table[k], asciiColorCss(k / 255, palette), `palette ${palette[0]} k=${k}`);
    }
    assert.match(table[128], /^rgb\(\d{1,3},\d{1,3},\d{1,3}\)$/);
  }
  // Table dédiée au tracé : aucune valeur partagée entre deux tables (palette différente).
  assert.notEqual(
    asciiColorTable(["#000000", "#ffffff"])[100],
    asciiColorTable(["#000000", "#ff0000"])[100],
  );
  assert.throws(() => asciiColorTable([]), TypeError, "palette vide refusée (comme mapPalette)");
});

test("asciiGlyphIndexByte : identique bit à bit à asciiGlyphIndex(k/255, …)", () => {
  const matrix = makeBayerMatrix(8);
  for (let k = 0; k < 256; k++) {
    for (const amount of [0, 0.35, 0.7, 1]) {
      for (const B of [0.01, 0.5, 0.99]) {
        assert.equal(
          asciiGlyphIndexByte(k, B, amount),
          asciiGlyphIndex(k / 255, B, amount),
          `k=${k} B=${B} amount=${amount}`,
        );
      }
    }
    // Même chose avec les seuils réels de la matrice de Bayer.
    const B = bayerAt(matrix, 8, k % 8, (k * 5) % 8);
    assert.equal(asciiGlyphIndexByte(k, B, 0.6), asciiGlyphIndex(k / 255, B, 0.6));
  }
  // Bornes et entrées dégénérées.
  assert.equal(asciiGlyphIndexByte(0, 0.5, 0), 0);
  assert.equal(asciiGlyphIndexByte(255, 0.5, 0), 9);
  assert.equal(asciiGlyphIndexByte(-40, 0.5, 0.7), 0, "octet hors bornes écrêté");
  assert.equal(asciiGlyphIndexByte(999, 0.5, 0.7), 9);
  assert.equal(asciiGlyphIndexByte(NaN, 0.5, 0.7), 0);
  assert.equal(asciiGlyphIndexByte(128, NaN, NaN), asciiGlyphIndexByte(128, 0.5, 0), "seuil/amplitude non finis → défauts");
  assert.equal(asciiGlyphIndexByte(255, 0.5, 0, "ab"), 1, "rampe personnalisée");
  assert.equal(asciiGlyphIndexByte(254, 0.5, 0, "ab"), 0, "254/255 < 1 → premier glyphe");
  assert.equal(asciiGlyphIndexByte(250, 0.5, 0, 1), 0, "rampe d'un seul glyphe");
});

test("asciiCellKey / ASCII_BUCKET_COUNT : une clé (glyphe, octet) par seau", () => {
  assert.equal(ASCII_BUCKET_COUNT, ASCII_RAMP.length * ASCII_COLOR_LEVELS);
  assert.equal(ASCII_BUCKET_COUNT, 2560);
  const seen = new Set();
  for (let i = 1; i < ASCII_RAMP.length; i++) {
    for (const k of [0, 1, 127, 255]) {
      const key = asciiCellKey(i, k);
      assert.ok(Number.isInteger(key) && key >= 256 && key < ASCII_BUCKET_COUNT);
      assert.equal(key >> 8, i, "glyphe retrouvé par décalage");
      assert.equal(key & 255, k, "octet retrouvé par masque");
      assert.ok(!seen.has(key));
      seen.add(key);
    }
  }
  assert.equal(asciiCellKey(3, 255), asciiCellKey(3, 255), "déterministe");
  assert.equal(asciiCellKey(9, 256), asciiCellKey(9, 0), "octet ramené sur 8 bits");
});

test("asciiThresholdTable : valeurs identiques à bayerAt, dans l'ordre de balayage du tracé", () => {
  const cols = 37;
  const rows = 11;
  for (const size of [2, 4, 8, 16]) {
    const matrix = makeBayerMatrix(size);
    const table = asciiThresholdTable(matrix, size, cols, rows);
    assert.ok(table instanceof Float64Array, "Float64 : aucun arrondi sur les seuils");
    assert.equal(table.length, cols * rows);
    for (let j = 0; j < rows; j++) {
      for (let col = 0; col < cols; col++) {
        assert.equal(table[j * cols + col], bayerAt(matrix, size, col, j), `size=${size} (${col},${j})`);
      }
    }
  }
  // Taille omise → déduite de la matrice ; grille dégénérée → table vide.
  const m4 = makeBayerMatrix(4);
  assert.equal(asciiThresholdTable(m4, undefined, 4, 2)[5], bayerAt(m4, 4, 1, 1));
  assert.equal(asciiThresholdTable(m4, 4, 0, 10).length, 0);
  assert.equal(asciiThresholdTable(m4, 4, 10, 0).length, 0);
});

test("asciiBackground : arrêt le plus sombre de la palette, repli #000000", () => {
  assert.equal(asciiBackground(DEFAULT_PARAMS.palette), "#0b0f1a");
  assert.equal(asciiBackground(["#060a06", "#57ff8a"]), "#060a06");
  assert.equal(asciiBackground([]), "#000000");
  assert.equal(asciiBackground(null), "#000000");
  assert.equal(asciiBackground("nope"), "#000000");
});

test("asciiCellOffset : origine WebGL en bas → ligne écran j = ligne GL rows−1−j", () => {
  const cols = 4;
  const rows = 3;
  assert.equal(asciiCellOffset(0, 0, cols, rows), ((rows - 1) * cols) * 4, "haut de l'écran = dernière ligne GL");
  assert.equal(asciiCellOffset(0, rows - 1, cols, rows), 0, "bas de l'écran = première ligne GL");
  assert.equal(asciiCellOffset(1, 0, cols, rows), ((rows - 1) * cols + 1) * 4);
  assert.equal(asciiCellOffset(3, 2, cols, rows), 3 * 4);
  assert.equal(asciiCellOffset(2, 1, cols, rows), (1 * cols + 2) * 4);
  // Toutes les cellules sont distinctes et dans le tampon cols × rows × 4.
  const seen = new Set();
  for (let j = 0; j < rows; j++) {
    for (let col = 0; col < cols; col++) {
      const off = asciiCellOffset(col, j, cols, rows);
      assert.equal(off % 4, 0, "aligné sur un texel RGBA");
      assert.ok(off >= 0 && off + 3 < cols * rows * 4);
      assert.ok(!seen.has(off), `offset ${off} unique`);
      seen.add(off);
    }
  }
  assert.equal(seen.size, cols * rows);
});

test("asciiGrid : grille déduite des px CSS, de la taille de cellule et de l'avance mesurée", () => {
  // 1280×720, taille 10, avance mesurée 6 px (0.6 em) → 213 × 72 cellules.
  const g = asciiGrid({ cssWidth: 1280, cssHeight: 720, fontSize: 10, advance: 6, dpr: 2 });
  assert.equal(g.cols, 213);
  assert.equal(g.rows, 72);
  assert.equal(g.cells, 15336);
  assert.equal(g.scaled, false);
  assert.equal(g.fontSize, 10);
  assert.ok(Math.abs(g.pitchX - 1280 / 213) < 1e-12, "pas horizontal = cssW / cols");
  assert.ok(Math.abs(g.pitchY - 720 / 72) < 1e-12, "pas vertical = cssH / rows");
  assert.ok(g.pitchX >= g.advance, "pas ≥ avance : aucun chevauchement de glyphes");
  assert.equal(g.pitchY, 10, "pas vertical = taille de cellule");
  assert.equal(g.dpr, 2);
  assert.equal(g.overlayWidth, 2560, "overlay en px physiques (DPR × css)");
  assert.equal(g.overlayHeight, 1440);

  // Le DPR ne change que la résolution de l'overlay, jamais la grille.
  const dpr1 = asciiGrid({ cssWidth: 1280, cssHeight: 720, fontSize: 10, advance: 6, dpr: 1 });
  assert.equal(dpr1.cols, g.cols);
  assert.equal(dpr1.rows, g.rows);
  assert.equal(dpr1.overlayWidth, 1280);
  assert.equal(dpr1.overlayHeight, 720);

  // Avance réelle de DejaVu Sans Mono (6.02 px pour 10 px) : 212 colonnes.
  const dejavu = asciiGrid({ cssWidth: 1280, cssHeight: 720, fontSize: 10, advance: 6.02, dpr: 1 });
  assert.equal(dejavu.cols, 212);
  assert.equal(dejavu.rows, 72);

  // Taille de cellule plus grande → moins de cellules.
  const big = asciiGrid({ cssWidth: 1280, cssHeight: 720, fontSize: 24, advance: 14.4, dpr: 1 });
  assert.equal(big.cols, 88);
  assert.equal(big.rows, 30);
  assert.equal(big.cells, 2640);
  const small = asciiGrid({ cssWidth: 1280, cssHeight: 720, fontSize: 6, advance: 3.6, dpr: 1 });
  assert.equal(small.cols, 355);
  assert.equal(small.rows, 120);
  assert.equal(small.cells, 42600);
  assert.ok(small.cells < ASCII_MAX_CELLS, "asciiSize 6 en 1280×720 reste sous le plafond");
});

test("asciiGrid : plafond de 60 000 cellules (cellule et avance agrandies de √(cells/max))", () => {
  // 2560×1440, taille 6, avance 3.6 → 711 × 240 = 170 640 cellules > 60 000.
  const g = asciiGrid({ cssWidth: 2560, cssHeight: 1440, fontSize: 6, advance: 3.6, dpr: 1 });
  assert.equal(g.scaled, true);
  assert.ok(g.cells <= ASCII_MAX_CELLS, `${g.cells} cellules ≤ ${ASCII_MAX_CELLS}`);
  assert.ok(g.cols * g.rows === g.cells);
  assert.ok(g.fontSize > 6, "cellule agrandie");
  assert.ok(g.advance > 3.6, "avance agrandie d'autant");
  assert.ok(g.pitchX >= g.advance, "toujours aucun chevauchement");
  const expectedScale = Math.sqrt(170640 / ASCII_MAX_CELLS);
  assert.ok(Math.abs(g.fontSize - 6 * expectedScale) < 0.05, `facteur √(cells/max) ≈ ${expectedScale}`);

  // Plafond personnalisé (test) : même mécanique.
  const capped = asciiGrid({ cssWidth: 1280, cssHeight: 720, fontSize: 10, advance: 6, dpr: 1, maxCells: 5000 });
  assert.equal(capped.scaled, true);
  assert.ok(capped.cells <= 5000, `${capped.cells} ≤ 5000`);
  assert.ok(capped.cols >= 1 && capped.rows >= 1);
});

test("asciiGrid : entrées dégénérées (canvas 1 px, taille ou avance invalides)", () => {
  const tiny = asciiGrid({ cssWidth: 1, cssHeight: 1, fontSize: 10, advance: 6, dpr: 1 });
  assert.equal(tiny.cols, 1);
  assert.equal(tiny.rows, 1);
  assert.equal(tiny.cells, 1);
  assert.equal(tiny.overlayWidth, 1);
  assert.equal(tiny.overlayHeight, 1);

  for (const bad of [undefined, null, NaN, -5, 0, "x"]) {
    const g = asciiGrid({ cssWidth: bad, cssHeight: bad, fontSize: bad, advance: bad, dpr: bad });
    assert.ok(g.cols >= 1 && g.rows >= 1, `grille valide pour ${bad}`);
    assert.ok(g.fontSize > 0 && g.advance > 0);
    assert.ok(Number.isFinite(g.pitchX) && Number.isFinite(g.pitchY));
    assert.ok(g.overlayWidth >= 1 && g.overlayHeight >= 1);
  }
  // DPR non entier (1.25) : overlay arrondi au pixel, grille inchangée.
  const frac = asciiGrid({ cssWidth: 1280, cssHeight: 720, fontSize: 10, advance: 6, dpr: 1.25 });
  assert.equal(frac.overlayWidth, 1600);
  assert.equal(frac.overlayHeight, 900);
  assert.equal(frac.cols, 213);
});

test("asciiFrameInterval : cadence adaptative 50–500 ms (2 × cellules × 0.0015 ms)", () => {
  assert.equal(asciiFrameInterval(15336), 50, "15 336 cellules → 46 ms borné à 50 ms (20 i/s)");
  assert.equal(asciiFrameInterval(51000), 153, "51 000 cellules → 153 ms (6.5 i/s)");
  assert.equal(asciiFrameInterval(16667), 50.001, "seuil de saturation");
  assert.ok(Math.abs(asciiFrameInterval(100000) - 300) < 1e-9);
  assert.equal(asciiFrameInterval(200000), 500, "plafond 500 ms");
  assert.equal(asciiFrameInterval(1e9), 500);
  assert.equal(asciiFrameInterval(0), 50);
  assert.equal(asciiFrameInterval(-10), 50);
  assert.equal(asciiFrameInterval(NaN), 50);
  // Monotone en nombre de cellules.
  let previous = 0;
  for (const cells of [1, 1000, 10000, 15336, 20000, 50000, 100000, 300000]) {
    const ms = asciiFrameInterval(cells);
    assert.ok(ms >= previous, `${cells} : ${ms} ≥ ${previous}`);
    previous = ms;
  }
});

test("ascii.js : module pur (aucun accès DOM) et réutilisation de bayer.js / palette.js", () => {
  for (const forbidden of ["document", "window", "getContext", "performance"]) {
    assert.ok(!asciiSrc.includes(forbidden), `ascii.js ne touche pas à ${forbidden}`);
  }
  assert.ok(asciiSrc.includes('from "./bayer.js"'), "réutilise bayer.js");
  assert.ok(asciiSrc.includes('from "./palette.js"'), "réutilise palette.js");
  assert.ok(!asciiSrc.includes("Math.random"), "déterministe");
});

test("engine.js : overlay ASCII au-dessus du canvas, cadence adaptative, mode dither intact", () => {
  // Le rendu WebGL fournit t ; la passe ASCII est appelée depuis render().
  assert.ok(engineSrc.includes("this._drawAscii(T, tg, forceAscii)"), "passe ASCII appelée dans render()");
  assert.ok(engineSrc.includes('if (p.renderMode === "ascii")'), "branche conditionnée par renderMode");
  assert.ok(engineSrc.includes("this._ensureCellTarget(grid.cols, grid.rows)"), "cible cols×rows");
  assert.ok(engineSrc.includes("this.ctx2d"), "tracé sur le contexte 2D de l'overlay");
  assert.ok(engineSrc.includes("asciiFrameInterval(grid.cells)"), "cadence adaptative conservée");
  assert.ok(engineSrc.includes("ctx.measureText(\"M\").width"), "avance mesurée une fois par taille");
  assert.ok(engineSrc.includes("ctx.setTransform(dpr, 0, 0, dpr, 0, 0)"), "tracé en px CSS");
  assert.ok(engineSrc.includes('ctx.textAlign = "center"'), "glyphe centré dans la cellule");
  assert.ok(engineSrc.includes('ctx.textBaseline = "middle"'));
  assert.ok(engineSrc.includes("ctx.fillRect(0, 0, this.cssWidth, this.cssHeight)"), "fond rempli avant les glyphes");
  assert.ok(engineSrc.includes("asciiBackground(p.palette)"), "fond = couleur la plus sombre");
  assert.ok(engineSrc.includes("if (i === 0) continue;"), "cellule vide non tracée");
  // Export PNG ASCII : composite fond + overlay dans un canvas temporaire.
  assert.ok(engineSrc.includes("ctx.drawImage(this.overlay, 0, 0)"), "composite de l'overlay");
  assert.ok(engineSrc.includes('if (this.params.renderMode === "ascii") {\n      this.render(this.time, true)'), "export ASCII force la vue à jour");
  // Mode dither : overlay masqué, aucun changement du pipeline WebGL.
  assert.ok(engineSrc.includes("this.overlay.hidden = true"), "overlay masqué en dither");
  assert.ok(engineSrc.includes("const CELL_UNIFORMS"), "uniforms de la passe cellule");
  assert.ok(!engineSrc.includes("preserveDrawingBuffer: true"), "pas de preserveDrawingBuffer");

  // ——— Optimisations v2.0.1 ———————————————————————————————————————————————
  // 1. En ASCII, sortie immédiate de render() avant le pipeline dither : ni passe
  //    finale plein écran, ni scène+bloom à 60 i/s.
  const asciiBranch = engineSrc.slice(
    engineSrc.indexOf('if (p.renderMode === "ascii") {'),
    engineSrc.indexOf("// Mode dither : overlay masqué"),
  );
  assert.ok(asciiBranch.includes("this._drawAscii(T, tg, forceAscii)"), "la branche ASCII appelle le tick");
  assert.ok(asciiBranch.trimEnd().endsWith("return;\n    }".trimEnd()) || asciiBranch.includes("return;"), "la branche ASCII sort avant le pipeline");
  assert.ok(!asciiBranch.includes("programs.final"), "aucune passe finale en mode ASCII");
  assert.ok(!asciiBranch.includes("gl.drawArrays"), "aucune passe GPU hors du tick ASCII");
  assert.ok(engineSrc.includes("const renderBlur = p.blurEnabled === true && p.renderMode !== \"ascii\" && p.blurAmount > 0;"), "flou WebGL toujours sauté en ASCII");
  // 2. Le tick complet (scène + bloom + cellule) est throttlé par la cadence adaptative.
  assert.ok(engineSrc.includes("if (!force && now - this._asciiIssued < this._asciiInterval) return;"), "throttle du tick");
  assert.ok(engineSrc.includes("_runAsciiTick(T, tg)"), "tick GPU dédié (scène + bloom + cellule)");
  const tickBody = engineSrc.slice(engineSrc.indexOf("_runAsciiTick(T, tg) {"), engineSrc.indexOf("_readCellSync(grid) {"));
  assert.ok(tickBody.includes("this._renderScenePass(T, tg, count)"), "scène dans le tick");
  assert.ok(tickBody.includes("this._renderBloomPasses(tg)"), "bloom dans le tick");
  assert.ok(tickBody.includes("programs.cell"), "passe cellule dans le tick");
  assert.ok(!tickBody.includes("programs.final"), "pas de passe finale dans le tick");
  // 3. Coût par cellule : tables précalculées, aucune couleur calculée par cellule.
  assert.ok(engineSrc.includes("this._colorTable = asciiColorTable(palette)"), "table de couleurs 256 niveaux par palette");
  assert.ok(engineSrc.includes("asciiThresholdTable(this.bayerMatrix, size, grid.cols, grid.rows)"), "seuils de Bayer précalculés");
  assert.ok(engineSrc.includes("asciiGlyphIndexByte(k, thresh[rowOff + col], amount)"), "index par octet, sans conversion");
  assert.ok(engineSrc.includes("ctx.fillStyle = colorTable[b & 255];"), "un fillStyle par seau, pas par cellule");
  assert.ok(!engineSrc.includes("asciiColorCss"), "plus de mapPalette/concaténation par cellule");
  assert.ok(!engineSrc.includes("asciiCellOffset"), "offsets calculés par rangée");
  // 4. Lecture asynchrone (PBO + barrière) avec contre-pression, repli synchrone.
  assert.ok(engineSrc.includes("gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)"), "barrière GPU");
  assert.ok(engineSrc.includes("gl.clientWaitSync(this._pboFence, 0, 0)"), "scrutation sans attente de la barrière");
  assert.ok(engineSrc.includes("gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this._cellPixels)"), "lecture du PBO");
  assert.ok(engineSrc.includes("this._readPending = true;"), "un seul tick en vol (contre-pression)");
  assert.ok(engineSrc.includes("this._readCellSync(grid)"), "repli synchrone (force, grille, réglage, export)");
  assert.ok(engineSrc.includes("this._asciiDirty = true;"), "tracé immédiat après changement de réglage");
  // 5. Zéro allocation par frame : tampons réutilisés, plus de clé de grille en chaîne.
  assert.ok(engineSrc.includes("this._asciiKeys = new Int32Array(cells)"), "tampons du tracé réutilisés");
  assert.ok(engineSrc.includes("_gridMatches()"), "comparaison de grille sans chaîne");
  assert.ok(!engineSrc.includes("const key = `${this.cssWidth}"), "plus de clé de grille allouée par frame");
});
