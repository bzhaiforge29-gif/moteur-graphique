// Export vidéo WebM : MediaRecorder sur le canvas de la scène (mode dither) ou sur un
// canvas composite 2D fond + overlay ASCII (mode ascii, pour capturer ce que l'utilisateur
// voit). Les helpers purs (choix du type MIME, nom de fichier, détection du support,
// libellé du bouton) sont testables sous `node --test` ; VideoRecorder reçoit `env`
// (window par défaut) pour rester pilotable avec des objets factices.
// Interfaces : RECORD_FPS, RECORD_BITRATE, RECORD_MIME_CANDIDATES, pickMimeType,
// recorderFilename, missingRecordingFeature, isRecordingSupported, recordButtonLabel,
// createAsciiCompositor, downloadBlob, VideoRecorder.

import { asciiBackground } from "./ascii.js";
import { exportFilename } from "./ui-model.js";

export const RECORD_FPS = 30;
export const RECORD_BITRATE = 8_000_000;
// Ordre de préférence : VP9, puis VP8, puis le type par défaut du navigateur.
export const RECORD_MIME_CANDIDATES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];

// Choisit le premier type accepté. `isSupported` : prédicat (type) => booléen,
// tableau de types acceptés, ou absent (tout est accepté). Retourne "" si aucun.
export function pickMimeType(isSupported) {
  let test;
  if (typeof isSupported === "function") test = isSupported;
  else if (Array.isArray(isSupported)) test = (type) => isSupported.includes(type);
  else test = () => true;
  for (const type of RECORD_MIME_CANDIDATES) {
    let ok = false;
    try {
      ok = test(type) === true;
    } catch {
      ok = false;
    }
    if (ok) return type;
  }
  return "";
}

// Horodatage local compact, même convention que l'export PNG : .webm au lieu de .png.
export function recorderFilename(date = new Date()) {
  return exportFilename(date).replace(/\.png$/, ".webm");
}

// Nom de la première fonctionnalité manquante, ou "" si l'enregistrement est possible.
export function missingRecordingFeature(env = globalThis) {
  if (!env || typeof env.MediaRecorder !== "function") return "MediaRecorder";
  const proto = env.HTMLCanvasElement && env.HTMLCanvasElement.prototype;
  if (!proto || typeof proto.captureStream !== "function") return "captureStream";
  return "";
}

export function isRecordingSupported(env = globalThis) {
  return missingRecordingFeature(env) === "";
}

// Libellé du bouton selon l'état.
export function recordButtonLabel(recording) {
  return recording ? "Arrêter" : "Enregistrer";
}

