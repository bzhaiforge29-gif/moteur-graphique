// Moteur WebGL2 : contexte, redimensionnement (DPR ≤ 2), boucle requestAnimationFrame,
// temps scène accumulé (T += dt · speed), uniforms reliés aux 8 paramètres.

import { makeBayerMatrix } from "./bayer.js";
import { clampParams, DEFAULT_PARAMS } from "./params.js";
import { hexToRgb } from "./palette.js";
import {
  VERTEX_SHADER,
  FRAGMENT_SHADER,
  MAX_PALETTE_STOPS,
  BAYER_MATRIX_UNIFORM_MAX,
} from "./shaders.js";

const MAX_DPR = 2;
const DT_MAX = 1 / 15; // 66 ms : pas de saut après onglet caché

const UNIFORM_NAMES = [
  "uResolution",
  "uTime",
  "uNoiseScale",
  "uGradientDistortion",
  "uBloomIntensity",
  "uBayerSize",
  "uBayerMatrix",
  "uDitherAmount",
  "uGrainIntensity",
  "uPalette",
  "uPaletteCount",
];

export class Engine {
  constructor(canvas, params = DEFAULT_PARAMS) {
    if (!canvas) throw new Error("Engine : canvas manquant");
    this.canvas = canvas;
    this.gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    });
    if (!this.gl) throw new Error("Engine : contexte WebGL2 indisponible");

    this.params = clampParams(params);
    this.time = 0; // T, secondes « scène »
    this.running = false;
    this._raf = 0;
    this._last = 0;

    this._paletteBuf = new Float32Array(MAX_PALETTE_STOPS * 3);
    this._bayerBuf = new Int32Array(BAYER_MATRIX_UNIFORM_MAX);
    this._bayerSize = 0;

    this._initGL();
    this._applyBayerSize();
    this._resize();
    this.render(this.time);

    this._onResize = () => this._resize();
    this._onVisibility = () => {
      this._last = performance.now();
    };
    window.addEventListener("resize", this._onResize);
    document.addEventListener("visibilitychange", this._onVisibility);
    if (typeof ResizeObserver === "function") {
      this._resizeObserver = new ResizeObserver(this._onResize);
      this._resizeObserver.observe(canvas);
    }
  }

  _compile(type, source) {
    const gl = this.gl;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`Engine : compilation de shader échouée — ${log}`);
    }
    return shader;
  }

  _initGL() {
    const gl = this.gl;
    const vs = this._compile(gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = this._compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(`Engine : édition de liens échouée — ${log}`);
    }
    this.program = program;
    // Un uniform inutilisé par le shader est éliminé : localisation null, ignorée au rendu.
    this.uniforms = {};
    for (const name of UNIFORM_NAMES) {
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }
    this.vao = gl.createVertexArray();
  }

  _applyBayerSize() {
    const size = this.params.bayerSize;
    if (size === this._bayerSize) return;
    const matrix = makeBayerMatrix(size);
    this._bayerBuf.fill(0);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        this._bayerBuf[y * size + x] = matrix[y][x];
      }
    }
    this._bayerSize = size;
    this.bayerMatrix = matrix;
  }

  _resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const rect = this.canvas.getBoundingClientRect();
    const cssWidth = Math.max(1, Math.round(rect.width || this.canvas.clientWidth || window.innerWidth || 1));
    const cssHeight = Math.max(1, Math.round(rect.height || this.canvas.clientHeight || window.innerHeight || 1));
    const width = Math.max(1, Math.round(cssWidth * dpr));
    const height = Math.max(1, Math.round(cssHeight * dpr));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.dpr = dpr;
  }

  // Met à jour les paramètres (fusion partielle possible), sans saut de phase.
  setParams(patch = {}) {
    const merged = { ...this.params, ...(patch && typeof patch === "object" ? patch : {}) };
    this.params = clampParams(merged);
    this._applyBayerSize();
    if (!this.running) this.render(this.time);
    return this.getParams();
  }

  getParams() {
    return { ...this.params, palette: [...this.params.palette] };
  }

  render(T = this.time) {
    const gl = this.gl;
    const u = this.uniforms;
    const p = this.params;
    const width = this.canvas.width;
    const height = this.canvas.height;

    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    if (u.uResolution) gl.uniform2f(u.uResolution, width, height);
    if (u.uTime) gl.uniform1f(u.uTime, T);
    if (u.uNoiseScale) gl.uniform1f(u.uNoiseScale, p.noiseScale);
    if (u.uGradientDistortion) gl.uniform1f(u.uGradientDistortion, p.gradientDistortion);
    if (u.uBloomIntensity) gl.uniform1f(u.uBloomIntensity, p.bloomIntensity);
    if (u.uDitherAmount) gl.uniform1f(u.uDitherAmount, p.ditherAmount);
    if (u.uGrainIntensity) gl.uniform1f(u.uGrainIntensity, p.grainIntensity);
    if (u.uBayerSize) gl.uniform1i(u.uBayerSize, p.bayerSize);
    if (u.uBayerMatrix) gl.uniform1iv(u.uBayerMatrix, this._bayerBuf);

    const count = Math.min(p.palette.length, MAX_PALETTE_STOPS);
    this._paletteBuf.fill(0);
    for (let i = 0; i < count; i++) {
      const [r, g, b] = hexToRgb(p.palette[i]);
      this._paletteBuf[i * 3] = r;
      this._paletteBuf[i * 3 + 1] = g;
      this._paletteBuf[i * 3 + 2] = b;
    }
    if (u.uPalette) gl.uniform3fv(u.uPalette, this._paletteBuf);
    if (u.uPaletteCount) gl.uniform1i(u.uPaletteCount, count);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._last = performance.now();
    const frame = (now) => {
      if (!this.running) return;
      const raw = (now - this._last) / 1000;
      const dt = Math.max(0, Math.min(Number.isFinite(raw) ? raw : 0, DT_MAX));
      this._last = now;
      this.time += dt * this.params.speed;
      this.render(this.time);
      this._raf = requestAnimationFrame(frame);
    };
    this._raf = requestAnimationFrame(frame);
  }

  stop() {
    this.running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
  }

  dispose() {
    this.stop();
    window.removeEventListener("resize", this._onResize);
    document.removeEventListener("visibilitychange", this._onVisibility);
    if (this._resizeObserver) this._resizeObserver.disconnect();
    const gl = this.gl;
    gl.deleteProgram(this.program);
    gl.deleteVertexArray(this.vao);
  }
}
