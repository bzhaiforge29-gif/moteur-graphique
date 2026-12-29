import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_PARAMS, PRESETS, clampParams } from "../src/params.js";
import { STORAGE_KEY } from "../src/ui-model.js";
import {
  MAX_PRESET_NAME,
  MAX_USER_PRESETS,
  USER_PRESETS_KEY,
  createUserPresets,
  exportPresets,
  getPreset,
  importPresets,
  listPresets,
  normalizePresetName,
  removePreset,
  savePreset,
} from "../src/user-presets.js";

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    writes: 0,
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      this.writes++;
      data.set(key, String(value));
    },
  };
}

test("constantes : clé localStorage v2, 20 presets, nom 40 caractères", () => {
  assert.equal(USER_PRESETS_KEY, "moteur-graphique:presets:v2");
  assert.notEqual(USER_PRESETS_KEY, STORAGE_KEY, "clé distincte des réglages courants");
  assert.equal(MAX_USER_PRESETS, 20);
  assert.equal(MAX_PRESET_NAME, 40);
});

test("normalizePresetName : espaces réduits, bords retirés, non-texte → vide", () => {
  assert.equal(normalizePresetName("  Mon   preset  "), "Mon preset");
  assert.equal(normalizePresetName("\tÉté\n"), "Été");
  assert.equal(normalizePresetName("   "), "");
  assert.equal(normalizePresetName(""), "");
  assert.equal(normalizePresetName(null), "");
  assert.equal(normalizePresetName(42), "");
  assert.equal(normalizePresetName("x".repeat(40)).length, 40);
});

test("savePreset : ajoute, clampe les paramètres, retourne l'entrée", () => {
  const storage = fakeStorage();
  const result = savePreset(storage, "  Mon preset ", { ...PRESETS.Braise, speed: 99, unknown: true });
  assert.equal(result.ok, true);
  assert.equal(result.updated, false);
  assert.equal(result.entry.name, "Mon preset");
  assert.deepEqual(result.entry.params, clampParams({ ...PRESETS.Braise, speed: 99 }));
  assert.equal(result.entry.params.speed, 4, "paramètres normalisés");
  assert.equal("unknown" in result.entry.params, false);

  // Le JSON stocké est bien { name, params } sous la clé dédiée.
  const stored = JSON.parse(storage.getItem(USER_PRESETS_KEY));
  assert.equal(Array.isArray(stored), true);
  assert.equal(stored.length, 1);
  assert.deepEqual(Object.keys(stored[0]).sort(), ["name", "params"]);
  assert.equal(storage.getItem(STORAGE_KEY), null, "les réglages courants ne sont pas touchés");
});

test("savePreset : même nom = mise à jour, sans doublon ni consommation de place", () => {
  const storage = fakeStorage();
  savePreset(storage, "Été", PRESETS.Braise);
  const again = savePreset(storage, "Été", { ...PRESETS.Braise, zoom: 3 });
  assert.equal(again.ok, true);
  assert.equal(again.updated, true);
  assert.equal(again.entry.params.zoom, 3);
  const list = listPresets(storage);
  assert.equal(list.length, 1);
  assert.equal(list[0].params.zoom, 3);
});

test("savePreset : nom vide, espaces seuls ou trop long refusés sans rien écrire", () => {
  const storage = fakeStorage();
  for (const name of ["", "   ", "\n\t", null, undefined, 12]) {
    const result = savePreset(storage, name, DEFAULT_PARAMS);
    assert.equal(result.ok, false, `nom ${JSON.stringify(name)} refusé`);
    assert.match(result.reason, /Nom requis/);
  }
  const tooLong = savePreset(storage, "x".repeat(41), DEFAULT_PARAMS);
  assert.equal(tooLong.ok, false);
  assert.match(tooLong.reason, /40/);
  const exact = savePreset(storage, "y".repeat(40), DEFAULT_PARAMS);
  assert.equal(exact.ok, true, "40 caractères acceptés");
  assert.equal(storage.writes, 1, "seule l'écriture valide a eu lieu");
});

