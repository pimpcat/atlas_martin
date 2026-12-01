/**
 * Inventario de Viviendas (INV 2020): capas vectoriales MVT vía Martin
 * (tiles.c_inv_point / tiles.c_inv_polygon). Sin GeoJSON bbox en moveend.
 */
import { martinTileUrl } from "./atlasConfig.js";
import { getLeafletMap, whenAtlasMapReady } from "./map.js";
import { martinSourceLayer } from "./martinLayerStyle.js";
import {
  INV_ALL_LAYERS,
  INV_PANEL_GROUPS,
  getInvHoverDefaults,
  getInvHoverLayersForField,
  getInvLayer,
  isInvPolygonLayer,
  loadInvCatalog,
} from "./invVivCatalog.js";
import { invLayerIconSvg } from "./invVivIcons.js";
import { INV_ENTORNO_CODES, getEntornoLabel } from "./invVivEntorno.js";
import {
  isInvEngineEnabled,
  probeInvEngine,
  resetInvEngineProbe,
} from "./invHealth.js";

const INV_SRC_POINT = "invviv-mvt-point";
const INV_SRC_POLY = "invviv-mvt-polygon";
const INV_TABLE_POINT = "c_inv_point";
const INV_TABLE_POLY = "c_inv_polygon";
const INV_LAYER_POINT_BG = "invviv-points-bg";
const INV_LAYER_POINT_LABEL = "invviv-points-label";
const INV_LAYER_POLY = "invviv-polygons";
const INV_LAYER_POLY_OUTLINE = "invviv-poly-outline";

const MIN_ZOOM_POINT = 14;
const MIN_ZOOM_POLYGON = 14;
const MIN_ZOOM_LABELS = 15.5;

/** @type {Array<{ layerId: string, handlers: [string, Function][] }>} */
let _invTipBindings = [];
let _invTipEl = null;

/** @type {string | null} */
let _activeField = null;
let _layersReady = false;
let _getCveMun = () => null;
let _zoomCtl = null;
let _hintCtl = null;
let _entornoLegendCtl = null;
let _entornoLegendOpen = false;
/** @type {((e?: unknown) => void) | null} */
let _syncZoomUiHandler = null;
/** @type {((e?: unknown) => void) | null} */
let _mapZoomGuardHandler = null;
/** @type {((e?: unknown) => void) | null} */
let _munFilterHandler = null;
let _statusEl = null;
/** Durante zoom/pan: ocultar símbolos caros sin borrar datos. */
let _invGestureHidden = false;
/** @type {((e?: unknown) => void) | null} */
let _invGestureStartHandler = null;
/** @type {((e?: unknown) => void) | null} */
let _invGestureEndHandler = null;

function invPaintLayerIds() {
  return [
    INV_LAYER_POINT_BG,
    INV_LAYER_POINT_LABEL,
    INV_LAYER_POLY,
    INV_LAYER_POLY_OUTLINE,
  ];
}

function invLayerIdsToRemove() {
  return [
    INV_LAYER_POINT_BG,
    INV_LAYER_POINT_LABEL,
    INV_LAYER_POLY,
    INV_LAYER_POLY_OUTLINE,
    INV_SRC_POINT,
    INV_SRC_POLY,
  ];
}

function setInvLayersVisible(map, visible) {
  if (!map) return;
  const vis = visible ? "visible" : "none";
  for (const id of invPaintLayerIds()) {
    if (!map.getLayer(id)) continue;
    try {
      map.setLayoutProperty(id, "visibility", vis);
    } catch {
      /* noop */
    }
  }
}

function isBelowInvMinZoom(map) {
  if (!map || !_activeField) return false;
  return mapZoomLevel(map) < getMinZoomForField(_activeField);
}

function mapZoomLevel(map) {
  if (!map) return 0;
  const z = map.getZoom();
  return typeof z === "number" && Number.isFinite(z) ? z : 0;
}

function padCve3(cve) {
  const s = String(cve != null ? cve : "").replace(/\D/g, "");
  return s ? ("000" + s).slice(-3) : "";
}

function fmtVal(n) {
  if (n == null || n === "" || Number.isNaN(Number(n))) return "—";
  const num = Number(n);
  const isInt = Number.isInteger(num);
  return new Intl.NumberFormat("es-MX", {
    minimumFractionDigits: isInt ? 0 : 1,
    maximumFractionDigits: isInt ? 0 : 2,
  }).format(num);
}

