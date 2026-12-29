// Shaders GLSL ES 3.00 du pipeline multi-passes (voir ALGORITHMES.md §0, §5, §6).
//   ① SCENE_SHADER   : champ gradient animé + fBm + déformation du domaine
//                      → rgb = couleur continue de la rampe, a = t ∈ [0,1]
//   ② BRIGHT_SHADER  : bright-pass sur t (seuil 0.60, genou 0.05) vers une cible ½ résolution
//   ③–⑥ BLUR_SHADER  : flou gaussien séparable 9 prises (σ = 2.5), H puis V, 2 itérations
//   ⑦ FRAGMENT_SHADER: passe finale — t′ = t + bloom × bloomIntensity, dithering de Bayer sur
//                      l'index, palette, grain, encodage gamma
//   ⑧ CELL_SHADER    : passe « cellule » du mode ASCII (SPEC-V2.md §3) — cible cols×rows,
//                      relit t après bloom au centre de chaque cellule

export const MAX_PALETTE_STOPS = 6;
export const BAYER_MATRIX_UNIFORM_MAX = 256; // 16 × 16
export const BLOOM_THRESHOLD = 0.6;
export const BLOOM_KNEE = 0.05;
export const BLOOM_BLUR_ITERATIONS = 2; // H puis V, deux fois

export const VERTEX_SHADER = `#version 300 es
// Triangle plein écran sans tampon : 3 sommets couvrant [-1,1]².
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

// ——— ① Passe scène ————————————————————————————————————————————————————
export const SCENE_SHADER = `#version 300 es
precision highp float;
precision highp int;

uniform vec2  uResolution;
uniform float uTime;               // T : temps scène accumulé (s)
uniform float uNoiseScale;
uniform float uGradientDistortion;
uniform vec3  uPalette[6];
uniform int   uPaletteCount;
uniform float uZoom;               // 0.5..6 : p /= zoom (zoom > 1 grossit le motif)
uniform float uRotation;           // RADIANS : offset d'angle du gradient
uniform int   uSymmetry;           // 0 aucune, 1 miroir H (x), 2 miroir V (y), 3 quatre

out vec4 fragColor;                // rgb = couleur continue, a = t ∈ [0,1]

float hash21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p, int oct) {
  float s = 0.0, a = 0.5, acc = 0.0, f = 1.0;
  for (int i = 0; i < oct; i++) {
    s += a * vnoise(p * f + vec2(11.7, 5.3) * float(i));
    acc += a;
    a *= 0.5;
    f *= 2.0;
  }
  return s / acc;
}

// Rampe de palette continue (interpolation linéaire sRGB, identique à mapPalette).
vec3 paletteRamp(float t) {
  int n = uPaletteCount;
  if (n <= 1) return uPalette[0];
  float u = clamp(t, 0.0, 1.0) * float(n - 1);
  int i = int(min(floor(u), float(n - 2)));
  float f = clamp(u - float(i), 0.0, 1.0);
  return mix(uPalette[i], uPalette[i + 1], f);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  float T = uTime;

  // §1 v2 : zoom avant tout (p /= zoom → zoom > 1 grossit le motif), puis repliement
  // de symétrie avec recentrage sur une demi-étendue (sans le − 0.25·étendue, la
  // moyenne de t tombe de 0.515 à 0.367 : image laiteuse). Convention : « miroir H »
  // replie sur x (gauche↔droite), « miroir V » sur y (haut↔bas).
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) / uZoom;
  if (uSymmetry == 1 || uSymmetry == 3) p.x = abs(p.x) - 0.25 * aspect / uZoom;
  if (uSymmetry == 2 || uSymmetry == 3) p.y = abs(p.y) - 0.25 / uZoom;

  // §2 déformation du domaine : p' = p + gd · 0.6 · (fbm − ½)
  vec2 w = vec2(fbm(p * 2.0 + vec2(0.0, 0.12 * T), 4),
                fbm(p * 2.0 + vec2(5.2, 1.3) + vec2(0.12 * T, 0.0), 4));
  vec2 p2 = p + uGradientDistortion * 0.6 * (w - 0.5);

  // §1 champ : gradient animé + fBm (le bruit dérive vers le haut).
  // v2 : l'angle du gradient reçoit l'offset uRotation (radians) ; v1 valait 0.3 rad
  // en dur, soit 17° (défaut = 0.29671 rad → continuité avec v1 à 1 % près).
  float ang = 0.6 * T + uRotation;
  vec2 d = vec2(cos(ang), sin(ang));
  float g = 1.2 * dot(p2, d) + 0.30 * sin(0.7 * T);
  float g01 = clamp(0.5 + 0.5 * g, 0.0, 1.0);
  float n = fbm(p2 * uNoiseScale + vec2(0.0, 0.15 * T), 5);
  float t = clamp(0.60 * g01 + 0.40 * smoothstep(0.25, 0.75, n), 0.0, 1.0);

  fragColor = vec4(paletteRamp(t), t);
}
`;

// ——— ② Bright-pass sur t (entrée du bloom) ————————————————————————————
export const BRIGHT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D uScene;
uniform vec2  uResolution;   // résolution de la cible (½ résolution)
uniform float uThreshold;    // 0.60

out vec4 fragColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float t = texture(uScene, uv).a;
  // excess-only avec genou doux : une zone claire étendue ne s'auto-éclaire pas
  float b = max(t - uThreshold, 0.0) * smoothstep(uThreshold - 0.05, uThreshold + 0.05, t);
  fragColor = vec4(b, b, b, 1.0);
}
`;

