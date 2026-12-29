// Moteur WebGL2 multi-passes (voir ALGORITHMES.md §0) :
//   ① scène (FBO pleine résolution : rgb = couleur continue, a = t)
//   ② bright-pass sur t (seuil 0.60, genou 0.05) → cible ½ résolution
//   ③–⑥ flou gaussien séparable H puis V, deux itérations, ½ résolution
//   ⑦ passe finale (canvas) : t′ = t + bloom × bloomIntensity, dithering de Bayer sur
//     l'index, palette, grain, encodage gamma
//   ⑧ mode ASCII (renderMode = "ascii", SPEC-V2.md §3) : passe « cellule » cols×rows lue
//     par readPixels, glyphes tracés sur un overlay canvas 2D au-dessus du canvas WebGL
// Redimensionnement DPR ≤ 2, boucle requestAnimationFrame, temps scène accumulé
// (T += dt · speed), uniforms reliés aux 13 paramètres.

import { bayerAt, makeBayerMatrix } from "./bayer.js";
import { clampParams, DEFAULT_PARAMS, rotationRadians, symmetryIndex } from "./params.js";
import { hexToRgb } from "./palette.js";
import {
  ASCII_RAMP,
  asciiBackground,
  asciiCellOffset,
  asciiColorCss,
  asciiFont,
  asciiFrameInterval,
  asciiGlyphIndex,
  asciiGrid,
} from "./ascii.js";
import {
  VERTEX_SHADER,
  SCENE_SHADER,
  BRIGHT_SHADER,
  BLUR_SHADER,
  FRAGMENT_SHADER,
  CELL_SHADER,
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

// Passe « cellule » du mode ASCII (SPEC-V2.md §3).
const CELL_UNIFORMS = ["uScene", "uBloom", "uGrid", "uBloomIntensity"];

export class Engine {
  // options.overlay : canvas 2D de l'overlay ASCII (élément #ascii-overlay de index.html).
  // Absent → l'Engine crée l'overlay et l'insère après le canvas.
  constructor(canvas, params = DEFAULT_PARAMS, options = {}) {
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

    // ASCII : overlay 2D, cible de lecture cols×rows, grille et cadence adaptative.
    this.cssWidth = 1;
    this.cssHeight = 1;
    this.dpr = 1;
    this._cell = null;
    this._cellPixels = null;
    this._grid = null;
    this._gridKey = "";
    this._asciiInterval = 0;
    this._asciiLast = -Infinity;
    this._initOverlay(options.overlay);

    this._initGL();
    this._applyBayerSize();
    this._resize();
    this.render(this.time);
    this._ready = true; // à partir d'ici, un resize peut redessiner (engine en pause)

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

  // Overlay ASCII : canvas 2D au-dessus du canvas WebGL, masqué en mode dither.
  _initOverlay(overlay) {
    let element = overlay && typeof overlay.getContext === "function" ? overlay : null;
    if (!element) {
      element = document.createElement("canvas");
      element.id = "ascii-overlay";
      element.className = "ascii-overlay";
      element.setAttribute("aria-hidden", "true");
      element.style.position = "absolute";
      element.style.inset = "0";
      element.style.width = "100vw";
      element.style.height = "100vh";
      element.style.pointerEvents = "none";
      const parent = this.canvas.parentNode;
      if (parent) parent.insertBefore(element, this.canvas.nextSibling);
      else document.body.append(element);
    }
    const ctx = element.getContext("2d");
    if (!ctx) throw new Error("Engine : contexte 2D indisponible pour l'overlay ASCII");
    this.overlay = element;
    this.ctx2d = ctx;
    element.hidden = true;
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
      cell: this._createProgram(CELL_SHADER, CELL_UNIFORMS),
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
    this.cssWidth = cssWidth;
    this.cssHeight = cssHeight;
    this.dpr = dpr;
    // Overlay ASCII : même résolution en px physiques que le canvas WebGL (le DPR ne
    // change pas la grille, seulement la finesse du tracé).
    if (this.overlay && (this.overlay.width !== width || this.overlay.height !== height)) {
      this.overlay.width = width;
      this.overlay.height = height;
      this._gridKey = ""; // redimensionnement du canvas 2D → état du contexte réinitialisé
    }
    // Redimensionnement pendant une pause : le canvas (et l'overlay ASCII) ont été vidés,
    // on redessine l'instant courant. Pendant la lecture, la boucle rAF s'en charge.
    if (this._ready && !this.running) this.render(this.time, true);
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

  // ——— Mode ASCII (SPEC-V2.md §3) ————————————————————————————————————————————

  // Cible RGBA8 cols×rows de la passe « cellule » + tampon de readPixels associé.
  _ensureCellTarget(cols, rows) {
    const c = this._cell;
    if (c && c.width === cols && c.height === rows) return c;
    if (c) {
      this.gl.deleteFramebuffer(c.fbo);
      this.gl.deleteTexture(c.tex);
    }
    this._cell = this._createTarget(cols, rows);
    this._cellPixels = new Uint8Array(cols * rows * 4);
    return this._cell;
  }

  _destroyCellTarget() {
    const c = this._cell;
    if (!c) return;
    this.gl.deleteFramebuffer(c.fbo);
    this.gl.deleteTexture(c.tex);
    this._cell = null;
    this._cellPixels = null;
  }

  // Géométrie de la grille : mesurée une fois par taille de cellule (et non par cellule),
  // en px CSS. `measureText("M")` donne l'avance réelle de la police monospace.
  _buildAsciiGrid() {
    const ctx = this.ctx2d;
    const cssWidth = this.cssWidth;
    const cssHeight = this.cssHeight;
    const dpr = this.dpr;
    const size = this.params.asciiSize;
    const measure = (px) => {
      ctx.font = asciiFont(px);
      return ctx.measureText("M").width;
    };
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    let advance = measure(size);
    let grid = asciiGrid({ cssWidth, cssHeight, fontSize: size, advance, dpr });
    if (grid.scaled) {
      // Plafond de cellules dépassé : la cellule et l'avance ont été agrandies, on
      // remesure l'avance à la nouvelle taille pour rester juste.
      advance = measure(grid.fontSize);
      grid = asciiGrid({ cssWidth, cssHeight, fontSize: grid.fontSize, advance, dpr });
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // on dessine en px CSS
    ctx.font = asciiFont(grid.fontSize);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    this._grid = grid;
    this._gridKey = `${cssWidth}x${cssHeight}@${size}/${dpr}`;
    this._asciiInterval = asciiFrameInterval(grid.cells);
    // Nouvelle grille (taille de cellule, fenêtre ou DPR changés) : la vue doit être
    // retracée tout de suite, sans attendre la cadence adaptative.
    this._asciiLast = -Infinity;
    return grid;
  }

  // Passe « cellule » + tracé des glyphes sur l'overlay 2D. Le canvas WebGL vient d'être
  // rendu (scène et bloom à jour) : la passe lit scene.a + bloom.r au centre de chaque
  // cellule dans une cible cols×rows, lue par readPixels (l'ordre des lignes est inversé :
  // voir asciiCellOffset). `force` ignore la cadence adaptative (export PNG, changement
  // de mode ou de réglage).
  _drawAscii(T, tg, force = false) {
    const gl = this.gl;
    const p = this.params;
    const ctx = this.ctx2d;
    const key = `${this.cssWidth}x${this.cssHeight}@${p.asciiSize}/${this.dpr}`;
    if (!this._grid || key !== this._gridKey) this._buildAsciiGrid();
    const now = typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();
    if (!force && now - this._asciiLast < this._asciiInterval) return;

    const grid = this._grid;
    const cell = this._ensureCellTarget(grid.cols, grid.rows);
    {
      const { program, uniforms: u } = this.programs.cell;
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, cell.fbo);
      gl.viewport(0, 0, grid.cols, grid.rows);
      this._bindTexture(0, tg.scene.tex, u.uScene);
      this._bindTexture(1, tg.bloomA.tex, u.uBloom);
      if (u.uGrid) gl.uniform2f(u.uGrid, grid.cols, grid.rows);
      if (u.uBloomIntensity) gl.uniform1f(u.uBloomIntensity, p.bloomIntensity);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    const pixels = this._cellPixels || (this._cellPixels = new Uint8Array(grid.cols * grid.rows * 4));
    gl.bindFramebuffer(gl.FRAMEBUFFER, cell.fbo);
    gl.readPixels(0, 0, grid.cols, grid.rows, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // Fond = arrêt le plus sombre de la palette, puis un glyphe par cellule non vide.
    const { cols, rows, pitchX, pitchY } = grid;
    const matrix = this.bayerMatrix;
    const bayerSize = p.bayerSize;
    const amount = p.ditherAmount;
    const palette = p.palette;
    ctx.globalAlpha = 1;
    ctx.fillStyle = asciiBackground(palette);
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
    ctx.font = asciiFont(grid.fontSize);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let j = 0; j < rows; j++) {
      const y = (j + 0.5) * pitchY;
      for (let col = 0; col < cols; col++) {
        const t = pixels[asciiCellOffset(col, j, cols, rows)] / 255;
        const i = asciiGlyphIndex(t, bayerAt(matrix, bayerSize, col, j), amount, ASCII_RAMP);
        if (i === 0) continue; // glyphe vide : rien à tracer
        ctx.fillStyle = asciiColorCss(t, palette);
        ctx.fillText(ASCII_RAMP[i], (col + 0.5) * pitchX, y);
      }
    }
    this._asciiLast = now;
    this._asciiCellCount = cols * rows;
  }

  // Met à jour les paramètres (fusion partielle possible), sans saut de phase.
  setParams(patch = {}) {
    const merged = { ...this.params, ...(patch && typeof patch === "object" ? patch : {}) };
    this.params = clampParams(merged);
    this._applyBayerSize();
    this._asciiLast = -Infinity; // tout réglage change la vue ASCII : tracé immédiat
    if (!this.running) this.render(this.time, true);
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

  render(T = this.time, forceAscii = false) {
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

    // ——— ⑧ Mode ASCII : overlay 2D au-dessus du canvas WebGL (masqué en mode dither) ——
    if (p.renderMode === "ascii") {
      if (this.overlay.hidden) {
        this.overlay.hidden = false;
        this._asciiLast = -Infinity; // première vue ASCII : tracé immédiat
      }
      this._drawAscii(T, tg, forceAscii);
    } else if (!this.overlay.hidden) {
      this.overlay.hidden = true; // le mode dither reste strictement identique à v1
    }

    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  // PNG de la scène seule (aucun élément d'interface). En mode dither : rendu de l'instant
  // courant puis lecture du framebuffer par défaut — preserveDrawingBuffer vaut false, un
  // toBlob() différé serait vide ; l'origine WebGL étant en bas à gauche, les lignes sont
  // inversées avant l'encodage PNG par un canvas 2D. En mode ASCII (SPEC-V2.md §3) : la
  // vue est composite — fond (palette[0]) + overlay ASCII — dans un canvas temporaire.
  async exportPNG() {
    if (this.params.renderMode === "ascii") {
      this.render(this.time, true); // vue ASCII de l'instant courant (overlay à jour)
      const width = Math.max(1, this.overlay.width);
      const height = Math.max(1, this.overlay.height);
      const surface = document.createElement("canvas");
      surface.width = width;
      surface.height = height;
      const ctx = surface.getContext("2d");
      if (!ctx) throw new Error("Engine : contexte 2D indisponible pour l'export");
      ctx.fillStyle = asciiBackground(this.params.palette);
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(this.overlay, 0, 0);
      const blob = await new Promise((resolve) => surface.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Engine : encodage PNG impossible");
      return blob;
    }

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
      // Changement de DPR ou de taille sans événement resize (zoom navigateur, écran
      // secondaire) : la grille ASCII et l'overlay doivent suivre.
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      if (dpr !== this.dpr) this._resize();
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
    this._destroyCellTarget();
    for (const { program } of Object.values(this.programs)) gl.deleteProgram(program);
    gl.deleteVertexArray(this.vao);
  }
}
