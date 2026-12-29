import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  VERTEX_SHADER,
  SCENE_SHADER,
  BRIGHT_SHADER,
  BLUR_SHADER,
  FRAGMENT_SHADER,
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

test("la passe scène porte le bruit et la déformation du domaine", () => {
  const declared = declaredUniforms(SCENE_SHADER);
  for (const name of ["uResolution", "uTime", "uNoiseScale", "uGradientDistortion", "uPalette", "uPaletteCount"]) {
    assert.ok(declared.includes(name), `uniform ${name} déclaré`);
  }
  assert.ok(SCENE_SHADER.includes("fragColor = vec4("), "la scène écrit couleur + t");
});

test("le bloom est en 6 passes : bright-pass, flou H/V séparable en 2 itérations, seuil 0.6", () => {
  assert.equal(BLOOM_THRESHOLD, 0.6);
  assert.ok(BRIGHT_SHADER.includes("uThreshold"), "bright-pass : seuil uniforme");
  assert.ok(BLUR_SHADER.includes("uDirection"), "flou séparable : direction uniforme");
  const blurDeclared = declaredUniforms(BLUR_SHADER);
  assert.ok(blurDeclared.includes("uSource") && blurDeclared.includes("uResolution"));
  // engine.js : 5 sites de tirage (scène, bright, flou H, flou V, finale) ;
  // le flou H/V est exécuté BLOOM_BLUR_ITERATIONS fois → 7 tirages par image.
  const draws = (engineSrc.match(/gl\.drawArrays\(/g) || []).length;
  assert.equal(draws, 5, "5 sites de tirage : scène, bright-pass, H, V, finale");
  assert.ok(/for \(let iteration = 0; iteration < BLOOM_BLUR_ITERATIONS/.test(engineSrc), "boucle H/V ×2");
  assert.ok(BLOOM_BLUR_ITERATIONS >= 2, "deux itérations de flou (rayon ≈ 16 px plein rés)");
  assert.equal(BLOOM_BLUR_ITERATIONS, 2);
  // 3 cibles : scène pleine résolution + deux demi-résolutions en ping-pong.
  assert.ok(engineSrc.includes("bloomA") && engineSrc.includes("bloomB"));
  assert.ok(engineSrc.includes("BLOOM_DIVISOR = 2"), "bloom à demi-résolution");
});

test("les 8 paramètres sont lus par le moteur", () => {
  for (const key of Object.keys(PARAM_SCHEMA)) {
    const re = new RegExp(`(?:\\bp\\.${key}|this\\.params\\.${key})\\b`);
    assert.ok(re.test(engineSrc), `engine.js utilise p.${key}`);
  }
});
