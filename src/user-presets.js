// Presets personnalisés : stockage localStorage dédié, indépendant des réglages
// courants (STORAGE_KEY). Structure : [{ name, params }], 20 presets au plus, nom
// de 1 à 40 caractères. Module pur : le storage est injecté (localStorage ou factice).
// Interfaces : USER_PRESETS_KEY, MAX_USER_PRESETS, MAX_PRESET_NAME, normalizePresetName,
// listPresets, getPreset, savePreset, removePreset, exportPresets, importPresets,
// createUserPresets(storage).

import { clampParams } from "./params.js";

export const USER_PRESETS_KEY = "moteur-graphique:presets:v2";
export const MAX_USER_PRESETS = 20;
export const MAX_PRESET_NAME = 40;

// Nom affichable : espaces de début/fin retirés et suites d'espaces réduites à un seul.
export function normalizePresetName(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim();
}

function readEntries(storage) {
  try {
    if (!storage || typeof storage.getItem !== "function") return [];
    const raw = storage.getItem(USER_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sanitizeEntries(parsed);
  } catch {
    return [];
  }
}

// Liste brute → presets valides. Un nom vide, trop long ou en double (le premier gagne)
// est écarté ; les paramètres sont normalisés par clampParams.
function sanitizeEntries(list) {
  const out = [];
  for (const item of list) {
    if (out.length >= MAX_USER_PRESETS) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const name = normalizePresetName(item.name);
    if (!name || name.length > MAX_PRESET_NAME) continue;
    if (out.some((entry) => entry.name === name)) continue;
    out.push({ name, params: clampParams(item.params) });
  }
  return out;
}

function writeEntries(storage, entries) {
  try {
    if (!storage || typeof storage.setItem !== "function") return false;
    storage.setItem(USER_PRESETS_KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

function cloneEntry(entry) {
  return { name: entry.name, params: { ...entry.params, palette: [...entry.params.palette] } };
}

// Presets personnalisés enregistrés, dans l'ordre d'enregistrement (copies profondes).
export function listPresets(storage) {
  return readEntries(storage).map(cloneEntry);
}

// Preset par nom, ou null.
export function getPreset(storage, name) {
  const clean = normalizePresetName(name);
  if (!clean) return null;
  const found = readEntries(storage).find((entry) => entry.name === clean);
  return found ? cloneEntry(found) : null;
}

// Enregistre un preset : remplace l'entrée de même nom, sinon ajoute (20 max).
export function savePreset(storage, name, params) {
  const clean = normalizePresetName(name);
  if (!clean) return { ok: false, reason: "Nom requis (1 à 40 caractères)." };
  if (clean.length > MAX_PRESET_NAME) {
    return { ok: false, reason: `Nom trop long (${MAX_PRESET_NAME} caractères maximum).` };
  }
  const entries = readEntries(storage);
  const entry = { name: clean, params: clampParams(params) };
  const index = entries.findIndex((item) => item.name === clean);
  let updated = false;
  if (index >= 0) {
    entries[index] = entry;
    updated = true;
  } else if (entries.length >= MAX_USER_PRESETS) {
    return { ok: false, reason: `${MAX_USER_PRESETS} presets maximum : supprimez-en un d'abord.` };
  } else {
    entries.push(entry);
  }
  if (!writeEntries(storage, entries)) return { ok: false, reason: "Enregistrement impossible." };
  return { ok: true, entry: cloneEntry(entry), updated };
}

// Supprime le preset de ce nom ; false s'il n'existait pas.
export function removePreset(storage, name) {
  const clean = normalizePresetName(name);
  if (!clean) return false;
  const entries = readEntries(storage);
  const next = entries.filter((entry) => entry.name !== clean);
  if (next.length === entries.length) return false;
  return writeEntries(storage, next);
}

// JSON prêt à écrire dans un fichier : { version: 2, presets: [...] }.
export function exportPresets(storage) {
  return JSON.stringify({ version: 2, presets: readEntries(storage) }, null, 2);
}

// Importe un JSON (texte, tableau déjà analysé ou objet { presets }). Les entrées
// valides remplacent celles de même nom, les autres sont ajoutées dans la limite de 20.
// Retourne le bilan : { ok, added, updated, skipped, total, error? }.
export function importPresets(storage, input) {
  const entries = readEntries(storage);
  const summary = { ok: false, added: 0, updated: 0, skipped: 0, total: entries.length };
  let source = input;
  if (typeof source === "string") {
    try {
      source = JSON.parse(source);
    } catch {
      return { ...summary, error: "Fichier JSON illisible." };
    }
  }
  if (source && typeof source === "object" && !Array.isArray(source)) source = source.presets;
  if (!Array.isArray(source)) return { ...summary, error: "Format inattendu : tableau de presets attendu." };

  for (const item of source) {
    const name = item && typeof item === "object" ? normalizePresetName(item.name) : "";
    if (!name || name.length > MAX_PRESET_NAME || !item.params || typeof item.params !== "object") {
      summary.skipped++;
      continue;
    }
    const index = entries.findIndex((entry) => entry.name === name);
    if (index >= 0) {
      entries[index] = { name, params: clampParams(item.params) };
      summary.updated++;
    } else if (entries.length >= MAX_USER_PRESETS) {
      summary.skipped++;
    } else {
      entries.push({ name, params: clampParams(item.params) });
      summary.added++;
    }
  }
  if (!writeEntries(storage, entries)) return { ...summary, error: "Enregistrement impossible." };
  return { ...summary, ok: true, total: entries.length };
}

// Façade orientée objet : list/save/remove/export/import sur un storage donné.
export function createUserPresets(storage) {
  return {
    list: () => listPresets(storage),
    get: (name) => getPreset(storage, name),
    save: (name, params) => savePreset(storage, name, params),
    remove: (name) => removePreset(storage, name),
    export: () => exportPresets(storage),
    import: (input) => importPresets(storage, input),
  };
}
