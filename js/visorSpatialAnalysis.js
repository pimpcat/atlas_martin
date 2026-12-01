/**
 * Flujo UI de Análisis Espacial en el Visor geográfico.
 *
 * 1. Usuario cierra polígono → botón flotante «Iniciar Análisis Espacial».
 * 2. Modal: capa INV → checkboxes con descripción legible (sin nombres técnicos).
 * 3. Ejecutar → tabla de resultados + metadatos mínimos del polígono.
 * 4. Exportar a Excel (.xlsx).
 */
import { getLeafletMap, whenAtlasMapReady } from "./map.js";
import { getLastDrawnPolygonFeature, formatDrawArea, normalizePolygonForAnalysis, ensureVisorToolsExtrasHost, syncVisorToolsExtrasVisibility } from "./visorDraw.js";
import { loadVisorCatalog, getAnalysisCatalog, getVisorCatalog } from "./visorCatalog.js";
import { getActiveBufferFeature } from "./visorBuffer.js";
import {
  fetchCapasAnalisis,
  fetchCapasIntersectantes,
  fetchColumnasCapa,
  ejecutarAnalisisDinamico,
  downloadAnalisisExcel,
} from "./spatialAnalysisApi.js";
import {
  getActivePickAoiFeature,
  isVisorFeaturePickBusy,
} from "./visorFeaturePickBuffer.js";
import { purgeOrphanModalBackdrops } from "./atlasModalCleanup.js";

const NO_INTERSECT_MSG =
  "No es posible realizar el análisis espacial: el polígono no intersecta ninguna capa habilitada para análisis. Ajusta el área dibujada o activa capas en el panel.";

const GRUPO_ETIQUETAS = {
  censales: "Censales (INV / ITER)",
  denue: "DENUE",
  salud: "Salud",
  tematicas: "Capas configuradas",
};

/** Pseudo-capa del combo: abre la sección de tipos DENUE debajo (como ITER/INV). */
const DENUE_PANEL_CAPA_ID = "__denue__";

/** @type {Record<string, object>} */
let _capaUiById = {};
/** @type {Record<string, object>} */
let _countCapaUiById = {};
let _analysisCatalogReady = false;

async function ensureAnalysisUiCatalog() {
  if (_analysisCatalogReady) return;
  await loadVisorCatalog();
  let catalog = getAnalysisCatalog();
  if (!catalog?.layers) {
    try {
      const url = new URL("../config/visor/analysis_catalog.json", import.meta.url);
      const res = await fetch(url, { cache: "no-cache" });
      if (res.ok) catalog = await res.json();
    } catch {
      /* sin catálogo estático */
    }
  }
  const layers = catalog?.layers || {};
  const uiMap = {};
  for (const [id, entry] of Object.entries(layers)) {
    if (!entry || typeof entry !== "object") continue;
    const ui = entry.ui || {};
    uiMap[id] = {
      capaId: id,
      secciones: entry.sections || [],
      unidadRegistro: ui.unidad_registro || "registro(s)",
      emptyMsg:
        ui.empty_msg ||
        "No se encontraron registros dentro del polígono. Ajusta el área dibujada.",
    };
  }

  const visorLayers = getVisorCatalog()?.layers || {};
  for (const [id, entry] of Object.entries(visorLayers)) {
    if (!entry?.capabilities?.spatial_analysis || uiMap[id]) continue;
    const spatial = entry.spatial_analysis;
    if (!spatial || typeof spatial !== "object") continue;
    const modo = spatial.modo || (entry.geometry === "point" ? "conteo" : "agregacion");
    const hasSections =
      Array.isArray(spatial.sections) &&
      spatial.sections.some((s) => Array.isArray(s?.campos) && s.campos.length);
    if (modo === "agregacion" && !hasSections) continue;
    if (modo !== "conteo" && modo !== "agregacion") continue;
    const ui = spatial.ui || {};
    const geometry = entry.geometry || "polygon";
    const defaultUnidad =
      geometry === "point"
        ? "elemento(s)"
        : geometry === "line"
          ? "tramo(s)"
          : "polígono(s)";
    uiMap[id] = {
      capaId: id,
      secciones: spatial.sections || [],
      unidadRegistro: ui.unidad_registro || defaultUnidad,
      emptyMsg:
        ui.empty_msg ||
        `No se encontraron registros de esta capa dentro del polígono.`,
    };
  }

  _capaUiById = uiMap;
  _analysisCatalogReady = true;
}

/** Tras publicar/editar capa en Visor Studio: recargar secciones UI del catálogo. */
export function resetSpatialAnalysisUiCatalog() {
  _analysisCatalogReady = false;
  _capaUiById = {};
  _countCapaUiById = {};
  _catalogCapasCache = null;
  _catalogCapasPromise = null;
}

function rebuildCountCapaUiFromCapas(capas) {
  const out = {};
  for (const meta of capas || []) {
    const id = meta.id || meta.tabla;
    if (!id) continue;
    if (meta.modo !== "conteo" && meta.grupo !== "denue") continue;
    const label = (meta.etiqueta || id).toLowerCase();
    const uiEntry = _capaUiById[id];
    out[id] = {
      capaId: id,
      modoConteo: true,
      unidadRegistro:
        uiEntry?.unidadRegistro ||
        (id === "clues" ? "establecimiento(s)" : meta.grupo === "denue" ? "elemento(s)" : "registro(s)"),
      emptyMsg:
        uiEntry?.emptyMsg ||
        (id === "clues"
          ? "No se encontraron establecimientos de salud dentro del polígono."
          : `No se encontraron ${label} dentro del polígono.`),
    };
  }
  _countCapaUiById = out;
}

function buildOrdenCampos(secciones) {
  const campos = (secciones || []).flatMap((s) => s.campos || []);
  return new Map(campos.map((c, i) => [c.columna, i]));
}

function getCapaUi(capaId) {
  return _countCapaUiById[capaId] || _capaUiById[capaId] || _capaUiById.c_inv;
}

function isConteoCapa(capaId) {
  return Boolean(_countCapaUiById[capaId]);
}

function defaultInvSections() {
  return _capaUiById.c_inv?.secciones || [];
}

function capaMetaById(capaId) {
  return _capas.find((c) => (c.id || c.tabla) === capaId) || null;
}

function isConteoCapaModo(capaId) {
  const meta = capaMetaById(capaId);
  if (meta?.grupo === "denue") return false;
  return meta?.modo === "conteo" || capaId === "clues";
}

let _triggerBtn = null;
let _modalEl = null;
let _modalBackdrop = null;
let _getCveMun = () => null;
let _capas = [];
let _capasDenue = [];
let _selectedCapaId = "";
let _capaPickerDocClick = null;
let _columnas = [];
let _seccionesUI = [];
let _ordenCampos = new Map();
let _capaUi = { capaId: "c_inv", secciones: [], unidadRegistro: "manzana(s)", emptyMsg: "" };
let _ultimoResultado = null;
let _analysisRunning = false;
let _capaChangePromise = null;
let _capaLayerReady = false;
let _polygonHandler = null;
let _intersectCacheKey = null;
let _intersectCacheCapas = null;
let _intersectFetchPromise = null;
let _prefetchTimer = null;
/** Catálogo completo (GET /analisis/capas) — sin olfato PostGIS. */
let _catalogCapasCache = null;
let _catalogCapasPromise = null;
/** Evita que una intersección lenta pise un polígono/modal más reciente. */
let _capasSelectSeq = 0;

const STATIC_CAPA_IDS = new Set(["c_inv", "iter"]);

async function ensureCatalogCapas() {
  if (_catalogCapasCache) return _catalogCapasCache;
  if (_catalogCapasPromise) return _catalogCapasPromise;
  _catalogCapasPromise = fetchCapasAnalisis()
    .then((capas) => {
      _catalogCapasCache = capas || [];
      return _catalogCapasCache;
    })
    .catch((err) => {
      _catalogCapasCache = null;
      throw err;
    })
    .finally(() => {
      _catalogCapasPromise = null;
    });
  return _catalogCapasPromise;
}

/**
 * Pinta el picker con una lista de capas (catálogo provisional o intersección).
 * @param {object[]} capas
 * @param {{ keepSelection?: boolean }} [opts]
 */