test("savePreset : plafond de 20 presets", () => {
  const storage = fakeStorage();
  for (let i = 0; i < MAX_USER_PRESETS; i++) {
    const result = savePreset(storage, `P${i}`, { ...DEFAULT_PARAMS, zoom: 1 + i * 0.05 });
    assert.equal(result.ok, true, `preset ${i}`);
  }
  const overflow = savePreset(storage, "P20", DEFAULT_PARAMS);
  assert.equal(overflow.ok, false);
  assert.match(overflow.reason, /20 presets maximum/);
  assert.equal(listPresets(storage).length, 20);
  // Une mise à jour d'un nom existant reste possible au plafond.
  assert.equal(savePreset(storage, "P0", { ...DEFAULT_PARAMS, zoom: 5 }).ok, true);
  assert.equal(getPreset(storage, "P0").params.zoom, 5);
});

test("listPresets / getPreset : copies profondes, ordre d'enregistrement, lecture tolérante", () => {
  const storage = fakeStorage();
  savePreset(storage, "Un", PRESETS.Papier);
  savePreset(storage, "Deux", PRESETS.Aurore);
  const list = listPresets(storage);
  assert.deepEqual(list.map((entry) => entry.name), ["Un", "Deux"]);
  // Mutation de la copie sans effet sur le stockage.
  list[0].params.palette[0] = "#000000";
  list[0].params.zoom = 99;
  assert.deepEqual(listPresets(storage)[0], { name: "Un", params: clampParams(PRESETS.Papier) });

  assert.deepEqual(getPreset(storage, "  Deux  "), { name: "Deux", params: clampParams(PRESETS.Aurore) });
  assert.equal(getPreset(storage, "Absent"), null);
  assert.equal(getPreset(storage, ""), null);

  // Stockage corrompu ou hors schéma : listes propres, jamais d'exception.
  for (const raw of ["{", "null", "42", '{"name":"x"}', "[1,2,3]", '[{"name":"","params":{}},{"name":"ok","params":{"zoom":2}}]']) {
    assert.ok(Array.isArray(listPresets(fakeStorage({ [USER_PRESETS_KEY]: raw }))), `robuste à ${raw}`);
  }
  assert.deepEqual(listPresets(fakeStorage({ [USER_PRESETS_KEY]: "[1,2,null]" })), []);
  const recovered = listPresets(fakeStorage({ [USER_PRESETS_KEY]: '[{"name":"","params":{}},{"name":" ok ","params":{"zoom":2}},{"name":"ok","params":{"zoom":3}}]' }));
  assert.deepEqual(recovered.map((entry) => entry.name), ["ok"], "nom vide écarté, doublon fusionné");
  assert.equal(recovered[0].params.zoom, 2, "premier doublon conservé");

  // Storage absent ou qui lève.
  assert.deepEqual(listPresets(null), []);
  assert.deepEqual(listPresets({ getItem: () => { throw new Error("SecurityError"); } }), []);
  const throwing = { getItem: () => "[]", setItem: () => { throw new Error("QuotaExceededError"); } };
  assert.equal(savePreset(throwing, "Quota", DEFAULT_PARAMS).ok, false);
});

test("removePreset : supprime par nom, false sinon", () => {
  const storage = fakeStorage();
  savePreset(storage, "Un", DEFAULT_PARAMS);
  savePreset(storage, "Deux", DEFAULT_PARAMS);
  assert.equal(removePreset(storage, " Un "), true);
  assert.deepEqual(listPresets(storage).map((entry) => entry.name), ["Deux"]);
  assert.equal(removePreset(storage, "Un"), false, "déjà supprimé");
  assert.equal(removePreset(storage, ""), false);
  assert.equal(removePreset(null, "Un"), false);
  assert.equal(removePreset(storage, "Deux"), true);
  assert.deepEqual(listPresets(storage), []);
});

test("exportPresets : JSON versionné, presets complets et revalidés", () => {
  const storage = fakeStorage();
  savePreset(storage, "Été", PRESETS.Braise);
  savePreset(storage, "Hiver", PRESETS["Nuit froide"]);
  const json = exportPresets(storage);
  const parsed = JSON.parse(json);
  assert.equal(parsed.version, 2);
  assert.deepEqual(parsed.presets.map((entry) => entry.name), ["Été", "Hiver"]);
  assert.deepEqual(parsed.presets[0].params, clampParams(PRESETS.Braise));
  assert.equal(json, exportPresets(storage), "sortie déterministe");
  assert.equal(JSON.parse(exportPresets(fakeStorage())).presets.length, 0, "export vide valide");
});

