// Panneau de contrôle : construit le DOM depuis PARAM_SCHEMA (13 contrôles + presets),
// câble pause/aléatoire/réinitialisation/export PNG, les raccourcis clavier et la
// sauvegarde des derniers réglages en localStorage. Aucune dépendance externe.

import { DEFAULT_PARAMS, PARAM_SCHEMA, PRESETS, clampParams } from "./params.js";
import {
  PALETTE_ADD_COLOR,
  PRESET_CUSTOM_LABEL,
  UI_LABELS,
  addPaletteColor,
  controlId,
  defaultStorage,
  exportFilename,
  formatValue,
  randomParams,
  removePaletteColor,
  saveStoredParams,
  valueId,
} from "./ui-model.js";

// Petit constructeur d'éléments : `text` remplit le contenu, `on` attache des écouteurs,
// les propriétés connues de l'élément sont affectées directement, le reste en attribut.
function h(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "on") {
      for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
    } else if (key in node) node[key] = value;
    else node.setAttribute(key, String(value));
  }
  for (const child of [].concat(children)) {
    if (child !== undefined && child !== null && child !== false) node.append(child);
  }
  return node;
}

// Un focus dans un champ de saisie ne doit déclencher aucun raccourci clavier.
function isTextEntry(target) {
  if (!target || typeof target.tagName !== "string") return false;
  const tag = target.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  return target.isContentEditable === true;
}