function getIndicatorLabel(fieldId) {
  const it = getInvLayer(fieldId);
  return it ? it.label : fieldId;
}

function setStatus(text, isError) {
  if (!_statusEl) return;
  if (!isError) {
    _statusEl.textContent = "";
    _statusEl.classList.add("d-none");
    return;
  }
  _statusEl.textContent = text || "";
  _statusEl.classList.remove("d-none");
  _statusEl.classList.add("text-danger");
  _statusEl.classList.remove("text-muted");
}

function getMinZoomForField(fieldId) {
  return isInvPolygonLayer(fieldId) ? MIN_ZOOM_POLYGON : MIN_ZOOM_POINT;
}

function syncInvVivHint(map) {
  const hintEl = _hintCtl && _hintCtl.getContainer();
  if (!hintEl || !map) return;
  const z = mapZoomLevel(map);
  const minZ = _activeField ? getMinZoomForField(_activeField) : MIN_ZOOM_POINT;
  const poly = _activeField && isInvPolygonLayer(_activeField);
  hintEl.textContent = poly
    ? `Zoom ${minZ}+ para polígonos INV.`
    : `Zoom ${minZ}+ para etiquetas INV.`;
  hintEl.style.display = z >= minZ ? "none" : "";
}

function activeFieldKey() {
  const layerDef = _activeField ? getInvLayer(_activeField) : null;
  return (layerDef && layerDef.field) || _activeField || "";
}

function buildMunFilter() {
  const cve = padCve3(_getCveMun ? _getCveMun() : null);
  if (!cve) return ["==", ["get", "cve_mun"], "__none__"];
  return ["==", ["get", "cve_mun"], cve];
}

function applyMunFilter(map) {
  if (!map) return;
  const filter = buildMunFilter();
  for (const id of invPaintLayerIds()) {
    if (!map.getLayer(id)) continue;
    try {
      map.setFilter(id, filter);
    } catch {
      /* noop */
    }
  }
}

function pointLabelExpr(field) {
  const f = String(field || "").trim();
  if (!f) return "—";
  return [
    "case",
    ["==", ["to-string", ["coalesce", ["get", f], ""]], ""],
    "—",
    ["to-string", ["get", f]],
  ];
}

function entornoMatchExpr(field) {
  const matchExpr = ["match", ["to-number", ["coalesce", ["get", field], -1]]];
  INV_ENTORNO_CODES.forEach((c) => {
    matchExpr.push(c.code, c.color);
  });
  matchExpr.push("#cccccc");
  return matchExpr;
}

function ensureInvTipEl(map) {
  const container = map.getContainer();
  if (_invTipEl && _invTipEl.parentNode !== container) {
    _invTipEl.remove();
    _invTipEl = null;
  }
  if (_invTipEl) return _invTipEl;
  _invTipEl = document.createElement("div");
  _invTipEl.className = "invviv-map-tip";
  _invTipEl.setAttribute("role", "tooltip");
  _invTipEl.style.display = "none";
  container.appendChild(_invTipEl);
  return _invTipEl;
}

function showInvTip(map, point, html) {
  const el = ensureInvTipEl(map);
  el.innerHTML = html;
  el.style.display = "block";
  el.style.left = `${Math.round(point.x + 14)}px`;
  el.style.top = `${Math.round(point.y + 14)}px`;
  map.getCanvas().style.cursor = "pointer";
}

function hideInvTip(map) {
  if (_invTipEl) _invTipEl.style.display = "none";
  if (map) map.getCanvas().style.cursor = "";
}

function unbindInvMapTooltips(map) {
  if (!map) return;
  for (const binding of _invTipBindings) {
    for (const [ev, fn] of binding.handlers) {
      try {
        map.off(ev, binding.layerId, fn);
      } catch {
        /* noop */
      }
    }
  }
  _invTipBindings = [];
  hideInvTip(map);
}

