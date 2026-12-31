// Moteur WebGL2 multi-passes (voir ALGORITHMES.md §0) :
//   ① scène (FBO pleine résolution : rgb = couleur continue, a = t)
//   ② bright-pass sur t (seuil 0.60, genou 0.05) → cible ½ résolution
//   ③–⑥ flou gaussien séparable H puis V, deux itérations, ½ résolution
//   ⑦ passe finale (canvas) : t′ = t + bloom × bloomIntensity, dithering de Bayer sur
//     l'index, palette, grain, encodage gamma
//  ⑧ mode ASCII (renderMode = "ascii", SPEC-V2.md §3) : passe « cellule » cols×rows lue
//     par readPixels, glyphes tracés sur un overlay canvas 2D au-dessus du canvas WebGL
//     v2.0.1 (optimisation) : en ASCII, ni passe finale (masquée par l'overlay opaque)
//     ni pipeline 60 i/s — un tick complet par intervalle adaptative (scène + bloom +
//     cellule), lecture par PBO asynchrone avec barrière (pas de readPixels bloquant),
//     tracé regroupé par (glyphe, couleur) avec tables précalculées et zéro allocation.
//  v2.0.1 : ⑨ flou du rendu (blurEnabled) — la passe finale écrit dans une cible pleine
//     résolution (tg.sharp), flou gaussien séparable RGB H puis V, puis ⑩ composition
//     mix(net, flou, blurOpacity) vers le canvas ; en mode ASCII le même flou est
//     appliqué à l'overlay 2D (ctx.filter). Sans blurEnabled : aucune passe, aucune
//     allocation, chemin strictement identique à la v2.0.0.
// Redimensionnement DPR ≤ 2, boucle requestAnimationFrame, temps scène accumulé
// (T += dt · speed), phase de rotation propre (0.6 · dt · speed, figée par stopRotation),
// uniforms reliés aux 17 paramètres.

import { makeBayerMatrix } from "./bayer.js";
import { clampParams, DEFAULT_PARAMS, rotationPhaseStep, rotationRadians, symmetryIndex } from "./params.js";
import { hexToRgb } from "./palette.js";
import {
  ASCII_BUCKET_COUNT,
  ASCII_RAMP,
  asciiBackground,
  asciiCellKey,
  asciiColorTable,
  asciiFont,
  asciiFrameInterval,
  asciiGlyphIndexByte,
  asciiGrid,
  asciiThresholdTable,
} from "./ascii.js";
import {
  VERTEX_SHADER,
  SCENE_SHADER,
  BRIGHT_SHADER,
  BLUR_SHADER,
  FRAGMENT_SHADER,
  CELL_SHADER,
  RENDER_BLUR_SHADER,
  COMPOSITE_SHADER,
  MAX_PALETTE_STOPS,
  BAYER_MATRIX_UNIFORM_MAX,
  BLOOM_THRESHOLD,
  BLOOM_BLUR_ITERATIONS,
  RENDER_BLUR_ITERATIONS,
  RENDER_BLUR_REACH,
  RENDER_BLUR_TAPS,
} from "./shaders.js";

const MAX_DPR = 2;
const DT_MAX = 1 / 15; // 66 ms : pas de saut après onglet caché
const BLOOM_DIVISOR = 2; // demi-résolution pour le bloom
const ASCII_BLUR_MAX_PX = 10; // rayon CSS du flou ASCII à blurAmount = 1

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

// Flou du rendu final et composition net + flou (v2.0.1).
const RENDER_BLUR_UNIFORMS = ["uSource", "uResolution", "uDirection"];

