import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { DEFAULT_PARAMS, PRESETS, clampParams } from "../src/params.js";
import {
  HASH_PREFIX,
  base64UrlDecode,
  base64UrlEncode,
  buildShareUrl,
  copyText,
  decodeState,
  encodeState,
  fallbackCopy,
  writeShareHash,
} from "../src/share.js";

const mainSrc = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const panelSrc = readFileSync(new URL("../src/panel.js", import.meta.url), "utf8");

// Jeux d'essai : défauts, presets, valeurs hors bornes, entrées partielles ou invalides.
const CASES = [
  ["défauts", DEFAULT_PARAMS],
  ["terminal 1-bit", PRESETS["Terminal 1-bit"]],
  ["aurore", PRESETS.Aurore],
  ["hors bornes", { speed: 99, noiseScale: -4, zoom: 100, rotation: 999, asciiSize: 2, bayerSize: 7 }],
  ["partiel", { zoom: 2.35 }],
  ["valeurs textuelles", { speed: "1.5", bayerSize: "16", ditherAmount: "abc", renderMode: "inconnu" }],
  ["palette invalide", { palette: ["rouge", "#FF0000"] }],
  ["entrée vide", {}],
];

test("encodeState : fragment #p= + base64url sans remplissage", () => {
  const hash = encodeState(DEFAULT_PARAMS);
  assert.ok(hash.startsWith(HASH_PREFIX), "préfixe #p=");
  const payload = hash.slice(HASH_PREFIX.length);
  assert.match(payload, /^[A-Za-z0-9_-]+$/, "base64url : ni +, ni /, ni =");
  assert.ok(!payload.includes("="), "aucun remplissage");
  assert.ok(hash.length < 600, `fragment compact (${hash.length} caractères)`);
});

test("decodeState(encodeState(p)) redonne clampParams(p) pour tous les jeux d'essai", () => {
  for (const [label, input] of CASES) {
    const expected = clampParams(input);
    const hash = encodeState(input);
    const decoded = decodeState(hash);
    assert.deepEqual(decoded, expected, `${label} : aller-retour fidèle`);
    assert.equal(Object.keys(decoded).length, 13, `${label} : 13 clés`);
    // Idempotence : réencoder l'état décodé redonne exactement le même fragment.
    assert.equal(encodeState(decoded), hash, `${label} : fragment stable`);
  }
});

test("decodeState : normalise sans exception tout fragment lisible", () => {
  const hash = encodeState({ speed: 42, zoom: 0.01, palette: ["#123456", "#abcdef", "#000000"], symmetry: "quatre" });
  const decoded = decodeState(hash);
  assert.deepEqual(decoded, clampParams({ speed: 42, zoom: 0.01, palette: ["#123456", "#abcdef", "#000000"], symmetry: "quatre" }));
  assert.equal(decoded.speed, 4);
  assert.equal(decoded.zoom, 0.5);
  assert.deepEqual(decoded.palette, ["#123456", "#abcdef", "#000000"]);
  assert.equal(decoded.symmetry, "quatre");
});

test("decodeState : fragiles, formats acceptés et rejets", () => {
  const hash = encodeState(PRESETS.Braise);
  const payload = hash.slice(HASH_PREFIX.length);
  assert.deepEqual(decodeState(`#p=${payload}`), clampParams(PRESETS.Braise));
  assert.deepEqual(decodeState(`p=${payload}`), clampParams(PRESETS.Braise), "sans #");
  assert.deepEqual(decodeState(`  #p=${payload}  `), clampParams(PRESETS.Braise), "espaces ignorés");

  assert.equal(decodeState(""), null);
  assert.equal(decodeState("#"), null);
  assert.equal(decodeState("#p="), null, "charge vide");
  assert.equal(decodeState("#q=abc"), null, "mauvais préfixe");
  assert.equal(decodeState("#absent"), null, "fragment sans état");
  assert.equal(decodeState("#p=@@@"), null, "caractères hors base64url");
  assert.equal(decodeState("#p=ab"), null, "base64url tronqué (1 octet reste)");
  assert.equal(decodeState("#p=abcde"), null, "base64url tronqué (reste 6 bits)");
  assert.equal(decodeState(`#p=${base64UrlEncode("pas du json")}`), null, "JSON invalide");
  assert.equal(decodeState(`#p=${base64UrlEncode("[1,2,3]")}`), null, "tableau refusé");
  assert.equal(decodeState(`#p=${base64UrlEncode('"texte"')}`), null, "chaîne refusée");
  assert.equal(decodeState(`#p=${base64UrlEncode("null")}`), null);
  assert.equal(decodeState(null), null);
  assert.equal(decodeState(undefined), null);
  assert.equal(decodeState(42), null);
});

test("decodeState : un JSON objet vide donne les défauts (clampParams complète)", () => {
  assert.deepEqual(decodeState(`#p=${base64UrlEncode("{}")}`), clampParams(DEFAULT_PARAMS));
});