function bindInvMapTooltips(map, layerIds) {
  unbindInvMapTooltips(map);
  for (const layerId of layerIds) {
    if (!map.getLayer(layerId)) continue;
    const onEnter = (e) => {
      if (_invGestureHidden) return;
      const f = e.features?.[0];
      if (!f) return;
      showInvTip(map, e.point, buildTooltipHtml(f.properties || {}));
    };
    const onMove = (e) => {
      if (!_invTipEl || _invTipEl.style.display === "none") return;
      _invTipEl.style.left = `${Math.round(e.point.x + 14)}px`;
      _invTipEl.style.top = `${Math.round(e.point.y + 14)}px`;
    };
    const onLeave = () => hideInvTip(map);
    map.on("mouseenter", layerId, onEnter);
    map.on("mousemove", layerId, onMove);
    map.on("mouseleave", layerId, onLeave);
    _invTipBindings.push({
      layerId,
      handlers: [
        ["mouseenter", onEnter],
        ["mousemove", onMove],
        ["mouseleave", onLeave],
      ],
    });
  }
}

function invHeavyLayerIds() {
  return [INV_LAYER_POINT_LABEL, INV_LAYER_POLY, INV_LAYER_POLY_OUTLINE];
}

function setInvHeavyLayersVisible(map, visible) {
  if (!map) return;
  const vis = visible ? "visible" : "none";
  for (const id of invHeavyLayerIds()) {
    if (!map.getLayer(id)) continue;
    try {
      map.setLayoutProperty(id, "visibility", vis);
    } catch {
      /* noop */
    }
  }
}

function bindInvGesturePerf(map) {
  if (!map || _invGestureStartHandler) return;
  _invGestureStartHandler = () => {
    if (!_layersReady || !_activeField) return;
    _invGestureHidden = true;
    hideInvTip(map);
    setInvHeavyLayersVisible(map, false);
  };
  _invGestureEndHandler = () => {
    if (!_invGestureHidden) return;
    _invGestureHidden = false;
    if (!_layersReady || !_activeField || isBelowInvMinZoom(map)) return;
    syncActiveVisibility(map);
  };
  map.on("zoomstart", _invGestureStartHandler);
  map.on("dragstart", _invGestureStartHandler);
  map.on("zoomend", _invGestureEndHandler);
  map.on("moveend", _invGestureEndHandler);
}

function unbindInvGesturePerf(map) {
  if (!map || !_invGestureStartHandler) return;
  map.off("zoomstart", _invGestureStartHandler);
  map.off("dragstart", _invGestureStartHandler);
  if (_invGestureEndHandler) {
    map.off("zoomend", _invGestureEndHandler);
    map.off("moveend", _invGestureEndHandler);
  }
  _invGestureStartHandler = null;
  _invGestureEndHandler = null;
  _invGestureHidden = false;
}

function layoutInvEntornoMapLegend(map) {
  if (!_entornoLegendCtl) return;
  const root = _entornoLegendCtl.getContainer();
  if (!root?.isConnected || !map) return;
  const container = map.getContainer();
  const attrib = container.querySelector(".maplibregl-ctrl-attrib");
  let bottomPx = 48;
  if (attrib) {
    const cRect = container.getBoundingClientRect();
    const aRect = attrib.getBoundingClientRect();
    if (cRect.height > 0 && aRect.height > 0) {
      bottomPx = Math.ceil(cRect.bottom - aRect.top + 10);
    }
  }
  root.style.setProperty("--inv-legend-bottom", `${bottomPx}px`);
}

function buildMapEntornoLegendListHtml() {
  return INV_ENTORNO_CODES.map(
    (c) =>
      `<li><span class="invviv-map-legend__chip" style="background:${c.color}"></span><span>${c.label}</span></li>`,
  ).join("");
}

function setEntornoLegendPanelOpen(open) {
  _entornoLegendOpen = Boolean(open);
  const root = _entornoLegendCtl && _entornoLegendCtl.getContainer();
  if (!root) return;
  const panel = root.querySelector(".invviv-map-legend__panel");
  const btn = root.querySelector(".invviv-map-legend__btn");
  if (panel) panel.classList.toggle("d-none", !_entornoLegendOpen);
  if (btn) btn.setAttribute("aria-expanded", _entornoLegendOpen ? "true" : "false");
}

