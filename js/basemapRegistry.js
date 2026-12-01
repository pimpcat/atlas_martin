/**
 * Registro de mapas base del portal (Visor Studio → Mapas base).
 * Los 4 de sistema (osm, inegi, sat, local) los arma map.js; los personalizados traen
 * su fuente MapLibre ya construida desde /api/visor/basemaps.
 * Si el API no responde, se usan los 4 de sistema como siempre.
 */
import { apiUrl } from "./atlasConfig.js";
import { OFFLINE_MODE } from "./offlineMode.js";

export const SYSTEM_BASEMAP_IDS = new Set(["osm", "inegi", "sat", "local"]);
export const BASEMAPS_CHANGE_EVENT = "atlasgro-basemaps-change";

const SYSTEM_DEFAULTS = [
  { id: "osm", label: "OpenStreetMap", short: "OSM", system: true, requires_internet: true },
  { id: "inegi", label: "Topográfico gris INEGI", short: "INEGI", system: true, requires_internet: true },
  { id: "sat", label: "Imagen satelital Esri", short: "Satélite", system: true, requires_internet: true },
  { id: "local", label: "Mapa base local (MBTiles)", short: "Local", system: true, requires_internet: false },
];

let _list = SYSTEM_DEFAULTS.slice();
let _default = OFFLINE_MODE ? "local" : "osm";
/** "auto" (según deployConfig.js), "online" u "offline" — Visor Studio → Mapas base. */
let _internet = "auto";
let _rev = 0;
/** @type {Promise<void>|null} */
let _promise = null;

function absolutize(url) {
  const u = String(url || "");
  if (u.startsWith("/api/")) return apiUrl(u);
  if (u.startsWith("/") && typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}${u}`;
  }
  return u;
}

/** Copia de la fuente con URLs relativas resueltas (proxy /api/… y rutas del mismo servidor). */
export function resolveBasemapSource(source) {
  const src = { ...(source || {}) };
  if (Array.isArray(src.tiles)) src.tiles = src.tiles.map(absolutize);
  if (src.url) src.url = absolutize(src.url);
  return src;
}

export function loadBasemapRegistry() {
  if (_promise) return _promise;
  _promise = (async () => {
    try {
      const res = await fetch(apiUrl("/api/visor/basemaps"), { cache: "no-cache" });
      if (!res.ok) return;
      const data = await res.json();
      const items = Array.isArray(data?.basemaps) ? data.basemaps : [];
      const valid = items.filter(
        (b) => b?.id && (SYSTEM_BASEMAP_IDS.has(b.id) || (b.source && typeof b.source === "object")),
      );
      if (!valid.length) return;
      _list = valid;
      _internet = ["online", "offline"].includes(data.internet) ? data.internet : "auto";
      const def = String(data.default || "");
      const usable = getControlBasemaps();
      if (usable.some((b) => b.id === def)) _default = def;
      else if (usable.length && !usable.some((b) => b.id === _default)) _default = usable[0].id;
      _rev += 1;
      document.dispatchEvent(new CustomEvent(BASEMAPS_CHANGE_EVENT));
    } catch (err) {
      console.warn("[basemaps] catálogo no disponible; se usan los mapas base de sistema:", err);
    }
  })();
  return _promise;
}

export function getBasemapsRevision() {
  return _rev;
}

/** Todos los mapas base visibles, en el orden del catálogo. */
export function getBasemaps() {
  return _list.slice();
}

/** Mapas base sin internet: lo fija el Studio o, en «auto», la instalación (deployConfig.js). */
export function isBasemapsOffline() {
  if (_internet === "offline") return true;
  if (_internet === "online") return false;
  return OFFLINE_MODE;
}

/** Los que se pueden elegir ahora (sin internet se ocultan los que lo requieren). */
export function getControlBasemaps() {
  return isBasemapsOffline() ? _list.filter((b) => !b.requires_internet) : _list.slice();
}

export function getDefaultBasemap() {
  return _default;
}

export function getBasemap(id) {
  return _list.find((b) => b.id === id) || null;
}

export function getCustomBasemaps() {
  return _list.filter((b) => !SYSTEM_BASEMAP_IDS.has(b.id) && b.source);
}

export function customBasemapLayerId(id) {
  return `base-c-${id}`;
}
