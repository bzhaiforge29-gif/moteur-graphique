// Modèle de l'interface : libellés français exacts, ids de contrôles, valeurs affichées,
// tirage aléatoire cohérent, persistance localStorage et nom de fichier d'export.
// Module pur (aucun accès DOM) : testable directement sous `node --test`.

import { BAYER_SIZES, DEFAULT_PARAMS, PARAM_SCHEMA, clampParams } from "./params.js";

// Libellés affichés par le panneau, dans l'ordre de PARAM_SCHEMA.
export const UI_LABELS = {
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
};

// Libellé de l'entrée « réglages manuels » du sélecteur de presets.
export const PRESET_CUSTOM_LABEL = "Personnalisé";

// Couleur ajoutée par le bouton « + Ajouter une couleur » (gris neutre, modifiable ensuite).
export const PALETTE_ADD_COLOR = "#7d8492";

export const STORAGE_KEY = "moteur-graphique:params:v1";

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

// Id du contrôle du paramètre `key` (les 8 ids sont stables : tests et libellés `for`).
export function controlId(key) {
  return `param-${key}`;
}

// Id de l'élément <output> qui affiche la valeur numérique d'un slider.
export function valueId(key) {
  return `value-${key}`;
}

// Valeur affichée avec le nombre de décimales juste nécessaire pour représenter le pas
// (1 → 0, 0.1 → 1, 0.01 et 0.05 → 2 : un pas de 0.05 a besoin de 2 décimales).
export function formatValue(key, value) {
  const schema = PARAM_SCHEMA[key];
  const n = Number(value);
  if (!schema || schema.type !== "range") return String(value);
  let decimals = 0;
  while (decimals < 3 && Math.abs(schema.step * 10 ** decimals - Math.round(schema.step * 10 ** decimals)) > 1e-9) {
    decimals++;
  }
  return (Number.isFinite(n) ? n : schema.default).toFixed(decimals);
}

// Horodatage local compact : moteur-graphique-AAAAMMJJ-HHmmss.png
export function exportFilename(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const jour = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const heure = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `moteur-graphique-${jour}-${heure}.png`;
}

// Horodatage local compact pour l'export des presets personnalisés :
// moteur-graphique-presets-AAAAMMJJ-HHmmss.json
export function presetsFilename(date = new Date()) {
  return `moteur-graphique-presets-${exportFilename(date).slice("moteur-graphique-".length).replace(/\.png$/, ".json")}`;
}