// ——— ③–⑥ Flou gaussien séparable 9 prises (σ = 2.5) ——————————————————
export const BLUR_SHADER = `#version 300 es
precision highp float;

uniform sampler2D uSource;
uniform vec2  uResolution;
uniform vec2  uDirection;   // pas d'un texel le long de l'axe : (1/w, 0) ou (0, 1/h)

out vec4 fragColor;

const float W[5] = float[5](0.1716, 0.1584, 0.1246, 0.0835, 0.0477); // somme = 1

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float sum = texture(uSource, uv).r * W[0];
  for (int i = 1; i < 5; i++) {
    vec2 o = uDirection * float(i);
    sum += W[i] * (texture(uSource, uv + o).r + texture(uSource, uv - o).r);
  }
  fragColor = vec4(sum, sum, sum, 1.0);
}
`;

// ——— ⑦ Passe finale ——————————————————————————————————————————————————
export const FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D uScene;          // a = t continu
uniform sampler2D uBloom;          // halo flouté (½ résolution, canal r)

uniform vec2  uResolution;
uniform float uTime;
uniform float uBloomIntensity;
uniform int   uBayerSize;          // 2, 4, 8 ou 16
uniform int   uBayerMatrix[256];   // matrice de Bayer aplatie, taille × taille
uniform float uDitherAmount;
uniform float uGrainIntensity;
uniform vec3  uPalette[6];
uniform int   uPaletteCount;

out vec4 fragColor;

float hashGrain(uint x, uint y, uint f) {
  uint n = x * 0x9E3779B1u ^ y * 0x85EBCA77u ^ f * 0xC2B2AE3Du;
  n ^= n >> 16; n *= 0x7FEB352Du; n ^= n >> 15; n *= 0x846CA68Bu; n ^= n >> 16;
  return float(n & 0xFFFFFFu) / 16777216.0 * 2.0 - 1.0;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;

  // §5 bloom en espace t : composition additive × bloomIntensity, avant la palette
  // (l'image finale reste ainsi strictement dans la palette).
  float t = clamp(texture(uScene, uv).a + uBloomIntensity * texture(uBloom, uv).r, 0.0, 1.0);

  // §3 dithering ordonné de Bayer sur l'index de palette (k = 1.0)
  ivec2 ip = ivec2(gl_FragCoord.xy);
  int n2 = uBayerSize * uBayerSize;
  int bayerIndex = (ip.y % uBayerSize) * uBayerSize + (ip.x % uBayerSize);
  float B = (float(uBayerMatrix[bayerIndex]) + 0.5) / float(n2);
  int N = uPaletteCount;
  int i = int(clamp(floor(t * float(N - 1) + (B - 0.5) * uDitherAmount), 0.0, float(N - 1)));

  // §4 palette : couleur quantifiée (définie en sRGB)
  vec3 c = uPalette[i];

  // §7 gamma : décodage sRGB 2.2 → lumière linéaire, puis encodage sRGB 2.2.
  // La palette étant définie en sRGB, l'aller-retour est neutre (une couleur de palette
  // seule ressort exactement telle quelle) ; le passage en linéaire est le point d'entrée
  // d'une éventuelle addition de lumière.
  vec3 lin = pow(c, vec3(2.2));
  vec3 srgb = pow(clamp(lin, 0.0, 1.0), vec3(1.0 / 2.2));

  // §6 grain : après la palette, 24 Hz, pondéré par la luminance (plancher 0.35)
  float luma = dot(srgb, vec3(0.2126, 0.7152, 0.0722));
  float wL = 0.35 + 0.65 * 4.0 * luma * (1.0 - luma);
  float gr = hashGrain(uint(ip.x), uint(ip.y), uint(floor(uTime * 24.0)));
  srgb = clamp(srgb + gr * uGrainIntensity * 0.12 * wL, 0.0, 1.0);

  fragColor = vec4(srgb, 1.0);
}
`;

// ——— ⑧ Passe « cellule » du mode ASCII (SPEC-V2.md §3) ————————————————————
// Cible RGBA8 cols×rows : chaque texel = le centre d'une cellule de la grille ASCII.
// Évite un readPixels plein résolution (3.7 Mo à 1280×720) ; le bloom est déjà calculé.
export const CELL_SHADER = `#version 300 es
precision highp float;

uniform sampler2D uScene;          // a = t continu
uniform sampler2D uBloom;          // halo flouté (½ résolution, canal r)
uniform vec2  uGrid;               // cols, rows
uniform float uBloomIntensity;

out vec4 fragColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uGrid;   // centre de la cellule
  float t = clamp(texture(uScene, uv).a + uBloomIntensity * texture(uBloom, uv).r, 0.0, 1.0);
  fragColor = vec4(t, t, t, 1.0);
}
`;
