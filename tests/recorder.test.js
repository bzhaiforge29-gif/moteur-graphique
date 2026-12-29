import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { asciiBackground } from "../src/ascii.js";
import {
  RECORD_BITRATE,
  RECORD_FPS,
  RECORD_MIME_CANDIDATES,
  VideoRecorder,
  createAsciiCompositor,
  downloadBlob,
  isRecordingSupported,
  missingRecordingFeature,
  pickMimeType,
  recordButtonLabel,
  recorderFilename,
} from "../src/recorder.js";

const panelSrc = readFileSync(new URL("../src/panel.js", import.meta.url), "utf8");

// Canvas factice : captureStream enregistre le fps demandé et renvoie un flux à pistes
// arrêtables (pour vérifier que stop() libère la capture).
function fakeCanvas() {
  return {
    width: 1280,
    height: 720,
    fps: null,
    stopped: 0,
    captureStream(fps) {
      this.fps = fps;
      const canvas = this;
      return {
        getTracks: () => [
          {
            stop() {
              canvas.stopped++;
            },
          },
        ],
      };
    },
  };
}

// Environnement factice : MediaRecorder minimal qui émet un morceau puis onstop.
function fakeEnv({ supported = "video/webm;codecs=vp9", withRaf = false } = {}) {
  const instances = [];
  class FakeMediaRecorder {
    static isTypeSupported(type) {
      return type === supported;
    }

    constructor(stream, options = {}) {
      this.stream = stream;
      this.options = options;
      this.mimeType = options.mimeType ?? "";
      this.state = "inactive";
      this.ondataavailable = null;
      this.onstop = null;
      this.timeslice = null;
      instances.push(this);
    }

    start(timeslice) {
      this.state = "recording";
      this.timeslice = timeslice;
    }

    stop() {
      this.state = "inactive";
      setTimeout(() => {
        if (this.ondataavailable) {
          this.ondataavailable({ data: new Blob(["webm"], { type: this.mimeType || "video/webm" }) });
        }
        if (this.onstop) this.onstop();
      }, 0);
    }
  }
  const env = {
    MediaRecorder: FakeMediaRecorder,
    HTMLCanvasElement: { prototype: { captureStream() {} } },
    Blob: globalThis.Blob,
    instances,
  };
  if (withRaf) {
    env.requestAnimationFrame = (cb) => setTimeout(cb, 1);
    env.cancelAnimationFrame = (id) => clearTimeout(id);
  }
  return env;
}

test("constantes : 30 i/s, débit 8 Mb/s, ordre vp9 → vp8 → webm", () => {
  assert.equal(RECORD_FPS, 30);
  assert.equal(RECORD_BITRATE, 8_000_000);
  assert.deepEqual(RECORD_MIME_CANDIDATES, ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]);
});

test("pickMimeType : premier type accepté, sinon \"\"", () => {
  assert.equal(pickMimeType(() => true), "video/webm;codecs=vp9", "tout accepté → vp9");
  assert.equal(
    pickMimeType((type) => ["video/webm;codecs=vp8", "video/webm"].includes(type)),
    "video/webm;codecs=vp8",
    "vp9 refusé → vp8",
  );
  assert.equal(pickMimeType((type) => type === "video/webm"), "video/webm", "seul le type générique accepté");
  assert.equal(pickMimeType(() => false), "", "aucun type accepté");
  assert.equal(
    pickMimeType(() => {
      throw new Error("boum");
    }),
    "",
    "prédicat qui lève : aucun type",
  );
  assert.equal(pickMimeType(["video/webm"]), "video/webm", "tableau de types acceptés");
  assert.equal(pickMimeType([]), "");
  assert.equal(pickMimeType(undefined), "video/webm;codecs=vp9", "sans prédicat : premier candidat");
  assert.equal(pickMimeType() , "video/webm;codecs=vp9");
});

test("recorderFilename : motif moteur-graphique-<horodatage>.webm", () => {
  const date = new Date(2026, 11, 29, 4, 5, 6);
  assert.equal(recorderFilename(date), "moteur-graphique-20261229-040506.webm");
  assert.match(recorderFilename(new Date()), /^moteur-graphique-\d{8}-\d{6}\.webm$/);
  assert.match(recorderFilename(), /\.webm$/, "date par défaut");
});

test("support : MediaRecorder puis captureStream, sinon nom de la fonctionnalité manquante", () => {
  const env = fakeEnv();
  assert.equal(missingRecordingFeature(env), "");
  assert.equal(isRecordingSupported(env), true);
  assert.equal(isRecordingSupported(undefined), false, "environnement sans MediaRecorder");
  assert.equal(isRecordingSupported({}), false);
  assert.equal(missingRecordingFeature({}), "MediaRecorder");
  assert.equal(missingRecordingFeature({ MediaRecorder: function () {} }), "captureStream");
  assert.equal(
    missingRecordingFeature({ MediaRecorder: function () {}, HTMLCanvasElement: { prototype: {} } }),
    "captureStream",
  );
  assert.equal(isRecordingSupported({ MediaRecorder: function () {}, HTMLCanvasElement: { prototype: { captureStream() {} } } }), true);
});

