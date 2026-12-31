// Panneau de contrôle : construit le DOM depuis PARAM_SCHEMA (17 contrôles + presets),
// câble pause/aléatoire/réinitialisation/export PNG, export vidéo WebM, partage par URL,
// presets personnalisés (enregistrement, suppression, import/export JSON), les raccourcis
// clavier et la sauvegarde des derniers réglages en localStorage. Aucune dépendance externe.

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
  presetsFilename,
  randomParams,
  removePaletteColor,
  saveStoredParams,
  valueId,
} from "./ui-model.js";
import { buildShareUrl, copyText, writeShareHash } from "./share.js";
import { MAX_PRESET_NAME, createUserPresets } from "./user-presets.js";
import {
  VideoRecorder,
  createAsciiCompositor,
  downloadBlob,
  recordButtonLabel,
  recorderFilename,
} from "./recorder.js";

// Valeur du <option> d'un preset personnalisé : préfixe distinctif des noms intégrés.
const USER_PRESET_PREFIX = "user:";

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
  const env = options.env ?? globalThis;
  const historyObj = options.history ?? (env ? env.history : null);
  const currentHref =
    typeof options.href === "function"
      ? options.href
      : () => {
          try {
            return env && env.location ? String(env.location.href) : "";
          } catch {
            return "";
          }
        };
  if (!panel) throw new Error("initPanel : panneau #panel introuvable");

  let params = clampParams(engine.getParams());
  let exporting = false;
  let paletteRows = [];
  const fields = new Map();
  const userPresets = createUserPresets(storage);
  const recorder = new VideoRecorder(engine.canvas, { env, onStateChange: syncRecordButton });

  function setStatus(message) {
    if (statusEl) statusEl.textContent = message ?? "";
  }

  // Chaque changement de réglage est persisté et reflété dans le fragment de l'URL
  // (le lien de la barre d'adresse reste toujours partageable).
  function persist() {
    saveStoredParams(storage, params);
    syncUrl();
  }

  function syncUrl() {
    writeShareHash(historyObj, currentHref(), params);
  }

  // ——— Construction des contrôles ————————————————————————————————————————

  const presetSelect = h("select", {
    id: "preset-select",
    class: "preset-select",
    on: { change: onPresetChange },
  });

  const presetNameInput = h("input", {
    id: "preset-name",
    class: "text-input",
    type: "text",
    maxlength: String(MAX_PRESET_NAME),
    placeholder: "Nom du preset",
    "aria-label": "Nom du preset",
    on: { keydown: onPresetNameKey },
  });

  const presetSaveButton = h("button", {
    id: "btn-preset-save",
    type: "button",
    class: "btn btn-subtle",
    text: "Enregistrer le preset…",
    on: { click: saveCurrentPreset },
  });

  const presetDeleteButton = h("button", {
    id: "btn-preset-delete",
    type: "button",
    class: "btn btn-subtle",
    text: "Supprimer le preset",
    on: { click: deleteCurrentPreset },
  });

  const presetExportButton = h("button", {
    id: "btn-preset-export",
    type: "button",
    class: "btn btn-subtle",
    text: "Exporter JSON",
    on: { click: exportUserPresets },
  });

  const presetImportButton = h("button", {
    id: "btn-preset-import",
    type: "button",
    class: "btn btn-subtle",
    text: "Importer JSON",
    on: { click: () => presetFileInput.click() },
  });

  const presetFileInput = h("input", {
    id: "preset-import-file",
    type: "file",
    accept: "application/json,.json",
    hidden: true,
    on: { change: importUserPresetsFile },
  });

  const presetField = h("div", { class: "field preset-field", id: "preset-field" }, [
    h("label", { for: "preset-select", text: "Preset" }),
    presetSelect,
    h("div", { class: "preset-row" }, [presetNameInput, presetSaveButton]),
    h("div", { class: "preset-row preset-row-actions" }, [
      presetExportButton,
      presetImportButton,
      presetDeleteButton,
    ]),
    presetFileInput,
  ]);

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

  const recordButton = h("button", {
    id: "btn-record",
    type: "button",
    class: "btn btn-accent btn-record",
    text: recordButtonLabel(false),
    "aria-pressed": "false",
    on: { click: toggleRecording },
  });

  const shareButton = h("button", {
    id: "btn-share",
    type: "button",
    class: "btn",
    text: "Copier le lien",
    on: { click: copyShareLink },
  });

  // Champs dans l'ordre de PARAM_SCHEMA : sliders, select Bayer, palette.
  const body = h("div", { class: "panel-body" }, [presetField, paletteField]);

  for (const key of Object.keys(PARAM_SCHEMA)) {
    const schema = PARAM_SCHEMA[key];
    if (schema.type === "range") body.append(buildRangeField(key));
    else if (schema.type === "select") body.append(buildSelectField(key));
    else if (schema.type === "toggle") body.append(buildToggleField(key));
  }

  body.append(
    h("div", { class: "actions" }, [
      pauseButton,
      randomButton,
      resetButton,
      exportButton,
      recordButton,
      shareButton,
    ]),
    h("p", {
      class: "hint",
      text: "Espace : pause · R : aléatoire · S : export PNG · V : vidéo WebM · H : panneau",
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

  // Toggle (v2.0.1) : case à cocher #param-<clé>, libellé cliquable relié par for/id.
  function buildToggleField(key) {
    const id = controlId(key);
    const input = h("input", {
      type: "checkbox",
      id,
      class: "toggle",
      on: { change: (event) => onToggleChange(key, event.target.checked) },
    });
    input.checked = params[key] === true;
    const fieldEl = h("div", { class: "field field-toggle" }, [
      h("label", { for: id, class: "toggle-label" }, [
        input,
        h("span", { class: "toggle-text", text: UI_LABELS[key] }),
      ]),
    ]);
    fields.set(key, { input, fieldEl });
    return fieldEl;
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

  // Toggle générique (v2.0.1) : stopRotation, blurEnabled. La valeur normalisée est
  // toujours un booléen strict, et les sliders du flou suivent l'état du toggle.
  function onToggleChange(key, checked) {
    params = clampParams({ ...params, [key]: checked === true });
    engine.setParams({ [key]: params[key] });
    const entry = fields.get(key);
    if (entry) entry.input.checked = params[key];
    syncBlurControls();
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

  // v2.0.1 : les deux sliders du flou ne servent que si le flou est activé — désactivés
  // (et grisés) quand blurEnabled est faux, leurs valeurs restant dans params.
  function syncBlurControls() {
    const enabled = params.blurEnabled === true;
    for (const key of ["blurAmount", "blurOpacity"]) {
      const entry = fields.get(key);
      if (!entry) continue;
      entry.input.disabled = !enabled;
      if (entry.fieldEl) entry.fieldEl.classList.toggle("is-disabled", !enabled);
    }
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
      } else if (schema.type === "toggle") {
        entry.input.checked = params[key] === true;
      }
    }
    syncPalette();
    syncRenderMode();
    syncBlurControls();
  }

  // ——— Presets ——————————————————————————————————————————————————————————

  // Reconstruit les options : « Personnalisé », les 5 presets intégrés, puis les presets
  // personnalisés dans un groupe « Mes presets » (valeur préfixée `user:`).
  function rebuildPresetOptions() {
    const previous = presetSelect.value;
    presetSelect.textContent = "";
    presetSelect.append(h("option", { value: "", text: PRESET_CUSTOM_LABEL }));
    for (const name of Object.keys(PRESETS)) presetSelect.append(h("option", { value: name, text: name }));
    const customs = userPresets.list();
    if (customs.length) {
      const group = h("optgroup", { label: "Mes presets" });
      for (const entry of customs) {
        group.append(h("option", { value: `${USER_PRESET_PREFIX}${entry.name}`, text: entry.name }));
      }
      presetSelect.append(group);
    }
    presetSelect.value = hasPresetOption(previous) ? previous : "";
    syncPresetDelete();
  }

  function hasPresetOption(value) {
    const options = presetSelect.options;
    for (let i = 0; i < options.length; i++) {
      if (options[i].value === value) return true;
    }
    return false;
  }

  function selectedUserPresetName() {
    const value = presetSelect.value;
    return value.startsWith(USER_PRESET_PREFIX) ? value.slice(USER_PRESET_PREFIX.length) : "";
  }

  function syncPresetDelete() {
    const name = selectedUserPresetName();
    presetDeleteButton.disabled = !name;
    presetDeleteButton.setAttribute(
      "aria-label",
      name ? `Supprimer le preset ${name}` : "Supprimer le preset (sélectionnez un preset personnalisé)",
    );
  }

  function onPresetChange(event) {
    const value = event.target.value;
    if (value.startsWith(USER_PRESET_PREFIX)) {
      const entry = userPresets.get(value.slice(USER_PRESET_PREFIX.length));
      if (!entry) {
        rebuildPresetOptions();
        return;
      }
      applyParams(entry.params, value);
      return;
    }
    const preset = PRESETS[value];
    if (!preset) {
      syncPresetDelete();
      return;
    }
    applyParams(preset, value);
  }

  function onPresetNameKey(event) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    saveCurrentPreset();
  }

  function setPresetCustom() {
    presetSelect.value = "";
    syncPresetDelete();
  }

  function applyParams(next, presetValue = "") {
    params = clampParams(next);
    engine.setParams(params);
    syncAll();
    presetSelect.value = hasPresetOption(presetValue) ? presetValue : "";
    syncPresetDelete();
    persist();
  }

  // « Enregistrer le preset… » : le nom vient du champ texte, le contenu des réglages courants.
  function saveCurrentPreset() {
    const result = userPresets.save(presetNameInput.value, params);
    if (!result.ok) {
      setStatus(`Preset non enregistré : ${result.reason}`);
      return;
    }
    presetNameInput.value = "";
    rebuildPresetOptions();
    presetSelect.value = `${USER_PRESET_PREFIX}${result.entry.name}`;
    syncPresetDelete();
    setStatus(
      result.updated
        ? `Preset « ${result.entry.name} » mis à jour`
        : `Preset « ${result.entry.name} » enregistré`,
    );
  }

  function deleteCurrentPreset() {
    const name = selectedUserPresetName();
    if (!name) return;
    const removed = userPresets.remove(name);
    rebuildPresetOptions();
    presetSelect.value = "";
    syncPresetDelete();
    setStatus(removed ? `Preset « ${name} » supprimé` : `Preset « ${name} » introuvable`);
  }

  function exportUserPresets() {
    const json = userPresets.export();
    const name = presetsFilename(new Date());
    const blob = new Blob([json], { type: "application/json" });
    if (!downloadBlob(doc, blob, name)) {
      setStatus("Export des presets impossible");
      return;
    }
    setStatus(`Presets exportés : ${name}`);
  }

  function readFileText(file) {
    return new Promise((resolve, reject) => {
      const reader = new env.FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(new Error("lecture du fichier impossible"));
      reader.readAsText(file);
    });
  }

  async function importUserPresetsFile(event) {
    const input = event.target;
    const file = input && input.files && input.files[0];
    if (!file) return;
    try {
      const text = typeof file.text === "function" ? await file.text() : await readFileText(file);
      const report = userPresets.import(text);
      rebuildPresetOptions();
      if (!report.ok) {
        setStatus(`Import impossible : ${report.error ?? "fichier invalide"}`);
        return;
      }
      setStatus(
        `Presets importés : ${report.added} ajouté(s), ${report.updated} mis à jour, ${report.skipped} ignoré(s)`,
      );
    } catch (error) {
      setStatus(`Import impossible : ${error.message}`);
    } finally {
      if (input) input.value = "";
    }
  }

  // ——— Export vidéo WebM ————————————————————————————————————————————————

  function syncRecordButton() {
    const active = recorder.recording;
    recordButton.textContent = recordButtonLabel(active);
    recordButton.setAttribute("aria-pressed", String(active));
    recordButton.setAttribute(
      "aria-label",
      active ? "Arrêter l'enregistrement vidéo" : "Enregistrer une vidéo WebM",
    );
    recordButton.classList.toggle("is-recording", active);
  }

  async function startRecording() {
    if (!recorder.supported) {
      setStatus("Enregistrement vidéo non supporté par ce navigateur");
      return;
    }
    if (recorder.recording) return;
    try {
      // Mode ASCII : on capture le composite fond + glyphes (ce que l'utilisateur voit),
      // le canvas WebGL ne portant pas les glyphes. Mode dither : le canvas directement.
      const compositor = params.renderMode === "ascii" ? createAsciiCompositor(engine, doc) : null;
      recorder.start({ compositor });
      syncRecordButton();
      setStatus("Enregistrement vidéo en cours…");
    } catch (error) {
      syncRecordButton();
      setStatus(`Enregistrement impossible : ${error.message}`);
    }
  }

  async function stopRecording() {
    if (!recorder.recording) return;
    let blob = null;
    try {
      blob = await recorder.stop();
    } catch (error) {
      syncRecordButton();
      setStatus(`Enregistrement impossible : ${error.message}`);
      return;
    }
    syncRecordButton();
    if (!blob || blob.size === 0) {
      setStatus("Enregistrement vide : aucun fichier exporté");
      return;
    }
    const name = recorderFilename(new Date());
    if (!downloadBlob(doc, blob, name)) {
      setStatus(`Enregistrement terminé : téléchargement de ${name} impossible`);
      return;
    }
    setStatus(`Vidéo exportée : ${name}`);
  }

  function toggleRecording() {
    return recorder.recording ? stopRecording() : startRecording();
  }

  // ——— Partage par URL ——————————————————————————————————————————————————

  async function copyShareLink() {
    const url = buildShareUrl(currentHref(), params);
    const ok = await copyText(url, env);
    if (ok) {
      setStatus("Lien copié dans le presse-papiers");
      return;
    }
    syncUrl();
    setStatus("Copie impossible : le lien est dans la barre d'adresse");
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
    } else if (lower === "v") {
      event.preventDefault();
      toggleRecording();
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
  rebuildPresetOptions();
  if (!recorder.supported) {
    recordButton.disabled = true;
    recordButton.title = "Enregistrement vidéo non supporté par ce navigateur";
  }
  syncRecordButton();
  syncUrl();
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
    toggleRecording,
    copyShareLink,
    recorder,
    userPresets,
    destroy() {
      doc.removeEventListener("keydown", onKeyDown);
      if (toggleButton) toggleButton.removeEventListener("click", togglePanel);
      if (recorder.recording) recorder.stop();
    },
  };
}
