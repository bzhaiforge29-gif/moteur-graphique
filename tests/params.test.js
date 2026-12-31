import test from "node:test";
import assert from "node:assert/strict";

import {
  PARAM_SCHEMA,
  BAYER_SIZES,
  SYMMETRY_OPTIONS,
  RENDER_MODES,
  DEFAULT_PARAMS,
  PRESETS,
  ROTATION_SPEED,
  clampParams,
  rotationPhaseStep,
  rotationRadians,
  symmetryIndex,
} from "../src/params.js";

const HEX_RE = /^#[0-9a-f]{6}$/;
const NUMERIC_KEYS = [
  "speed",
  "noiseScale",
  "bloomIntensity",
  "ditherAmount",
  "grainIntensity",
  "gradientDistortion",
  "zoom",
  "rotation",
  "asciiSize",
  "blurAmount",
  "blurOpacity",
];
const TOGGLE_KEYS = ["stopRotation", "blurEnabled"];

test("PARAM_SCHEMA déclare les 17 paramètres avec bornes et défauts attendus", () => {
  assert.deepEqual(Object.keys(PARAM_SCHEMA).sort(), [
    "asciiSize",
    "bayerSize",
    "bloomIntensity",
    "blurAmount",
    "blurEnabled",
    "blurOpacity",
    "ditherAmount",
    "gradientDistortion",
    "grainIntensity",
    "noiseScale",
    "palette",
    "renderMode",
    "rotation",
    "speed",
    "stopRotation",
    "symmetry",
    "zoom",
  ]);
  const expected = {
    speed: [0, 4, 1],
    noiseScale: [0.5, 12, 3],
    bloomIntensity: [0, 2, 0.6],
    ditherAmount: [0, 1, 0.7],
    grainIntensity: [0, 1, 0.25],
    gradientDistortion: [0, 2, 0.5],
    zoom: [0.5, 6, 1],
    rotation: [0, 360, 17],
    asciiSize: [6, 24, 10],
    blurAmount: [0, 1, 0.5],
    blurOpacity: [0, 1, 0.5],
  };
  for (const [key, [min, max, def]] of Object.entries(expected)) {
    assert.equal(PARAM_SCHEMA[key].min, min, `${key}.min`);
    assert.equal(PARAM_SCHEMA[key].max, max, `${key}.max`);
    assert.equal(PARAM_SCHEMA[key].default, def, `${key}.default`);
    assert.ok(PARAM_SCHEMA[key].step > 0, `${key}.step`);
  }
  assert.equal(PARAM_SCHEMA.zoom.step, 0.05);
  assert.equal(PARAM_SCHEMA.rotation.step, 1);
  assert.equal(PARAM_SCHEMA.asciiSize.step, 1, "taille ASCII : pas de 1 px");
  assert.equal(PARAM_SCHEMA.asciiSize.type, "range");
  assert.equal(PARAM_SCHEMA.asciiSize.label, "Taille ASCII");
  // v2.0.1 : sliders du flou — pas de 0.01, bornés 0–1.
  assert.equal(PARAM_SCHEMA.blurAmount.type, "range");
  assert.equal(PARAM_SCHEMA.blurAmount.step, 0.01);
  assert.equal(PARAM_SCHEMA.blurAmount.label, "Intensité du flou");
  assert.equal(PARAM_SCHEMA.blurOpacity.type, "range");
  assert.equal(PARAM_SCHEMA.blurOpacity.step, 0.01);
  assert.equal(PARAM_SCHEMA.blurOpacity.label, "Transparence du flou");
  // v2.0.1 : les deux toggles, désactivés par défaut.
  for (const key of TOGGLE_KEYS) {
    assert.equal(PARAM_SCHEMA[key].type, "toggle", `${key}.type`);
    assert.equal(PARAM_SCHEMA[key].default, false, `${key} désactivé par défaut`);
    assert.equal(typeof PARAM_SCHEMA[key].label, "string", `${key}.label`);
  }
  assert.equal(PARAM_SCHEMA.stopRotation.label, "Stop rotation");
  assert.equal(PARAM_SCHEMA.blurEnabled.label, "Flou");
  assert.deepEqual(BAYER_SIZES, [2, 4, 8, 16]);
  assert.deepEqual(PARAM_SCHEMA.bayerSize.options, BAYER_SIZES);
  assert.equal(PARAM_SCHEMA.bayerSize.default, 8);
  assert.equal(PARAM_SCHEMA.palette.min, 2);
  assert.equal(PARAM_SCHEMA.palette.max, 6);

  // v2 : select texte de symétrie, ordre figé par la spec (SPEC-V2.md §2).
  assert.equal(PARAM_SCHEMA.symmetry.type, "select");
  assert.deepEqual(SYMMETRY_OPTIONS, ["aucune", "miroir H", "miroir V", "quatre"]);
  assert.deepEqual(PARAM_SCHEMA.symmetry.options, SYMMETRY_OPTIONS);
  assert.equal(PARAM_SCHEMA.symmetry.default, "aucune");
  // v2 : mode d'affichage (SPEC-V2.md §0, §3).
  assert.equal(PARAM_SCHEMA.renderMode.type, "select");
  assert.deepEqual(RENDER_MODES, ["dither", "ascii"]);
  assert.deepEqual(PARAM_SCHEMA.renderMode.options, RENDER_MODES);
  assert.equal(PARAM_SCHEMA.renderMode.default, "dither");
  assert.equal(PARAM_SCHEMA.renderMode.label, "Mode de rendu");
  // Ordre d'affichage : les 5 clés v2 viennent en fin de schéma, suivies des 4 clés
  // v2.0.1 — stopRotation juste après rotation, le flou tout à la fin.
  const order = Object.keys(PARAM_SCHEMA);
  assert.deepEqual(order.slice(-9), [
    "zoom",
    "rotation",
    "stopRotation",
    "symmetry",
    "renderMode",
    "asciiSize",
    "blurEnabled",
    "blurAmount",
    "blurOpacity",
  ]);
  assert.equal(order.indexOf("stopRotation"), order.indexOf("rotation") + 1, "stopRotation suit rotation");
  assert.deepEqual(order.slice(-3), ["blurEnabled", "blurAmount", "blurOpacity"], "flou en fin de panneau");
});

