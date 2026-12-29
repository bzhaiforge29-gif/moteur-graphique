// Shaders GLSL ES 3.00. Passe unique de base : champ gradient + fBm + déformation,
// dithering ordonné de Bayer sur l'index de palette, palette, grain.
// Le bloom multi-passes (uBloomIntensity) est réservé à la carte « Effets ».

export const MAX_PALETTE_STOPS = 6;
export const BAYER_MATRIX_UNIFORM_MAX = 256; // 16 × 16

export const VERTEX_SHADER = `#version 300 es
// Triangle plein écran sans tampon : 3 sommets couvrant [-1,1]².
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;

uniform vec2  uResolution;
uniform float uTime;               // T : temps scène accumulé (s)
uniform float uNoiseScale;
uniform float uGradientDistortion;
uniform float uBloomIntensity;     // réservé à la passe bloom (multi-passes)
uniform int   uBayerSize;          // 2, 4, 8 ou 16
uniform int   uBayerMatrix[256];   // matrice de Bayer aplatie, taille × taille
uniform float uDitherAmount;
uniform float uGrainIntensity;
uniform vec3  uPalette[6];
uniform int   uPaletteCount;

out vec4 fragColor;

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

float hashGrain(uint x, uint y, uint f) {
  uint n = x * 0x9E3779B1u ^ y * 0x85EBCA77u ^ f * 0xC2B2AE3Du;
  n ^= n >> 16; n *= 0x7FEB352Du; n ^= n >> 15; n *= 0x846CA68Bu; n ^= n >> 16;
  return float(n & 0xFFFFFFu) / 16777216.0 * 2.0 - 1.0;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  float T = uTime;

  // §2 déformation du domaine : p' = p + gd · 0.6 · (fbm − ½)
  vec2 w = vec2(fbm(p * 2.0 + vec2(0.0, 0.12 * T), 4),
                fbm(p * 2.0 + vec2(5.2, 1.3) + vec2(0.12 * T, 0.0), 4));
  vec2 p2 = p + uGradientDistortion * 0.6 * (w - 0.5);

  // §1 champ : gradient animé + fBm (le bruit dérive vers le haut)
  float ang = 0.6 * T + 0.3;
  vec2 d = vec2(cos(ang), sin(ang));
  float g = 1.2 * dot(p2, d) + 0.30 * sin(0.7 * T);
  float g01 = clamp(0.5 + 0.5 * g, 0.0, 1.0);
  float n = fbm(p2 * uNoiseScale + vec2(0.0, 0.15 * T), 5);
  float t = clamp(0.60 * g01 + 0.40 * smoothstep(0.25, 0.75, n), 0.0, 1.0);

  // §3 dithering ordonné : sélection de l'index de palette (k = 1.0)
  ivec2 ip = ivec2(gl_FragCoord.xy);
  int n2 = uBayerSize * uBayerSize;
  int bayerIndex = (ip.y % uBayerSize) * uBayerSize + (ip.x % uBayerSize);
  float B = (float(uBayerMatrix[bayerIndex]) + 0.5) / float(n2);
  int N = uPaletteCount;
  int i = int(clamp(floor(t * float(N - 1) + (B - 0.5) * uDitherAmount), 0.0, float(N - 1)));

  // §4 palette (couleur quantifiée)
  vec3 c = uPalette[i];

  // §6 grain : 24 Hz, pondéré par la luminance
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float wL = 0.35 + 0.65 * 4.0 * luma * (1.0 - luma);
  float gr = hashGrain(uint(ip.x), uint(ip.y), uint(floor(T * 24.0)));
  c = clamp(c + gr * uGrainIntensity * 0.12 * wL, 0.0, 1.0);

  fragColor = vec4(c, 1.0);
}
`;
