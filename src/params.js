// Modèle de paramètres du moteur : bornes, valeurs par défaut, presets, normalisation.
// Interfaces stables : PARAM_SCHEMA, BAYER_SIZES, SYMMETRY_OPTIONS, RENDER_MODES,
// DEFAULT_PARAMS, PRESETS, ROTATION_SPEED, rotationPhaseStep(dt, stop),
// clampParams(p), rotationRadians(deg), symmetryIndex(name).

export const BAYER_SIZES = [2, 4, 8, 16];

// Convention v2 (SPEC-V2.md §2) : « miroir H » = gauche↔droite (repli sur x),
// « miroir V » = haut↔bas (repli sur y). Ne pas inverser.
export const SYMMETRY_OPTIONS = ["aucune", "miroir H", "miroir V", "quatre"];

// Modes de rendu (SPEC-V2.md §3) : « dither » = v1 strictement inchangé (passe finale
// WebGL), « ascii » = grille de glyphes sur un overlay 2D au-dessus du canvas.
export const RENDER_MODES = ["dither", "ascii"];

// Code entier transmis à l'uniform uSymmetry (0..3, ordre de SYMMETRY_OPTIONS).
const SYMMETRY_CODES = { aucune: 0, "miroir H": 1, "miroir V": 2, quatre: 3 };

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export const DEFAULT_PALETTE = ["#0b0f1a", "#1f3b6b", "#e08b4a", "#f7f1d8"];

// Ordre = ordre d'affichage du panneau.
export const PARAM_SCHEMA = {
  palette: {
    type: "palette",
    label: "Palette",
    min: 2,
    max: 6,
    step: 1,
    default: DEFAULT_PALETTE,
  },
  speed: { type: "range", label: "Vitesse", min: 0, max: 4, step: 0.01, default: 1 },
  noiseScale: { type: "range", label: "Échelle du bruit", min: 0.5, max: 12, step: 0.1, default: 3 },
  bloomIntensity: { type: "range", label: "Bloom", min: 0, max: 2, step: 0.01, default: 0.6 },
  bayerSize: {
    type: "select",
    label: "Matrice de Bayer",
    options: BAYER_SIZES,
    min: 2,
    max: 16,
    step: 1,
    default: 8,
  },
  ditherAmount: { type: "range", label: "Dithering", min: 0, max: 1, step: 0.01, default: 0.7 },
  grainIntensity: { type: "range", label: "Grain", min: 0, max: 1, step: 0.01, default: 0.25 },
  gradientDistortion: { type: "range", label: "Déformation", min: 0, max: 2, step: 0.01, default: 0.5 },
  // ——— v2 : réglages du champ (SPEC-V2.md §0–§2) ———
  zoom: { type: "range", label: "Zoom", min: 0.5, max: 6, step: 0.05, default: 1 },
  rotation: { type: "range", label: "Rotation", min: 0, max: 360, step: 1, default: 17 },
  // v2.0.1 : fige la rotation automatique du champ (la phase reprend au dégel, sans saut).
  stopRotation: { type: "toggle", label: "Stop rotation", default: false },
  symmetry: {
    type: "select",
    label: "Symétrie",
    options: SYMMETRY_OPTIONS,
    default: "aucune",
  },
  // ——— v2 : mode d'affichage (SPEC-V2.md §0, §3) ———
  renderMode: {
    type: "select",
    label: "Mode de rendu",
    options: RENDER_MODES,
    default: "dither",
  },
  asciiSize: { type: "range", label: "Taille ASCII", min: 6, max: 24, step: 1, default: 10 },
  // ——— v2.0.1 : flou du rendu (recomposé par-dessus l'image nette) ———
  blurEnabled: { type: "toggle", label: "Flou", default: false },
  blurAmount: { type: "range", label: "Intensité du flou", min: 0, max: 1, step: 0.01, default: 0.5 },
  blurOpacity: { type: "range", label: "Transparence du flou", min: 0, max: 1, step: 0.01, default: 0.5 },
};