test("DEFAULT_PARAMS : 17 clés, palette 4 hex, bayerSize 8, mode dither, flou désactivé", () => {
  assert.deepEqual(Object.keys(DEFAULT_PARAMS).sort(), Object.keys(PARAM_SCHEMA).sort());
  assert.equal(Object.keys(DEFAULT_PARAMS).length, 17);
  assert.equal(DEFAULT_PARAMS.palette.length, 4);
  for (const hex of DEFAULT_PARAMS.palette) assert.match(hex, HEX_RE);
  assert.equal(DEFAULT_PARAMS.bayerSize, 8);
  assert.equal(DEFAULT_PARAMS.symmetry, "aucune");
  assert.equal(DEFAULT_PARAMS.renderMode, "dither");
  assert.equal(DEFAULT_PARAMS.asciiSize, 10);
  // v2.0.1 : défauts des 4 nouvelles clés.
  assert.equal(DEFAULT_PARAMS.stopRotation, false);
  assert.equal(DEFAULT_PARAMS.blurEnabled, false, "flou désactivé par défaut");
  assert.equal(DEFAULT_PARAMS.blurAmount, 0.5);
  assert.equal(DEFAULT_PARAMS.blurOpacity, 0.5);
  for (const key of TOGGLE_KEYS) assert.equal(DEFAULT_PARAMS[key], PARAM_SCHEMA[key].default);
  for (const key of NUMERIC_KEYS) assert.equal(DEFAULT_PARAMS[key], PARAM_SCHEMA[key].default);
  assert.deepEqual(clampParams(DEFAULT_PARAMS), DEFAULT_PARAMS);
});