function syncEntornoMapLegend(map) {
  if (!map) return;

  const layerDef =
    _activeField && isInvPolygonLayer(_activeField) ? getInvLayer(_activeField) : null;

  if (!layerDef) {
    if (_entornoLegendCtl) {
      try {
        _entornoLegendCtl.getContainer()?.remove();
      } catch (_) {
        /* noop */
      }
      _entornoLegendCtl = null;
      _entornoLegendOpen = false;
    }
    return;
  }

  if (!_entornoLegendCtl) {
    const wrap = document.createElement("div");
    wrap.className = "invviv-map-legend maplibregl-ctrl";
    const btn = document.createElement("button");
    btn.className = "invviv-map-legend__btn";
    btn.type = "button";
    btn.innerHTML =
      '<span class="invviv-map-legend__btn-ico" aria-hidden="true">▤</span><span>Simbología</span>';
    const panel = document.createElement("div");
    panel.className = "invviv-map-legend__panel d-none";
    const title = document.createElement("div");
    title.className = "invviv-map-legend__title";
    title.textContent = layerDef.label;
    const list = document.createElement("ul");
    list.className = "invviv-map-legend__list";
    list.innerHTML = buildMapEntornoLegendListHtml();
    panel.append(title, list);
    wrap.append(btn, panel);
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      setEntornoLegendPanelOpen(!_entornoLegendOpen);
    });
    map.getContainer().appendChild(wrap);
    _entornoLegendCtl = { getContainer: () => wrap };
    _entornoLegendOpen = false;
    layoutInvEntornoMapLegend(map);
    return;
  }

  const root = _entornoLegendCtl.getContainer();
  const title = root && root.querySelector(".invviv-map-legend__title");
  const list = root && root.querySelector(".invviv-map-legend__list");
  if (title) title.textContent = layerDef.label;
  if (list) list.innerHTML = buildMapEntornoLegendListHtml();
  layoutInvEntornoMapLegend(map);
  setEntornoLegendPanelOpen(false);
}

function ensureControls(map) {
  if (_zoomCtl) {
    const zEl = _zoomCtl.getContainer();
    if (zEl) zEl.textContent = `Zoom ${Math.round(mapZoomLevel(map) * 10) / 10}`;
    return;
  }

  const zDiv = document.createElement("div");
  zDiv.className = "invviv-zoom maplibregl-ctrl";
  zDiv.textContent = `Zoom ${Math.round(mapZoomLevel(map) * 10) / 10}`;
  map.getContainer().appendChild(zDiv);
  _zoomCtl = { getContainer: () => zDiv };

  const hDiv = document.createElement("div");
  hDiv.className = "invviv-hint maplibregl-ctrl";
  hDiv.textContent = "Elige un indicador INV y acércate al mapa.";
  map.getContainer().appendChild(hDiv);
  _hintCtl = { getContainer: () => hDiv };

  _syncZoomUiHandler = () => {
    const z = mapZoomLevel(map);
    const zEl = _zoomCtl && _zoomCtl.getContainer();
    if (zEl) zEl.textContent = `Zoom ${Math.round(z * 10) / 10}`;
    syncInvVivHint(map);
    if (isBelowInvMinZoom(map)) {
      setInvLayersVisible(map, false);
      hideInvTip(map);
    } else if (_layersReady && !_invGestureHidden) {
      syncActiveVisibility(map);
    }
    layoutInvEntornoMapLegend(map);
  };
  map.on("zoomend", _syncZoomUiHandler);
  map.on("resize", _syncZoomUiHandler);
  _syncZoomUiHandler();
}

function removeInvVivMapControls(map) {
  if (map && _syncZoomUiHandler) {
    map.off("zoomend", _syncZoomUiHandler);
    map.off("resize", _syncZoomUiHandler);
    _syncZoomUiHandler = null;
  }
  if (_zoomCtl) {
    try {
      _zoomCtl.getContainer()?.remove();
    } catch (_) {
      /* noop */
    }
    _zoomCtl = null;
  }
  if (_hintCtl) {
    try {
      _hintCtl.getContainer()?.remove();
    } catch (_) {
      /* noop */
    }
    _hintCtl = null;
  }
  if (_entornoLegendCtl) {
    try {
      _entornoLegendCtl.getContainer()?.remove();
    } catch (_) {
      /* noop */
    }
    _entornoLegendCtl = null;
    _entornoLegendOpen = false;
  }
}