export const DEFAULT_PARAMS = {
  palette: [...DEFAULT_PALETTE],
  speed: 1.0,
  noiseScale: 3.0,
  bloomIntensity: 0.6,
  bayerSize: 8,
  ditherAmount: 0.7,
  grainIntensity: 0.25,
  gradientDistortion: 0.5,
  zoom: 1.0,
  rotation: 17,
  stopRotation: false,
  symmetry: "aucune",
  renderMode: "dither",
  asciiSize: 10,
  blurEnabled: false,
  blurAmount: 0.5,
  blurOpacity: 0.5,
};

// 5 presets repris de la spec (ALGORITHMES.md §8, valeurs v2 SPEC-V2.md §6 :
// « Terminal 1-bit » passe en mode ASCII taille 8, les quatre autres restent en dither).
export const PRESETS = {
  "Terminal 1-bit": {
    palette: ["#060a06", "#57ff8a"],
    speed: 0.8,
    noiseScale: 5.0,
    bloomIntensity: 0.9,
    bayerSize: 4,
    ditherAmount: 1.0,
    grainIntensity: 0.3,
    gradientDistortion: 0.4,
    zoom: 1.2,
    rotation: 0,
    stopRotation: false,
    symmetry: "aucune",
    renderMode: "ascii",
    asciiSize: 8,
    blurEnabled: false,
    blurAmount: 0.5,
    blurOpacity: 0.5,
  },
  Braise: {
    palette: ["#14060a", "#7a1f0a", "#ff7a1a", "#ffe6a0"],
    speed: 1.2,
    noiseScale: 2.5,
    bloomIntensity: 0.8,
    bayerSize: 8,
    ditherAmount: 0.75,
    grainIntensity: 0.35,
    gradientDistortion: 1.1,
    zoom: 1.15,
    rotation: 30,
    stopRotation: false,
    symmetry: "aucune",
    renderMode: "dither",
    asciiSize: 10,
    blurEnabled: false,
    blurAmount: 0.5,
    blurOpacity: 0.5,
  },
  "Nuit froide": {
    palette: ["#05070f", "#12203f", "#2f5d8a", "#7fb2c9", "#dfeef2"],
    speed: 0.6,
    noiseScale: 6.0,
    bloomIntensity: 0.5,
    bayerSize: 16,
    ditherAmount: 0.65,
    grainIntensity: 0.2,
    gradientDistortion: 0.8,
    zoom: 1.3,
    rotation: 100,
    stopRotation: false,
    symmetry: "miroir H",
    renderMode: "dither",
    asciiSize: 10,
    blurEnabled: false,
    blurAmount: 0.5,
    blurOpacity: 0.5,
  },
  Papier: {
    palette: ["#3a3428", "#b8a98a", "#f2ead8"],
    speed: 0.5,
    noiseScale: 1.8,
    bloomIntensity: 0.15,
    bayerSize: 8,
    ditherAmount: 0.9,
    grainIntensity: 0.45,
    gradientDistortion: 0.2,
    zoom: 1,
    rotation: 17,
    stopRotation: false,
    symmetry: "quatre",
    renderMode: "dither",
    asciiSize: 10,
    blurEnabled: false,
    blurAmount: 0.5,
    blurOpacity: 0.5,
  },
  Aurore: {
    palette: ["#0b0620", "#2a1a5e", "#7b2b6b", "#e0525e", "#ffb86b", "#f4f4c0"],
    speed: 1.0,
    noiseScale: 3.2,
    bloomIntensity: 0.7,
    bayerSize: 8,
    ditherAmount: 0.8,
    grainIntensity: 0.22,
    gradientDistortion: 1.4,
    zoom: 0.9,
    rotation: 200,
    stopRotation: false,
    symmetry: "miroir V",
    renderMode: "dither",
    asciiSize: 10,
    blurEnabled: false,
    blurAmount: 0.5,
    blurOpacity: 0.5,
  },
};