test("base64Url : aller-retour UTF-8, alphabet strict", () => {
  for (const text of ["", "a", "ab", "abc", "éàç€", "{\"name\":\"Été\"}", "x".repeat(200)]) {
    const encoded = base64UrlEncode(text);
    assert.match(encoded, /^[A-Za-z0-9_-]*$/);
    assert.equal(base64UrlDecode(encoded), text, `roundtrip ${JSON.stringify(text.slice(0, 12))}`);
  }
  assert.equal(base64UrlDecode("ab="), base64UrlDecode("ab"), "remplissage toléré à la lecture");
  assert.equal(base64UrlDecode("a+b"), null, "alphabet standard refusé");
  assert.equal(base64UrlDecode("a/b"), null);
});

test("buildShareUrl : remplace le fragment, conserve chemin et requête", () => {
  const params = { ...DEFAULT_PARAMS, zoom: 2.5 };
  const hash = encodeState(params);
  assert.equal(
    buildShareUrl("https://exemple.test/moteur-graphique/?x=1#p=ancien", params),
    `https://exemple.test/moteur-graphique/?x=1${hash}`,
  );
  assert.equal(buildShareUrl("http://localhost:8177/", params), `http://localhost:8177/${hash}`);
  assert.equal(buildShareUrl("", params), `http://localhost/${hash}`, "href vide : base neutre");
  assert.deepEqual(decodeState(new URL(buildShareUrl("https://exemple.test/", params)).hash), clampParams(params));
});

test("writeShareHash : replaceState appelé avec l'URL partageable, jamais d'exception", () => {
  const calls = [];
  const history = {
    state: { keep: true },
    replaceState(state, title, url) {
      calls.push({ state, title, url });
      this.state = state;
    },
  };
  const params = { ...DEFAULT_PARAMS, rotation: 123 };
  assert.equal(writeShareHash(history, "https://exemple.test/demo/#p=old", params), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].title, "");
  assert.equal(calls[0].state.keep, true, "l'état d'historique existant est préservé");
  assert.equal(calls[0].url, `https://exemple.test/demo/${encodeState(params)}`);

  assert.equal(writeShareHash(null, "https://exemple.test/", params), false);
  const throwing = { replaceState() { throw new Error("SecurityError"); } };
  assert.equal(writeShareHash(throwing, "https://exemple.test/", params), false, "échec silencieux");
});

test("copyText : presse-papiers puis repli textarea", async () => {
  let copied = null;
  const okEnv = { navigator: { clipboard: { writeText: async (text) => { copied = text; } } } };
  assert.equal(await copyText("https://exemple.test/#p=abc", okEnv), true);
  assert.equal(copied, "https://exemple.test/#p=abc");

  const refused = { navigator: { clipboard: { writeText: async () => { throw new Error("NotAllowedError"); } } } };
  assert.equal(await copyText("lien", refused), false, "sans document : repli impossible");

  // Repli : textarea créée, sélectionnée, execCommand("copy") appelée, puis retirée.
  const log = [];
  const doc = {
    createElement(tag) {
      log.push(`create:${tag}`);
      return {
        style: {},
        value: "",
        setAttribute: (k, v) => log.push(`attr:${k}=${v}`),
        select: () => log.push("select"),
        setSelectionRange: (a, b) => log.push(`range:${a}-${b}`),
        remove: () => log.push("remove"),
      };
    },
    body: { append: (node) => log.push(`append:${node.value.length}`) },
    execCommand: (cmd) => {
      log.push(`exec:${cmd}`);
      return true;
    },
  };
  assert.equal(fallbackCopy("lien-court", doc), true);
  assert.deepEqual(log, [
    "create:textarea",
    "attr:readonly=",
    "append:10",
    "select",
    "range:0-10",
    "exec:copy",
    "remove",
  ]);

  const failDoc = { ...doc, execCommand: () => false };
  assert.equal(fallbackCopy("x", failDoc), false, "commande refusée");
  assert.equal(fallbackCopy("x", null), false, "document absent");
  assert.equal(fallbackCopy("x", { createElement: () => { throw new Error("boum"); } }), false, "jamais d'exception");

  // Chaîne complète : clipboard refusé → repli sur le document.
  const fallbackEnv = { navigator: refused.navigator, document: doc };
  assert.equal(await copyText("lien-repli", fallbackEnv), true);
});

test("intégration : hash prioritaire sur localStorage, URL réécrite à chaque changement", () => {
  assert.ok(mainSrc.includes("decodeState("), "main.js décode le fragment");
  assert.ok(mainSrc.includes("location.hash"), "main.js lit location.hash");
  const sharedIndex = mainSrc.indexOf("decodeState(");
  const storedIndex = mainSrc.indexOf("loadStoredParams(");
  assert.ok(sharedIndex >= 0 && storedIndex > sharedIndex, "le hash est lu avant loadStoredParams");
  assert.ok(mainSrc.includes("shared ?? loadStoredParams(storage)"), "priorité : hash puis localStorage");
  assert.ok(panelSrc.includes("writeShareHash("), "panel.js réécrit le fragment");
  assert.ok(panelSrc.includes("function syncUrl()"), "panel.js : synchronisation d'URL");
  assert.ok(panelSrc.includes("buildShareUrl(currentHref(), params)"), "lien construit depuis les réglages");
  assert.ok(panelSrc.includes("copyText(url, env)"), "copie avec repli");
  assert.ok(panelSrc.includes("Lien copié dans le presse-papiers"), "message de confirmation");
});