test("PRESETS : 5 entrées complètes et déjà dans les bornes", () => {
  const names = Object.keys(PRESETS);
  assert.equal(names.length, 5);
  for (const name of names) {
    const preset = PRESETS[name];
    assert.deepEqual(Object.keys(preset).sort(), Object.keys(PARAM_SCHEMA).sort(), name);
    assert.ok(preset.palette.length >= 2 && preset.palette.length <= 6, `${name} palette`);
    for (const hex of preset.palette) assert.match(hex, HEX_RE, `${name} ${hex}`);
    assert.ok(BAYER_SIZES.includes(preset.bayerSize), `${name} bayerSize`);
    assert.ok(SYMMETRY_OPTIONS.includes(preset.symmetry), `${name} symmetry`);
    assert.ok(RENDER_MODES.includes(preset.renderMode), `${name} renderMode`);
    for (const key of NUMERIC_KEYS) {
      const { min, max } = PARAM_SCHEMA[key];
      assert.ok(preset[key] >= min && preset[key] <= max, `${name}.${key}`);
    }
    assert.deepEqual(clampParams(preset), preset, `${name} idempotent`);
  }
  // Valeurs v2 des presets intégrés (SPEC-V2.md §6).
  const v2 = {
    "Terminal 1-bit": [1.2, 0, "aucune", "ascii", 8],
    Braise: [1.15, 30, "aucune", "dither", 10],
    "Nuit froide": [1.3, 100, "miroir H", "dither", 10],
    Papier: [1, 17, "quatre", "dither", 10],
    Aurore: [0.9, 200, "miroir V", "dither", 10],
  };
  for (const [name, [zoom, rotation, symmetry, renderMode, asciiSize]] of Object.entries(v2)) {
    assert.equal(PRESETS[name].zoom, zoom, `${name}.zoom`);
    assert.equal(PRESETS[name].rotation, rotation, `${name}.rotation`);
    assert.equal(PRESETS[name].symmetry, symmetry, `${name}.symmetry`);
    assert.equal(PRESETS[name].renderMode, renderMode, `${name}.renderMode`);
    assert.equal(PRESETS[name].asciiSize, asciiSize, `${name}.asciiSize`);
  }
  // « Terminal 1-bit » est la vitrine ASCII ; les autres presets restent en dither (v1).
  assert.equal(PRESETS["Terminal 1-bit"].renderMode, "ascii");
  assert.equal(PRESETS["Terminal 1-bit"].asciiSize, 8);
  // v2.0.1 : les 4 nouvelles clés sont présentes dans les 5 presets, aux valeurs par défaut.
  for (const name of names) {
    assert.equal(PRESETS[name].stopRotation, false, `${name}.stopRotation`);
    assert.equal(PRESETS[name].blurEnabled, false, `${name}.blurEnabled`);
    assert.equal(PRESETS[name].blurAmount, 0.5, `${name}.blurAmount`);
    assert.equal(PRESETS[name].blurOpacity, 0.5, `${name}.blurOpacity`);
  }
  // Les 5 valeurs de symétrie autres que « aucune » sont bien représentées par les presets.
  assert.ok(new Set(names.map((n) => PRESETS[n].symmetry)).size >= 4, "presets variés en symétrie");
});


test("clampParams borne les numériques", () => {
  const low = clampParams({
    speed: -3,
    noiseScale: 0.1,
    bloomIntensity: -1,
    ditherAmount: -0.5,
    grainIntensity: -2,
    gradientDistortion: -1,
    zoom: 0.01,
    rotation: -90,
  });
  assert.equal(low.speed, 0);
  assert.equal(low.noiseScale, 0.5);
  assert.equal(low.bloomIntensity, 0);
  assert.equal(low.ditherAmount, 0);
  assert.equal(low.grainIntensity, 0);
  assert.equal(low.gradientDistortion, 0);
  assert.equal(low.zoom, 0.5);
  assert.equal(low.rotation, 0);

  const high = clampParams({
    speed: 99,
    noiseScale: 40,
    bloomIntensity: 5,
    ditherAmount: 2,
    grainIntensity: 3,
    gradientDistortion: 9,
    zoom: 12,
    rotation: 400,
  });
  assert.equal(high.speed, 4);
  assert.equal(high.noiseScale, 12);
  assert.equal(high.bloomIntensity, 2);
  assert.equal(high.ditherAmount, 1);
  assert.equal(high.grainIntensity, 1);
  assert.equal(high.gradientDistortion, 2);
  assert.equal(high.zoom, 6);
  assert.equal(high.rotation, 360);

  const mid = clampParams({
    speed: 2.5,
    noiseScale: 7.3,
    bloomIntensity: 1.1,
    ditherAmount: 0.33,
    grainIntensity: 0.9,
    gradientDistortion: 1.75,
    zoom: 2.35,
    rotation: 200,
  });
  assert.equal(mid.speed, 2.5);
  assert.equal(mid.noiseScale, 7.3);
  assert.equal(mid.bloomIntensity, 1.1);
  assert.equal(mid.ditherAmount, 0.33);
  assert.equal(mid.grainIntensity, 0.9);
  assert.equal(mid.gradientDistortion, 1.75);
  assert.equal(mid.zoom, 2.35);
  assert.equal(mid.rotation, 200);
});

