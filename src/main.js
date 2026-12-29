// Point d'entrée : instancie le moteur avec l'état partagé par l'URL (#p=…) s'il est
// présent, sinon avec les derniers réglages enregistrés (DEFAULT_PARAMS au premier
// chargement), puis construit le panneau de contrôle.

import { Engine } from "./engine.js";
import { initPanel } from "./panel.js";
import { decodeState } from "./share.js";
import { defaultStorage, loadStoredParams, saveStoredParams } from "./ui-model.js";

const canvas = document.getElementById("scene");
const overlay = document.getElementById("ascii-overlay");
const status = document.getElementById("status");

try {
  const storage = defaultStorage();
  // Le fragment de l'URL est prioritaire sur localStorage : un lien partagé doit donner
  // exactement l'image de son auteur, même sur un navigateur qui a d'autres réglages.
  const shared = decodeState(typeof location === "undefined" ? "" : location.hash);
  const initial = shared ?? loadStoredParams(storage);
  if (shared) saveStoredParams(storage, shared);
  const engine = new Engine(canvas, initial, { overlay });
  engine.start();
  window.engine = engine;
  window.panel = initPanel(engine, { status, storage });
} catch (error) {
  if (status) status.textContent = `Rendu indisponible : ${error.message}`;
  throw error;
}