test("recordButtonLabel : Enregistrer / Arrêter", () => {
  assert.equal(recordButtonLabel(false), "Enregistrer");
  assert.equal(recordButtonLabel(true), "Arrêter");
});

test("VideoRecorder : démarre sur captureStream(30), type MIME préféré et débit demandé", async () => {
  const env = fakeEnv();
  const canvas = fakeCanvas();
  const states = [];
  const recorder = new VideoRecorder(canvas, { env, onStateChange: (active) => states.push(active) });
  assert.equal(recorder.supported, true);
  assert.equal(recorder.recording, false);

  assert.equal(recorder.start(), true);
  assert.equal(canvas.fps, 30, "captureStream(30)");
  assert.equal(recorder.recording, true);
  const instance = env.instances[0];
  assert.equal(instance.options.mimeType, "video/webm;codecs=vp9");
  assert.equal(instance.options.videoBitsPerSecond, RECORD_BITRATE);
  assert.equal(instance.timeslice, 1000, "un morceau par seconde");
  assert.deepEqual(states, [true]);

  assert.equal(recorder.start(), false, "double démarrage ignoré");
  assert.equal(env.instances.length, 1);

  const blob = await recorder.stop();
  assert.ok(blob, "blob produit");
  assert.equal(blob.type, "video/webm;codecs=vp9");
  assert.equal(blob.size, 4);
  assert.equal(recorder.recording, false);
  assert.equal(canvas.stopped, 1, "piste de capture arrêtée");
  assert.deepEqual(states, [true, false]);
  assert.equal(await recorder.stop(), null, "double arrêt : null");
});

test("VideoRecorder : repli vp8 puis type par défaut, et constructeur qui refuse le type", async () => {
  const env = fakeEnv({ supported: "video/webm;codecs=vp8" });
  const recorder = new VideoRecorder(fakeCanvas(), { env });
  recorder.start();
  assert.equal(recorder.mimeType, "video/webm;codecs=vp8");
  assert.equal(env.instances[0].options.mimeType, "video/webm;codecs=vp8");
  const blob = await recorder.stop();
  assert.equal(blob.type, "video/webm;codecs=vp8");

  // Aucun type accepté : construction sans mimeType, le type vient du recorder.
  const plainEnv = fakeEnv({ supported: "video/x-matroska" });
  const plain = new VideoRecorder(fakeCanvas(), { env: plainEnv });
  plain.start();
  assert.equal(plainEnv.instances[0].options.mimeType, undefined);
  const plainBlob = await plain.stop();
  assert.ok(plainBlob && plainBlob.size > 0);

  // Le constructeur lève avec un mimeType : on retombe sur une construction sans type.
  const pickyEnv = fakeEnv();
  const Original = pickyEnv.MediaRecorder;
  let attempts = 0;
  pickyEnv.MediaRecorder = class extends Original {
    constructor(stream, options) {
      attempts++;
      if (options && options.mimeType) throw new Error("Type non supporté");
      super(stream, options);
    }
  };
  const picky = new VideoRecorder(fakeCanvas(), { env: pickyEnv });
  picky.start();
  assert.equal(attempts, 2, "tentative avec type puis repli");
  assert.ok(await picky.stop());

  // Environnement non supporté : message explicite, aucune exception silencieuse.
  assert.throws(() => new VideoRecorder(fakeCanvas(), { env: {} }).start(), /MediaRecorder absent/);
  assert.throws(
    () => new VideoRecorder(fakeCanvas(), { env: { MediaRecorder: function () {} } }).start(),
    /captureStream absent/,
  );
  assert.throws(
    () => new VideoRecorder({ captureStream: () => null }, { env: fakeEnv() }).start(),
    /flux de capture vide/,
  );
});