test("clampParams valide le select texte symmetry : hors options → « aucune »", () => {
  for (const ok of SYMMETRY_OPTIONS) {
    assert.equal(clampParams({ symmetry: ok }).symmetry, ok, `valeur autorisée ${ok}`);
  }
  for (const raw of ["MIROIR H", "miroir  H", "miroir", "", "aucune ", 1, 0, 3, true, null, undefined, NaN, ["quatre"], { v: "quatre" }]) {
    assert.equal(clampParams({ symmetry: raw }).symmetry, "aucune", `valeur refusée ${JSON.stringify(raw)}`);
  }
  // Jamais de NaN ni de valeur hors options, même sur une entrée hostile.
  for (const raw of [undefined, null, "x", 42, -1, [], {}]) {
    assert.ok(SYMMETRY_OPTIONS.includes(clampParams({ symmetry: raw }).symmetry), `symmetry ${raw}`);
  }
  // Un état v1 (8 clés) donne un état v2 valide : les 5 clés manquantes prennent leur défaut.
  const v1State = clampParams({
    palette: ["#000000", "#ffffff"],
    speed: 2,
    noiseScale: 4,
    bloomIntensity: 0.5,
    bayerSize: 4,
    ditherAmount: 0.5,
    grainIntensity: 0.5,
    gradientDistortion: 1,
  });
  assert.equal(v1State.zoom, 1);
  assert.equal(v1State.rotation, 17);
  assert.equal(v1State.symmetry, "aucune");
  assert.equal(v1State.renderMode, "dither");
  assert.equal(v1State.asciiSize, 10);
});

test("clampParams valide renderMode (hors options → dither) et asciiSize (6–24)", () => {
  for (const ok of RENDER_MODES) {
    assert.equal(clampParams({ renderMode: ok }).renderMode, ok, `mode autorisé ${ok}`);
  }
  for (const raw of ["DITHER", "ascii ", " ascii", "ASCII", "ascii2", "", 0, 1, true, null, undefined, NaN, ["ascii"], { v: "ascii" }]) {
    assert.equal(clampParams({ renderMode: raw }).renderMode, "dither", `mode refusé ${JSON.stringify(raw)}`);
  }
  // asciiSize : borné à 6–24, jamais de NaN.
  assert.equal(clampParams({ asciiSize: 6 }).asciiSize, 6);
  assert.equal(clampParams({ asciiSize: 8 }).asciiSize, 8);
  assert.equal(clampParams({ asciiSize: 24 }).asciiSize, 24);
  assert.equal(clampParams({ asciiSize: 0 }).asciiSize, 6);
  assert.equal(clampParams({ asciiSize: -12 }).asciiSize, 6);
  assert.equal(clampParams({ asciiSize: 999 }).asciiSize, 24);
  assert.equal(clampParams({ asciiSize: "14" }).asciiSize, 14);
  for (const raw of [NaN, undefined, null, "abc", Infinity, {}]) {
    assert.equal(clampParams({ asciiSize: raw }).asciiSize, 10, `asciiSize ${raw} → défaut`);
  }
  // Un état v2 « zoom/rotation/symétrie » (11 clés) reste valide : mode dither, taille 10.
  const v2State = clampParams({ zoom: 2, rotation: 30, symmetry: "quatre", renderMode: "ascii" });
  assert.equal(v2State.renderMode, "ascii");
  assert.equal(v2State.asciiSize, 10);
  assert.equal(v2State.zoom, 2);
});

test("rotationRadians et symmetryIndex : degrés → radians, nom → code uniforme", () => {
  assert.ok(Math.abs(rotationRadians(17) - 0.29671) < 1e-5, `17° = ${rotationRadians(17)} rad`);
  assert.ok(Math.abs(rotationRadians(17) - 0.3) < 0.0035, "défaut 17° ≈ 0.3 rad de la v1");
  assert.equal(rotationRadians(0), 0);
  assert.ok(Math.abs(rotationRadians(180) - Math.PI) < 1e-12);
  assert.ok(Math.abs(rotationRadians(360) - 2 * Math.PI) < 1e-12, "360° ≡ 0° par périodicité");
  assert.ok(Math.abs(rotationRadians(NaN) - rotationRadians(17)) < 1e-12, "NaN → défaut");
  assert.equal(symmetryIndex("aucune"), 0);
  assert.equal(symmetryIndex("miroir H"), 1);
  assert.equal(symmetryIndex("miroir V"), 2);
  assert.equal(symmetryIndex("quatre"), 3);
  assert.equal(symmetryIndex("inconnu"), 0);
  assert.equal(symmetryIndex(undefined), 0);
  assert.equal(symmetryIndex(3), 0, "un code numérique n'est pas un nom");
});