function paintCapasPicker(capas, opts = {}) {
  const trigger = _modalEl?.querySelector("#visorSpatialCapaPickerBtn");
  const keepSelection = opts.keepSelection !== false;
  const prev = keepSelection ? _selectedCapaId : "";

  _capas = capas || [];
  rebuildCountCapaUiFromCapas(_capas);
  const split = splitIntersectCapas(_capas);
  _capasDenue = split.denue;

  if (!_capas.length) {
    if (trigger) {
      trigger.disabled = true;
      trigger.textContent = "— Sin capas —";
    }
    closeCapaPickerPanel();
    return false;
  }

  buildCapaPickerPanel();
  const dropdownCapas = capasForDropdown(_capas);
  const stillValid =
    prev &&
    (prev === DENUE_PANEL_CAPA_ID
      ? _capasDenue.length > 0
      : _capas.some((c) => (c.id || c.tabla) === prev));
  if (!stillValid) {
    _selectedCapaId = dropdownCapas[0]?.id || dropdownCapas[0]?.tabla || "";
    if (!_selectedCapaId && _capasDenue.length) _selectedCapaId = DENUE_PANEL_CAPA_ID;
  } else {
    _selectedCapaId = prev;
  }
  syncCapaPickerSummary();
  highlightCapaPickerSelection();
  if (trigger) trigger.disabled = false;
  syncRunButtonState();
  void onCapaChange();
  return true;
}

function polygonCacheKey(feature) {
  const feat = normalizePolygonForAnalysis(feature) || feature;
  if (!feat?.geometry) return null;
  const turfLib = getTurf();
  if (turfLib?.bbox) {
    try {
      const bbox = turfLib.bbox(feat);
      if (Array.isArray(bbox) && bbox.length >= 4) {
        return bbox.map((n) => Number(n).toFixed(5)).join(",");
      }
    } catch {
      /* noop */
    }
  }
  const ring =
    feat.geometry.type === "Polygon"
      ? feat.geometry.coordinates?.[0]
      : feat.geometry.coordinates?.[0]?.[0];
  if (!Array.isArray(ring) || !ring.length) return null;
  const sample = ring
    .slice(0, 12)
    .map((c) => `${Number(c[0]).toFixed(5)},${Number(c[1]).toFixed(5)}`)
    .join(";");
  return `${feat.geometry.type}:${ring.length}:${sample}`;
}

function clearIntersectCache() {
  _intersectCacheKey = null;
  _intersectCacheCapas = null;
  _intersectFetchPromise = null;
}

function prefetchIntersectCapas() {
  const feat = getAnalysisTargetFeature();
  const key = polygonCacheKey(feat);
  if (!feat || !key) {
    clearIntersectCache();
    return;
  }
  if (key === _intersectCacheKey && _intersectCacheCapas) return;
  if (_intersectFetchPromise && key === _intersectCacheKey) return;

  _intersectCacheKey = key;
  _intersectCacheCapas = null;
  const cve_mun = _getCveMun?.() || null;
  // Calentar catálogo + UI en paralelo (baratos); el olfato PostGIS sigue en background.
  void ensureAnalysisUiCatalog();
  void ensureCatalogCapas();
  _intersectFetchPromise = fetchCapasIntersectantes({ geojson: feat, cve_mun })
    .then((capas) => {
      _intersectCacheCapas = capas;
      return capas;
    })
    .catch(() => {
      _intersectCacheCapas = null;
      return null;
    })
    .finally(() => {
      _intersectFetchPromise = null;
    });
}

async function resolveIntersectCapas(feat) {
  const key = polygonCacheKey(feat);
  if (!feat || !key) return [];

  if (key === _intersectCacheKey && _intersectCacheCapas) {
    return _intersectCacheCapas;
  }

  if (_intersectFetchPromise && key === _intersectCacheKey) {
    const cached = await _intersectFetchPromise;
    if (cached) return cached;
  }

  const cve_mun = _getCveMun?.() || null;
  const capas = await fetchCapasIntersectantes({ geojson: feat, cve_mun });
  _intersectCacheKey = key;
  _intersectCacheCapas = capas;
  return capas;
}

function isDenueCapaId(capaId) {
  return Boolean(_countCapaUiById[capaId]) && capaId !== "clues";
}

function capasForDropdown(capas) {
  return (capas || []).filter((c) => c.grupo !== "denue");
}

function splitIntersectCapas(capas) {
  const denue = (capas || []).filter((c) => c.grupo === "denue");
  const rest = capasForDropdown(capas);
  return { denue, rest };
}

function isDenuePanelCapa(capaId) {
  return capaId === DENUE_PANEL_CAPA_ID;
}

function getCapaPickerPanel() {
  return _modalEl?.querySelector("#visorSpatialCapaPickerPanel");
}

function getSelectedCapaTabla() {
  return _selectedCapaId || "";
}

function getSelectedCapaEtiqueta() {
  const tabla = getSelectedCapaTabla();
  if (!tabla) return "";
  if (isDenuePanelCapa(tabla)) return "DENUE — Establecimientos";
  return capaMetaById(tabla)?.etiqueta || tabla;
}

function selectedDenueCapas() {
  return [
    ...(_modalEl?.querySelectorAll(
      '#visorSpatialFieldList input[type=checkbox][data-denue="1"]:checked',
    ) || []),
  ].map((el) => el.value);
}

function setFieldsSectionTitle(text) {
  const label = _modalEl?.querySelector("#visorSpatialFieldsLabel");
  if (label) label.textContent = text;
}

function closeCapaPickerPanel() {
  const panel = getCapaPickerPanel();
  const trigger = _modalEl?.querySelector("#visorSpatialCapaPickerBtn");
  const host = _modalEl?.querySelector(".visor-spatial-capa-picker__host");
  panel?.classList.add("d-none");
  host?.classList.remove("visor-spatial-capa-picker__host--open");
  trigger?.setAttribute("aria-expanded", "false");
}

function openCapaPickerPanel() {
  const panel = getCapaPickerPanel();
  const trigger = _modalEl?.querySelector("#visorSpatialCapaPickerBtn");
  const host = _modalEl?.querySelector(".visor-spatial-capa-picker__host");
  if (!panel || !trigger || trigger.disabled) return;
  panel.classList.remove("d-none");
  host?.classList.add("visor-spatial-capa-picker__host--open");
  trigger.setAttribute("aria-expanded", "true");
}

function toggleCapaPickerPanel() {
  const panel = getCapaPickerPanel();
  const trigger = _modalEl?.querySelector("#visorSpatialCapaPickerBtn");
  if (!panel || !trigger || trigger.disabled) return;
  if (panel.classList.contains("d-none")) openCapaPickerPanel();
  else closeCapaPickerPanel();
}

function syncCapaPickerSummary() {
  const trigger = _modalEl?.querySelector("#visorSpatialCapaPickerBtn");
  if (!trigger || trigger.disabled) return;
  const parts = [];
  if (isDenuePanelCapa(_selectedCapaId)) {
    parts.push("DENUE · Establecimientos");
    const denue = selectedDenueCapas();
    if (denue.length) {
      const labels = denue.map((id) => {
        const c = _capasDenue.find((x) => (x.id || x.tabla) === id);
        return c?.etiqueta || id;
      });
      const preview = labels.slice(0, 2).join(", ");
      parts.push(
        denue.length === 1
          ? preview
          : `${denue.length} tipos: ${preview}${denue.length > 2 ? "…" : ""}`,
      );
    }
  } else if (_selectedCapaId) {
    const capa = _capas.find((c) => (c.id || c.tabla) === _selectedCapaId);
    if (capa) parts.push(capa.etiqueta || _selectedCapaId);
  }
  trigger.textContent = parts.length ? parts.join(" · ") : "— Seleccionar capas —";
}

function highlightCapaPickerSelection() {
  const panel = getCapaPickerPanel();
  if (!panel) return;
  panel.querySelectorAll(".visor-spatial-capa-picker__option").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.capaId === _selectedCapaId);
  });
}

