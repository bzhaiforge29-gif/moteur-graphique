// Moteur WebGL2 multi-passes (voir ALGORITHMES.md §0) :
//   ① scène (FBO pleine résolution : rgb = couleur continue, a = t)
//   ② bright-pass sur t (seuil 0.60, genou 0.05) → cible ½ résolution
//   ③–⑥ flou gaussien séparable H puis V, deux itérations, ½ résolution
//   ⑦ passe finale (canvas) : t′ = t + bloom × bloomIntensity, dithering de Bayer sur
//     l'index, palette, grain, encodage gamma
// Redimensionnement DPR ≤ 2, boucle requestAnimationFrame, temps scène accumulé
// (T += dt · speed), uniforms reliés aux 11 paramètres.

import { makeBayerMatrix } from "./bayer.js";
import { clampParams, DEFAULT_PARAMS, rotationRadians, symmetryIndex } from "./params.js";
import { hexToRgb } from "./palette.js";
import {
  VERTEX_SHADER,
  SCENE_SHADER,
  BRIGHT_SHADER,
  BLUR_SHADER,
  FRAGMENT_SHADER,
  MAX_PALETTE_STOPS,
  BAYER_MATRIX_UNIFORM_MAX,
  BLOOM_THRESHOLD,
  BLOOM_BLUR_ITERATIONS,
} from "./shaders.js";

const MAX_DPR = 2;
const DT_MAX = 1 / 15; // 66 ms : pas de saut après onglet caché
const BLOOM_DIVISOR = 2; // demi-résolution pour le bloom

const SCENE_UNIFORMS = [
  "uResolution",
  "uTime",
  "uNoiseScale",
  "uGradientDistortion",
  "uPalette",
  "uPaletteCount",
  "uZoom",
  "uRotation",
  "uSymmetry",
];

const BRIGHT_UNIFORMS = ["uScene", "uResolution", "uThreshold"];

const BLUR_UNIFORMS = ["uSource", "uResolution", "uDirection"];