test("clampParams remplace les numériques invalides par le défaut", () => {
  const out = clampParams({
    speed: NaN,
    noiseScale: "abc",
    bloomIntensity: null,
    ditherAmount: undefined,
    grainIntensity: "0.4",
    gradientDistortion: Infinity,
    zoom: NaN,
    rotation: "abc",
  });
  assert.equal(out.speed, 1);
  assert.equal(out.noiseScale, 3);
  assert.equal(out.bloomIntensity, 0.6);
  assert.equal(out.ditherAmount, 0.7);
  assert.equal(out.grainIntensity, 0.4);
  assert.equal(out.gradientDistortion, 0.5);
  assert.equal(out.zoom, 1);
  assert.equal(out.rotation, 17);
});

test("clampParams encadre bayerSize dans BAYER_SIZES", () => {
  assert.equal(clampParams({ bayerSize: 2 }).bayerSize, 2);
  assert.equal(clampParams({ bayerSize: 4 }).bayerSize, 4);
  assert.equal(clampParams({ bayerSize: 8 }).bayerSize, 8);
  assert.equal(clampParams({ bayerSize: 16 }).bayerSize, 16);
  assert.equal(clampParams({ bayerSize: 3 }).bayerSize, 2, "égalité → la plus petite");
  assert.equal(clampParams({ bayerSize: 7 }).bayerSize, 8);
  assert.equal(clampParams({ bayerSize: 12 }).bayerSize, 8, "égalité 8/16 → la plus petite");
  assert.equal(clampParams({ bayerSize: 13 }).bayerSize, 16);
  assert.equal(clampParams({ bayerSize: 0 }).bayerSize, 2);
  assert.equal(clampParams({ bayerSize: 64 }).bayerSize, 16);
  assert.equal(clampParams({ bayerSize: "8" }).bayerSize, 8);
  assert.equal(clampParams({ bayerSize: NaN }).bayerSize, 8);
  assert.equal(clampParams({ bayerSize: 5 }).bayerSize, 4);
  for (const raw of [-1, 1, 3, 5, 6, 7, 9, 11, 13, 15, 32, "x"]) {
    assert.ok(BAYER_SIZES.includes(clampParams({ bayerSize: raw }).bayerSize), `bayerSize ${raw}`);
  }
});

test("clampParams valide la palette : 2 à 6 couleurs #rrggbb", () => {
  const four = clampParams({ palette: ["#112233", "#445566", "#778899", "#AABBCC"] }).palette;
  assert.deepEqual(four, ["#112233", "#445566", "#778899", "#aabbcc"], "minuscules");

  const many = ["#000000", "#111111", "#222222", "#333333", "#444444", "#555555", "#666666", "#777777"];
  assert.equal(clampParams({ palette: many }).palette.length, 6, "tronquée à 6");
  assert.deepEqual(clampParams({ palette: many }).palette, many.slice(0, 6));

  const invalid = clampParams({ palette: ["#ff0000", "rouge", "#00ff0", "#00ff00"] }).palette;
  assert.deepEqual(invalid, ["#ff0000", "#00ff00"], "entrées invalides ignorées");

  assert.deepEqual(clampParams({ palette: ["#ff0000"] }).palette, DEFAULT_PARAMS.palette, "1 couleur → défaut");
  assert.deepEqual(clampParams({ palette: [] }).palette, DEFAULT_PARAMS.palette, "vide → défaut");
  assert.deepEqual(clampParams({ palette: "nope" }).palette, DEFAULT_PARAMS.palette, "non tableau → défaut");
  assert.deepEqual(clampParams({ palette: ["#zzzzzz", "#123456"] }).palette, DEFAULT_PARAMS.palette, "1 valide sur 2 → défaut");

  for (const preset of Object.values(PRESETS)) {
    const pal = clampParams({ palette: preset.palette }).palette;
    assert.ok(pal.length >= 2 && pal.length <= 6);
    for (const hex of pal) assert.match(hex, HEX_RE);
  }
});