function parseHexColor(hex) {
  const s = String(hex || "").trim();
  const m = /^#?([0-9a-f]{6})$/i.exec(s);
  if (!m) return { r: 102, g: 187, b: 106 };
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function layerBadgeStyle(layerColor) {
  const { r, g, b } = parseHexColor(layerColor);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const fg = lum > 165 ? "rgba(0, 30, 40, 0.92)" : "rgba(255, 255, 255, 0.96)";
  const border =
    lum > 165 ? "rgba(0, 60, 80, 0.35)" : "rgba(255, 255, 255, 0.65)";
  return {
    bg: `rgb(${r}, ${g}, ${b})`,
    fg,
    border,
  };
}

function badgeTextColor(layerColor) {
  const { r, g, b } = parseHexColor(layerColor);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return lum > 165 ? "#001e28" : "#ffffff";
}

function formatPropValue(layerDef, raw) {
  if (layerDef && layerDef.kind === "entorno") {
    return getEntornoLabel(raw);
  }
  return fmtVal(raw);
}

function buildTooltipHtml(props) {
  const defaults = getInvHoverDefaults();
  const cvegeo =
    props && props.cvegeo != null ? String(props.cvegeo) : "—";
  const amb = props && props.ambito != null ? String(props.ambito) : "—";
  const layerDef = _activeField ? getInvLayer(_activeField) : null;
  const hoverLayers = _activeField
    ? getInvHoverLayersForField(_activeField)
    : [];
  const activeKey = activeFieldKey();

  const rows = [];
  if (defaults.includes("ambito") || defaults.includes("Ámbito")) {
    rows.push(
      `<div class="invviv-tip__row"><span>Ámbito</span><strong>${amb}</strong></div>`
    );
  }

  const seen = new Set();
  for (const hl of hoverLayers) {
    const key = hl.field || hl.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const isActive =
      layerDef && (hl.id === layerDef.id || hl.field === layerDef.field);
    const propKey = isActive ? activeKey : key;
    const raw = props ? props[propKey] : null;
    const val = formatPropValue(hl, raw);
    rows.push(
      `<div class="invviv-tip__row"><span>${hl.label}</span><strong>${val}</strong></div>`
    );
  }

  return `
    <div class="invviv-tip">
      <div class="invviv-tip__title">Manzana ${cvegeo}</div>
      ${rows.join("\n")}
    </div>
  `.trim();
}

function ensureMartinSource(map, sourceId, table) {
  const tileUrl = martinTileUrl(table);
  const existing = map.getSource(sourceId);
  if (existing) {
    try {
      const cur = existing.tiles?.[0] || "";
      if (cur !== tileUrl && typeof existing.setTiles === "function") {
        existing.setTiles([tileUrl]);
      }
    } catch (e) {
      console.warn("[invViv] martin source update:", sourceId, e);
    }
    return;
  }
  map.addSource(sourceId, {
    type: "vector",
    tiles: [tileUrl],
    minzoom: MIN_ZOOM_POINT,
    maxzoom: 18,
  });
}

function ensureInvMvtLayers(map) {
  if (!map) return false;
  ensureMartinSource(map, INV_SRC_POINT, INV_TABLE_POINT);
  ensureMartinSource(map, INV_SRC_POLY, INV_TABLE_POLY);

  const slPoint = martinSourceLayer(INV_TABLE_POINT);
  const slPoly = martinSourceLayer(INV_TABLE_POLY);
  const filter = buildMunFilter();

  if (!map.getLayer(INV_LAYER_POINT_BG)) {
    map.addLayer({
      id: INV_LAYER_POINT_BG,
      type: "circle",
      source: INV_SRC_POINT,
      "source-layer": slPoint,
      minzoom: MIN_ZOOM_POINT,
      filter,
      layout: { visibility: "none" },
      paint: {
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          14,
          7,
          15.5,
          10,
          16.5,
          13,
          18,
          16,
        ],
        "circle-color": "#66bb6a",
        "circle-opacity": 0.9,
        "circle-stroke-width": 1.25,
        "circle-stroke-color": "rgba(0, 60, 80, 0.35)",
      },
    });
  }

  if (!map.getLayer(INV_LAYER_POINT_LABEL)) {
    map.addLayer({
      id: INV_LAYER_POINT_LABEL,
      type: "symbol",
      source: INV_SRC_POINT,
      "source-layer": slPoint,
      minzoom: MIN_ZOOM_LABELS,
      filter,
      layout: {
        visibility: "none",
        "text-field": "—",
        "text-font": ["Open Sans Bold", "Arial Unicode MS Bold", "Open Sans Regular"],
        "text-size": [
          "interpolate",
          ["linear"],
          ["zoom"],
          15.5,
          12,
          16.5,
          15,
          18,
          18,
        ],
        "text-anchor": "center",
        "text-allow-overlap": false,
        "text-ignore-placement": false,
        "text-optional": true,
        "symbol-placement": "point",
        "symbol-spacing": 250,
      },
      paint: {
        "text-color": "#ffffff",
        "text-halo-color": "rgba(0, 0, 0, 0.55)",
        "text-halo-width": 1.35,
      },
    });
  }

  if (!map.getLayer(INV_LAYER_POLY)) {
    map.addLayer({
      id: INV_LAYER_POLY,
      type: "fill",
      source: INV_SRC_POLY,
      "source-layer": slPoly,
      minzoom: MIN_ZOOM_POLYGON,
      filter,
      layout: { visibility: "none" },
      paint: { "fill-color": "#cccccc", "fill-opacity": 0.78 },
    });
  }

  if (!map.getLayer(INV_LAYER_POLY_OUTLINE)) {
    map.addLayer({
      id: INV_LAYER_POLY_OUTLINE,
      type: "line",
      source: INV_SRC_POLY,
      "source-layer": slPoly,
      minzoom: MIN_ZOOM_POLYGON,
      filter,
      layout: { visibility: "none" },
      paint: { "line-color": "#333333", "line-width": 1 },
    });
  }

  _layersReady = true;
  return true;
}