export function initPanel(engine, options = {}) {
  const doc = options.document ?? document;
  const storage = options.storage ?? defaultStorage();
  const panel = options.panel ?? doc.getElementById("panel");
  const toggleButton = options.toggle ?? doc.getElementById("btn-panel");
  const statusEl = options.status ?? doc.getElementById("status");
  if (!panel) throw new Error("initPanel : panneau #panel introuvable");

  let params = clampParams(engine.getParams());
  let exporting = false;
  let paletteRows = [];
  const fields = new Map();

  function setStatus(message) {
    if (statusEl) statusEl.textContent = message ?? "";
  }

  function persist() {
    saveStoredParams(storage, params);
  }

  // ——— Construction des contrôles ————————————————————————————————————————

  const presetSelect = h("select", {
    id: "preset-select",
    class: "preset-select",
    on: { change: onPresetChange },
  });
  presetSelect.append(h("option", { value: "", text: PRESET_CUSTOM_LABEL }));
  for (const name of Object.keys(PRESETS)) presetSelect.append(h("option", { value: name, text: name }));

  const paletteList = h("div", { id: "palette-list", class: "palette-list" });

  const addColorButton = h("button", {
    id: "palette-add",
    type: "button",
    class: "btn btn-subtle",
    text: "+ Ajouter une couleur",
    on: { click: onPaletteAdd },
  });

  const paletteField = h(
    "div",
    {
      class: "field field-palette",
      id: controlId("palette"),
      role: "group",
      "aria-labelledby": `${controlId("palette")}-label`,
    },
    [
      h("span", { class: "field-label", id: `${controlId("palette")}-label`, text: UI_LABELS.palette }),
      paletteList,
      addColorButton,
    ],
  );

  const pauseButton = h("button", {
    id: "btn-pause",
    type: "button",
    class: "btn",
    text: "Pause",
    "aria-pressed": "false",
    on: { click: togglePause },
  });

  const randomButton = h("button", {
    id: "btn-random",
    type: "button",
    class: "btn",
    text: "Aléatoire",
    on: { click: applyRandom },
  });

  const resetButton = h("button", {
    id: "btn-reset",
    type: "button",
    class: "btn",
    text: "Réinitialiser",
    on: { click: applyReset },
  });

  const exportButton = h("button", {
    id: "btn-export",
    type: "button",
    class: "btn btn-accent",
    text: "Exporter PNG",
    on: { click: exportImage },
  });

  // Champs dans l'ordre de PARAM_SCHEMA : sliders, select Bayer, palette.
  const body = h("div", { class: "panel-body" }, [
    h("div", { class: "field" }, [
      h("label", { for: "preset-select", text: "Preset" }),
      presetSelect,
    ]),
    paletteField,
  ]);

  for (const key of Object.keys(PARAM_SCHEMA)) {
    const schema = PARAM_SCHEMA[key];
    if (schema.type === "range") body.append(buildRangeField(key));
    else if (schema.type === "select") body.append(buildSelectField(key));
  }

  body.append(
    h("div", { class: "actions" }, [pauseButton, randomButton, resetButton, exportButton]),
    h("p", {
      class: "hint",
      text: "Espace : pause · R : aléatoire · S : export PNG · H : panneau",
    }),
  );

  panel.textContent = "";
  panel.append(body);

  // ——— Champs ————————————————————————————————————————————————————————————

  function buildRangeField(key) {
    const schema = PARAM_SCHEMA[key];
    const id = controlId(key);
    const input = h("input", {
      type: "range",
      id,
      class: "range",
      min: String(schema.min),
      max: String(schema.max),
      step: String(schema.step),
      value: String(params[key]),
      on: { input: (event) => onRangeInput(key, event.target.value) },
    });
    const output = h("output", {
      id: valueId(key),
      class: "value",
      for: id,
      text: formatValue(key, params[key]),
    });
    const fieldEl = h("div", { class: "field" }, [
      h("div", { class: "field-head" }, [h("label", { for: id, text: UI_LABELS[key] }), output]),
      input,
    ]);
    fields.set(key, { input, output, fieldEl });
    return fieldEl;
  }

  function buildSelectField(key) {
    const schema = PARAM_SCHEMA[key];
    const id = controlId(key);
    const select = h("select", {
      id,
      on: { change: (event) => onSelectChange(key, event.target.value) },
    });
    for (const option of schema.options) {
      select.append(h("option", { value: String(option), text: String(option) }));
    }
    select.value = String(params[key]);
    fields.set(key, { input: select });
    return h("div", { class: "field" }, [h("label", { for: id, text: UI_LABELS[key] }), select]);
  }

  // ——— Palette ——————————————————————————————————————————————————————————

  function buildPaletteRow(hex, index) {
    const swatch = h("span", { class: "swatch", "aria-hidden": "true" });
    swatch.style.background = hex;
    const input = h("input", {
      type: "color",
      id: `palette-color-${index}`,
      value: hex,
      "aria-label": `Couleur ${index + 1} de la palette`,
      on: { input: (event) => onPaletteColor(index, event.target.value) },
    });
    const code = h("code", { class: "hex", text: hex });
    const remove = h("button", {
      type: "button",
      class: "icon-btn",
      id: `palette-remove-${index}`,
      text: "×",
      "aria-label": `Retirer la couleur ${index + 1}`,
      on: { click: () => onPaletteRemove(index) },
    });
    remove.disabled = params.palette.length <= PARAM_SCHEMA.palette.min;
    return { row: h("div", { class: "swatch-row" }, [swatch, input, code, remove]), swatch, input, code, remove };
  }

  function syncPalette() {
    paletteList.textContent = "";
    paletteRows = params.palette.map((hex, index) => buildPaletteRow(hex, index));
    for (const entry of paletteRows) paletteList.append(entry.row);
    addColorButton.disabled = params.palette.length >= PARAM_SCHEMA.palette.max;
  }

  function onPaletteColor(index, value) {
    if (!/^#[0-9a-fA-F]{6}$/.test(value)) return;
    if (index < 0 || index >= params.palette.length) return;
    const palette = [...params.palette];
    palette[index] = value.toLowerCase();
    params = clampParams({ ...params, palette });
    engine.setParams({ palette: params.palette });
    const entry = paletteRows[index];
    if (entry) {
      entry.swatch.style.background = params.palette[index];
      entry.code.textContent = params.palette[index];
    }
    setPresetCustom();
    persist();
  }

  function onPaletteAdd() {
    const next = addPaletteColor(params.palette, PALETTE_ADD_COLOR);
    if (next.length === params.palette.length) return;
    params = clampParams({ ...params, palette: next });
    engine.setParams({ palette: params.palette });
    syncPalette();
    setPresetCustom();
    persist();
  }

  function onPaletteRemove(index) {
    const next = removePaletteColor(params.palette, index);
    if (next.length === params.palette.length) return;
    params = clampParams({ ...params, palette: next });
    engine.setParams({ palette: params.palette });
    syncPalette();
    setPresetCustom();
    persist();
  }

  // ——— Sliders et select ————————————————————————————————————————————————

  function onRangeInput(key, raw) {
    const value = Number.parseFloat(raw);
    if (!Number.isFinite(value)) return;
    params = clampParams({ ...params, [key]: value });
    engine.setParams({ [key]: params[key] });
    const entry = fields.get(key);
    if (entry) {
      entry.input.value = String(params[key]);
      if (entry.output) entry.output.textContent = formatValue(key, params[key]);
    }
    setPresetCustom();
    persist();
  }

  // Select générique : bayerSize (numérique), symmetry et renderMode (texte) passent le
  // même chemin.
  function onSelectChange(key, raw) {
    const schema = PARAM_SCHEMA[key];
    const value = typeof schema.default === "number" ? Number(raw) : raw;
    params = clampParams({ ...params, [key]: value });
    engine.setParams({ [key]: params[key] });
    const entry = fields.get(key);
    if (entry) entry.input.value = String(params[key]);
    syncRenderMode();
    setPresetCustom();
    persist();
  }

  // « Taille ASCII » n'a de sens qu'en mode ascii : curseur désactivé (et grisé) en dither.
  function syncRenderMode() {
    const entry = fields.get("asciiSize");
    if (!entry) return;
    const ascii = params.renderMode === "ascii";
    entry.input.disabled = !ascii;
    if (entry.fieldEl) entry.fieldEl.classList.toggle("is-disabled", !ascii);
  }

  function syncAll() {
    for (const key of Object.keys(PARAM_SCHEMA)) {
      const schema = PARAM_SCHEMA[key];
      const entry = fields.get(key);
      if (!entry) continue;
      if (schema.type === "range") {
        entry.input.value = String(params[key]);
        if (entry.output) entry.output.textContent = formatValue(key, params[key]);
      } else if (schema.type === "select") {
        entry.input.value = String(params[key]);
      }
    }
    syncPalette();
    syncRenderMode();
  }

  // ——— Presets ——————————————————————————————————————————————————————————

  function onPresetChange(event) {
    const name = event.target.value;
    const preset = PRESETS[name];
    if (!preset) return;
    applyParams(preset, name);
  }

  function setPresetCustom() {
    presetSelect.value = "";
  }

  function applyParams(next, presetName = "") {
    params = clampParams(next);
    engine.setParams(params);
    syncAll();
    presetSelect.value = PRESETS[presetName] ? presetName : "";
    persist();
  }

  // ——— Actions ——————————————————————————————————————————————————————————

  function togglePause() {
    if (engine.running) engine.stop();
    else engine.start();
    syncPause();
  }

  function syncPause() {
    const paused = !engine.running;
    pauseButton.textContent = paused ? "Lecture" : "Pause";
    pauseButton.setAttribute("aria-pressed", String(paused));
    pauseButton.setAttribute("aria-label", paused ? "Reprendre l'animation" : "Mettre l'animation en pause");
  }

  function applyRandom() {
    // Le mode d'affichage courant est conservé (Aléatoire change l'image, pas la vue).
    applyParams({ ...randomParams(), renderMode: params.renderMode });
  }

  function applyReset() {
    applyParams({ ...DEFAULT_PARAMS, palette: [...DEFAULT_PARAMS.palette] });
  }

  async function exportImage() {
    if (exporting) return;
    exporting = true;
    exportButton.disabled = true;
    try {
      const blob = await engine.exportPNG();
      const name = exportFilename(new Date());
      const url = URL.createObjectURL(blob);
      const link = doc.createElement("a");
      link.href = url;
      link.download = name;
      link.rel = "noopener";
      doc.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setStatus(`Image exportée : ${name}`);
    } catch (error) {
      setStatus(`Export impossible : ${error.message}`);
    } finally {
      exporting = false;
      exportButton.disabled = false;
    }
  }

  function setPanelOpen(open) {
    panel.hidden = !open;
    if (toggleButton) {
      toggleButton.setAttribute("aria-expanded", String(open));
      toggleButton.textContent = open ? "Masquer le panneau" : "Afficher le panneau";
    }
  }

  function togglePanel() {
    setPanelOpen(panel.hidden);
  }

  // ——— Raccourcis clavier ————————————————————————————————————————————————

  function onKeyDown(event) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.repeat) return;
    if (isTextEntry(event.target)) return;

    const tag = event.target && typeof event.target.tagName === "string" ? event.target.tagName.toLowerCase() : "";
    const key = typeof event.key === "string" ? event.key : "";

    if (key === " " || key === "Spacebar" || event.code === "Space") {
      if (tag === "button") return; // l'activation native du bouton au clavier reste intacte
      event.preventDefault();
      togglePause();
      return;
    }
    const lower = key.toLowerCase();
    if (lower === "r") {
      event.preventDefault();
      applyRandom();
    } else if (lower === "s") {
      event.preventDefault();
      exportImage();
    } else if (lower === "h") {
      event.preventDefault();
      togglePanel();
    }
  }

  doc.addEventListener("keydown", onKeyDown);
  if (toggleButton) toggleButton.addEventListener("click", togglePanel);

  // ——— État initial ————————————————————————————————————————————————————

  syncAll();
  syncPause();
  setPanelOpen(!panel.hidden);
  setStatus("");

  return {
    getParams: () => ({ ...params, palette: [...params.palette] }),
    setPanelOpen,
    togglePanel,
    togglePause,
    applyRandom,
    applyReset,
    applyParams,
    exportImage,
    destroy() {
      doc.removeEventListener("keydown", onKeyDown);
      if (toggleButton) toggleButton.removeEventListener("click", togglePanel);
    },
  };
}