// Composite 2D du mode ASCII : fond (palette[0]) + overlay de glyphes, aux dimensions
// de l'overlay (pixels physiques). `draw()` est appelé à chaque image de la capture.
export function createAsciiCompositor(engine, doc = globalThis.document) {
  const canvas = doc.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Recorder : contexte 2D indisponible pour le composite ASCII");
  function draw() {
    const overlay = engine.overlay;
    const width = Math.max(1, overlay ? overlay.width : engine.canvas.width);
    const height = Math.max(1, overlay ? overlay.height : engine.canvas.height);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const params = typeof engine.getParams === "function" ? engine.getParams() : {};
    ctx.fillStyle = asciiBackground(params.palette);
    ctx.fillRect(0, 0, width, height);
    if (overlay) ctx.drawImage(overlay, 0, 0, width, height);
  }
  draw();
  return {
    canvas,
    draw,
    dispose() {
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}

// Télécharge un blob via un lien temporaire. Retourne false si le document ne permet pas
// de fabriquer le lien.
export function downloadBlob(doc, blob, filename) {
  if (!doc || typeof doc.createElement !== "function" || typeof URL === "undefined") return false;
  const url = URL.createObjectURL(blob);
  const link = doc.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  const host = doc.body ?? doc.documentElement;
  if (!host || typeof host.append !== "function") return false;
  host.append(link);
  if (typeof link.click === "function") link.click();
  if (typeof link.remove === "function") link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}

// Enregistreur : capture le canvas de la scène (ou le composite ASCII fourni à start()).
export class VideoRecorder {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.fps = options.fps ?? RECORD_FPS;
    this.bitrate = options.bitrate ?? RECORD_BITRATE;
    this.env = options.env ?? globalThis;
    this.onStateChange = typeof options.onStateChange === "function" ? options.onStateChange : null;
    this.recorder = null;
    this.chunks = [];
    this.compositor = null;
    this.stream = null;
    this.mimeType = "";
    this._raf = 0;
    this._stopPromise = null;
  }

  get supported() {
    return isRecordingSupported(this.env);
  }

  get recording() {
    return !!this.recorder && this.recorder.state !== "inactive";
  }

  // Démarre l'enregistrement. `options.compositor` : composite ASCII (createAsciiCompositor),
  // absent = le canvas de la scène est capturé tel quel. Lève une Error explicite si le
  // navigateur ne sait pas enregistrer.
  start(options = {}) {
    if (this.recording) return false;
    const env = this.env;
    const missing = missingRecordingFeature(env);
    if (missing === "MediaRecorder") {
      throw new Error("Enregistrement vidéo non supporté : MediaRecorder absent");
    }
    if (missing === "captureStream") {
      throw new Error("Enregistrement vidéo non supporté : captureStream absent");
    }
    const fps = options.fps ?? this.fps;
    const bitrate = options.bitrate ?? this.bitrate;
    const compositor = options.compositor ?? null;
    const source = compositor ? compositor.canvas : this.canvas;
    if (!source || typeof source.captureStream !== "function") {
      throw new Error("Enregistrement vidéo impossible : capture du canvas indisponible");
    }
    const stream = source.captureStream(fps);
    if (!stream) throw new Error("Enregistrement vidéo impossible : flux de capture vide");

    const Ctor = env.MediaRecorder;
    const mimeType = pickMimeType(
      typeof Ctor.isTypeSupported === "function" ? (type) => Ctor.isTypeSupported(type) : undefined,
    );
    let recorder = null;
    if (mimeType) {
      try {
        recorder = new Ctor(stream, { mimeType, videoBitsPerSecond: bitrate });
      } catch {
        recorder = null; // type refusé à la construction (ensemble MIME incomplet)
      }
    }
    if (!recorder) {
      try {
        recorder = new Ctor(stream, { videoBitsPerSecond: bitrate });
      } catch {
        recorder = new Ctor(stream);
      }
    }

    this.chunks = [];
    this.recorder = recorder;
    this.stream = stream;
    this.compositor = compositor;
    this.mimeType = recorder.mimeType || mimeType || "video/webm";
    recorder.ondataavailable = (event) => {
      if (event && event.data && event.data.size > 0) this.chunks.push(event.data);
    };
    this._stopPromise = new Promise((resolve) => {
      recorder.onstop = () => this._finish(resolve);
    });
    recorder.start(1000); // un morceau par seconde : rien ne grossit en mémoire sans borne
    if (compositor) this._pump();
    if (this.onStateChange) this.onStateChange(true);
    return true;
  }

  // Boucle de rendu du composite (rAF si disponible, minuterie sinon).
  _pump() {
    const tick = () => {
      if (!this.recording) return;
      try {
        if (this.compositor) this.compositor.draw();
      } catch {
        // une image ratée ne doit pas couper l'enregistrement
      }
      const raf = this.env.requestAnimationFrame;
      if (typeof raf === "function") this._raf = raf(tick);
      else this._raf = setTimeout(tick, 1000 / this.fps);
    };
    const raf = this.env.requestAnimationFrame;
    if (typeof raf === "function") this._raf = raf(tick);
    else this._raf = setTimeout(tick, 1000 / this.fps);
  }

  // Arrête l'enregistrement ; résout avec le Blob WebM (ou null si aucun morceau).
  stop() {
    if (!this.recorder || !this._stopPromise) return Promise.resolve(null);
    if (this._raf) {
      const caf = this.env.cancelAnimationFrame;
      if (typeof caf === "function") caf(this._raf);
      else clearTimeout(this._raf);
      this._raf = 0;
    }
    const promise = this._stopPromise;
    try {
      if (this.recorder.state !== "inactive") this.recorder.stop();
    } catch {
      // état déjà inactif : onstop a déjà résolu la promesse
    }
    return promise;
  }

  _finish(resolve) {
    try {
      if (this.stream && typeof this.stream.getTracks === "function") {
        for (const track of this.stream.getTracks()) track.stop();
      }
    } catch {
      // flux déjà fermé
    }
    if (this.compositor && typeof this.compositor.dispose === "function") this.compositor.dispose();
    const type = this.mimeType || "video/webm";
    const BlobCtor = this.env.Blob ?? Blob;
    const blob = this.chunks.length ? new BlobCtor(this.chunks, { type }) : null;
    this.chunks = [];
    this.recorder = null;
    this.compositor = null;
    this.stream = null;
    this.mimeType = "";
    this._stopPromise = null;
    if (this.onStateChange) this.onStateChange(false);
    resolve(blob);
  }
}