function buildCapaPickerPanel() {
  const panel = getCapaPickerPanel();
  const trigger = _modalEl?.querySelector("#visorSpatialCapaPickerBtn");
  if (!panel || !trigger) return;

  const prevCapa = _selectedCapaId;
  panel.innerHTML = "";

  const dropdownCapas = capasForDropdown(_capas);
  const hasAny = dropdownCapas.length > 0 || _capasDenue.length > 0;

  if (!hasAny) {
    trigger.disabled = true;
    trigger.textContent = "— Sin capas intersectantes —";
    closeCapaPickerPanel();
    return;
  }

  trigger.disabled = false;

  const byGrupo = new Map();
  for (const c of dropdownCapas) {
    const g = c.grupo || "otros";
    if (!byGrupo.has(g)) byGrupo.set(g, []);
    byGrupo.get(g).push(c);
  }

  const grupoOrder = ["censales", "salud", "tematicas", "otros"];
  const renderedGrupos = new Set();

  const appendGrupoSection = (grupo, list) => {
    if (!list?.length) return;
    const section = document.createElement("div");
    section.className = "visor-spatial-capa-picker__section";
    const head = document.createElement("div");
    head.className = "visor-spatial-capa-picker__group";
    head.textContent = GRUPO_ETIQUETAS[grupo] || grupo;
    section.appendChild(head);
    for (const c of list) {
      const id = c.id || c.tabla;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "visor-spatial-capa-picker__option";
      btn.dataset.capaId = id;
      btn.textContent = c.etiqueta || id;
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        _selectedCapaId = id;
        highlightCapaPickerSelection();
        syncCapaPickerSummary();
        closeCapaPickerPanel();
        void onCapaChange();
      });
      section.appendChild(btn);
    }
    panel.appendChild(section);
    renderedGrupos.add(grupo);
  };

  for (const grupo of grupoOrder) {
    appendGrupoSection(grupo, byGrupo.get(grupo));
  }
  for (const [grupo, list] of byGrupo) {
    if (!renderedGrupos.has(grupo)) appendGrupoSection(grupo, list);
  }

  if (_capasDenue.length) {
    const section = document.createElement("div");
    section.className = "visor-spatial-capa-picker__section";
    const head = document.createElement("div");
    head.className = "visor-spatial-capa-picker__group";
    head.textContent = GRUPO_ETIQUETAS.denue;
    section.appendChild(head);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "visor-spatial-capa-picker__option";
    btn.dataset.capaId = DENUE_PANEL_CAPA_ID;
    btn.textContent = "Establecimientos";
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      _selectedCapaId = DENUE_PANEL_CAPA_ID;
      highlightCapaPickerSelection();
      syncCapaPickerSummary();
      closeCapaPickerPanel();
      void onCapaChange();
    });
    section.appendChild(btn);
    panel.appendChild(section);
  }

  _selectedCapaId = prevCapa;
  highlightCapaPickerSelection();
  syncCapaPickerSummary();
}

function bindCapaPickerEvents() {
  if (_modalEl?.dataset.capaPickerBound) return;
  const host = _modalEl?.querySelector(".visor-spatial-capa-picker__host");
  const trigger = _modalEl?.querySelector("#visorSpatialCapaPickerBtn");
  trigger?.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleCapaPickerPanel();
  });
  panelStopPropagation();
  if (!_capaPickerDocClick) {
    _capaPickerDocClick = (e) => {
      if (!host?.contains(e.target)) closeCapaPickerPanel();
    };
    document.addEventListener("click", _capaPickerDocClick);
  }
  if (_modalEl) _modalEl.dataset.capaPickerBound = "1";
}

function panelStopPropagation() {
  getCapaPickerPanel()?.addEventListener("click", (e) => e.stopPropagation());
}

const RUN_BTN_LABEL = "⚡ Ejecutar consulta";
const RUN_BTN_LOADING_LABEL = "Consultando…";

function setRunButtonLoading(loading) {
  const runBtn = _modalEl?.querySelector("#visorSpatialRunBtn");
  if (!runBtn) return;
  runBtn.classList.toggle("visor-spatial-run-btn--loading", loading);
  runBtn.setAttribute("aria-busy", loading ? "true" : "false");
  if (loading) {
    runBtn.disabled = true;
    runBtn.innerHTML =
      '<span class="spinner-border spinner-border-sm me-1" role="presentation" aria-hidden="true"></span>' +
      RUN_BTN_LOADING_LABEL;
    return;
  }
  runBtn.textContent = RUN_BTN_LABEL;
}

function syncRunButtonState() {
  const runBtn = _modalEl?.querySelector("#visorSpatialRunBtn");
  if (!runBtn) return;
  if (_analysisRunning) {
    setRunButtonLoading(true);
    return;
  }

  const tabla = getSelectedCapaTabla();
  const campos = selectedFields();

  if (!_capaLayerReady && tabla) {
    runBtn.disabled = true;
    runBtn.textContent = "Preparando capa…";
    runBtn.classList.remove("visor-spatial-run-btn--loading");
    runBtn.removeAttribute("aria-busy");
    return;
  }

  if (isDenuePanelCapa(tabla)) {
    runBtn.disabled = selectedDenueCapas().length === 0;
    runBtn.textContent = RUN_BTN_LABEL;
    runBtn.classList.remove("visor-spatial-run-btn--loading");
    runBtn.removeAttribute("aria-busy");
    return;
  }

  if (!tabla) {
    runBtn.disabled = true;
    runBtn.textContent = RUN_BTN_LABEL;
    runBtn.classList.remove("visor-spatial-run-btn--loading");
    runBtn.removeAttribute("aria-busy");
    return;
  }

  if (isConteoCapaModo(tabla)) {
    runBtn.disabled = false;
    runBtn.textContent = RUN_BTN_LABEL;
    runBtn.classList.remove("visor-spatial-run-btn--loading");
    runBtn.removeAttribute("aria-busy");
    return;
  }

  runBtn.disabled = campos.length === 0;
  runBtn.textContent = RUN_BTN_LABEL;
  runBtn.classList.remove("visor-spatial-run-btn--loading");
  runBtn.removeAttribute("aria-busy");
}

