import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  VERTEX_SHADER,
  SCENE_SHADER,
  BRIGHT_SHADER,
  BLUR_SHADER,
  FRAGMENT_SHADER,
  CELL_SHADER,
  MAX_PALETTE_STOPS,
  BAYER_MATRIX_UNIFORM_MAX,
  BLOOM_THRESHOLD,
  BLOOM_BLUR_ITERATIONS,
} from "../src/shaders.js";
import { PARAM_SCHEMA } from "../src/params.js";

const engineSrc = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");

const SHADERS = {
  VERTEX_SHADER,
  SCENE_SHADER,
  BRIGHT_SHADER,
  BLUR_SHADER,
  FRAGMENT_SHADER,
  CELL_SHADER,
};

// Liste d'uniforms attendue par un programme, telle que déclarée dans engine.js.
function uniformList(constName) {
  const match = new RegExp(`const ${constName} = \\[([\\s\\S]*?)\\];`).exec(engineSrc);
  assert.ok(match, `liste ${constName} introuvable dans engine.js`);
  return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

// Uniforms réellement déclarés par un shader (déclarations `uniform <type> <nom>;`).
function declaredUniforms(source) {
  return [...source.matchAll(/^\s*uniform\s+\w+\s+(\w+)\s*(\[\d+\])?\s*;/gm)].map((m) => m[1]);
}

test("chaque shader est du GLSL ES 3.00 avec un point d'entrée main", () => {
  for (const [name, src] of Object.entries(SHADERS)) {
    assert.ok(src.startsWith("#version 300 es"), `${name} : directive #version 300 es`);
    assert.match(src, /\bvoid\s+main\s*\(\s*\)/, `${name} : main()`);
    const open = (src.match(/\{/g) || []).length;
    const close = (src.match(/\}/g) || []).length;
    assert.equal(open, close, `${name} : accolades équilibrées`);
  }
});

test("les uniforms déclarés par chaque passe sont exactement ceux qu'engine.js téléverse", () => {
  const pairs = [
    ["SCENE_UNIFORMS", "SCENE_SHADER"],
    ["BRIGHT_UNIFORMS", "BRIGHT_SHADER"],
    ["BLUR_UNIFORMS", "BLUR_SHADER"],
    ["FINAL_UNIFORMS", "FRAGMENT_SHADER"],
    ["CELL_UNIFORMS", "CELL_SHADER"],
  ];
  for (const [listName, shaderName] of pairs) {
    const expected = uniformList(listName).sort();
    const declared = [...new Set(declaredUniforms(SHADERS[shaderName]))].sort();
    assert.deepEqual(declared, expected, `${shaderName} ↔ ${listName}`);
  }
});

test("la passe finale porte palette, Bayer, bloom, grain et gamma", () => {
  const declared = declaredUniforms(FRAGMENT_SHADER);
  for (const name of [
    "uScene",
    "uBloom",
    "uBloomIntensity",
    "uBayerSize",
    "uBayerMatrix",
    "uDitherAmount",
    "uGrainIntensity",
    "uPalette",
    "uPaletteCount",
    "uTime",
    "uResolution",
  ]) {
    assert.ok(declared.includes(name), `uniform ${name} déclaré`);
  }
  assert.equal(MAX_PALETTE_STOPS, 6);
  assert.equal(BAYER_MATRIX_UNIFORM_MAX, 256);
  assert.ok(FRAGMENT_SHADER.includes("uPalette[6]"), "palette : 6 arrêts max");
  assert.ok(FRAGMENT_SHADER.includes("uBayerMatrix[256]"), "matrice de Bayer : 256 entrées max");
  assert.ok(/pow\s*\(/.test(FRAGMENT_SHADER), "gamma : pow()");
});

test("la passe scène porte le bruit, la déformation du domaine, le zoom, la rotation et la symétrie", () => {
  const declared = declaredUniforms(SCENE_SHADER);
  for (const name of [
    "uResolution",
    "uTime",
    "uNoiseScale",
    "uGradientDistortion",
    "uPalette",
    "uPaletteCount",
    "uZoom",
    "uRotation",
    "uSymmetry",
  ]) {
    assert.ok(declared.includes(name), `uniform ${name} déclaré`);
  }
  assert.match(SCENE_SHADER, /uniform\s+float\s+uZoom\s*;/, "uZoom : float");
  assert.match(SCENE_SHADER, /uniform\s+float\s+uRotation\s*;/, "uRotation : float (radians)");
  assert.match(SCENE_SHADER, /uniform\s+int\s+uSymmetry\s*;/, "uSymmetry : int (0..3)");
  assert.ok(SCENE_SHADER.includes("fragColor = vec4("), "la scène écrit couleur + t");

  // Ordre imposé par SPEC-V2.md §1 : zoom → repli de symétrie → déformation → gradient/fBm.
  const src = SCENE_SHADER;
  const iZoom = src.indexOf("(uv - 0.5) * vec2(aspect, 1.0) / uZoom");
  const iSymH = src.indexOf("abs(p.x) - 0.25 * aspect / uZoom");
  const iSymV = src.indexOf("abs(p.y) - 0.25 / uZoom");
  const iWarp = src.indexOf("uGradientDistortion * 0.6 * (w - 0.5)");
  const iAng = src.indexOf("float ang = 0.6 * T + uRotation;");
  const iFbm = src.indexOf("fbm(p2 * uNoiseScale");
  assert.ok(iZoom > 0, "p = (uv - 0.5) · vec2(aspect, 1) / uZoom");
  assert.ok(iSymH > iZoom, "miroir H après le zoom : p.x = abs(p.x) - 0.25 * aspect / uZoom");
  assert.ok(iSymV > iZoom, "miroir V après le zoom : p.y = abs(p.y) - 0.25 / uZoom");
  assert.ok(iWarp > iZoom && iWarp > iSymH && iWarp > iSymV, "déformation après zoom et repli");
  assert.ok(iAng > 0, "l'angle du gradient reçoit uRotation");
  assert.ok(iFbm > iWarp, "le fBm garde p2 (après déformation), donc après zoom");
  assert.ok(!/0\.6 \* T \+ 0\.3\b/.test(src), "l'offset 0.3 rad en dur de la v1 est remplacé");
  assert.ok(src.includes("uSymmetry == 1 || uSymmetry == 3"), "miroir H : repli sur x (1 et 3)");
  assert.ok(src.includes("uSymmetry == 2 || uSymmetry == 3"), "miroir V : repli sur y (2 et 3)");
  assert.ok(!/mat2\s*\(/.test(src), "pas de rotation du champ par matrice (seules les bandes tournent)");
});

test("engine.js téléverse uZoom, uRotation (radians) et uSymmetry (code) dans la passe scène", () => {
  const scene = uniformList("SCENE_UNIFORMS");
  for (const name of ["uZoom", "uRotation", "uSymmetry"]) {
    assert.ok(scene.includes(name), `SCENE_UNIFORMS contient ${name}`);
  }
  assert.match(engineSrc, /gl\.uniform1f\(u\.uZoom,\s*p\.zoom\)/, "uZoom ← p.zoom");
  assert.match(
    engineSrc,
    /gl\.uniform1f\(u\.uRotation,\s*rotationRadians\(p\.rotation\)\)/,
    "uRotation ← rotationRadians(p.rotation) : degrés → radians",
  );
  assert.match(
    engineSrc,
    /gl\.uniform1i\(u\.uSymmetry,\s*symmetryIndex\(p\.symmetry\)\)/,
    "uSymmetry ← symmetryIndex(p.symmetry)",
  );
  // Les trois téléversements sont dans le bloc de la passe scène (avant le bright-pass).
  const sceneBlock = engineSrc.slice(engineSrc.indexOf("Passe scène"), engineSrc.indexOf("Bright-pass"));
  for (const name of ["u.uZoom", "u.uRotation", "u.uSymmetry"]) {
    assert.ok(sceneBlock.includes(name), `${name} téléversé dans la passe scène`);
  }
});

test("le bloom est en 6 passes : bright-pass, flou H/V séparable en 2 itérations, seuil 0.6", () => {
  assert.equal(BLOOM_THRESHOLD, 0.6);
  assert.ok(BRIGHT_SHADER.includes("uThreshold"), "bright-pass : seuil uniforme");
  assert.ok(BLUR_SHADER.includes("uDirection"), "flou séparable : direction uniforme");
  const blurDeclared = declaredUniforms(BLUR_SHADER);
  assert.ok(blurDeclared.includes("uSource") && blurDeclared.includes("uResolution"));
  // engine.js : 6 sites de tirage (scène, bright, flou H, flou V, finale, cellule ASCII) ;
  // le flou H/V est exécuté BLOOM_BLUR_ITERATIONS fois → 7 tirages par image (+1 en ASCII).
  const draws = (engineSrc.match(/gl\.drawArrays\(/g) || []).length;
  assert.equal(draws, 6, "6 sites de tirage : scène, bright-pass, H, V, finale, cellule ASCII");
  assert.ok(/for \(let iteration = 0; iteration < BLOOM_BLUR_ITERATIONS/.test(engineSrc), "boucle H/V ×2");
  assert.ok(BLOOM_BLUR_ITERATIONS >= 2, "deux itérations de flou (rayon ≈ 16 px plein rés)");
  assert.equal(BLOOM_BLUR_ITERATIONS, 2);
  // 3 cibles : scène pleine résolution + deux demi-résolutions en ping-pong.
  assert.ok(engineSrc.includes("bloomA") && engineSrc.includes("bloomB"));
  assert.ok(engineSrc.includes("BLOOM_DIVISOR = 2"), "bloom à demi-résolution");
});

test("la passe « cellule » du mode ASCII relit t après bloom (SPEC-V2.md §3)", () => {
  const declared = declaredUniforms(CELL_SHADER);
  for (const name of ["uScene", "uBloom", "uGrid", "uBloomIntensity"]) {
    assert.ok(declared.includes(name), `uniform ${name} déclaré dans CELL_SHADER`);
  }
  assert.ok(CELL_SHADER.includes("texture(uScene, uv).a"), "t continu lu dans scene.a");
  assert.ok(CELL_SHADER.includes("texture(uBloom, uv).r"), "bloom lu dans bloom.r");
  assert.ok(CELL_SHADER.includes("uBloomIntensity * texture(uBloom, uv).r"), "t′ = t + bloom × bloomIntensity");
  assert.ok(CELL_SHADER.includes("gl_FragCoord.xy / uGrid"), "uv = centre de la cellule");
  assert.ok(CELL_SHADER.includes("clamp("), "t′ écrêté dans [0,1]");

  // engine.js : programme « cell » créé, cible cols×rows, readPixels de la grille seule.
  assert.ok(engineSrc.includes('cell: this._createProgram(CELL_SHADER, CELL_UNIFORMS)'), "programme cell lié");
  assert.ok(engineSrc.includes("gl.readPixels(0, 0, grid.cols, grid.rows"), "readPixels limité à cols×rows");
  assert.ok(engineSrc.includes("_ensureCellTarget(grid.cols, grid.rows)"), "cible cellulaire recréée au resize");
  assert.ok(engineSrc.includes("this.overlay.hidden = false"), "overlay affiché en mode ascii");
});

test("les 13 paramètres sont lus par le moteur", () => {
  for (const key of Object.keys(PARAM_SCHEMA)) {
    const re = new RegExp(`(?:\\bp\\.${key}|this\\.params\\.${key})\\b`);
    assert.ok(re.test(engineSrc), `engine.js utilise p.${key}`);
  }
});