const FINAL_UNIFORMS = [
  "uScene",
  "uBloom",
  "uResolution",
  "uTime",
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
    this._targets = null;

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

  // Compile et lie un programme, résout ses uniforms (un uniform inutilisé est
  // éliminé par le compilateur : localisation null, ignorée au rendu).
  _createProgram(fragmentSource, uniformNames) {
    const gl = this.gl;
    const vs = this._compile(gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = this._compile(gl.FRAGMENT_SHADER, fragmentSource);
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
    const uniforms = {};
    for (const name of uniformNames) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    return { program, uniforms };
  }

  _initGL() {
    const gl = this.gl;
    this.programs = {
      scene: this._createProgram(SCENE_SHADER, SCENE_UNIFORMS),
      bright: this._createProgram(BRIGHT_SHADER, BRIGHT_UNIFORMS),
      blur: this._createProgram(BLUR_SHADER, BLUR_UNIFORMS),
      final: this._createProgram(FRAGMENT_SHADER, FINAL_UNIFORMS),
    };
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

  // Cible de rendu RGBA8 (texture linéaire, clamp) + framebuffer vérifié.
  _createTarget(width, height) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      throw new Error(`Engine : framebuffer incomplet (0x${status.toString(16)})`);
    }
    return { fbo, tex, width, height };
  }

  _destroyTargets() {
    const gl = this.gl;
    const t = this._targets;
    if (!t) return;
    for (const target of [t.scene, t.bloomA, t.bloomB]) {
      gl.deleteFramebuffer(target.fbo);
      gl.deleteTexture(target.tex);
    }
    this._targets = null;
  }

  _ensureTargets(width, height) {
    const t = this._targets;
    if (t && t.width === width && t.height === height) return t;
    this._destroyTargets();
    const bloomW = Math.max(1, Math.ceil(width / BLOOM_DIVISOR));
    const bloomH = Math.max(1, Math.ceil(height / BLOOM_DIVISOR));
    this._targets = {
      width,
      height,
      bloomW,
      bloomH,
      scene: this._createTarget(width, height),
      bloomA: this._createTarget(bloomW, bloomH),
      bloomB: this._createTarget(bloomW, bloomH),
    };
    return this._targets;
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

  _bindTexture(unit, texture, location) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (location) gl.uniform1i(location, unit);
  }

  render(T = this.time) {
    const gl = this.gl;
    const p = this.params;
    const width = Math.max(1, this.canvas.width);
    const height = Math.max(1, this.canvas.height);
    const tg = this._ensureTargets(width, height);
    const { bloomW, bloomH } = tg;

    // Palette → tableau d'uniforms (couleurs sRGB 0..1).
    const count = Math.min(p.palette.length, MAX_PALETTE_STOPS);
    this._paletteBuf.fill(0);
    for (let i = 0; i < count; i++) {
      const [r, g, b] = hexToRgb(p.palette[i]);
      this._paletteBuf[i * 3] = r;
      this._paletteBuf[i * 3 + 1] = g;
      this._paletteBuf[i * 3 + 2] = b;
    }

    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);

    // ——— 1. Passe scène → texture pleine résolution ——————————————————
    {
      const { program, uniforms: u } = this.programs.scene;
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, tg.scene.fbo);
      gl.viewport(0, 0, width, height);
      if (u.uResolution) gl.uniform2f(u.uResolution, width, height);
      if (u.uTime) gl.uniform1f(u.uTime, T);
      if (u.uNoiseScale) gl.uniform1f(u.uNoiseScale, p.noiseScale);
      if (u.uGradientDistortion) gl.uniform1f(u.uGradientDistortion, p.gradientDistortion);
      if (u.uPalette) gl.uniform3fv(u.uPalette, this._paletteBuf);
      if (u.uPaletteCount) gl.uniform1i(u.uPaletteCount, count);
      if (u.uZoom) gl.uniform1f(u.uZoom, p.zoom);
      if (u.uRotation) gl.uniform1f(u.uRotation, rotationRadians(p.rotation));
      if (u.uSymmetry) gl.uniform1i(u.uSymmetry, symmetryIndex(p.symmetry));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // ——— 2. Bright-pass → bloomA (demi-résolution) ————————————————————
    {
      const { program, uniforms: u } = this.programs.bright;
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, tg.bloomA.fbo);
      gl.viewport(0, 0, bloomW, bloomH);
      this._bindTexture(0, tg.scene.tex, u.uScene);
      if (u.uResolution) gl.uniform2f(u.uResolution, bloomW, bloomH);
      if (u.uThreshold) gl.uniform1f(u.uThreshold, BLOOM_THRESHOLD);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // ——— ③–⑥ Flou gaussien séparable : H puis V, deux itérations (ping-pong A ↔ B)
    {
      const { program, uniforms: u } = this.programs.blur;
      gl.useProgram(program);
      for (let iteration = 0; iteration < BLOOM_BLUR_ITERATIONS; iteration++) {
        // horizontal : bloomA → bloomB
        gl.bindFramebuffer(gl.FRAMEBUFFER, tg.bloomB.fbo);
        gl.viewport(0, 0, bloomW, bloomH);
        this._bindTexture(0, tg.bloomA.tex, u.uSource);
        if (u.uResolution) gl.uniform2f(u.uResolution, bloomW, bloomH);
        if (u.uDirection) gl.uniform2f(u.uDirection, 1 / bloomW, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        // vertical : bloomB → bloomA
        gl.bindFramebuffer(gl.FRAMEBUFFER, tg.bloomA.fbo);
        gl.viewport(0, 0, bloomW, bloomH);
        this._bindTexture(0, tg.bloomB.tex, u.uSource);
        if (u.uResolution) gl.uniform2f(u.uResolution, bloomW, bloomH);
        if (u.uDirection) gl.uniform2f(u.uDirection, 0, 1 / bloomH);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }

    // ——— ⑦ Passe finale → canvas ————————————————————————————————————————
    {
      const { program, uniforms: u } = this.programs.final;
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      this._bindTexture(0, tg.scene.tex, u.uScene);
      this._bindTexture(1, tg.bloomA.tex, u.uBloom);
      if (u.uResolution) gl.uniform2f(u.uResolution, width, height);
      if (u.uTime) gl.uniform1f(u.uTime, T);
      if (u.uBloomIntensity) gl.uniform1f(u.uBloomIntensity, p.bloomIntensity);
      if (u.uBayerSize) gl.uniform1i(u.uBayerSize, p.bayerSize);
      if (u.uBayerMatrix) gl.uniform1iv(u.uBayerMatrix, this._bayerBuf);
      if (u.uDitherAmount) gl.uniform1f(u.uDitherAmount, p.ditherAmount);
      if (u.uGrainIntensity) gl.uniform1f(u.uGrainIntensity, p.grainIntensity);
      if (u.uPalette) gl.uniform3fv(u.uPalette, this._paletteBuf);
      if (u.uPaletteCount) gl.uniform1i(u.uPaletteCount, count);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  // PNG de la scène seule (aucun élément d'interface) : rendu de l'instant courant puis
  // lecture du framebuffer par défaut — preserveDrawingBuffer vaut false, un toBlob()
  // différé serait vide. L'origine WebGL étant en bas à gauche, les lignes sont inversées
  // avant l'encodage PNG par un canvas 2D.
  async exportPNG() {
    const gl = this.gl;
    this.render(this.time);
    const width = Math.max(1, this.canvas.width);
    const height = Math.max(1, this.canvas.height);
    const pixels = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const error = gl.getError();
    if (error !== gl.NO_ERROR) {
      throw new Error(`Engine : lecture du framebuffer échouée (0x${error.toString(16)})`);
    }

    const surface = document.createElement("canvas");
    surface.width = width;
    surface.height = height;
    const ctx = surface.getContext("2d");
    if (!ctx) throw new Error("Engine : contexte 2D indisponible pour l'export");
    const image = ctx.createImageData(width, height);
    const rowBytes = width * 4;
    for (let y = 0; y < height; y++) {
      const src = (height - 1 - y) * rowBytes;
      image.data.set(pixels.subarray(src, src + rowBytes), y * rowBytes);
    }
    ctx.putImageData(image, 0, 0);

    const blob = await new Promise((resolve) => surface.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Engine : encodage PNG impossible");
    return blob;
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
    this._destroyTargets();
    for (const { program } of Object.values(this.programs)) gl.deleteProgram(program);
    gl.deleteVertexArray(this.vao);
  }
}
