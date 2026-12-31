// Mode ASCII (SPEC-V2.md §3) : partie pure, testable sous `node --test`.
// Rampe de glyphes, index de glyphe par cellule (réutilise le dithering de bayer.js),
// géométrie de la grille (colonnes × rangées, pas, résolution de l'overlay), cadence
// adaptative et couleur du glyphe (réutilise mapPalette de palette.js).
// Le tracé (fillText sur l'overlay 2D) reste dans engine.js.

import { bayerAt, ditherIndex } from "./bayer.js";
import { mapPalette } from "./palette.js";

// 10 glyphes, index 0 = vide (on ne trace rien : ~25 % de gain) ; du plus sombre au plus clair.
export const ASCII_RAMP = " .:-=+*#%@";

// Plafond de cellules : au-delà, la cellule et l'avance sont agrandies de √(cells / max).
export const ASCII_MAX_CELLS = 60000;

// Pile monospace système (spécifiée par la spec : aucune dépendance, police système).
export const ASCII_FONT_STACK = 'ui-monospace, "DejaVu Sans Mono", Menlo, Consolas, monospace';

// Bornes de la cadence adaptative (ms) : le texte n'a pas besoin de 60 i/s.
export const ASCII_INTERVAL_MIN = 50;
export const ASCII_INTERVAL_MAX = 500;

// 2 × cellules × 0.0015 ms, borné : 15 336 cellules → 50 ms (20 i/s),
// 51 000 cellules → 153 ms (6.5 i/s).
export function asciiFrameInterval(cells) {
  const n = Number.isFinite(cells) && cells > 0 ? cells : 0;
  const raw = 2 * n * 0.0015;
  return Math.min(ASCII_INTERVAL_MAX, Math.max(ASCII_INTERVAL_MIN, raw));
}

// Police de l'overlay pour une taille de cellule en px CSS.
export function asciiFont(px) {
  const n = Number.isFinite(px) && px > 0 ? px : 10;
  return `${n}px ${ASCII_FONT_STACK}`;
}

// Index de palette après dithering : même formule que le mode dither (bayer.js),
// appliquée à la longueur de la rampe. `threshold` = bayerAt(matrix, bayerSize, col, j),
// `ditherAmount` = amplitude du jitter de cellule (0 = aplat, 1 = trame).
export function asciiGlyphIndex(t, threshold, ditherAmount, ramp = ASCII_RAMP) {
  const length = typeof ramp === "string" ? ramp.length : Math.max(1, Math.trunc(ramp) || 1);
  return ditherIndex(t, threshold, ditherAmount, length);
}

// Glyphe (caractère) de la cellule ; index 0 → espace.
export function asciiGlyph(t, threshold, ditherAmount, ramp = ASCII_RAMP) {
  const text = typeof ramp === "string" ? ramp : ASCII_RAMP;
  const i = asciiGlyphIndex(t, threshold, ditherAmount, text);
  return text[i] ?? "";
}

// Couleur du glyphe : mapPalette(t, palette) → `rgb(r,g,b)` (mêmes couleurs que le
// mode dither, en sRGB 8 bits).
export function asciiColorCss(t, palette) {
  const [r, g, b] = mapPalette(t, palette);
  return `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`;
}

// Niveaux de t lus dans la cible « cellule » : un octet (RGBA8) par cellule.
export const ASCII_COLOR_LEVELS = 256;

// Table de couleurs précalculée : les 256 niveaux d'octet lus dans la passe cellule →
// chaîne CSS. Une passe cellule ne produit que 256 valeurs de t distinctes, donc la
// table remplace un mapPalette + une concaténation de chaîne par cellule par une
// simple lecture de tableau (une table par palette, pas par frame).
export function asciiColorTable(palette) {
  const table = new Array(ASCII_COLOR_LEVELS);
  for (let k = 0; k < ASCII_COLOR_LEVELS; k++) table[k] = asciiColorCss(k / 255, palette);
  return table;
}

// Index de glyphe pour un octet t (0..255) : exactement asciiGlyphIndex(k / 255, …)
// sans conversion préalable — mêmes flottants, même ordre d'opérations que
// ditherIndex, donc résultat bit à bit identique (voir tests/ascii.test.js).
export function asciiGlyphIndexByte(tByte, threshold, ditherAmount, ramp = ASCII_RAMP) {
  const length = typeof ramp === "string" ? ramp.length : Math.max(1, Math.trunc(ramp) || 1);
  if (length === 1) return 0;
  const tt = Math.min(1, Math.max(0, Number.isFinite(tByte) ? tByte / 255 : 0));
  const B = Number.isFinite(threshold) ? threshold : 0.5;
  const amount = Math.min(1, Math.max(0, Number.isFinite(ditherAmount) ? ditherAmount : 0));
  const raw = Math.floor(tt * (length - 1) + (B - 0.5) * amount);
  return Math.min(length - 1, Math.max(0, raw));
}