const COMPOSITE_UNIFORMS = ["uNet", "uBlur", "uResolution", "uOpacity"];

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
    // Phase de rotation automatique du champ (radians) : n'avance que si stopRotation
    // est faux ; gelée par « Stop rotation », reprise depuis cette valeur au dégel.
    this.rotationPhase = 0;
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
    this._gridCssW = 0;
    this._gridCssH = 0;
    this._gridSize = 0;
    this._gridDpr = 0;
    this._asciiInterval = 0;
    this._asciiLast = -Infinity;
    this._asciiIssued = -Infinity; // émission du dernier tick (cadence adaptative)
    this._asciiDirty = true; // tracé immédiat (synchrone) : mode, réglage ou grille changés
    this._asciiBlur = null; // canvas hors écran pour le flou de l'overlay ASCII (v2.0.1)
    // Lecture asynchrone de la passe cellule (v2.0.1, optimisation) : PBO + barrière GPU.
    this._asyncRead = false;
    this._pbo = null;
    this._pboFence = null;
    this._readPending = false;
    // Tampons du tracé regroupé (alloués une fois par grille, réutilisés à chaque frame).
    this._asciiKeys = null;
    this._asciiCells = null;
    this._asciiOrder = null;
    this._asciiStarts = null;
    this._asciiPos = null;
    this._asciiThresh = null;
    this._threshBayerSize = 0;
    this._threshCols = 0;
    this._threshRows = 0;
    this._colorTable = null;
    this._colorPaletteRef = null;
    this._initOverlay(options.overlay);

    this._initGL();
    this._asyncRead = typeof this.gl.fenceSync === "function" && typeof this.gl.getBufferSubData === "function";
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
      renderBlur: this._createProgram(RENDER_BLUR_SHADER, RENDER_BLUR_UNIFORMS),
      composite: this._createProgram(COMPOSITE_SHADER, COMPOSITE_UNIFORMS),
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
    this._threshBayerSize = 0; // seuils ASCII précalculés : à refaire avec la nouvelle matrice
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
    for (const key of ["scene", "bloomA", "bloomB", "sharp", "blurA", "blurB"]) {
      const target = t[key];
      if (!target) continue; // cibles du flou : créées seulement si blurEnabled
      gl.deleteFramebuffer(target.fbo);
      gl.deleteTexture(target.tex);
    }
    this._targets = null;
  }

  // Cibles pleine résolution du flou du rendu (v2.0.1) : net + deux cibles en ping-pong.
  // Créées à la demande quand blurEnabled est vrai, jamais sinon (aucun coût mémoire).
  _ensureBlurTargets(tg) {
    if (tg.sharp) return tg;
    tg.sharp = this._createTarget(tg.width, tg.height);
    tg.blurA = this._createTarget(tg.width, tg.height);
    tg.blurB = this._createTarget(tg.width, tg.height);
    return tg;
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

  // Cible RGBA8 cols×rows de la passe « cellule », tampon de lecture, PBO de lecture
  // asynchrone et tampons du tracé regroupé. Réalloués seulement quand la grille change :
  // aucune allocation par frame.
  _ensureCellTarget(cols, rows) {
    const c = this._cell;
    if (c && c.width === cols && c.height === rows) return c;
    this._destroyCellTarget();
    const gl = this.gl;
    const cells = cols * rows;
    this._cell = this._createTarget(cols, rows);
    this._cellPixels = new Uint8Array(cells * 4);
    if (this._asyncRead) {
      this._pbo = gl.createBuffer();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this._pbo);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, cells * 4, gl.STREAM_READ);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    }
    this._asciiKeys = new Int32Array(cells);
    this._asciiCells = new Int32Array(cells);
    this._asciiOrder = new Int32Array(cells);
    this._asciiStarts = new Int32Array(ASCII_BUCKET_COUNT + 1);
    this._asciiPos = new Int32Array(ASCII_BUCKET_COUNT + 1);
    this._threshBayerSize = 0; // seuils indexés par grille : à recalculer
    return this._cell;
  }

  _destroyCellTarget() {
    const gl = this.gl;
    this._cancelReadback();
    if (this._pbo) {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.deleteBuffer(this._pbo);
      this._pbo = null;
    }
    const c = this._cell;
    if (!c) return;
    gl.deleteFramebuffer(c.fbo);
    gl.deleteTexture(c.tex);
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
    this._asciiFontCss = ctx.font; // réutilisée à chaque tracé (aucune chaîne par frame)
    this._grid = grid;
    this._gridKey = `${cssWidth}x${cssHeight}@${size}/${dpr}`;
    this._gridCssW = cssWidth;
    this._gridCssH = cssHeight;
    this._gridSize = size;
    this._gridDpr = dpr;
    this._asciiInterval = asciiFrameInterval(grid.cells);
    // Nouvelle grille (taille de cellule, fenêtre ou DPR changés) : la vue doit être
    // retracée tout de suite, sans attendre la cadence adaptative.
    this._asciiLast = -Infinity;
    this._asciiIssued = -Infinity;
    this._asciiDirty = true;
    return grid;
  }

  // Grille à jour ? Comparaison de scalaires : aucune chaîne allouée par frame.
  _gridMatches() {
    const p = this.params;
    return (
      this._grid !== null &&
      this._gridKey !== "" &&
      this._gridCssW === this.cssWidth &&
      this._gridCssH === this.cssHeight &&
      this._gridSize === p.asciiSize &&
      this._gridDpr === this.dpr
    );
  }

  // Seuils de Bayer de la grille (une table de cols × rows, valeur identique à
  // bayerAt) : recalculés seulement si la grille ou la taille de matrice change.
  _ensureAsciiTables() {
    const grid = this._grid;
    const size = this.params.bayerSize;
    if (
      this._asciiThresh !== null &&
      this._threshBayerSize === size &&
      this._threshCols === grid.cols &&
      this._threshRows === grid.rows
    ) {
      return;
    }
    this._asciiThresh = asciiThresholdTable(this.bayerMatrix, size, grid.cols, grid.rows);
    this._threshBayerSize = size;
    this._threshCols = grid.cols;
    this._threshRows = grid.rows;
  }

  // Table de couleurs des 256 niveaux de t (octet lu dans la cible cellule) : une par
  // palette, jamais par frame (params.palette est un tableau neuf à chaque setParams).
  _asciiColorTable() {
    const palette = this.params.palette;
    if (this._colorTable === null || this._colorPaletteRef !== palette) {
      this._colorTable = asciiColorTable(palette);
      this._colorPaletteRef = palette;
    }
    return this._colorTable;
  }

  // Passe « cellule » + tracé des glyphes sur l'overlay 2D. Le canvas WebGL vient d'être
  // rendu (scène et bloom à jour) : la passe lit scene.a + bloom.r au centre de chaque
  // cellule dans une cible cols×rows, lue par readPixels (l'ordre des lignes est inversé :
  // voir ascii.js : l'origine WebGL est en bas). `force` ignore la cadence adaptative
  // (export PNG, changement
  // de mode ou de réglage) et passe par le chemin synchrone.
  //
  // v2.0.1 (optimisation) : le tick complet (scène + bloom + cellule) ne tourne plus
  // qu'à la cadence adaptative. Les ticks de cadence lisent la cible cellule par PBO
  // asynchrone (barrière GPU, scrutation sans attente) : le thread CPU n'est jamais
  // bloqué par le GPU, et une barrière non signalée sert de contre-pression (un seul
  // tick en vol). Le résultat d'un tick est publié dès que le GPU l'a produit (frame
  // suivante), puis le tick suivant part à l'échéance de la cadence.
  _drawAscii(T, tg, force = false) {
    const p = this.params;
    if (!this._gridMatches()) this._buildAsciiGrid();
    const now = typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();

    const grid = this._grid;
    this._ensureCellTarget(grid.cols, grid.rows);
    this._ensureAsciiTables();

    // Publier le résultat en attente dès qu'il est prêt (une frame de retard au pire).
    if (this._readPending && this._collectReadback()) this._publishAscii(this._cellPixels, now);

    if (!force && now - this._asciiIssued < this._asciiInterval) return;

    // Chemin synchrone : vue immédiate (mode, réglage, grille, export PNG, pause).
    if (force || this._asciiDirty || !this._asyncRead) {
      this._cancelReadback();
      this._runAsciiTick(T, tg);
      this._publishAscii(this._readCellSync(grid), now);
      this._asciiIssued = now;
      return;
    }

    // Un seul tick en vol : tant que le GPU n'a pas rendu son résultat, on ne relance
    // rien (contre-pression). Sinon le tick part et la cadence est décomptée de son
    // émission, pas de la publication.
    if (this._readPending) return;
    this._runAsciiTick(T, tg);
    this._asciiIssued = now;
    if (!this._startReadback(grid)) {
      this._publishAscii(this._readCellSync(grid), now);
    }
  }

  // Tick ASCII côté GPU : scène + bloom + passe « cellule ». La passe finale est
  // volontairement omise : l'overlay ASCII opaque la recouvre entièrement, elle
  // n'était qu'un plein écran gaspillé à chaque frame.
  _runAsciiTick(T, tg) {
    const gl = this.gl;
    const p = this.params;
    const grid = this._grid;
    const cell = this._cell;
    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);
    const count = this._uploadPalette();
    this._renderScenePass(T, tg, count);
    this._renderBloomPasses(tg);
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

  // Lecture bloquante de la cible « cellule » (chemins forcés).
  _readCellSync(grid) {
    const gl = this.gl;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this._cell.fbo);
    gl.readPixels(0, 0, grid.cols, grid.rows, gl.RGBA, gl.UNSIGNED_BYTE, this._cellPixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return this._cellPixels;
  }

  // Lecture asynchrone : readPixels dans le PBO (aucun blocage) + barrière GPU.
  // Retourne false si la barrière n'a pas pu être posée (repli synchrone).
  _startReadback(grid) {
    const gl = this.gl;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this._pbo);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this._cell.fbo);
    gl.readPixels(0, 0, grid.cols, grid.rows, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) return false;
    gl.flush(); // soumet les commandes : la barrière sera signalée
    this._pboFence = fence;
    this._readPending = true;
    return true;
  }

  // Publie la lecture en attente si le GPU a fini (scrutation : WebGL2 interdit toute
  // attente bloquante ici, MAX_CLIENT_WAIT_TIMEOUT_WEBGL vaut 0) ; false sinon : rien de
  // neuf, on garde la vue courante.
  _collectReadback() {
    const gl = this.gl;
    if (!this._readPending || !this._pboFence) return false;
    const status = gl.clientWaitSync(this._pboFence, 0, 0);
    if (status === gl.TIMEOUT_EXPIRED) return false;
    gl.deleteSync(this._pboFence);
    this._pboFence = null;
    this._readPending = false;
    if (status === gl.WAIT_FAILED) return false;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this._pbo);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this._cellPixels);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    return true;
  }

  _cancelReadback() {
    if (this._pboFence) {
      const gl = this.gl;
      if (typeof gl.deleteSync === "function") gl.deleteSync(this._pboFence);
      this._pboFence = null;
    }
    this._readPending = false;
  }

  // Tracé + flou éventuel + compteurs : ce que l'utilisateur voit d'un tick.
  _publishAscii(pixels, now) {
    this._traceAscii(pixels);
    if (this.params.blurEnabled === true) this._blurAsciiOverlay();
    this._asciiCellCount = this._grid.cols * this._grid.rows;
    this._asciiLast = now;
    this._asciiDirty = false;
  }

  // Tracé des glyphes sur l'overlay 2D : fond (arrêt le plus sombre), puis les cellules
  // regroupées par (glyphe, octet t) — un fillStyle par seau au lieu d'un par cellule, et
  // aucun mapPalette ni formatage de chaîne dans la boucle. Tables et tampons précalculés
  // (ascii.js) : zéro allocation par frame, mêmes glyphes et mêmes couleurs qu'avant.
  _traceAscii(pixels) {
    const p = this.params;
    const ctx = this.ctx2d;
    const grid = this._grid;
    const { cols, rows, pitchX, pitchY } = grid;
    ctx.globalAlpha = 1;
    ctx.fillStyle = asciiBackground(p.palette);
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
    ctx.font = this._asciiFontCss || asciiFont(grid.fontSize);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const colorTable = this._asciiColorTable();
    const thresh = this._asciiThresh;
    const amount = p.ditherAmount;
    const keys = this._asciiKeys;
    const cells = this._asciiCells;
    const order = this._asciiOrder;
    const starts = this._asciiStarts;
    const pos = this._asciiPos;
    const buckets = ASCII_BUCKET_COUNT;

    // 1. clé (glyphe, octet t) de chaque cellule non vide + histogramme des seaux.
    starts.fill(0);
    let n = 0;
    for (let j = 0; j < rows; j++) {
      const rowOff = j * cols;
      // L'origine WebGL est en bas : la rangée écran j est la ligne GL rows − 1 − j.
      const pixOff = (rows - 1 - j) * cols * 4;
      for (let col = 0; col < cols; col++) {
        const k = pixels[pixOff + col * 4];
        const i = asciiGlyphIndexByte(k, thresh[rowOff + col], amount);
        if (i === 0) continue; // glyphe vide : rien à tracer
        const key = asciiCellKey(i, k);
        keys[n] = key;
        cells[n] = rowOff + col;
        starts[key + 1]++;
        n++;
      }
    }
    // 2. débuts de seaux (somme cumulée) puis placement des cellules dans leur seau.
    for (let b = 1; b <= buckets; b++) starts[b] += starts[b - 1];
    pos.set(starts);
    for (let q = 0; q < n; q++) order[pos[keys[q]]++] = cells[q];
    // 3. tracé : un fillStyle par seau, un fillText par cellule.
    for (let b = 256; b < buckets; b++) {
      const start = starts[b];
      const end = starts[b + 1];
      if (start === end) continue;
      ctx.fillStyle = colorTable[b & 255];
      const glyph = ASCII_RAMP[b >> 8];
      for (let q = start; q < end; q++) {
        const idx = order[q];
        const j = (idx / cols) | 0;
        ctx.fillText(glyph, (idx - j * cols + 0.5) * pitchX, (j + 0.5) * pitchY);
      }
    }
  }

  // Flou du mode ASCII (v2.0.1) : l'overlay 2D est copié hors écran, flouté par le
  // filtre du canvas 2D (rayon piloté par blurAmount) puis redessiné par-dessus la vue
  // nette avec globalAlpha = blurOpacity. Sans blurEnabled, l'overlay reste intact.
  _blurAsciiOverlay() {
    const p = this.params;
    const opacity = Math.max(0, Math.min(1, Number(p.blurOpacity) || 0));
    const radius = Math.max(0, Math.min(1, Number(p.blurAmount) || 0)) * ASCII_BLUR_MAX_PX * this.dpr;
    if (opacity <= 0 || radius <= 0) return;
    const width = Math.max(1, this.overlay.width);
    const height = Math.max(1, this.overlay.height);
    let scratch = this._asciiBlur;
    if (!scratch) {
      scratch = document.createElement("canvas");
      this._asciiBlur = scratch;
    }
    if (scratch.width !== width || scratch.height !== height) {
      scratch.width = width;
      scratch.height = height;
    }
    const sctx = scratch.getContext("2d");
    if (!sctx) return;
    // Copie de l'overlay net avant de le recouvrir du flou (sinon le flou s'auto-mange).
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.globalAlpha = 1;
    sctx.filter = "none";
    sctx.clearRect(0, 0, width, height);
    sctx.drawImage(this.overlay, 0, 0);
    const ctx = this.ctx2d;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0); // rayon et image en pixels physiques
    ctx.globalAlpha = opacity;
    ctx.filter = `blur(${radius.toFixed(2)}px)`;
    ctx.drawImage(scratch, 0, 0);
    ctx.restore(); // transform DPR, filtre et alpha remis dans l'état du tracé ASCII
  }

  // Met à jour les paramètres (fusion partielle possible), sans saut de phase.
  setParams(patch = {}) {
    const merged = { ...this.params, ...(patch && typeof patch === "object" ? patch : {}) };
    this.params = clampParams(merged);
    this._applyBayerSize();
    this._asciiLast = -Infinity; // tout réglage change la vue ASCII : tracé immédiat
    this._asciiIssued = -Infinity;
    this._asciiDirty = true;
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

  // Palette → tableau d'uniforms (couleurs sRGB 0..1). Retourne le nombre d'arrêts.
  _uploadPalette() {
    const p = this.params;
    const count = Math.min(p.palette.length, MAX_PALETTE_STOPS);
    this._paletteBuf.fill(0);
    for (let i = 0; i < count; i++) {
      const [r, g, b] = hexToRgb(p.palette[i]);
      this._paletteBuf[i * 3] = r;
      this._paletteBuf[i * 3 + 1] = g;
      this._paletteBuf[i * 3 + 2] = b;
    }
    return count;
  }

  // ① Passe scène → texture pleine résolution (rgb = couleur continue, a = t).
  _renderScenePass(T, tg, count) {
    const gl = this.gl;
    const p = this.params;
    const width = tg.width;
    const height = tg.height;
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
    if (u.uRotation) gl.uniform1f(u.uRotation, rotationRadians(p.rotation) + this.rotationPhase);
    if (u.uSymmetry) gl.uniform1i(u.uSymmetry, symmetryIndex(p.symmetry));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ②–⑥ Bright-pass sur t → bloomA (demi-résolution), puis flou gaussien séparable
  // H puis V, BLOOM_BLUR_ITERATIONS fois (ping-pong A ↔ B).
  _renderBloomPasses(tg) {
    const gl = this.gl;
    const { bloomW, bloomH } = tg;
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
  }

  render(T = this.time, forceAscii = false) {
    const gl = this.gl;
    const p = this.params;
    const width = Math.max(1, this.canvas.width);
    const height = Math.max(1, this.canvas.height);
    const tg = this._ensureTargets(width, height);

    // ——— ⑧ Mode ASCII : overlay 2D opaque au-dessus du canvas WebGL (SPEC-V2.md §3) ——
    // Aucune passe finale (l'overlay la masque entièrement) et aucun pipeline à 60 i/s :
    // scène + bloom + passe cellule ne tournent qu'à la cadence adaptative (voir _drawAscii).
    if (p.renderMode === "ascii") {
      if (this.overlay.hidden) {
        this.overlay.hidden = false;
        this._asciiLast = -Infinity; // première vue ASCII : tracé immédiat
        this._asciiIssued = -Infinity;
        this._asciiDirty = true;
      }
      this._drawAscii(T, tg, forceAscii);
      return;
    }
    // Mode dither : overlay masqué, lecture asynchrone sans objet.
    if (!this.overlay.hidden) {
      this.overlay.hidden = true; // le mode dither reste strictement identique à v1
      this._cancelReadback();
    }

    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);

    const count = this._uploadPalette();

    // ——— 1. Passe scène → texture pleine résolution ——————————————————
    this._renderScenePass(T, tg, count);

    // ——— 2. Bright-pass + ③–⑥ flou gaussien séparable ————————————————
    this._renderBloomPasses(tg);

    // ——— ⑦ Passe finale → canvas (ou cible nette si le flou est actif) ————————
    // v2.0.1 : blurEnabled, mode dither et intensité non nulle → la passe finale écrit
    // dans une cible pleine résolution (tg.sharp) qui sert d'image nette à la
    // composition ; sinon, chemin strictement identique à la v2.0.0 (écriture directe
    // dans le canvas). Intensité nulle = aucun flou : le chemin v2.0.0 est repris.
    const renderBlur = p.blurEnabled === true && p.renderMode !== "ascii" && p.blurAmount > 0;
    if (renderBlur) this._ensureBlurTargets(tg);
    {
      const { program, uniforms: u } = this.programs.final;
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, renderBlur ? tg.sharp.fbo : null);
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

    // ——— ⑨–⑩ Flou du rendu (v2.0.1, seulement si blurEnabled) ————————————————
    // Flou gaussien séparable RGB : sharp → blurB (H) → blurA (V), RENDER_BLUR_ITERATIONS
    // fois ; le pas par prise suit blurAmount (0 = pas de flou), puis composition
    // out = mix(net, flou, blurOpacity) vers le canvas. Le flou est posé par-dessus
    // l'image nette : blurOpacity = 0 redonne exactement le rendu net.
    if (renderBlur) {
      // Pas par prise : portée max (RENDER_BLUR_REACH px CSS) répartie sur RENDER_BLUR_TAPS
      // prises ; sous-pixel, il moyenne réellement le dithering au lieu de le conserver.
      const step = (Math.max(0, p.blurAmount) * RENDER_BLUR_REACH * this.dpr) / RENDER_BLUR_TAPS;
      {
        const { program, uniforms: u } = this.programs.renderBlur;
        gl.useProgram(program);
        let source = tg.sharp.tex;
        for (let iteration = 0; iteration < RENDER_BLUR_ITERATIONS; iteration++) {
          // horizontal : source → blurB
          gl.bindFramebuffer(gl.FRAMEBUFFER, tg.blurB.fbo);
          gl.viewport(0, 0, width, height);
          this._bindTexture(0, source, u.uSource);
          if (u.uResolution) gl.uniform2f(u.uResolution, width, height);
          if (u.uDirection) gl.uniform2f(u.uDirection, step / width, 0);
          gl.drawArrays(gl.TRIANGLES, 0, 3);

          // vertical : blurB → blurA
          gl.bindFramebuffer(gl.FRAMEBUFFER, tg.blurA.fbo);
          gl.viewport(0, 0, width, height);
          this._bindTexture(0, tg.blurB.tex, u.uSource);
          if (u.uResolution) gl.uniform2f(u.uResolution, width, height);
          if (u.uDirection) gl.uniform2f(u.uDirection, 0, step / height);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          source = tg.blurA.tex;
        }
      }
      {
        const { program, uniforms: u } = this.programs.composite;
        gl.useProgram(program);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, width, height);
        this._bindTexture(0, tg.sharp.tex, u.uNet);
        this._bindTexture(1, tg.blurA.tex, u.uBlur);
        if (u.uResolution) gl.uniform2f(u.uResolution, width, height);
        if (u.uOpacity) gl.uniform1f(u.uOpacity, p.blurOpacity);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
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
      const dtScene = dt * this.params.speed;
      this.time += dtScene;
      // Phase de rotation automatique : n'avance que hors « Stop rotation » ; au dégel
      // elle reprend exactement d'où elle s'était arrêtée (aucun saut d'angle).
      this.rotationPhase += rotationPhaseStep(dtScene, this.params.stopRotation);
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
    this._asciiBlur = null;
    for (const { program } of Object.values(this.programs)) gl.deleteProgram(program);
    gl.deleteVertexArray(this.vao);
  }
}