function syncActiveVisibility(map) {
  if (!map || !_layersReady) return;
  const below = isBelowInvMinZoom(map);
  const isPoly = _activeField ? isInvPolygonLayer(_activeField) : false;
  const show = Boolean(_activeField) && !below && !_invGestureHidden;
  const z = mapZoomLevel(map);

  const setVis = (id, on) => {
    if (!map.getLayer(id)) return;
    try {
      map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    } catch {
      /* noop */
    }
  };

  setVis(INV_LAYER_POINT_BG, show && !isPoly);
  setVis(
    INV_LAYER_POINT_LABEL,
    show && !isPoly && z >= MIN_ZOOM_LABELS,
  );
  setVis(INV_LAYER_POLY, show && isPoly);
  setVis(INV_LAYER_POLY_OUTLINE, show && isPoly);
}

function applyActiveIndicatorStyle(map) {
  if (!map || !_layersReady || !_activeField) return;
  const layerDef = getInvLayer(_activeField);
  const field = activeFieldKey();
  const isPoly = isInvPolygonLayer(_activeField);

  if (isPoly) {
    const fill = entornoMatchExpr(field);
    if (map.getLayer(INV_LAYER_POLY)) {
      map.setPaintProperty(INV_LAYER_POLY, "fill-color", fill);
    }
    bindInvMapTooltips(map, [INV_LAYER_POLY]);
  } else {
    const color = layerDef?.color || "#66bb6a";
    const badge = layerBadgeStyle(color);
    const textColor = badgeTextColor(color);
    const textHalo =
      textColor === "#ffffff" ? "rgba(0, 0, 0, 0.5)" : "rgba(255, 255, 255, 0.75)";
    if (map.getLayer(INV_LAYER_POINT_BG)) {
      map.setPaintProperty(INV_LAYER_POINT_BG, "circle-color", color);
      map.setPaintProperty(INV_LAYER_POINT_BG, "circle-stroke-color", badge.border);
    }
    if (map.getLayer(INV_LAYER_POINT_LABEL)) {
      map.setLayoutProperty(INV_LAYER_POINT_LABEL, "text-field", pointLabelExpr(field));
      map.setPaintProperty(INV_LAYER_POINT_LABEL, "text-color", textColor);
      map.setPaintProperty(INV_LAYER_POINT_LABEL, "text-halo-color", textHalo);
    }
    bindInvMapTooltips(map, [INV_LAYER_POINT_BG]);
  }

  applyMunFilter(map);
  syncActiveVisibility(map);
}