// Seaux du tracé regroupé : une clé (glyphe, octet t) par cellule non vide.
export const ASCII_BUCKET_COUNT = ASCII_RAMP.length * ASCII_COLOR_LEVELS;

export function asciiCellKey(glyphIndex, tByte) {
  return (glyphIndex << 8) | (tByte & 255);
}

// Seuils de Bayer de la grille, précalculés une fois pour toutes dans l'ordre de
// balayage du tracé (rangée écran j puis colonne) : profondeur cols × rows, valeur
// strictement identique à bayerAt(matrix, bayerSize, col, j) (Float64, aucun arrondi).
export function asciiThresholdTable(matrix, bayerSize, cols, rows) {
  const n = Number.isInteger(bayerSize) && bayerSize > 0 ? bayerSize : matrix ? matrix.length : 1;
  const cols_ = Math.max(0, Math.trunc(cols) || 0);
  const rows_ = Math.max(0, Math.trunc(rows) || 0);
  const base = new Float64Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) base[y * n + x] = bayerAt(matrix, n, x, y);
  }
  const out = new Float64Array(cols_ * rows_);
  for (let j = 0; j < rows_; j++) {
    const rowOff = (j % n) * n;
    const off = j * cols_;
    for (let col = 0; col < cols_; col++) out[off + col] = base[rowOff + (col % n)];
  }
  return out;
}

// Fond de la vue ASCII : arrêt le plus sombre de la palette.
export function asciiBackground(palette) {
  return Array.isArray(palette) && typeof palette[0] === "string" ? palette[0] : "#000000";
}

// Décalage (en octets) de la cellule (col, j) dans le tampon de readPixels : l'origine
// WebGL est en bas, donc la ligne écran j (0 = haut) est la ligne GL (rows − 1 − j).
export function asciiCellOffset(col, j, cols, rows) {
  return ((rows - 1 - j) * cols + col) * 4;
}

// Géométrie de la grille en px CSS (le DPR ne change que la résolution de l'overlay,
// pas la grille) : cols = ⌊cssW / avance⌋, rows = ⌊cssH / taille⌋, puis agrandissement
// de la cellule de √(cells / maxCells) si la grille dépasse le plafond.
// `advance` = largeur mesurée d'un caractère monospace (« M ») à la taille de cellule.
export function asciiGrid({
  cssWidth,
  cssHeight,
  fontSize,
  advance,
  dpr = 1,
  maxCells = ASCII_MAX_CELLS,
}) {
  const w = Math.max(1, Number.isFinite(cssWidth) ? cssWidth : 1);
  const h = Math.max(1, Number.isFinite(cssHeight) ? cssHeight : 1);
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const cap = Number.isFinite(maxCells) && maxCells >= 1 ? maxCells : ASCII_MAX_CELLS;
  let size = Math.max(1, Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 10);
  let adv = Math.max(0.1, Number.isFinite(advance) && advance > 0 ? advance : size * 0.6);
  let cols = Math.max(1, Math.floor(w / adv));
  let rows = Math.max(1, Math.floor(h / size));
  let scaled = false;
  if (cols * rows > cap) {
    const f = Math.sqrt((cols * rows) / cap);
    size *= f;
    adv *= f;
    cols = Math.max(1, Math.floor(w / adv));
    rows = Math.max(1, Math.floor(h / size));
    scaled = true;
    // Arrondis : on garantit le plafond coûte que coûte (rows puis cols).
    if (cols * rows > cap && rows > 1) rows = Math.max(1, Math.floor(cap / cols));
    if (cols * rows > cap) cols = Math.max(1, Math.floor(cap / rows));
  }
  return {
    cols,
    rows,
    cells: cols * rows,
    fontSize: size,
    advance: adv,
    pitchX: w / cols,
    pitchY: h / rows,
    dpr: ratio,
    overlayWidth: Math.max(1, Math.round(w * ratio)),
    overlayHeight: Math.max(1, Math.round(h * ratio)),
    scaled,
  };
}