function clampNumber(value, min, max, fallback) {
  const n = typeof value === "number" ? value : Number.parseFloat(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

// Taille de Bayer ramenée à la plus proche valeur de BAYER_SIZES (égalité → la plus petite).
function snapBayerSize(value, fallback) {
  const n = typeof value === "number" ? value : Number.parseFloat(value);
  if (!Number.isFinite(n)) return fallback;
  let best = BAYER_SIZES[0];
  for (const size of BAYER_SIZES) {
    if (Math.abs(size - n) < Math.abs(best - n)) best = size;
  }
  return best;
}

// Palette : 2 à 6 couleurs #rrggbb (minuscules), entrées invalides ignorées.
function clampPalette(value, fallback = DEFAULT_PALETTE) {
  const list = Array.isArray(value) ? value : [];
  const out = [];
  for (const entry of list) {
    if (typeof entry !== "string") continue;
    const hex = entry.trim();
    if (!HEX_RE.test(hex)) continue;
    out.push(hex.toLowerCase());
    if (out.length === 6) break;
  }
  if (out.length < 2) return [...fallback];
  return out;
}

// Select texte : valeur hors options (ou non textuelle) → défaut du schéma.
function clampEnum(value, options, fallback) {
  return typeof value === "string" && options.includes(value) ? value : fallback;
}

// Toggle : seul un booléen strict est accepté, toute autre valeur → défaut du schéma.
function clampBool(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

// Vitesse angulaire de la rotation automatique du champ (rad par seconde de temps
// scène), identique au 0.6 · T de la v2.0.0 : à stopRotation = false le rendu est
// inchangé, à stopRotation = true la phase cesse d'avancer.
export const ROTATION_SPEED = 0.6;

// Pas de phase de rotation pour un intervalle de temps scène dtScene (s) :
// 0 quand stopRotation est vrai (la phase se fige), ROTATION_SPEED · dtScene sinon.
export function rotationPhaseStep(dtScene, stopRotation) {
  if (stopRotation === true) return 0;
  const dt = typeof dtScene === "number" ? dtScene : Number.parseFloat(dtScene);
  if (!Number.isFinite(dt) || dt <= 0) return 0;
  return ROTATION_SPEED * dt;
}

// Degrés (params) → radians (uniform uRotation) : rotationRadians(17) ≈ 0.29671.
export function rotationRadians(degrees = DEFAULT_PARAMS.rotation) {
  const n = typeof degrees === "number" ? degrees : Number.parseFloat(degrees);
  if (!Number.isFinite(n)) return (DEFAULT_PARAMS.rotation * Math.PI) / 180;
  return (n * Math.PI) / 180;
}

// Nom de symétrie → code entier de l'uniform uSymmetry (0 aucune, 1 miroir H,
// 2 miroir V, 3 quatre) ; toute valeur inconnue vaut 0.
export function symmetryIndex(name) {
  const code = SYMMETRY_CODES[name];
  return typeof code === "number" ? code : SYMMETRY_CODES.aucune;
}

// Retourne un objet complet à 17 clés, sans muter l'entrée.
export function clampParams(p = {}) {
  const src = p && typeof p === "object" ? p : {};
  const out = {};
  for (const [key, schema] of Object.entries(PARAM_SCHEMA)) {
    const raw = src[key];
    if (schema.type === "palette") {
      out[key] = clampPalette(raw);
    } else if (schema.type === "toggle") {
      out[key] = clampBool(raw, schema.default);
    } else if (schema.type === "select" && typeof schema.default === "string") {
      out[key] = clampEnum(raw, schema.options, schema.default);
    } else if (key === "bayerSize") {
      out[key] = snapBayerSize(raw, schema.default);
    } else {
      out[key] = clampNumber(raw, schema.min, schema.max, schema.default);
    }
  }
  return out;
}