function syncInvMvtOnMap(map) {
  if (!map) return;
  if (!ensureInvMvtLayers(map)) return;
  applyMunFilter(map);

  if (!_activeField) {
    setInvLayersVisible(map, false);
    setStatus("Selecciona un indicador del panel para ver etiquetas en el mapa.");
    return;
  }

  const cve = padCve3(_getCveMun ? _getCveMun() : null);
  if (!cve) {
    setInvLayersVisible(map, false);
    setStatus("Selecciona un municipio para consultar el INV.", true);
    return;
  }

  if (isBelowInvMinZoom(map)) {
    setInvLayersVisible(map, false);
    const z = mapZoomLevel(map);
    const minZ = getMinZoomForField(_activeField);
    const isPolygon = isInvPolygonLayer(_activeField);
    setStatus(
      `Zoom ${z}: acerca a ${minZ}+ para ver ${isPolygon ? "polígonos" : "etiquetas"} (capa oculta).`,
    );
    syncInvVivHint(map);
    return;
  }

  applyActiveIndicatorStyle(map);
  setStatus("");
  syncInvVivHint(map);
}

function clearLayerInternal() {
  const map = getLeafletMap();
  if (!map) {
    _layersReady = false;
    return;
  }
  unbindInvMapTooltips(map);
  for (const id of invLayerIdsToRemove()) {
    try {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    } catch {
      /* noop */
    }
  }
  _layersReady = false;
}

export function clearInvVivLayer() {
  clearLayerInternal();
}

export function teardownInvVivMode() {
  clearInvVivLayer();
  _activeField = null;
  const map = getLeafletMap();
  unbindInvGesturePerf(map);
  if (map && _munFilterHandler) {
    map.off("moveend", _munFilterHandler);
    map.off("zoomend", _munFilterHandler);
  }
  _munFilterHandler = null;
  if (map && _mapZoomGuardHandler) {
    map.off("zoomend", _mapZoomGuardHandler);
  }
  _mapZoomGuardHandler = null;
  unbindInvMapTooltips(map);
  if (_invTipEl) {
    try {
      _invTipEl.remove();
    } catch {
      /* noop */
    }
    _invTipEl = null;
  }
  removeInvVivMapControls(map);
}

/**
 * Enlaza eventos del mapa (idempotente).
 * @param {{ getCveMun?: () => string | null }} [options]
 */
export function attachInvVivMap(options = {}) {
  _getCveMun = typeof options.getCveMun === "function" ? options.getCveMun : () => null;

  const tryAttach = (attempt) => {
    const map = getLeafletMap();
    if (!map) {
      if (attempt < 12) {
        setTimeout(() => tryAttach(attempt + 1), 120);
      }
      return;
    }

    ensureControls(map);
    syncEntornoMapLegend(map);
    bindInvGesturePerf(map);

    if (_munFilterHandler) {
      map.off("moveend", _munFilterHandler);
      map.off("zoomend", _munFilterHandler);
    }
    if (_mapZoomGuardHandler) {
      map.off("zoomend", _mapZoomGuardHandler);
    }

    // Solo sincroniza filtro/visibilidad; las teselas las pide MapLibre.
    _munFilterHandler = () => {
      syncInvMvtOnMap(map);
    };

    _mapZoomGuardHandler = () => {
      if (isBelowInvMinZoom(map)) {
        setInvLayersVisible(map, false);
        hideInvTip(map);
      }
    };

    map.on("moveend", _munFilterHandler);
    map.on("zoomend", _munFilterHandler);
    map.on("zoomend", _mapZoomGuardHandler);
    // Focus municipal: solo desde app.js (evitar 2º schedule que aborta el fit).

    whenAtlasMapReady(() => syncInvMvtOnMap(map));
    setTimeout(() => syncInvMvtOnMap(map), 400);
    setTimeout(() => syncInvMvtOnMap(map), 900);
  };

  tryAttach(0);
}

/** Fuerza resync INV (p. ej. tras cambiar municipio). */
export function refreshInvVivNow() {
  const map = getLeafletMap();
  if (!map) return;
  syncInvMvtOnMap(map);
}

/**
 * Tras cambio de territorio (cve_ent): catálogo de paquete + URLs MVT prefijadas.
 * Si la instancia no tiene geo.c_inv, apaga capas.
 */
export async function handleInvTerritoryChange() {
  resetInvEngineProbe();
  const ok = await probeInvEngine({ force: true });
  if (!ok) {
    clearInvVivLayer();
    _activeField = null;
    return { ok: false };
  }
  try {
    await loadInvCatalog({ force: true });
  } catch (err) {
    console.warn("[invViv] catálogo tras territorio:", err);
  }
  const map = getLeafletMap();
  if (map) {
    // Actualiza tiles URL (amigo_NN_…_c_inv_*) sin recrear capas si ya existen.
    ensureMartinSource(map, INV_SRC_POINT, INV_TABLE_POINT);
    ensureMartinSource(map, INV_SRC_POLY, INV_TABLE_POLY);
    syncInvMvtOnMap(map);
  }
  return { ok: true, enabled: isInvEngineEnabled() };
}

