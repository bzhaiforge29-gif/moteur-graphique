// Conversions hexadécimal ↔ sRGB 0..1 et palette multi-arrêts (interpolation linéaire sRGB,
// identique à la passe finale du shader : voir ALGORITHMES.md §4).

const HEX_RE = /^#([0-9a-fA-F]{6})$/;

export function hexToRgb(hex) {
  const match = typeof hex === "string" ? HEX_RE.exec(hex.trim()) : null;
  if (!match) throw new TypeError(`hexToRgb : couleur invalide (${hex})`);
  const n = Number.parseInt(match[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgbToHex(rgb) {
  if (!Array.isArray(rgb) || rgb.length < 3) {
    throw new TypeError("rgbToHex : attendu un triplet [r,g,b]");
  }
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const v = Number(rgb[i]);
    const c = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
    parts.push(Math.round(c * 255).toString(16).padStart(2, "0"));
  }
  return `#${parts.join("")}`;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function toRgb(stop) {
  if (Array.isArray(stop)) return [clamp01(Number(stop[0]) || 0), clamp01(Number(stop[1]) || 0), clamp01(Number(stop[2]) || 0)];
  return hexToRgb(stop);
}

// t ∈ [0,1] mappé sur la palette (2 à 6 arrêts) ; t hors bornes est écrêté.
export function mapPalette(t, palette) {
  if (!Array.isArray(palette) || palette.length === 0) {
    throw new TypeError("mapPalette : palette vide ou invalide");
  }
  const stops = palette.map(toRgb);
  if (stops.length === 1) return stops[0].slice();
  const raw = Number(t);
  const u = clamp01(Number.isFinite(raw) ? raw : 0) * (stops.length - 1);
  const last = stops.length - 1;
  if (u >= last) return stops[last].slice();
  const i = Math.floor(u);
  const f = u - i;
  if (f === 0) return stops[i].slice();
  const a = stops[i];
  const b = stops[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}
