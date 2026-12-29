// Point d'entrée : instancie le moteur avec les derniers réglages enregistrés
// (DEFAULT_PARAMS au premier chargement) puis construit le panneau de contrôle.

import { Engine } from "./engine.js";
import { initPanel } from "./panel.js";
import { defaultStorage, loadStoredParams } from "./ui-model.js";

const canvas = document.getElementById("scene");
const overlay = document.getElementById("ascii-overlay");
const status = document.getElementById("status");

try {
  const engine = new Engine(canvas, loadStoredParams(defaultStorage()), { overlay });
  engine.start();
  window.engine = engine;
  window.panel = initPanel(engine, { status });
} catch (error) {
  if (status) status.textContent = `Rendu indisponible : ${error.message}`;
  throw error;
}