// localStorage peut lever (mode privé, iframe sans origine) : on renvoie null au lieu de jeter.
export function defaultStorage() {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

// Derniers réglages enregistrés ; toute sauvegarde absente, illisible ou hors bornes
// retombe sur DEFAULT_PARAMS sans jamais empêcher le premier rendu.
export function loadStoredParams(storage) {
  const fallback = clampParams(DEFAULT_PARAMS);
  try {
    if (!storage || typeof storage.getItem !== "function") return fallback;
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fallback;
    return clampParams({ ...fallback, ...parsed });
  } catch {
    return fallback;
  }
}

export function saveStoredParams(storage, params) {
  try {
    if (!storage || typeof storage.setItem !== "function") return false;
    storage.setItem(STORAGE_KEY, JSON.stringify(clampParams(params)));
    return true;
  } catch {
    return false;
  }
}

// ——— Palette ————————————————————————————————————————————————————————————————

export function addPaletteColor(palette, color = PALETTE_ADD_COLOR) {
  const current = Array.isArray(palette) ? [...palette] : [];
  if (current.length >= PARAM_SCHEMA.palette.max) return current;
  if (typeof color !== "string" || !HEX_RE.test(color.trim())) return current;
  return [...current, color.trim().toLowerCase()];
}

export function removePaletteColor(palette, index) {
  const current = Array.isArray(palette) ? [...palette] : [];
  if (current.length <= PARAM_SCHEMA.palette.min) return current;
  if (!Number.isInteger(index) || index < 0 || index >= current.length) return current;
  current.splice(index, 1);
  return current;
}

// ——— Couleurs et tirage aléatoire ————————————————————————————————————————————

// HSL (h en degrés, s et l dans 0..1) → #rrggbb.
export function hslToHex(h, s, l) {
  const hue = ((Number(h) % 360) + 360) % 360;
  const sat = clamp01(Number(s));
  const light = clamp01(Number(l));
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const to = (v) => Math.round(clamp01(v + m) * 255).toString(16).padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

// Paramètres cohérents : palette construite sur une teinte de base avec rampe de clarté
// monotone (3 à 5 arrêts, du plus sombre au plus clair), le reste dans des plages
// restreintes autour des défauts pour rester lisible à l'image.
// v2 : `zoom` vise 0.7–2.4 et `noiseScale` est tiré proportionnellement au zoom — la
// fréquence de bruit effective vaut noiseScale / zoom, donc la fréquence reste dans la
// même plage à zoom élevé (SPEC-V2.md §1, interaction noiseScale/zoom).
export function randomParams(rng = Math.random) {
  const rand = typeof rng === "function" ? rng : Math.random;
  const between = (min, max) => min + (max - min) * rand();
  const round2 = (v) => Math.round(v * 100) / 100;
  const roundStep = (v, step) => Math.round(v / step) * step;

  const baseHue = between(0, 360);
  const scheme = Math.trunc(between(0, 3)) % 3; // 0 = analogue, 1 = complémentaire, 2 = triadique
  const count = 3 + (Math.trunc(between(0, 3)) % 3); // 3, 4 ou 5 arrêts
  const saturation = between(0.45, 0.85);
  const lowLight = between(0.05, 0.12);
  const highLight = between(0.88, 0.97);

  const palette = [];
  for (let i = 0; i < count; i++) {
    const f = count === 1 ? 0 : i / (count - 1);
    const light = lowLight + (highLight - lowLight) * f;
    let hue = baseHue + (f - 0.5) * 70; // analogue
    if (scheme === 1) hue = baseHue + (i % 2 ? 180 : 0);
    else if (scheme === 2) hue = baseHue + i * 120;
    palette.push(hslToHex(hue, saturation - 0.15 * f, light));
  }

  const zoom = roundStep(between(0.7, 2.4), 0.05);
  const symmetryOptions = PARAM_SCHEMA.symmetry.options;

  return clampParams({
    palette,
    speed: round2(between(0.4, 1.8)),
    noiseScale: round2(Math.min(12, between(1.5, 7) * zoom)),
    bloomIntensity: round2(between(0.3, 1.1)),
    bayerSize: BAYER_SIZES[Math.trunc(between(0, BAYER_SIZES.length)) % BAYER_SIZES.length],
    ditherAmount: round2(between(0.5, 1)),
    grainIntensity: round2(between(0.15, 0.45)),
    gradientDistortion: round2(between(0.2, 1.6)),
    zoom: round2(zoom),
    rotation: Math.trunc(between(0, 360)) % 360,
    // v2.0.1 : l'aléatoire ne bascule pas les toggles (Stop rotation et Flou restent
    // faux) ; les deux sliders du flou sont tirés pour être prêts si on active le flou.
    stopRotation: false,
    symmetry: symmetryOptions[Math.trunc(between(0, symmetryOptions.length)) % symmetryOptions.length],
    // Mode d'affichage : l'aléatoire ne tire pas le mode (le panneau conserve celui
    // choisi par l'utilisateur) ; asciiSize est tiré dans 8..16 pour rester cohérent si
    // l'on passe ensuite en mode ASCII.
    renderMode: "dither",
    asciiSize: 8 + (Math.trunc(between(0, 9)) % 9),
    blurEnabled: false,
    blurAmount: round2(between(0.2, 0.9)),
    blurOpacity: round2(between(0.2, 0.9)),
  });
}