test("createAsciiCompositor : fond palette[0] + overlay dessiné à la taille de l'overlay", () => {
  const calls = [];
  const ctx = {
    fillStyle: "",
    fillRect: (...args) => calls.push(["fillRect", ...args]),
    drawImage: (...args) => calls.push(["drawImage", args[0].id, ...args.slice(1)]),
  };
  const doc = {
    createElement(tag) {
      assert.equal(tag, "canvas");
      return {
        width: 0,
        height: 0,
        getContext: (type) => {
          assert.equal(type, "2d");
          return ctx;
        },
      };
    },
  };
  const overlay = { id: "overlay", width: 640, height: 360 };
  const engine = {
    canvas: { width: 1280, height: 720 },
    overlay,
    getParams: () => ({ palette: ["#0b0f1a", "#1f3b6b", "#e08b4a"] }),
  };
  const compositor = createAsciiCompositor(engine, doc);
  assert.equal(compositor.canvas.width, 640, "dimensions de l'overlay (pixels physiques)");
  assert.equal(compositor.canvas.height, 360);
  assert.equal(ctx.fillStyle, asciiBackground(["#0b0f1a", "#1f3b6b", "#e08b4a"]));
  assert.deepEqual(calls.slice(0, 2), [
    ["fillRect", 0, 0, 640, 360],
    ["drawImage", "overlay", 0, 0, 640, 360],
  ]);

  calls.length = 0;
  overlay.width = 800;
  overlay.height = 450;
  compositor.draw();
  assert.equal(compositor.canvas.width, 800, "taille suivie au redimensionnement");
  assert.equal(compositor.canvas.height, 450);
  assert.deepEqual(calls[0], ["fillRect", 0, 0, 800, 450]);

  compositor.dispose();
  assert.equal(compositor.canvas.width, 0);
  assert.equal(compositor.canvas.height, 0);
});

test("VideoRecorder : mode ASCII capture le canvas composite et pompe le dessin", async () => {
  const env = fakeEnv({ withRaf: true });
  let drawn = 0;
  const compositor = {
    canvas: fakeCanvas(),
    draw: () => {
      drawn++;
    },
    dispose: () => {
      compositor.disposed = true;
    },
    disposed: false,
  };
  const recorder = new VideoRecorder(fakeCanvas(), { env });
  recorder.start({ compositor });
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(drawn >= 2, `dessin pompé (${drawn} images)`);
  assert.equal(compositor.canvas.fps, 30, "captureStream(30) sur le composite");
  const blob = await recorder.stop();
  assert.ok(blob);
  assert.equal(compositor.disposed, true, "composite libéré à l'arrêt");
  const after = drawn;
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(drawn, after, "pompage arrêté avec l'enregistrement");
});

test("downloadBlob : lien temporaire cliqué puis retiré", () => {
  const log = [];
  const doc = {
    createElement(tag) {
      assert.equal(tag, "a");
      return {
        href: "",
        download: "",
        rel: "",
        click() {
          log.push("click");
        },
        remove() {
          log.push("remove");
        },
      };
    },
    body: {
      append(node) {
        log.push(`append:${node.download}:${node.rel}:${String(node.href).startsWith("blob:")}`);
      },
    },
  };
  const blob = new Blob(["webm"], { type: "video/webm" });
  assert.equal(downloadBlob(doc, blob, "moteur-graphique-20261229-040506.webm"), true);
  assert.deepEqual(log, ["append:moteur-graphique-20261229-040506.webm:noopener:true", "click", "remove"]);
  assert.equal(downloadBlob(null, blob, "x.webm"), false, "document absent");
  assert.equal(downloadBlob({}, blob, "x.webm"), false, "document sans createElement");
});

test("intégration panneau : bouton Enregistrer/Arrêter, raccourci V, composite ASCII", () => {
  for (const id of [
    "btn-record",
    "btn-share",
    "btn-preset-save",
    "btn-preset-delete",
    "btn-preset-export",
    "btn-preset-import",
    "preset-name",
    "preset-import-file",
  ]) {
    assert.ok(panelSrc.includes(`id: "${id}"`), `panel.js : #${id}`);
  }
  assert.ok(panelSrc.includes("function toggleRecording()"), "bascule Enregistrer/Arrêter");
  assert.ok(panelSrc.includes("function stopRecording()"), "arrêt de l'enregistrement");
  assert.ok(panelSrc.includes("function syncRecordButton()"), "libellé du bouton synchronisé");
  assert.ok(panelSrc.includes("recorderFilename(new Date())"), "nom de fichier horodaté .webm");
  assert.ok(panelSrc.includes('lower === "v"'), "raccourci V");
  assert.ok(panelSrc.includes('params.renderMode === "ascii" ? createAsciiCompositor(engine, doc) : null'), "composite ASCII");
  assert.ok(panelSrc.includes("Enregistrement vidéo en cours…"), "message d'état au démarrage");
  assert.ok(panelSrc.includes("Vidéo exportée : ${name}"), "message d'état à la fin");
  assert.ok(panelSrc.includes("Enregistrement vidéo non supporté par ce navigateur"), "cas non supporté");
  assert.ok(panelSrc.includes("Enregistrer le preset…"), "libellé du bouton de preset");
  assert.ok(panelSrc.includes("userPresets.save("), "enregistrement via l'API user-presets");
  assert.ok(panelSrc.includes("userPresets.import("), "import via l'API user-presets");
});
