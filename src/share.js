// Partage par URL : l'état complet des paramètres vit dans le fragment de l'URL
// (`#p=<base64url(JSON)>`). Le fragment n'est jamais envoyé au serveur, donc la
// démo statique GitHub Pages reste un simple hébergement de fichiers.
// Interfaces : HASH_PREFIX, encodeState(params), decodeState(hash), buildShareUrl(href, params),
// writeShareHash(history, href, params), copyText(text, env), fallbackCopy(text, doc).

import { DEFAULT_PARAMS, clampParams } from "./params.js";

export const HASH_PREFIX = "#p=";

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function bytesToBase64Url(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64_ALPHABET[b0 >> 2];
    out += B64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? B64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)] : "";
    out += i + 2 < bytes.length ? B64_ALPHABET[b2 & 0x3f] : "";
  }
  return out; // pas de « = » : base64url sans remplissage
}

function base64UrlToBytes(text) {
  const clean = String(text).replace(/=+$/, "");
  if (!/^[A-Za-z0-9_-]*$/.test(clean)) return null;
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    const value = B64_ALPHABET.indexOf(ch);
    if (value < 0) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  // Un reste de 6 bits non nuls ou un reste de 1..6 bits signale un encodage tronqué.
  if (bits >= 6) return null;
  return Uint8Array.from(bytes);
}

// Texte UTF-8 → base64url (sans « = »), implémenté à la main : ni btoa ni atob ne
// sont nécessaires, et la même fonction marche dans le navigateur et sous node --test.
export function base64UrlEncode(text) {
  const bytes = new TextEncoder().encode(String(text));
  return bytesToBase64Url(bytes);
}

// base64url → texte UTF-8 ; null si l'entrée n'est pas du base64url valide.
export function base64UrlDecode(text) {
  const bytes = base64UrlToBytes(text);
  if (!bytes) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

// Paramètres → fragment `#p=<base64url(JSON)>`. Les valeurs sont normalisées avant
// encodage (clampParams) : un lien ne peut transporter que des réglages valides.
export function encodeState(params) {
  const state = clampParams(params && typeof params === "object" ? params : DEFAULT_PARAMS);
  return `${HASH_PREFIX}${base64UrlEncode(JSON.stringify(state))}`;
}

// Fragment → paramètres complets, ou null si le fragment ne porte pas d'état lisible.
// Tout contenu hors schéma est normalisé par clampParams (jamais d'exception).
export function decodeState(hash) {
  if (typeof hash !== "string") return null;
  const raw = hash.trim();
  if (!raw) return null;
  const withoutHash = raw.startsWith("#") ? raw.slice(1) : raw;
  if (!withoutHash.startsWith("p=")) return null;
  const payload = withoutHash.slice(2);
  if (!payload) return null;
  const json = base64UrlDecode(payload);
  if (json === null) return null;
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return clampParams(parsed);
}

// URL complète à partager : l'origine et le chemin d'origine, fragment remplacé.
export function buildShareUrl(href, params) {
  const base = typeof href === "string" && href ? href : "http://localhost/";
  const cut = base.indexOf("#");
  const root = cut >= 0 ? base.slice(0, cut) : base;
  return `${root}${encodeState(params)}`;
}

// Écrit l'état dans la barre d'adresse sans entrée d'historique (remplace l'entrée
// courante). Retourne false si l'API n'est pas disponible ou si l'URL est refusée.
export function writeShareHash(history, href, params) {
  const next = buildShareUrl(href, params);
  try {
    if (!history || typeof history.replaceState !== "function") return false;
    history.replaceState(history.state ?? null, "", next);
    return true;
  } catch {
    return false;
  }
}

// Copie dans le presse-papiers : Clipboard API si disponible, sinon textarea +
// execCommand("copy"). Ne lève jamais ; retourne true si la copie a été acceptée.
export async function copyText(text, env = globalThis) {
  const value = String(text ?? "");
  const clipboard = env && env.navigator ? env.navigator.clipboard : null;
  if (clipboard && typeof clipboard.writeText === "function") {
    try {
      await clipboard.writeText(value);
      return true;
    } catch {
      // permission refusée ou contexte non sécurisé : on tente le repli
    }
  }
  return fallbackCopy(value, env && env.document);
}

// Repli de copie : zone de texte hors écran, sélection, commande copie du document.
export function fallbackCopy(text, doc) {
  if (!doc || typeof doc.createElement !== "function") return false;
  try {
    const area = doc.createElement("textarea");
    area.value = String(text ?? "");
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    const host = doc.body ?? doc.documentElement;
    if (!host || typeof host.append !== "function") return false;
    host.append(area);
    if (typeof area.select === "function") area.select();
    if (typeof area.setSelectionRange === "function") area.setSelectionRange(0, area.value.length);
    let ok = false;
    if (typeof doc.execCommand === "function") ok = doc.execCommand("copy") === true;
    if (typeof area.remove === "function") area.remove();
    return ok;
  } catch {
    return false;
  }
}