function renderAnalysisError(msg) {
  const host = _modalEl?.querySelector("#visorSpatialResults");
  if (!host) return;
  host.classList.remove("d-none");
  host.innerHTML = `
    <div class="alert alert-danger mb-0" role="alert">
      <strong>No se pudo completar la consulta.</strong>
      <div class="small mt-1">${escapeHtml(msg || "Error desconocido")}</div>
    </div>`;
  host.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function scrollResultsIntoView() {
  _modalEl?.querySelector("#visorSpatialResults")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function showAnalysisLoadingPanel() {
  const host = _modalEl?.querySelector("#visorSpatialResults");
  if (!host) return;
  const label = getSelectedCapaEtiqueta() || "la capa seleccionada";
  host.classList.remove("d-none");
  host.innerHTML = `
    <div class="visor-spatial-loading" role="status" aria-live="polite">
      <div class="visor-spatial-loading__spinner spinner-border text-primary" role="presentation" aria-hidden="true"></div>
      <div class="visor-spatial-loading__body">
        <strong class="d-block">Ejecutando consulta…</strong>
        <span class="text-muted small">Analizando «${escapeHtml(label)}». En tablas grandes sin índice espacial puede tardar varios segundos; espere sin volver a pulsar el botón.</span>
      </div>
    </div>`;
  host.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function getTurf() {
  if (typeof turf !== "undefined") return turf;
  if (typeof window !== "undefined" && window.turf) return window.turf;
  return null;
}

function polygonSummary(feature) {
  const feat = normalizePolygonForAnalysis(feature) || feature;
  if (!feat?.geometry) return null;
  const turfLib = getTurf();
  let areaM2 = null;
  if (turfLib) {
    try {
      areaM2 = turfLib.area(feat);
    } catch {
      areaM2 = null;
    }
  }
  const coords =
    feat.geometry.type === "Polygon"
      ? feat.geometry.coordinates?.[0]
      : feat.geometry.coordinates?.[0]?.[0];
  const vertices = Array.isArray(coords) ? coords.length : 0;
  return { areaLabel: areaM2 != null ? formatDrawArea(areaM2) : null, areaM2, vertices };
}

function closeSpatialModal() {
  if (!_modalEl) return;
  closeCapaPickerPanel();
  _modalEl.classList.remove("show");
  _modalEl.style.display = "none";
  _modalEl.setAttribute("aria-hidden", "true");
  document.body.classList.remove("modal-open");
  document.body.style.removeProperty("overflow");
  document.body.style.removeProperty("padding-right");
  _modalBackdrop?.remove();
  _modalBackdrop = null;
  syncTriggerVisibility();
  purgeOrphanModalBackdrops();
}

function showSpatialModal() {
  if (!_modalEl) return;
  _modalBackdrop?.remove();
  _modalBackdrop = document.createElement("div");
  _modalBackdrop.className = "modal-backdrop fade show";
  _modalBackdrop.addEventListener("click", closeSpatialModal);
  document.body.appendChild(_modalBackdrop);
  _modalEl.style.display = "block";
  _modalEl.classList.add("show");
  _modalEl.removeAttribute("aria-hidden");
  document.body.classList.add("modal-open");
}

function ensureTriggerButton(map) {
  if (_triggerBtn?.isConnected) {
    ensureVisorToolsExtrasHost(map);
    const host = map.getContainer()?.querySelector(".visor-map-tools-extras");
    if (host && _triggerBtn.parentElement !== host) {
      host.appendChild(_triggerBtn);
    }
    return _triggerBtn;
  }
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "visor-spatial-trigger";
  btn.hidden = true;
  btn.innerHTML =
    "<span class=\"visor-spatial-trigger__icon\" aria-hidden=\"true\">📊</span> Iniciar Análisis Espacial";
  btn.addEventListener("click", () => openSpatialModal());
  // Adelantar intersección al pasar el mouse / toque (antes del clic).
  btn.addEventListener("pointerenter", () => prefetchIntersectCapas(), { passive: true });
  btn.addEventListener("pointerdown", () => prefetchIntersectCapas(), { passive: true });
  const host = ensureVisorToolsExtrasHost(map);
  if (host) host.appendChild(btn);
  else map.getContainer().appendChild(btn);
  _triggerBtn = btn;
  return btn;
}

function getAnalysisTargetFeature() {
  const buffered = getActiveBufferFeature();
  if (buffered) return buffered;
  const picked = getActivePickAoiFeature();
  if (picked) return picked;
  // Con la herramienta de selección abierta: solo elemento seleccionado (o buffer).
  // Evita mostrar el botón solo por abrir el puntero o por un polígono dibujado previo.
  if (isVisorFeaturePickBusy()) return null;
  return normalizePolygonForAnalysis(getLastDrawnPolygonFeature());
}

function syncTriggerVisibility() {
  const feat = getAnalysisTargetFeature();
  const modalOpen = Boolean(_modalEl?.classList.contains("show"));
  const show = Boolean(feat) && !modalOpen;
  if (_triggerBtn) {
    _triggerBtn.hidden = !show;
    _triggerBtn.disabled = !show;
  }
  syncVisorToolsExtrasVisibility();
}

function ensureModal() {
  if (_modalEl) return _modalEl;

  const wrap = document.createElement("div");
  wrap.innerHTML = `
    <div class="modal fade" id="visorSpatialModal" tabindex="-1" aria-labelledby="visorSpatialModalTitle" aria-hidden="true">
      <div class="modal-dialog modal-xl modal-dialog-centered visor-spatial-modal-dialog">
        <div class="modal-content visor-spatial-modal">
          <div class="modal-header">
            <h2 class="modal-title h5" id="visorSpatialModalTitle">Análisis espacial</h2>
            <button type="button" class="btn-close" id="visorSpatialCloseX" aria-label="Cerrar"></button>
          </div>
          <div class="modal-body">
            <div id="visorSpatialPolyInfo" class="visor-spatial-poly-info small text-muted mb-3"></div>
            <div class="mb-3 visor-spatial-capa-picker">
              <label class="form-label fw-semibold" for="visorSpatialCapaPickerBtn">Capa a analizar</label>
              <div class="visor-spatial-capa-picker__host">
                <button
                  type="button"
                  id="visorSpatialCapaPickerBtn"
                  class="form-select visor-spatial-capa-picker__trigger text-start"
                  aria-haspopup="listbox"
                  aria-expanded="false"
                  disabled
                >Comprobando capas…</button>
                <div id="visorSpatialCapaPickerPanel" class="visor-spatial-capa-picker__panel d-none" role="listbox"></div>
              </div>
            </div>
            <div id="visorSpatialFieldsWrap" class="visor-spatial-fields-wrap d-none">
              <div class="d-flex flex-wrap align-items-center gap-2 mb-2">
                <label class="form-label fw-semibold mb-0" id="visorSpatialFieldsLabel" for="visorSpatialFieldFilter">Indicadores</label>
                <input type="search" id="visorSpatialFieldFilter" class="form-control form-control-sm ms-auto" style="max-width:14rem" placeholder="Filtrar…" />
              </div>
              <div id="visorSpatialFieldList" class="visor-spatial-field-list atlas-scroll"></div>
              <div class="small text-muted mt-1" id="visorSpatialFieldCount"></div>
            </div>
            <div id="visorSpatialStatus" class="small text-danger mt-2" role="alert" hidden></div>
            <div id="visorSpatialResults" class="visor-spatial-results mt-3 d-none"></div>
          </div>
          <div class="modal-footer flex-wrap gap-2">
            <button type="button" class="btn btn-outline-secondary btn-sm" id="visorSpatialCloseBtn">Cerrar</button>
            <button type="button" id="visorSpatialClearBtn" class="btn btn-outline-danger btn-sm d-none">Borrar consulta</button>
            <button type="button" id="visorSpatialExportBtn" class="btn btn-outline-success btn-sm d-none">Exportar Excel</button>
            <button type="button" id="visorSpatialRunBtn" class="btn btn-primary btn-sm" disabled>⚡ Ejecutar consulta</button>
          </div>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(wrap.firstElementChild);
  _modalEl = document.getElementById("visorSpatialModal");

  bindCapaPickerEvents();
  _modalEl.querySelector("#visorSpatialFieldFilter")?.addEventListener("input", renderActiveFieldCheckboxes);
  _modalEl.querySelector("#visorSpatialRunBtn")?.addEventListener("click", onRunAnalysis);
  _modalEl.querySelector("#visorSpatialExportBtn")?.addEventListener("click", onExportExcel);
  _modalEl.querySelector("#visorSpatialClearBtn")?.addEventListener("click", clearResults);
  _modalEl.querySelector("#visorSpatialCloseX")?.addEventListener("click", closeSpatialModal);
  _modalEl.querySelector("#visorSpatialCloseBtn")?.addEventListener("click", closeSpatialModal);
  _modalEl.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") closeSpatialModal();
  });

  return _modalEl;
}

function normalizeStatusTone(tone) {
  if (tone === false || tone === "success") return "success";
  if (tone === "info" || tone === "loading") return "info";
  return "error";
}

function setStatus(msg, tone = "error") {
  const el = _modalEl?.querySelector("#visorSpatialStatus");
  if (!el) return;
  if (!msg) {
    el.hidden = true;
    el.textContent = "";
    el.innerHTML = "";
    el.classList.remove("text-danger", "text-success", "text-info");
    return;
  }
  el.hidden = false;
  if (typeof msg === "object" && msg !== null && msg.html != null) {
    el.innerHTML = msg.html;
    el.classList.remove("text-danger", "text-success", "text-info");
    if (!msg.mixed) {
      const t = normalizeStatusTone(msg.tone ?? tone);
      if (t === "success") el.classList.add("text-success");
      else if (t === "info") el.classList.add("text-info");
      else el.classList.add("text-danger");
    }
    return;
  }
  el.textContent = String(msg);
  el.innerHTML = "";
  const t = normalizeStatusTone(tone);
  el.classList.remove("text-danger", "text-success", "text-info");
  if (t === "success") el.classList.add("text-success");
  else if (t === "info") el.classList.add("text-info");
  else el.classList.add("text-danger");
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderPolyInfo() {
  const host = _modalEl?.querySelector("#visorSpatialPolyInfo");
  const feat = getAnalysisTargetFeature();
  if (!host || !feat) {
    if (host) host.textContent = "";
    return;
  }
  const props = feat.properties || {};
  const pickLabel =
    props.atlasAnalysisSource === "pick"
      ? props.nomgeo ||
        props.nombre ||
        props.name ||
        props.NOMGEO ||
        props.colonia ||
        null
      : null;
  const s = polygonSummary(feat);
  const lines = [];
  if (pickLabel) lines.push(`Área: elemento seleccionado (${pickLabel})`);
  else if (props.atlasAnalysisSource === "pick") lines.push("Área: elemento seleccionado del mapa");
  if (s?.areaLabel) lines.push(`Área aproximada: ${s.areaLabel}`);
  if (s?.vertices) lines.push(`Vértices (anillo exterior): ${s.vertices}`);
  host.textContent = lines.join(" · ");
}

async function loadCapasSelect() {
  const trigger = _modalEl?.querySelector("#visorSpatialCapaPickerBtn");
  const wrap = _modalEl?.querySelector("#visorSpatialFieldsWrap");
  const runBtn = _modalEl?.querySelector("#visorSpatialRunBtn");
  if (!trigger) return;

  const seq = ++_capasSelectSeq;
  const feat = getAnalysisTargetFeature();
  if (!feat) {
    trigger.disabled = true;
    trigger.textContent = "— Sin polígono —";
    wrap?.classList.add("d-none");
    closeCapaPickerPanel();
    if (runBtn) runBtn.disabled = true;
    return;
  }

  // 1) Pintar YA con catálogo (sin PostGIS / sin DENUE pesado).
  // 2) Afinar en segundo plano con capas-intersectantes.
  wrap?.classList.add("d-none");
  closeCapaPickerPanel();
  if (!_capas.length) {
    trigger.disabled = true;
    trigger.textContent = "Cargando capas…";
  }
  if (runBtn) runBtn.disabled = true;

  try {
    await ensureAnalysisUiCatalog();
    const catalogCapas = await ensureCatalogCapas();
    if (seq !== _capasSelectSeq) return;
    if (!paintCapasPicker(catalogCapas, { keepSelection: false })) {
      trigger.textContent = "— Sin capas —";
      setStatus("No hay capas habilitadas para análisis espacial.", true);
      return;
    }
    setStatus("Listo · afinando capas con datos en el área…", "info");
  } catch (err) {
    if (seq !== _capasSelectSeq) return;
    trigger.disabled = true;
    trigger.textContent = "— Error —";
    setStatus(err.message || "No se pudo cargar el catálogo de capas.", true);
    return;
  }

  // Olfato PostGIS (incluye DENUE): no bloquea el uso del modal.
  prefetchIntersectCapas();
  try {
    const intersectCapas = await resolveIntersectCapas(feat);
    if (seq !== _capasSelectSeq) return;
    if (intersectCapas?.length) {
      paintCapasPicker(intersectCapas, { keepSelection: true });
      setStatus("");
    } else {
      // Mantener catálogo usable para la demo; el execute devolverá 0 si no hay datos.
      setStatus(NO_INTERSECT_MSG, "info");
    }
  } catch {
    if (seq !== _capasSelectSeq) return;
    // Catálogo provisional ya está; no tumbar la UI por un olfato lento/fallido.
    setStatus("");
  }
}

async function onCapaChange() {
  const wrap = _modalEl?.querySelector("#visorSpatialFieldsWrap");
  const runBtn = _modalEl?.querySelector("#visorSpatialRunBtn");
  if (!wrap) return;

  const tabla = getSelectedCapaTabla();
  _capaLayerReady = false;
  syncRunButtonState();

  if (!tabla) {
    wrap.classList.add("d-none");
    _capaLayerReady = true;
    syncRunButtonState();
    return;
  }

  const runChange = async () => {

  if (isDenuePanelCapa(tabla)) {
    setFieldsSectionTitle("Establecimientos");
    wrap.classList.remove("d-none");
    renderDenueFieldCheckboxes();
    syncRunButtonState();
    setStatus("");
    return;
  }

  setFieldsSectionTitle("Indicadores");
  _capaUi = getCapaUi(tabla);

  if (isConteoCapaModo(tabla)) {
    wrap.classList.add("d-none");
    syncRunButtonState();
    setStatus("");
    return;
  }

  _seccionesUI = _capaUi.secciones;
  _ordenCampos = buildOrdenCampos(_seccionesUI);
  const camposUI = _seccionesUI.flatMap((s) => s.campos);

  // INV/ITER y capas Studio con secciones: usar catálogo (sin round-trip a /columnas).
  if (STATIC_CAPA_IDS.has(tabla) || camposUI.length) {
    _columnas = camposUI.map((c) => ({
      ...c,
      agregacion: c.agregacion || "sum",
    }));
    wrap.classList.remove("d-none");
    renderFieldCheckboxes();
    if (runBtn) runBtn.disabled = _columnas.length === 0;
    setStatus("");
    syncRunButtonState();
    return;
  }

  setStatus("Cargando indicadores…", "info");
  try {
    const apiCols = await fetchColumnasCapa(tabla);
    _columnas = (apiCols || []).map((c) => ({
      columna: c.columna,
      etiqueta: c.etiqueta || c.columna,
      agregacion: c.agregacion || "sum",
    }));
    wrap.classList.remove("d-none");
    renderFieldCheckboxes();
    if (runBtn) runBtn.disabled = _columnas.length === 0;
    setStatus("");
  } catch {
    _columnas = [];
    wrap.classList.remove("d-none");
    renderFieldCheckboxes();
    if (runBtn) runBtn.disabled = true;
    setStatus("No se pudieron cargar los indicadores de la capa.", true);
  }
  syncRunButtonState();
  };

  _capaChangePromise = runChange().finally(() => {
    _capaLayerReady = true;
    _capaChangePromise = null;
    syncRunButtonState();
  });
  await _capaChangePromise;
}

function renderActiveFieldCheckboxes() {
  if (isDenuePanelCapa(getSelectedCapaTabla())) renderDenueFieldCheckboxes();
  else renderFieldCheckboxes();
}

function renderDenueFieldCheckboxes() {
  const list = _modalEl?.querySelector("#visorSpatialFieldList");
  const countEl = _modalEl?.querySelector("#visorSpatialFieldCount");
  const filter = (_modalEl?.querySelector("#visorSpatialFieldFilter")?.value || "").trim().toLowerCase();
  if (!list) return;

  const prev = new Set(
    [...list.querySelectorAll('input[type=checkbox][data-denue="1"]:checked')].map((el) => el.value),
  );

  list.innerHTML = "";

  const filtered = _capasDenue.filter((c) => {
    if (!filter) return true;
    return (c.etiqueta || c.id || "").toLowerCase().includes(filter);
  });

  const autoCheckAll = !filter && prev.size === 0;
  const tipos = filtered.filter((c) => !c.personalizado);
  const personalizados = filtered.filter((c) => c.personalizado);
  const ordered = [...tipos, ...personalizados];

  for (const c of ordered) {
    if (!filter && (c === tipos[0] || c === personalizados[0])) {
      const head = document.createElement("div");
      head.className = "visor-spatial-field-section";
      head.textContent = c.personalizado ? "Personalizados" : "Tipos de establecimiento";
      list.appendChild(head);
    }
    const id = c.id || c.tabla;
    const cbId = `vsp-denue-${id}`;
    const row = document.createElement("div");
    row.className = "form-check visor-spatial-field-item";
    row.innerHTML = `
      <input class="form-check-input" type="checkbox" value="${id}" id="${cbId}" data-denue="1" />
      <label class="form-check-label visor-spatial-field-label-only" for="${cbId}">${escapeHtml(c.etiqueta || id)}</label>
    `;
    const cb = row.querySelector("input");
    if (cb && (prev.has(id) || (autoCheckAll && !c.personalizado))) cb.checked = true;
    cb?.addEventListener("change", () => {
      syncCapaPickerSummary();
      syncRunButtonState();
    });
    list.appendChild(row);
  }

  if (countEl) {
    countEl.textContent = `${filtered.length} tipo(s) · ${_capasDenue.length} en total`;
  }
  syncRunButtonState();
}

function renderFieldCheckboxes() {
  const list = _modalEl?.querySelector("#visorSpatialFieldList");
  const countEl = _modalEl?.querySelector("#visorSpatialFieldCount");
  const filter = (_modalEl?.querySelector("#visorSpatialFieldFilter")?.value || "").trim().toLowerCase();
  if (!list) return;

  const prev = new Set(
    [...list.querySelectorAll("input[type=checkbox]:checked")].map((el) => el.value)
  );

  list.innerHTML = "";

  const colMap = new Map(_columnas.map((c) => [c.columna, c]));
  const filteredCols = _columnas.filter((c) => {
    if (!filter) return true;
    return (c.etiqueta || "").toLowerCase().includes(filter);
  });

  const appendField = (col) => {
    const id = `vsp-field-${col.columna}`;
    const row = document.createElement("div");
    row.className = "form-check visor-spatial-field-item";
    row.innerHTML = `
      <input class="form-check-input" type="checkbox" value="${col.columna}" id="${id}" />
      <label class="form-check-label visor-spatial-field-label-only" for="${id}">${col.etiqueta}</label>
    `;
    const cb = row.querySelector("input");
    if (cb && prev.has(col.columna)) cb.checked = true;
    cb?.addEventListener("change", syncRunButtonState);
    list.appendChild(row);
  };

  if (filter) {
    for (const col of filteredCols) appendField(col);
  } else {
    for (const seccion of _seccionesUI) {
      const cols = seccion.campos
        .map((c) => colMap.get(c.columna))
        .filter(Boolean);
      if (!cols.length) continue;
      const head = document.createElement("div");
      head.className = "visor-spatial-field-section";
      head.textContent = seccion.titulo;
      list.appendChild(head);
      for (const col of cols) appendField(col);
    }
  }

  if (countEl) {
    countEl.textContent = `${filteredCols.length} indicador(es) · ${_columnas.length} en total`;
  }
}

function sortCamposResultado(campos) {
  return [...(campos || [])].sort(
    (a, b) =>
      (_ordenCampos.get(a.columna) ?? 999) - (_ordenCampos.get(b.columna) ?? 999)
  );
}

function clearResults() {
  _ultimoResultado = null;
  const host = _modalEl?.querySelector("#visorSpatialResults");
  host?.classList.add("d-none");
  if (host) host.innerHTML = "";
  _modalEl?.querySelector("#visorSpatialExportBtn")?.classList.add("d-none");
  _modalEl?.querySelector("#visorSpatialClearBtn")?.classList.add("d-none");
  setStatus("");
}

function selectedFields() {
  return [...(_modalEl?.querySelectorAll("#visorSpatialFieldList input:checked:not([data-denue])") || [])].map(
    (el) => el.value,
  );
}

function formatAreaM2(value) {
  if (value == null || Number.isNaN(Number(value))) return "—";
  return Number(value).toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatValor(campo) {
  if (campo.valor == null) return "—";
  if (typeof campo.valor !== "number") return campo.valor;
  if (campo.valor === 0) return "0";
  return campo.valor.toLocaleString("es-MX", { maximumFractionDigits: 0 });
}

function formatDetailCell(value, field) {
  if (value == null || value === "") return "—";
  if (field === "num") {
    return String(value);
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value.toLocaleString("es-MX", { maximumFractionDigits: 0 });
  }
  return escapeHtml(value);
}

function renderDetailTable(columns, rows, title, options = {}) {
  if (!Array.isArray(columns) || !columns.length || !Array.isArray(rows) || !rows.length) {
    return "";
  }
  const maxH = options.maxHeight ? ` style="max-height:${options.maxHeight}px"` : "";
  let tbl =
    `<div class="visor-spatial-detail-block mt-3">` +
    `<h4 class="h6 fw-semibold mb-2">${escapeHtml(title)}</h4>` +
    `<div class="table-responsive atlas-scroll visor-spatial-detail-wrap"${maxH}>` +
    `<table class="table table-sm table-striped visor-spatial-table visor-spatial-detail-table mb-0">` +
    "<thead><tr>";
  for (const col of columns) {
    tbl += `<th scope="col" class="${detailCellClass(col.field)}">${escapeHtml(col.label || col.field)}</th>`;
  }
  tbl += "</tr></thead><tbody>";
  for (const row of rows) {
    tbl += "<tr>";
    for (const col of columns) {
      tbl += `<td class="${detailCellClass(col.field)}">${formatDetailCell(row[col.field], col.field)}</td>`;
    }
    tbl += "</tr>";
  }
  tbl += "</tbody></table></div></div>";
  if (options.truncated) {
    tbl += `<p class="small text-warning mt-2 mb-0">Se muestran los primeros ${rows.length.toLocaleString("es-MX")} registros (límite del servidor).</p>`;
  }
  return tbl;
}

function detailCellClass(field) {
  if (
    field === "num" ||
    field === "cve_ent" ||
    field === "cve_mun" ||
    field === "cve_loc" ||
    field === "ambito"
  ) {
    return "text-center";
  }
  if (
    field === "domicilio" ||
    field === "nom_insti" ||
    field === "nom_comer" ||
    field === "nom_estab" ||
    field === "nom_loc" ||
    field === "nom_mun" ||
    field === "nom_ent"
  ) {
    return "visor-spatial-cell--left";
  }
  return "text-center";
}

function formatNumero(value, agregacion) {
  if (value == null || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return escapeHtml(value);
  return n.toLocaleString("es-MX", { maximumFractionDigits: agregacion === "avg" ? 2 : 0 });
}

function aggLabel(agregacion) {
  return agregacion === "avg" ? "promedio" : "suma";
}

/** Tabla «Indicador | Valor» con sumas/promedios calculados sobre los elementos contados. */
function renderResumenCampos(campos) {
  if (!Array.isArray(campos) || !campos.length) return "";
  let html =
    "<div class=\"table-responsive atlas-scroll mt-2\"><table class=\"table table-sm table-striped visor-spatial-table\">" +
    "<thead><tr><th>Indicador</th><th class=\"text-end\">Valor</th></tr></thead><tbody>";
  for (const c of campos) {
    html +=
      `<tr><td>${escapeHtml(c.etiqueta || c.columna)} <span class="text-muted small">(${aggLabel(c.agregacion)})</span></td>` +
      `<td class="text-end fw-semibold">${formatNumero(c.valor, c.agregacion)}</td></tr>`;
  }
  return `${html}</tbody></table></div>`;
}

/** Tabla de desglose del conteo por una columna. */
function renderDesglose(desglose, title) {
  if (!desglose || !Array.isArray(desglose.filas) || !desglose.filas.length) return "";
  let html =
    `<div class="visor-spatial-detail-block mt-3">` +
    `<h4 class="h6 fw-semibold mb-2">${escapeHtml(title || `Desglose por ${desglose.etiqueta || desglose.columna}`)}</h4>` +
    "<div class=\"table-responsive atlas-scroll\"><table class=\"table table-sm table-striped visor-spatial-table mb-0\">" +
    `<thead><tr><th>${escapeHtml(desglose.etiqueta || desglose.columna)}</th><th class="text-end">Total</th></tr></thead><tbody>`;
  for (const f of desglose.filas) {
    html += `<tr><td>${escapeHtml(f.etiqueta || f.valor)}</td><td class="text-end fw-semibold">${Number(f.total || 0).toLocaleString("es-MX")}</td></tr>`;
  }
  if (desglose.otros) {
    html += `<tr><td class="fst-italic">Otros</td><td class="text-end fw-semibold">${Number(desglose.otros).toLocaleString("es-MX")}</td></tr>`;
  }
  return `${html}</tbody></table></div></div>`;
}

/** Envuelve tablas de detalle (CLUES / DENUE) en panel colapsable (cerrado por defecto). */
function buildDetailToggleSection(detailHtml, label) {
  if (!detailHtml?.trim()) return "";
  return (
    `<div class="visor-spatial-detail-panel mt-3">` +
    `<button type="button" class="btn btn-sm btn-outline-secondary visor-spatial-detail-toggle w-100 d-flex justify-content-between align-items-center gap-2" aria-expanded="false">` +
    `<span class="visor-spatial-detail-toggle__label">${escapeHtml(label)}</span>` +
    `<span class="visor-spatial-detail-toggle__chev flex-shrink-0" aria-hidden="true">▸</span>` +
    `</button>` +
    `<div class="visor-spatial-detail-collapse d-none mt-2">${detailHtml}</div>` +
    `</div>`
  );
}

function wireDetailToggleButtons(root) {
  if (!root) return;
  root.querySelectorAll(".visor-spatial-detail-toggle").forEach((btn) => {
    if (btn.dataset.bound === "1") return;
    btn.dataset.bound = "1";
    const defaultLabel = btn.querySelector(".visor-spatial-detail-toggle__label")?.textContent?.trim() || "";
    btn.addEventListener("click", () => {
      const panel = btn.closest(".visor-spatial-detail-panel");
      const collapse = panel?.querySelector(".visor-spatial-detail-collapse");
      const labelEl = btn.querySelector(".visor-spatial-detail-toggle__label");
      const chev = btn.querySelector(".visor-spatial-detail-toggle__chev");
      if (!collapse) return;
      const opening = collapse.classList.contains("d-none");
      collapse.classList.toggle("d-none");
      btn.setAttribute("aria-expanded", opening ? "true" : "false");
      if (chev) chev.textContent = opening ? "▾" : "▸";
      if (labelEl && defaultLabel) {
        labelEl.textContent = opening
          ? defaultLabel.replace(/^Mostrar\b/, "Ocultar")
          : defaultLabel.replace(/^Ocultar\b/, "Mostrar");
      }
    });
  });
}

function formatConsultaCompletada(data) {
  const n = data.registros_intersectados ?? 0;
  const capaId = data.capa_id || _capaUi.capaId;

  if (data.modo === "conteo_multi" && Array.isArray(data.filas)) {
    return `Consulta completada · ${data.filas.length} establecimiento(s) DENUE contabilizados.`;
  }

  if (data.modo === "conteo" || isConteoCapa(capaId)) {
    const detalle = data.rows?.length
      ? ` · Tabla detalle con ${data.rows.length.toLocaleString("es-MX")} registro(s).`
      : "";
    return `Consulta completada · ${n.toLocaleString("es-MX")} elemento(s) en ${data.capa_etiqueta || "la capa seleccionada"}${detalle}`;
  }

  if (capaId === "iter") {
    const con = data.localidades_con_datos || [];
    const sin = data.localidades_sin_datos || [];
    const conNames = con.map((l) => escapeHtml(l.etiqueta || l.nombre)).join(", ");
    const sinNames = sin.map((l) => escapeHtml(l.etiqueta || l.nombre)).join(", ");

    let html = `<span class="visor-spatial-con-datos text-success">Consulta completada · ${n.toLocaleString("es-MX")} localidad(es) con información ITER`;
    html += con.length ? `: ${conNames}.` : ".";
    html += "</span>";
    if (sin.length) {
      html += ` <span class="visor-spatial-sin-datos text-danger">Sin datos ITER en el polígono: ${sinNames}.</span>`;
    }
    return { html, mixed: true };
  }

  return `Consulta completada · ${n.toLocaleString("es-MX")} ${_capaUi.unidadRegistro} intersectada(s).`;
}

function renderResults(data) {
  const host = _modalEl?.querySelector("#visorSpatialResults");
  const exportBtn = _modalEl?.querySelector("#visorSpatialExportBtn");
  const clearBtn = _modalEl?.querySelector("#visorSpatialClearBtn");
  if (!host) return;

  _ultimoResultado = data;
  host.classList.remove("d-none");
  exportBtn?.classList.remove("d-none");
  clearBtn?.classList.remove("d-none");

  const pol = data.poligono || {};
  const metaRows = [];
  if (pol.area_m2 != null) metaRows.push(["Área del polígono (m²)", formatAreaM2(pol.area_m2)]);
  if (pol.vertices != null) metaRows.push(["Vértices", pol.vertices]);
  metaRows.push(["Capa", data.capa_etiqueta || data.tabla]);

  let metaHtml =
    "<div class=\"visor-spatial-meta mb-3\"><table class=\"table table-sm table-bordered mb-0\"><tbody>";
  for (const [k, v] of metaRows) {
    metaHtml += `<tr><th scope="row">${k}</th><td>${v ?? "—"}</td></tr>`;
  }
  metaHtml += "</tbody></table></div>";

  if (data.modo === "conteo_multi" && Array.isArray(data.filas)) {
    const extraCols =
      data.filas.find((f) => Array.isArray(f.resumen_campos) && f.resumen_campos.length)?.resumen_campos || [];
    let tbl =
      "<div class=\"table-responsive atlas-scroll\"><table class=\"table table-sm table-striped visor-spatial-table\">" +
      "<thead><tr><th>Establecimiento</th><th class=\"text-end\">Total de elementos</th>";
    for (const c of extraCols) {
      tbl += `<th class="text-end">${escapeHtml(c.etiqueta || c.columna)} <span class="text-muted small">(${aggLabel(c.agregacion)})</span></th>`;
    }
    tbl += "</tr></thead><tbody>";
    for (const fila of data.filas) {
      const errNote = fila.error ? `<div class="small text-danger">${escapeHtml(fila.error)}</div>` : "";
      tbl += `<tr><td>${escapeHtml(fila.etiqueta || "—")}${errNote}</td>` +
        `<td class="text-end fw-semibold">${Number(fila.total || 0).toLocaleString("es-MX")}</td>`;
      for (const c of extraCols) {
        const hit = (fila.resumen_campos || []).find((x) => x.columna === c.columna);
        tbl += `<td class="text-end">${formatNumero(hit?.valor, c.agregacion)}</td>`;
      }
      tbl += "</tr>";
    }
    tbl += "</tbody></table></div>";
    let desgloseHtml = "";
    for (const fila of data.filas) {
      desgloseHtml += renderDesglose(
        fila.desglose,
        fila.desglose ? `${fila.etiqueta || "Establecimiento"} — por ${fila.desglose.etiqueta || fila.desglose.columna}` : "",
      );
    }
    const desglosePanel = buildDetailToggleSection(desgloseHtml, "Mostrar desglose");
    let detailHtml = "";
    for (const fila of data.filas) {
      if (fila.rows?.length) {
        detailHtml += renderDetailTable(
          fila.columns,
          fila.rows,
          `Detalle — ${fila.etiqueta || "Establecimiento"}`,
          { truncated: fila.filas_truncadas, maxHeight: 320 },
        );
      }
    }
    if (data.filas_truncadas) {
      detailHtml += `<p class="small text-warning mt-2 mb-0">Algunos listados alcanzaron el límite de filas del servidor.</p>`;
    }
    const detailCount = data.filas.filter((f) => f.rows?.length).length;
    const detailPanel = buildDetailToggleSection(
      detailHtml,
      detailCount > 1
        ? `Mostrar detalle de elementos (${detailCount} tablas)`
        : "Mostrar detalle de elementos",
    );
    host.innerHTML = `<h3 class="h6 fw-bold mb-2">Resultados</h3>${metaHtml}${tbl}${desglosePanel}${detailPanel}`;
    wireDetailToggleButtons(host);
    scrollResultsIntoView();
    return;
  }

  if (data.modo === "conteo") {
    const n = data.registros_intersectados ?? 0;
    const tbl =
      "<div class=\"table-responsive atlas-scroll\"><table class=\"table table-sm table-striped visor-spatial-table\">" +
      "<thead><tr><th>Capa</th><th class=\"text-end\">Total de elementos</th></tr></thead><tbody>" +
      `<tr><td>${escapeHtml(data.capa_etiqueta || "—")}</td>` +
      `<td class="text-end fw-semibold">${n.toLocaleString("es-MX")}</td></tr>` +
      "</tbody></table></div>" +
      renderResumenCampos(data.resumen_campos) +
      renderDesglose(data.desglose);
    const detailHtml = data.rows?.length
      ? renderDetailTable(
          data.columns,
          data.rows,
          `Detalle — ${data.capa_etiqueta || "Elementos"}`,
          { truncated: data.filas_truncadas, maxHeight: 360 },
        )
      : "";
    const detailPanel = buildDetailToggleSection(detailHtml, "Mostrar detalle de elementos");
    host.innerHTML = `<h3 class="h6 fw-bold mb-2">Resultados</h3>${metaHtml}${tbl}${detailPanel}`;
    wireDetailToggleButtons(host);
    scrollResultsIntoView();
    return;
  }

  const camposOrdenados = sortCamposResultado(data.campos);
  let tbl =
    "<div class=\"table-responsive atlas-scroll\"><table class=\"table table-sm table-striped visor-spatial-table\"><thead><tr>";
  tbl += "<th>Indicador</th><th class=\"text-end\">Valor</th></tr></thead><tbody>";
  for (const c of camposOrdenados) {
    tbl += `<tr><td>${c.etiqueta || "—"}</td><td class=\"text-end fw-semibold\">${formatValor(c)}</td></tr>`;
  }
  tbl += "</tbody></table></div>";

  let detailPanel = "";
  if (data.rows?.length && data.columns?.length) {
    const isIter = (data.capa_id || "") === "iter";
    const detailTitle = isIter ? "Localidades e indicadores" : `Detalle — ${data.capa_etiqueta || "Elementos"}`;
    const toggleLabel = isIter
      ? `Mostrar detalle por localidad (${data.rows.length.toLocaleString("es-MX")})`
      : "Mostrar detalle de elementos";
    detailPanel = buildDetailToggleSection(
      renderDetailTable(data.columns, data.rows, detailTitle, {
        truncated: data.filas_truncadas,
        maxHeight: 420,
      }),
      toggleLabel,
    );
  }

  host.innerHTML = `<h3 class=\"h6 fw-bold mb-2\">Resultados</h3>${metaHtml}${tbl}${detailPanel}`;
  wireDetailToggleButtons(host);
  scrollResultsIntoView();
}

async function onRunAnalysis() {
  if (_analysisRunning) return;
  if (_capaChangePromise) {
    try {
      await _capaChangePromise;
    } catch {
      /* noop */
    }
  }
  if (!_capaLayerReady) {
    setStatus("Espere a que la capa termine de cargarse.", true);
    return;
  }

  const feat = getAnalysisTargetFeature();
  const tabla = getSelectedCapaTabla();
  const denueIds = selectedDenueCapas();
  const campos = selectedFields();
  const cve_mun = _getCveMun?.() || null;

  if (!feat) {
    setStatus("Dibuja un polígono cerrado en el mapa.");
    return;
  }

  const modoDenue = isDenuePanelCapa(tabla);
  const modoConteoDropdown = tabla && isConteoCapaModo(tabla);
  const modoAgregacion = tabla && !modoConteoDropdown && !modoDenue;

  if (!tabla) {
    setStatus("Selecciona una capa para analizar.");
    return;
  }
  if (modoDenue && !denueIds.length) {
    setStatus("Marca al menos un tipo de establecimiento.");
    return;
  }
  if (modoAgregacion && !campos.length) {
    setStatus("Marca al menos un indicador.");
    return;
  }

  _analysisRunning = true;
  _modalEl?.setAttribute("aria-busy", "true");
  setRunButtonLoading(true);
  showAnalysisLoadingPanel();
  setStatus("Ejecutando consulta espacial…", "info");

  try {
    if (modoDenue || denueIds.length > 0) {
      const settled = await Promise.allSettled(
        denueIds.map((id) =>
          ejecutarAnalisisDinamico({
            tabla: id,
            campos_elegidos: [],
            geojson: feat,
            cve_mun,
          }),
        ),
      );
      const filas = settled.map((entry, index) => {
        const id = denueIds[index];
        const meta = capaMetaById(id);
        if (entry.status === "rejected") {
          return {
            id,
            etiqueta: meta?.etiqueta || id,
            total: 0,
            error: entry.reason?.message || String(entry.reason || "Error"),
            columns: [],
            rows: [],
            filas_truncadas: false,
          };
        }
        const r = entry.value;
        return {
          id: r.capa_id || id,
          etiqueta: r.capa_etiqueta || meta?.etiqueta || id,
          total: r.registros_intersectados ?? 0,
          resumen_campos: r.resumen_campos || [],
          desglose: r.desglose || null,
          columns: r.columns || [],
          rows: r.rows || [],
          filas_truncadas: Boolean(r.filas_truncadas),
        };
      });
      const errores = filas.filter((f) => f.error);
      const data = {
        ok: true,
        modo: "conteo_multi",
        capa_etiqueta: "DENUE — Establecimientos",
        poligono: settled.find((e) => e.status === "fulfilled")?.value?.poligono || {},
        filas,
        registros_intersectados: filas.reduce((acc, f) => acc + Number(f.total || 0), 0),
        filas_truncadas: filas.some((f) => f.filas_truncadas),
      };
      renderResults(data);
      scrollResultsIntoView();
      const vacias = filas.filter((f) => !f.total && !f.error);
      if (errores.length === filas.length) {
        setStatus(errores[0]?.error || "Error en la consulta DENUE.", true);
      } else if (vacias.length === filas.length && !errores.length) {
        setStatus("No se encontraron establecimientos DENUE dentro del polígono.", true);
      } else if (errores.length) {
        setStatus(
          `Consulta parcial · ${errores.length} tipo(s) con error. Revise la tabla de resultados.`,
          "info",
        );
      } else {
        setStatus(formatConsultaCompletada(data), "success");
      }
      return;
    }

    const data = await ejecutarAnalisisDinamico({
      tabla,
      campos_elegidos: modoConteoDropdown ? [] : campos,
      geojson: feat,
      cve_mun,
    });
    renderResults(data);
    scrollResultsIntoView();
    const n = data.registros_intersectados ?? 0;
    if (n === 0) {
      setStatus(_capaUi.emptyMsg, true);
    } else {
      setStatus(formatConsultaCompletada(data), "success");
    }
  } catch (err) {
    setStatus(err.message || "Error en la consulta.", true);
    renderAnalysisError(err.message || "Error en la consulta.");
  } finally {
    _analysisRunning = false;
    _modalEl?.removeAttribute("aria-busy");
    syncRunButtonState();
  }
}

async function onExportExcel() {
  if (!_ultimoResultado) {
    setStatus("No hay resultados para exportar.");
    return;
  }
  const btn = _modalEl?.querySelector("#visorSpatialExportBtn");
  if (btn) btn.disabled = true;
  try {
    setStatus("Generando Excel…", "info");
    await downloadAnalisisExcel(_ultimoResultado);
    setStatus("Excel descargado.", "success");
  } catch (err) {
    setStatus(err.message || "No se pudo exportar el Excel.", true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function openSpatialModal() {
  ensureModal();
  // No resetear catálogo UI aquí: ya se invalida al publicar en Visor Studio.
  // Reiniciarlo en cada apertura forzaba parseo + esperas en serie.
  _selectedCapaId = "";
  _capaLayerReady = false;
  renderPolyInfo();
  _modalEl.querySelector("#visorSpatialResults")?.classList.add("d-none");
  _modalEl.querySelector("#visorSpatialExportBtn")?.classList.add("d-none");
  _modalEl.querySelector("#visorSpatialClearBtn")?.classList.add("d-none");
  _ultimoResultado = null;
  setStatus("");

  showSpatialModal();
  syncTriggerVisibility();

  // Catálogo caliente + olfato en background; loadCapasSelect pinta sin esperar PostGIS.
  void ensureCatalogCapas();
  prefetchIntersectCapas();
  void loadCapasSelect();
}

function isSpatialModalOpen() {
  return Boolean(_modalEl && _modalEl.style.display !== "none");
}

function onPolygonEvent() {
  syncTriggerVisibility();
  clearTimeout(_prefetchTimer);
  if (!getAnalysisTargetFeature()) {
    clearIntersectCache();
    if (isSpatialModalOpen()) void loadCapasSelect();
    return;
  }
  // Prefetch casi inmediato; debounce corto solo para edits consecutivos del polígono.
  _prefetchTimer = setTimeout(() => prefetchIntersectCapas(), 80);
  if (isSpatialModalOpen()) void loadCapasSelect();
}

function tryAttach(attempt) {
  const map = getLeafletMap();
  if (!map) {
    if (attempt < 24) setTimeout(() => tryAttach(attempt + 1), 120);
    return;
  }
  ensureTriggerButton(map);
  syncTriggerVisibility();
}

/**
 * @param {{ getCveMun?: () => string|null }} [options]
 */
export function attachVisorSpatialAnalysis(options = {}) {
  _getCveMun = typeof options.getCveMun === "function" ? options.getCveMun : () => null;
  if (!_polygonHandler) {
    _polygonHandler = onPolygonEvent;
    window.addEventListener("atlas:visor-polygon-closed", _polygonHandler);
    window.addEventListener("atlas:visor-pick-aoi-changed", _polygonHandler);
  }
  whenAtlasMapReady(() => {
    requestAnimationFrame(() => tryAttach(0));
  });
  // Calentar catálogo de capas (rápido) antes de la primera apertura.
  void ensureCatalogCapas();
  void ensureAnalysisUiCatalog();
}

export function teardownVisorSpatialAnalysis() {
  if (_polygonHandler) {
    window.removeEventListener("atlas:visor-polygon-closed", _polygonHandler);
    window.removeEventListener("atlas:visor-pick-aoi-changed", _polygonHandler);
    _polygonHandler = null;
  }
  _triggerBtn?.remove();
  _triggerBtn = null;
  _ultimoResultado = null;
  _capas = [];
  _capasDenue = [];
  _selectedCapaId = "";
  if (_capaPickerDocClick) {
    document.removeEventListener("click", _capaPickerDocClick);
    _capaPickerDocClick = null;
  }
  _columnas = [];
  const invSections = defaultInvSections();
  _seccionesUI = invSections;
  _ordenCampos = buildOrdenCampos(invSections);
  _capaUi = getCapaUi("c_inv");
  clearIntersectCache();
  _catalogCapasCache = null;
  _catalogCapasPromise = null;
  _capasSelectSeq += 1;
  clearTimeout(_prefetchTimer);
  _prefetchTimer = null;
  closeSpatialModal();
}

export function refreshVisorSpatialAnalysis() {
  const map = getLeafletMap();
  if (!map) return;
  ensureVisorToolsExtrasHost(map);
  ensureTriggerButton(map);
  syncTriggerVisibility();
}