test("importPresets : ajout, mise à jour, entrées invalides et plafond", () => {
  const source = fakeStorage();
  savePreset(source, "Été", PRESETS.Braise);
  savePreset(source, "Hiver", PRESETS["Nuit froide"]);
  const json = exportPresets(source);

  const target = fakeStorage();
  savePreset(target, "Hiver", PRESETS.Papier); // sera mis à jour
  const report = importPresets(target, json);
  assert.deepEqual(report, { ok: true, added: 1, updated: 1, skipped: 0, total: 2 });
  assert.deepEqual(listPresets(target).map((entry) => entry.name), ["Hiver", "Été"]);
  assert.deepEqual(getPreset(target, "Hiver").params, clampParams(PRESETS["Nuit froide"]));

  // Entrées invalides écartées, params clampés.
  const mixed = {
    presets: [
      { name: "  ", params: {} },
      { name: "x".repeat(41), params: {} },
      { name: "Sans params" },
      null,
      "texte",
      { name: "  Valide  ", params: { zoom: 99, renderMode: "ascii", asciiSize: 8 } },
    ],
  };
  const partial = importPresets(fakeStorage(), mixed);
  assert.equal(partial.ok, true);
  assert.equal(partial.added, 1);
  assert.equal(partial.skipped, 5);

  const withValid = fakeStorage();
  const mixedReport = importPresets(withValid, mixed);
  assert.equal(mixedReport.added, 1);
  const valid = getPreset(withValid, "Valide");
  assert.equal(valid.params.zoom, 6);
  assert.equal(valid.params.renderMode, "ascii");
  assert.equal(valid.params.asciiSize, 8);
  assert.equal(Object.keys(valid.params).length, 13);

  // Plafond : au-delà de 20, les nouvelles entrées sont ignorées (skipped).
  const full = fakeStorage();
  for (let i = 0; i < MAX_USER_PRESETS; i++) savePreset(full, `P${i}`, DEFAULT_PARAMS);
  const capped = importPresets(full, JSON.stringify([{ name: "Nouveau", params: DEFAULT_PARAMS }, { name: "P0", params: { zoom: 2 } }]));
  assert.equal(capped.ok, true);
  assert.equal(capped.added, 0);
  assert.equal(capped.updated, 1, "mise à jour possible même au plafond");
  assert.equal(capped.skipped, 1);
  assert.equal(capped.total, MAX_USER_PRESETS);
  assert.equal(listPresets(full).length, MAX_USER_PRESETS);
});

test("importPresets : format inattendu et JSON illisible", () => {
  const storage = fakeStorage();
  savePreset(storage, "Garde", DEFAULT_PARAMS);
  const bad = importPresets(storage, "{ pas du json");
  assert.equal(bad.ok, false);
  assert.match(bad.error, /illisible/);
  assert.equal(bad.total, 1);
  for (const input of ["42", '"texte"', '{"version":2}', "null"]) {
    const report = importPresets(storage, input);
    assert.equal(report.ok, false, `${input} refusé`);
    assert.match(report.error, /Format inattendu/);
  }
  assert.deepEqual(listPresets(storage).map((entry) => entry.name), ["Garde"], "stockage intact");
  // Un tableau directement (sans enveloppe) est accepté.
  assert.equal(importPresets(storage, JSON.stringify([{ name: "Nu", params: { zoom: 1.5 } }])).added, 1);
  assert.equal(getPreset(storage, "Nu").params.zoom, 1.5);
});

test("createUserPresets : façade list/save/remove/export/import sur un storage factice", () => {
  const storage = fakeStorage();
  const presets = createUserPresets(storage);
  assert.deepEqual(presets.list(), []);
  const saved = presets.save("Façade", { ...PRESETS.Terminal, zoom: 2 });
  assert.equal(saved.ok, true);
  assert.equal(presets.list().length, 1);
  assert.equal(presets.get("Façade").params.zoom, 2);
  const json = presets.export();
  assert.equal(presets.remove("Façade"), true);
  assert.deepEqual(presets.list(), []);
  assert.equal(presets.import(json).added, 1);
  assert.equal(presets.list()[0].name, "Façade");
  const entries = Object.keys(presets).sort();
  for (const key of ["export", "import", "list", "remove", "save"]) {
    assert.ok(entries.includes(key), `méthode ${key}`);
  }
});