export function setInvVivActive(fieldId) {
  const id = fieldId && String(fieldId).trim() ? String(fieldId).trim() : "";
  if (!id) return;
  _activeField = id;

  const titleEl = document.getElementById("invVivActiveLabel");
  if (titleEl) titleEl.textContent = getIndicatorLabel(_activeField);

  const map0 = getLeafletMap();
  if (map0) {
    syncInvVivHint(map0);
    syncEntornoMapLegend(map0);
  }

  document.querySelectorAll(".invviv-radio.is-active").forEach((el) => {
    el.classList.remove("is-active");
  });
  const activeRow = document.querySelector(`.invviv-radio[data-field="${_activeField}"]`);
  if (activeRow) activeRow.classList.add("is-active");
  const inp = activeRow && activeRow.querySelector('input[type="radio"]');
  if (inp) inp.checked = true;

  const map = getLeafletMap();
  if (map) {
    whenAtlasMapReady(() => syncInvMvtOnMap(map));
    syncInvMvtOnMap(map);
  }
}

/**
 * Panel lateral INV 2020 (grupos + indicadores desde catálogo).
 * @param {HTMLElement} container
 * @param {{ getCveMun?: () => string | null }} [options]
 */
export async function renderInvVivPanel(container, options = {}) {
  if (!container) return;

  try {
    await loadInvCatalog();
  } catch (err) {
    console.warn("[invViv] catálogo: usando semilla embebida", err);
  }

  _activeField = null;
  clearLayerInternal();

  container.innerHTML = "";

  const head = document.createElement("div");
  head.className = "invviv-panel-head";
  head.innerHTML = `
    <div class="invviv-panel-title">Inventario Nacional de Viviendas</div>
    <div id="invVivActiveLabel" class="fw-semibold text-muted">Ninguno</div>
    <div id="invVivStatus" class="small text-danger mt-1 d-none" role="alert" aria-live="assertive"></div>
  `;
  container.appendChild(head);
  _statusEl = head.querySelector("#invVivStatus");

  const groups = {};
  for (const g of INV_PANEL_GROUPS) {
    groups[g] = [];
  }
  for (const it of INV_ALL_LAYERS) {
    if (groups[it.group]) groups[it.group].push(it);
  }

  for (const gname of INV_PANEL_GROUPS) {
    const section = document.createElement("section");
    section.className = "invviv-group";

    const gBtn = document.createElement("button");
    gBtn.type = "button";
    gBtn.className = "invviv-group__toggle";
    gBtn.setAttribute("aria-expanded", "true");
    gBtn.innerHTML = `<span class="invviv-group__dash" aria-hidden="true">−</span><span>${gname}</span>`;
    section.appendChild(gBtn);

    const list = document.createElement("div");
    list.className = "invviv-group__list";

    gBtn.addEventListener("click", () => {
      const open = list.classList.toggle("d-none");
      gBtn.setAttribute("aria-expanded", open ? "false" : "true");
      gBtn.querySelector(".invviv-group__dash").textContent = open ? "+" : "−";
    });

    for (const it of groups[gname]) {
      const row = document.createElement("label");
      row.className = "invviv-radio" + (it.id === _activeField ? " is-active" : "");
      row.dataset.field = it.id;

      const inp = document.createElement("input");
      inp.type = "radio";
      inp.name = "invvivField";
      inp.className = "invviv-radio__input";
      inp.checked = it.id === _activeField;
      inp.value = it.id;

      const ico = document.createElement("span");
      ico.className = "invviv-radio__ico";
      ico.innerHTML = invLayerIconSvg(it.icon, it.color);

      const txt = document.createElement("span");
      txt.className = "invviv-radio__label";
      txt.textContent = it.label;

      inp.addEventListener("change", () => {
        if (!inp.checked) return;
        setInvVivActive(it.id);
      });

      row.append(inp, ico, txt);
      list.appendChild(row);
    }

    section.appendChild(list);
    container.appendChild(section);
  }

  const map = getLeafletMap();
  if (map) syncEntornoMapLegend(map);
}