test("clampParams : entrée partielle ou invalide, sans mutation", () => {
  const input = { speed: 2 };
  const out = clampParams(input);
  assert.deepEqual(Object.keys(out).sort(), Object.keys(PARAM_SCHEMA).sort());
  assert.equal(out.speed, 2);
  assert.deepEqual(out.palette, DEFAULT_PARAMS.palette);
  assert.equal(out.bayerSize, DEFAULT_PARAMS.bayerSize);
  assert.deepEqual(input, { speed: 2 }, "entrée non mutée");

  const palette = ["#ff0000", "#00ff00"];
  const snapshot = [...palette];
  const res = clampParams({ palette });
  res.palette.push("#0000ff");
  assert.deepEqual(palette, snapshot, "palette d'entrée non mutée");

  assert.deepEqual(clampParams(), DEFAULT_PARAMS);
  assert.deepEqual(clampParams(null), DEFAULT_PARAMS);
  assert.deepEqual(clampParams("animé"), DEFAULT_PARAMS);
});

test("clampParams valide les toggles : booléen strict, toute autre valeur → défaut", () => {
  for (const key of TOGGLE_KEYS) {
    assert.equal(clampParams({ [key]: true })[key], true, `${key} : true accepté`);
    assert.equal(clampParams({ [key]: false })[key], false, `${key} : false accepté`);
    // Chaînes, nombres, null, objets : jamais convertis, retour au défaut (false).
    for (const raw of ["oui", "non", "true", "", 1, 0, "1", null, undefined, NaN, [], {}, [true]]) {
      assert.equal(
        clampParams({ [key]: raw })[key],
        false,
        `${key} : ${JSON.stringify(raw)} → défaut`,
      );
    }
  }
  // Un état v2 (13 clés) reste valide : les 4 clés v2.0.1 prennent leur défaut.
  const v2State = clampParams({ zoom: 2, rotation: 30, stopRotation: undefined, blurEnabled: "oui" });
  assert.equal(v2State.stopRotation, false);
  assert.equal(v2State.blurEnabled, false);
  assert.equal(v2State.blurAmount, 0.5);
  assert.equal(v2State.blurOpacity, 0.5);
  // Sliders du flou : bornés 0–1, jamais de NaN.
  assert.equal(clampParams({ blurAmount: -1 }).blurAmount, 0);
  assert.equal(clampParams({ blurAmount: 4 }).blurAmount, 1);
  assert.equal(clampParams({ blurOpacity: -0.5 }).blurOpacity, 0);
  assert.equal(clampParams({ blurOpacity: 7 }).blurOpacity, 1);
  assert.equal(clampParams({ blurAmount: "0.25" }).blurAmount, 0.25);
  for (const raw of [NaN, "abc", null, undefined, Infinity, {}]) {
    assert.equal(clampParams({ blurAmount: raw }).blurAmount, 0.5, `blurAmount ${raw} → défaut`);
    assert.equal(clampParams({ blurOpacity: raw }).blurOpacity, 0.5, `blurOpacity ${raw} → défaut`);
  }
});

test("rotationPhaseStep : 0.6 · dt hors Stop rotation, 0 quand la rotation est stoppée", () => {
  assert.equal(ROTATION_SPEED, 0.6, "même vitesse que le 0.6 · T de la v2.0.0");
  const dt = 1 / 60;
  assert.ok(Math.abs(rotationPhaseStep(dt, false) - 0.6 * dt) < 1e-15, "phase = 0.6 · dt");
  assert.equal(rotationPhaseStep(dt, true), 0, "Stop rotation : la phase n'avance plus");
  assert.equal(rotationPhaseStep(1, true), 0);
  assert.equal(rotationPhaseStep(0, false), 0, "dt nul : aucun pas");
  for (const raw of [NaN, -1, "abc", null, undefined, Infinity]) {
    assert.equal(rotationPhaseStep(raw, false), 0, `dt invalide ${raw} : aucun pas`);
  }
  // Non-régression v2.0.0 : hors Stop rotation, sommer les pas redonne 0.6 · T.
  let phase = 0;
  let T = 0;
  for (let i = 0; i < 120; i++) {
    const step = 0.25 * dt;
    T += step;
    phase += rotationPhaseStep(step, false);
  }
  assert.ok(Math.abs(phase - ROTATION_SPEED * T) < 1e-12, "phase cumulée = 0.6 · T");
  // Gel puis reprise : la phase ne bouge pas pendant le gel et repart de cette valeur.
  const frozen = phase;
  for (let i = 0; i < 30; i++) phase += rotationPhaseStep(0.25 * dt, true);
  assert.equal(phase, frozen, "aucun saut pendant le gel");
  phase += rotationPhaseStep(0.25 * dt, false);
  assert.ok(Math.abs(phase - (frozen + 0.6 * 0.25 * dt)) < 1e-15, "reprise depuis la phase gelée");
});
