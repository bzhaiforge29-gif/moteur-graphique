// Point d'entrée : instancie le moteur avec les paramètres par défaut.
// Le panneau de contrôle complet est construit dans la carte « Interface ».

import { Engine } from "./engine.js";
import { DEFAULT_PARAMS } from "./params.js";

const canvas = document.getElementById("scene");
const status = document.getElementById("status");

try {
  const engine = new Engine(canvas, DEFAULT_PARAMS);
  engine.start();
  window.engine = engine;
} catch (error) {
  if (status) status.textContent = `Rendu indisponible : ${error.message}`;
  throw error;
}
