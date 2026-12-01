/**
 * Visor Studio → pestaña «Mapas base»: agregar, editar, ordenar, ocultar y quitar mapas base
 * del portal (XYZ, WMTS, WMS, TileJSON). Los 4 de sistema no se borran.
 */
import { adminFetch } from "../../../js/visorAdminAuth.js";
import { apiUrl } from "../../../js/atlasConfig.js";

const API = "/api/visor/admin/basemaps";
const PREVIEW_BOUNDS = [-102.2, 16.2, -98.0, 18.95];

const TYPE_INFO = {
  xyz: {
    label: "XYZ",
    help: "Teselas con {z}/{x}/{y} en la URL (OpenStreetMap, Carto, Esri, servidores propios).",
    placeholder: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  },
  wmts: {
    label: "WMTS",
    help: "Servicio OGC de teselas. Lea capacidades para elegir capa y matriz Web Mercator (EPSG:3857).",
    placeholder: "https://servidor/wmts  o plantilla …/{TileMatrix}/{TileRow}/{TileCol}.png",
  },
  wms: {
    label: "WMS",
    help: "Servicio OGC de mapas. El portal pide imágenes en EPSG:3857 por tesela. Lea capacidades para elegir capas.",
    placeholder: "https://servidor/geoserver/wms",
  },
  tilejson: {
    label: "TileJSON",
    help: "URL de un documento TileJSON raster (define teselas, zooms y atribución).",
    placeholder: "https://servidor/tiles/mi_mapa.json",
  },
};

/** @type {HTMLElement|null} */
let _host = null;
let _state = null;
/** @type {any} */
let _draft = null;
let _draftIsNew = false;
let _caps = null;
/** @type {any} */
let _pvMap = null;
let _mlPromise = null;
/** @type {boolean|null} GROSIG_OFFLINE de la instalación (null = no se pudo leer). */
let _installOffline = null;
/** Última revisión de «Probar fuente»: { key, ok, result }. */
let _lastCheck = null;

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function errMsg(data, fallback) {
  const d = data?.detail;
  return (d && typeof d === "object" ? d.message : typeof d === "string" ? d : "") || data?.message || fallback;
}

function setMsg(text, ok = true) {
  const el = _host?.querySelector("#gsbMsg");
  if (!el) return;
  el.textContent = text || "";
  el.className = `small mt-2 ${ok ? "text-success" : "text-danger"}`;
}

function slugify(text) {
  let s = String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 36);
  if (!/^[a-z]/.test(s)) s = `mb_${s}`.slice(0, 36);
  if (s.length < 2) s = "mapa_base";
  const used = new Set((_state?.catalog?.basemaps || []).map((b) => b.id));
  let out = s;
  for (let i = 2; used.has(out); i++) out = `${s}_${i}`;
  return out;
}

// ------------------------------------------------------------------ datos

async function reload() {
  const { res, data } = await adminFetch(API);
  if (!res?.ok) throw new Error(errMsg(data, "No se pudo leer el catálogo de mapas base"));
  _state = data;
}

async function saveCatalog(catalog, okText) {
  setMsg("Guardando…");
  const { res, data } = await adminFetch(API, { method: "PUT", body: JSON.stringify({ catalog }) });
  if (!res?.ok) {
    setMsg(errMsg(data, "No se pudo guardar"), false);
    return false;
  }
  _state.catalog = data.catalog;
  _state.has_backups = true;
  renderList();
  setMsg(`${okText} Recargue el portal (F5) para verlo.`);
  return true;
}

function catalogWith(basemaps, def, internet) {
  return {
    version: 1,
    default: def ?? _state.catalog.default,
    internet: internet ?? _state.catalog.internet ?? "auto",
    basemaps,
  };
}

function needsInternet(b) {
  if (b.system) return b.id !== "local";
  const url = b.platform ? _state.platform_sources?.[b.id]?.url : b.url;
  return !String(url || "").startsWith("/");
}

function isFixed(b) {
  return !!(b?.system || b?.platform);
}

function effectiveOffline() {
  const mode = _state?.catalog?.internet || "auto";
  if (mode === "offline") return true;
  if (mode === "online") return false;
  return _installOffline === true;
}

/** Lee window.GROSIG_OFFLINE de deployConfig.js (el Studio no lo carga). */
async function readInstallMode() {
  try {
    const res = await fetch(new URL("../../../js/deployConfig.js", import.meta.url), { cache: "no-cache" });
    if (!res.ok) return null;
    const text = await res.text();
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    return /window\.GROSIG_OFFLINE\s*=\s*true/.test(code);
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ lista

function typeBadge(b) {
  if (b.system) return '<span class="badge text-bg-secondary">Sistema</span>';
  if (b.platform) {
    const t = _state.platform_sources?.[b.id]?.type;
    return `<span class="badge text-bg-dark" title="Mapa base nacional de GroSIG">Plataforma</span>${t ? ` <span class="badge text-bg-primary">${esc(TYPE_INFO[t]?.label || t)}</span>` : ""}`;
  }
  const proxy = b.proxy ? ' <span class="badge text-bg-info">proxy</span>' : "";
  return `<span class="badge text-bg-primary">${esc(TYPE_INFO[b.type]?.label || b.type)}</span>${proxy}`;
}

function renderInternet() {
  const host = _host?.querySelector("#gsbInternet");
  if (!host) return;
  const mode = _state.catalog.internet || "auto";
  const install =
    _installOffline == null ? "no se pudo leer" : _installOffline ? "instalación sin internet" : "instalación con internet";
  const opts = [
    ["auto", "Automático", `Sigue la instalación (${install})`],
    ["online", "Con internet", "Muestra todos los mapas visibles"],
    ["offline", "Solo locales", "Oculta los que requieren internet"],
  ];
  host.innerHTML = `
    <div class="gsb-seg-wrap">
      <span class="small fw-semibold">Conexión de los mapas base</span>
      <div class="gsb-seg" role="radiogroup" aria-label="Conexión de los mapas base">
        ${opts
          .map(
            ([k, t, sub]) =>
              `<button type="button" class="gsb-seg__btn${mode === k ? " is-active" : ""}" role="radio" aria-checked="${mode === k}" data-act="internet" data-mode="${k}">
                <span class="gsb-seg__title">${esc(t)}</span><span class="gsb-seg__sub">${esc(sub)}</span>
              </button>`,
          )
          .join("")}
      </div>
    </div>
    <div class="form-text mt-1">
      ${
        effectiveOffline()
          ? "Ahora el portal <strong>oculta</strong> los mapas que requieren internet y usa solo los locales (MBTiles / rutas del servidor)."
          : "Ahora el portal muestra todos los mapas visibles, incluidos los que requieren internet."
      }
    </div>`;
}

function renderList() {
  if (!_host) return;
  renderInternet();
  const cat = _state.catalog;
  const items = cat.basemaps;
  const offline = effectiveOffline();
  const rows = items
    .map(
      (b, i) => `
      <tr>
        <td class="text-nowrap">
          <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-act="up" data-i="${i}" ${i === 0 ? "disabled" : ""} aria-label="Subir">↑</button>
          <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-act="down" data-i="${i}" ${i === items.length - 1 ? "disabled" : ""} aria-label="Bajar">↓</button>
        </td>
        <td>
          <div class="fw-semibold">${esc(b.label)} <span class="text-muted small">(${esc(b.short)})</span></div>
          <div class="small">${typeBadge(b)} <span class="text-muted">${esc(b.id)}</span>${
            offline && needsInternet(b)
              ? ' <span class="badge text-bg-warning" title="Modo sin internet: no aparece en el portal">requiere internet · oculto</span>'
              : ""
          }</div>
        </td>
        <td class="text-center">
          <div class="form-check form-switch d-inline-block mb-0">
            <input class="form-check-input" type="checkbox" data-act="toggle" data-i="${i}" ${b.enabled ? "checked" : ""} aria-label="Visible en el portal" />
          </div>
        </td>
        <td class="text-center">
          <input class="form-check-input" type="radio" name="gsbDefault" data-act="default" data-i="${i}" ${cat.default === b.id ? "checked" : ""} ${b.enabled ? "" : "disabled"} aria-label="Predeterminado" />
        </td>
        <td class="text-end text-nowrap">
          <button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm" data-act="edit" data-i="${i}">Editar</button>
          ${isFixed(b) ? "" : `<button type="button" class="gs2-btn gs2-btn--danger gs2-btn--sm" data-act="delete" data-i="${i}">Quitar</button>`}
        </td>
      </tr>`,
    )
    .join("");
  _host.querySelector("#gsbList").innerHTML = `
    <div class="table-responsive">
      <table class="table table-sm align-middle mb-0">
        <thead><tr><th>Orden</th><th>Mapa base</th><th class="text-center">Visible</th><th class="text-center">Predeterminado</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  const undo = _host.querySelector('[data-act="restore"]');
  if (undo) undo.disabled = !_state.has_backups;
}

function renderShell() {
  _host.innerHTML = `
    <div class="gs2-card">
      <div class="d-flex flex-wrap align-items-center gap-2 mb-1">
        <h3 class="gs2-card__title mb-0">Mapas base</h3>
        <span class="flex-grow-1"></span>
        <button type="button" class="gs2-btn gs2-btn--primary gs2-btn--sm" data-act="add">+ Agregar mapa base</button>
        <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-act="restore">Deshacer último cambio</button>
      </div>
      <p class="gs2-card__sub gs2-mb-sm">
        Botones de mapa base del portal (inicio, visor, comparador y minimapa). El orden de la lista es el orden en el mapa;
        con más de 5 visibles el portal muestra una lista desplegable. Los de <strong>sistema</strong> y <strong>plataforma</strong>
        (nacionales, definidos por GroSIG) se pueden ocultar, renombrar o hacer predeterminados, no quitar ni cambiar su fuente.
      </p>
      <div id="gsbInternet" class="gs2-mb-sm"></div>
      <div id="gsbList"></div>
      <div id="gsbMsg" class="small mt-2"></div>
    </div>
    <div id="gsbEditor" class="mt-3"></div>`;
  renderList();
}

// ------------------------------------------------------------------ editor

function blankDraft() {
  return {
    id: "",
    label: "",
    short: "",
    enabled: true,
    type: "xyz",
    url: "",
    attribution: "",
    tileSize: 256,
    minzoom: 0,
    maxzoom: 19,
    bounds: null,
    proxy: false,
    scheme: "xyz",
    subdomains: [],
    layers: "",
    styles: "",
    version: "1.3.0",
    format: "image/png",
    transparent: false,
    layer: "",
    style: "default",
    tilematrixset: "",
    tilematrix_prefix: "",
  };
}

function field(id, label, value, { type = "text", placeholder = "", help = "", attrs = "" } = {}) {
  return `
    <div class="col-md-6">
      <label class="form-label small mb-0" for="${id}">${label}</label>
      <input id="${id}" type="${type}" class="form-control form-control-sm" data-f="${id.replace("gsbF_", "")}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${attrs} />
      ${help ? `<div class="form-text">${help}</div>` : ""}
    </div>`;
}

function selectField(key, label, value, options) {
  return `
    <div class="col-md-6">
      <label class="form-label small mb-0" for="gsbF_${key}">${label}</label>
      <select id="gsbF_${key}" class="form-select form-select-sm" data-f="${key}">
        ${options.map(([v, t]) => `<option value="${esc(v)}" ${String(value) === String(v) ? "selected" : ""}>${esc(t)}</option>`).join("")}
      </select>
    </div>`;
}

function capsBlock(type) {
  if (type !== "wms" && type !== "wmts") return "";
  let list = "";
  if (_caps?.service === type && _caps.layers?.length) {
    const opts = _caps.layers
      .map((l, i) => {
        const name = type === "wms" ? l.name : l.identifier;
        const ok = type === "wms" ? l.webmercator : l.tilematrixsets.some((t) => t.webmercator);
        return `<option value="${i}">${esc(l.title)} (${esc(name)})${ok ? "" : " — sin EPSG:3857"}</option>`;
      })
      .join("");
    list = `
      <div class="col-12">
        <label class="form-label small mb-0" for="gsbCapsLayer">Capa del servicio (${_caps.layers.length})</label>
        <select id="gsbCapsLayer" class="form-select form-select-sm"><option value="">Elija una capa…</option>${opts}</select>
        <div class="form-text">Las marcadas «sin EPSG:3857» no se verán alineadas en el mapa.</div>
      </div>`;
  } else if (_caps?.service === type) {
    list = '<div class="col-12 small text-muted">El servicio no publica capas utilizables.</div>';
  }
  return `
    <div class="col-12">
      <button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm" data-act="caps">Leer capacidades del servicio</button>
      <span class="small text-muted ms-2" id="gsbCapsMsg"></span>
    </div>
    ${list}`;
}

function typeFields(d) {
  if (d.type === "xyz") {
    return `
      ${field("gsbF_subdomains", "Subdominios (si la URL usa {s})", (d.subdomains || []).some((s) => s.length > 1) ? d.subdomains.join(",") : (d.subdomains || []).join(""), { placeholder: "abc  o  tile1,tile2" })}
      ${selectField("scheme", "Esquema de filas", d.scheme || "xyz", [["xyz", "XYZ (estándar)"], ["tms", "TMS (fila invertida)"]])}`;
  }
  if (d.type === "wms") {
    return `
      ${capsBlock("wms")}
      ${field("gsbF_layers", "Capas (LAYERS)", d.layers, { placeholder: "capa1,capa2" })}
      ${field("gsbF_styles", "Estilos (STYLES)", d.styles, { placeholder: "vacío = predeterminado" })}
      ${selectField("version", "Versión", d.version, [["1.3.0", "1.3.0"], ["1.1.1", "1.1.1"]])}
      ${selectField("format", "Formato", d.format, formatOptions(d.format))}
      <div class="col-md-6 d-flex align-items-end">
        <div class="form-check mb-1">
          <input class="form-check-input" type="checkbox" id="gsbF_transparent" data-f="transparent" ${d.transparent ? "checked" : ""} />
          <label class="form-check-label small" for="gsbF_transparent">Fondo transparente</label>
        </div>
      </div>`;
  }
  if (d.type === "wmts") {
    const rest = /\{tilematrix\}|\{tilerow\}|\{tilecol\}/i.test(d.url || "");
    let tmsSelect = "";
    const capLayer = _caps?.service === "wmts" && d._capIndex != null ? _caps.layers[d._capIndex] : null;
    if (capLayer?.tilematrixsets?.length) {
      tmsSelect = selectField(
        "tilematrixset",
        "Matriz de teselas (TileMatrixSet)",
        d.tilematrixset,
        capLayer.tilematrixsets.map((t) => [t.id, `${t.id}${t.webmercator ? " · Web Mercator" : " · no compatible"}`]),
      );
    } else {
      tmsSelect = field("gsbF_tilematrixset", "Matriz de teselas (TileMatrixSet)", d.tilematrixset, {
        placeholder: "GoogleMapsCompatible / EPSG:3857",
      });
    }
    return `
      ${capsBlock("wmts")}
      <div class="col-12 small text-muted">${rest ? "La URL es una plantilla REST: se usa tal cual." : "Modo KVP: el portal arma la petición GetTile con estos datos."}</div>
      ${rest ? "" : field("gsbF_layer", "Capa (LAYER)", d.layer)}
      ${field("gsbF_style", "Estilo", d.style, { placeholder: "default" })}
      ${tmsSelect}
      ${rest ? "" : selectField("format", "Formato", d.format, formatOptions(d.format))}
      ${field("gsbF_tilematrix_prefix", "Prefijo del nivel (TileMatrix)", d.tilematrix_prefix, {
        placeholder: "p. ej. EPSG:900913:",
        help: "Solo si los niveles se llaman «PREFIJO + número». Se llena al leer capacidades.",
      })}`;
  }
  return "";
}

function formatOptions(current) {
  const base = ["image/png", "image/jpeg", "image/webp"];
  const fromCaps = (_caps?.formats || []).filter((f) => /^image\//.test(f));
  const all = [...new Set([...base, ...fromCaps, current].filter(Boolean))];
  return all.map((f) => [f, f]);
}

function renderEditor() {
  const host = _host?.querySelector("#gsbEditor");
  if (!host) return;
  if (!_draft) {
    host.innerHTML = "";
    destroyPreview();
    return;
  }
  const d = _draft;
  if (isFixed(d)) {
    const src = d.system ? _state.system_sources?.[d.id] : _state.platform_sources?.[d.id];
    const kind = d.system ? "sistema" : "plataforma";
    host.innerHTML = `
      <div class="gs2-card">
        <h3 class="gs2-card__title">Editar «${esc(d.label)}» (${kind})</h3>
        <p class="gs2-card__sub">La fuente de los mapas de ${kind} la define GroSIG${
          d.system ? "" : " (archivo de plataforma, se actualiza con cada versión)"
        }; aquí solo cambia el nombre que ve el usuario.</p>
        <div class="row g-2">
          ${field("gsbF_label", "Nombre", d.label)}
          ${field("gsbF_short", "Nombre corto (botón)", d.short, { attrs: 'maxlength="16"' })}
        </div>
        ${src ? systemDetails(src) : ""}
        <div class="d-flex flex-wrap gap-2 mt-3">
          ${src && src.type !== "mbtiles" ? '<button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm" data-act="check">Probar fuente</button>' : ""}
          <button type="button" class="gs2-btn gs2-btn--primary gs2-btn--sm" data-act="save">Guardar</button>
          <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-act="cancel">Cancelar</button>
          <span class="small align-self-center" id="gsbPvMsg"></span>
        </div>
        <div id="gsbCheck"></div>
        <div id="gsbPvMap" class="gsb-preview-map mt-2 d-none"></div>
      </div>`;
    return;
  }
  const info = TYPE_INFO[d.type];
  const b = d.bounds || ["", "", "", ""];
  host.innerHTML = `
    <div class="gs2-card">
      <h3 class="gs2-card__title">${_draftIsNew ? "Nuevo mapa base" : `Editar «${esc(d.label)}»`}</h3>
      <div class="row g-2">
        ${field("gsbF_label", "Nombre", d.label, { placeholder: "p. ej. Carto claro" })}
        ${field("gsbF_short", "Nombre corto (botón)", d.short, { attrs: 'maxlength="16"', placeholder: "Carto" })}
        ${field("gsbF_id", "Identificador", d.id, {
          attrs: _draftIsNew ? "" : "readonly",
          help: _draftIsNew ? "Se genera del nombre; minúsculas, números y _." : "No se puede cambiar.",
        })}
        <div class="col-md-6">
          <span class="form-label small d-block mb-1">Tipo de fuente</span>
          <div class="btn-group btn-group-sm" role="group" aria-label="Tipo de fuente">
            ${Object.entries(TYPE_INFO)
              .map(
                ([k, t]) =>
                  `<button type="button" class="btn ${d.type === k ? "btn-primary" : "btn-outline-secondary"}" data-act="type" data-type="${k}">${t.label}</button>`,
              )
              .join("")}
          </div>
        </div>
        <div class="col-12 small text-muted">${esc(info.help)}</div>
        <div class="col-12">
          <label class="form-label small mb-0" for="gsbF_url">URL</label>
          <input id="gsbF_url" class="form-control form-control-sm font-monospace" data-f="url" value="${esc(d.url)}" placeholder="${esc(info.placeholder)}" />
        </div>
        ${typeFields(d)}
        ${field("gsbF_attribution", "Atribución (aparece en el mapa)", d.attribution, { placeholder: "© OpenStreetMap contributors" })}
        <div class="col-md-6 d-flex align-items-end">
          <div class="form-check mb-1">
            <input class="form-check-input" type="checkbox" id="gsbF_proxy" data-f="proxy" ${d.proxy ? "checked" : ""} ${d.type === "tilejson" ? "disabled" : ""} />
            <label class="form-check-label small" for="gsbF_proxy">Pasar por el servidor (proxy)</label>
          </div>
        </div>
        <div class="col-12 form-text mt-0">
          Active el proxy si el mapa sale en blanco por CORS (el servidor de origen no permite que el navegador use sus imágenes).
          La prueba de abajo usa conexión directa hasta que guarde.
        </div>
        <div class="col-12">
          <details>
            <summary class="small">Opciones avanzadas (zoom, tamaño de tesela, límites)</summary>
            <div class="row g-2 mt-1">
              ${selectField("tileSize", "Tamaño de tesela", d.tileSize, [["256", "256 px"], ["512", "512 px"], ["128", "128 px"]])}
              ${field("gsbF_minzoom", "Zoom mínimo", d.minzoom, { type: "number", attrs: 'min="0" max="24"' })}
              ${field("gsbF_maxzoom", "Zoom máximo", d.maxzoom, { type: "number", attrs: 'min="0" max="24"' })}
              <div class="col-12">
                <span class="form-label small d-block mb-0">Límites (grados, opcional): oeste, sur, este, norte</span>
                <div class="d-flex gap-1">
                  ${["O", "S", "E", "N"]
                    .map(
                      (lab, i) =>
                        `<input type="number" step="any" class="form-control form-control-sm" data-bound="${i}" value="${esc(b[i])}" placeholder="${lab}" aria-label="${lab}" />`,
                    )
                    .join("")}
                </div>
              </div>
            </div>
          </details>
        </div>
      </div>
      <div class="d-flex flex-wrap gap-2 mt-3">
        <button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm" data-act="check">Probar fuente</button>
        <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-act="preview">Solo ver en minimapa</button>
        <button type="button" class="gs2-btn gs2-btn--primary gs2-btn--sm" data-act="save">Guardar</button>
        <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-act="cancel">Cancelar</button>
        <span class="small align-self-center" id="gsbPvMsg"></span>
      </div>
      <div id="gsbCheck"></div>
      <div id="gsbPvMap" class="gsb-preview-map mt-2 d-none"></div>
    </div>`;
}

function readDraftFromForm() {
  if (!_draft || !_host) return;
  _host.querySelectorAll("#gsbEditor [data-f]").forEach((el) => {
    const key = el.dataset.f;
    if (el.type === "checkbox") _draft[key] = el.checked;
    else if (key === "subdomains") {
      const v = el.value.replace(/\s+/g, "");
      _draft.subdomains = !v ? [] : v.includes(",") ? v.split(",").filter(Boolean) : v.split("");
    }
    else if (["tileSize", "minzoom", "maxzoom"].includes(key)) _draft[key] = el.value === "" ? "" : Number(el.value);
    else _draft[key] = el.value;
  });
  const bounds = [..._host.querySelectorAll("#gsbEditor [data-bound]")].map((el) => el.value.trim());
  _draft.bounds = bounds.every((v) => v !== "") ? bounds.map(Number) : bounds.some((v) => v !== "") ? bounds : null;
}

function draftPayload() {
  const { _capIndex, ...rest } = _draft;
  if (!rest.bounds) delete rest.bounds;
  return rest;
}

// --------------------------------------------------------------- capacidades

function applyCapsLayer(index) {
  const layer = _caps?.layers?.[index];
  if (!layer) return;
  if (_caps.service === "wms") {
    _draft.layers = layer.name;
    _draft.styles = "";
    _draft.version = _caps.version || "1.3.0";
    if (!_draft.format || !(_caps.formats || []).includes(_draft.format)) {
      _draft.format = (_caps.formats || []).find((f) => f === "image/png") || (_caps.formats || [])[0] || "image/png";
    }
  } else {
    _draft._capIndex = index;
    _draft.layer = layer.identifier;
    _draft.style = layer.default_style || "default";
    const tms = layer.tilematrixsets.find((t) => t.webmercator) || layer.tilematrixsets[0];
    if (tms) {
      _draft.tilematrixset = tms.id;
      _draft.tilematrix_prefix = tms.prefix || "";
    }
    _draft.format = layer.formats.find((f) => f === "image/png") || layer.formats[0] || "image/png";
    if (layer.resource_url) _draft.url = layer.resource_url;
  }
  if (!_draft.label) {
    _draft.label = layer.title.slice(0, 60);
    if (_draftIsNew) _draft.id = slugify(_draft.label);
  }
  renderEditor();
}

async function readCaps() {
  readDraftFromForm();
  const msg = _host.querySelector("#gsbCapsMsg");
  if (msg) msg.textContent = "Leyendo…";
  const { res, data } = await adminFetch(`${API}/capabilities`, {
    method: "POST",
    body: JSON.stringify({ service: _draft.type, url: _draft.url }),
  });
  if (!res?.ok) {
    if (msg) {
      msg.textContent = errMsg(data, "No se pudieron leer las capacidades");
      msg.className = "small text-danger ms-2";
    }
    return;
  }
  _caps = data;
  renderEditor();
  const m2 = _host.querySelector("#gsbCapsMsg");
  if (m2) m2.textContent = `${data.layers.length} capa(s) encontradas.`;
}

// --------------------------------------------------------------- vista previa

function loadMaplibre() {
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  if (_mlPromise) return _mlPromise;
  _mlPromise = new Promise((resolve, reject) => {
    if (!document.querySelector('link[data-gsb-ml]')) {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = "./css/maplibre-gl.css";
      css.dataset.gsbMl = "1";
      document.head.append(css);
    }
    const s = document.createElement("script");
    s.src = "./assets/maplibre-gl.js";
    s.onload = () => resolve(window.maplibregl);
    s.onerror = () => {
      _mlPromise = null;
      reject(new Error("No se pudo cargar MapLibre"));
    };
    document.head.append(s);
  });
  return _mlPromise;
}

function destroyPreview() {
  try {
    _pvMap?.remove();
  } catch {
    /* noop */
  }
  _pvMap = null;
}

function setPvMsg(text, ok = true) {
  const el = _host?.querySelector("#gsbPvMsg");
  if (!el) return;
  el.textContent = text;
  el.className = `small align-self-center ${ok ? "text-success" : "text-danger"}`;
}

function resolveUrl(u) {
  if (u.startsWith("/api/")) return apiUrl(u);
  if (u.startsWith("/")) return `${window.location.origin}${u}`;
  return u;
}

// ------------------------------------------------------ sistema y probar fuente

const SYS_TYPE_LABEL = {
  xyz: "XYZ",
  wmts: "WMTS",
  wms: "WMS",
  tilejson: "TileJSON",
  mbtiles: "MBTiles vectorial (local)",
};

function systemDetails(src) {
  const rows = [
    ["Tipo de fuente", SYS_TYPE_LABEL[src.type] || src.type],
    ["URL", src.url],
    src.subdomains?.length ? ["Subdominios", src.subdomains.join(", ")] : null,
    src.scheme === "tms" ? ["Esquema", "TMS (fila invertida)"] : null,
    src.layers ? ["Capas (LAYERS)", src.layers] : null,
    src.version ? ["Versión WMS", src.version] : null,
    src.layer ? ["Capa (LAYER)", src.layer] : null,
    src.style ? ["Estilo", src.style] : null,
    src.tilematrixset ? ["Matriz (TileMatrixSet)", src.tilematrixset] : null,
    src.tilematrix_prefix ? ["Prefijo del nivel", src.tilematrix_prefix] : null,
    src.format ? ["Formato", src.format] : null,
    src.tileSize ? ["Tamaño de tesela", `${src.tileSize} px`] : null,
    ["Zoom", `${src.minzoom ?? 0} – ${src.maxzoom ?? 19}`],
    src.bounds ? ["Límites", src.bounds.join(", ")] : null,
    ["Atribución", src.attribution || "—"],
    ["Proxy", src.proxy ? `Sí (${src.proxy_path || "servidor GroSIG"})` : "No, conexión directa"],
  ].filter(Boolean);
  return `
    <details class="mt-3" open>
      <summary class="small fw-semibold">Cómo está hecho (solo lectura)</summary>
      <table class="table table-sm small mb-1 mt-1">
        <tbody>
          ${rows.map(([k, v]) => `<tr><th class="text-nowrap fw-normal text-muted" style="width:12rem">${esc(k)}</th><td class="font-monospace text-break">${esc(v)}</td></tr>`).join("")}
        </tbody>
      </table>
      ${src.note ? `<div class="form-text mt-0">${esc(src.note)}</div>` : ""}
    </details>`;
}

/** Fuente de sistema en el formato de un mapa personalizado (para /check y /preview). */
function systemCheckEntry(id) {
  const p = _state.platform_sources?.[id];
  if (p) return { ...p, label: _draft?.label || p.label };
  const s = _state.system_sources?.[id];
  if (!s || s.type === "mbtiles") return null;
  const e = {
    id: `sistema_${id}`,
    label: _draft?.label || id,
    type: s.type,
    url: s.url,
    attribution: s.attribution,
    tileSize: s.tileSize || 256,
    minzoom: s.minzoom ?? 0,
    maxzoom: s.maxzoom ?? 19,
    proxy: !!s.proxy,
  };
  if (s.subdomains) e.subdomains = s.subdomains;
  if (s.type === "wmts") {
    Object.assign(e, {
      layer: s.layer,
      style: s.style,
      tilematrixset: s.tilematrixset,
      tilematrix_prefix: s.tilematrix_prefix,
      format: s.format,
    });
  }
  return e;
}

const CHECK_ICON = {
  ok: ['✓', "text-success"],
  warn: ['⚠', "text-warning"],
  fail: ['✗', "text-danger"],
  info: ['ℹ', "text-muted"],
};

const SUGGEST_LABEL = {
  minzoom: "zoom mínimo",
  maxzoom: "zoom máximo",
  scheme: "esquema",
  bounds: "límites",
  attribution: "atribución",
  tilematrix_prefix: "prefijo del nivel",
  proxy: "pasar por el servidor",
};

function renderCheck(result) {
  const host = _host?.querySelector("#gsbCheck");
  if (!host) return;
  if (!result) {
    host.innerHTML = "";
    return;
  }
  const items = (result.checks || [])
    .map((c) => {
      const [icon, cls] = CHECK_ICON[c.status] || CHECK_ICON.info;
      return `<li class="d-flex gap-2 py-1"><span class="${cls} fw-bold" aria-hidden="true" style="width:1rem">${icon}</span>
        <span><strong>${esc(c.label)}</strong> — ${esc(c.detail)}</span></li>`;
    })
    .join("");
  const sug = Object.entries(result.suggest || {}).filter(([k]) => SUGGEST_LABEL[k]);
  const canApply = sug.length && _draft && !isFixed(_draft);
  host.innerHTML = `
    <div class="border rounded p-2 mt-2">
      <div class="small fw-semibold mb-1">${result.ok ? "La fuente pasó la revisión." : "La fuente tiene problemas: revise los puntos marcados con ✗."}</div>
      <ul class="list-unstyled small mb-0">${items}</ul>
      ${
        canApply
          ? `<div class="mt-2 small">Sugerencias: ${sug
              .map(([k, v]) => `${esc(SUGGEST_LABEL[k])} = <code>${esc(Array.isArray(v) ? v.join(", ") : v === true ? "sí" : v)}</code>`)
              .join(" · ")}
             <button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm ms-2" data-act="apply-suggest">Aplicar sugerencias</button></div>`
          : ""
      }
    </div>`;
}

async function runCheck() {
  let entry;
  const fixed = isFixed(_draft);
  if (fixed) {
    entry = systemCheckEntry(_draft.id);
    if (!entry) return;
  } else {
    readDraftFromForm();
    entry = draftPayload();
  }
  renderCheck(null);
  setPvMsg("Probando fuente… (puede tardar unos segundos)");
  const { res, data } = await adminFetch(`${API}/check`, {
    method: "POST",
    body: JSON.stringify({ basemap: entry }),
  });
  if (!res?.ok) {
    setPvMsg(errMsg(data, "No se pudo probar la fuente"), false);
    return;
  }
  _lastCheck = { key: JSON.stringify(entry), ok: !!data.ok, result: data };
  renderCheck(data);
  setPvMsg(data.ok ? "Revisión completa." : "Revisión con problemas.", !!data.ok);
  if (_draft.system && _draft.id === "inegi") {
    const s = _state.system_sources.inegi;
    await runPreview({
      type: "raster",
      tiles: [apiUrl(s.proxy_path)],
      tileSize: 256,
      maxzoom: s.maxzoom,
      attribution: s.attribution,
    });
  } else if (_draft.platform && entry.proxy) {
    await runPreview({
      type: "raster",
      tiles: [apiUrl(`/api/visor/basemaps/${_draft.id}/tile/{z}/{x}/{y}`)],
      tileSize: Number(entry.tileSize) || 256,
      minzoom: entry.minzoom ?? 0,
      maxzoom: entry.maxzoom ?? 19,
    });
  } else if (data.checks?.some((c) => c.id === "tiles" && c.status === "ok")) {
    await runPreview(null, fixed ? entry : null);
  }
}

function applySuggestions() {
  const sug = _lastCheck?.result?.suggest;
  if (!sug || !_draft || isFixed(_draft)) return;
  readDraftFromForm();
  for (const k of Object.keys(SUGGEST_LABEL)) {
    if (sug[k] !== undefined && !(k === "proxy" && _draft.type === "tilejson")) _draft[k] = sug[k];
  }
  const keep = _lastCheck.result;
  renderEditor();
  renderCheck(keep);
  setPvMsg("Sugerencias aplicadas. Vuelva a probar antes de guardar.");
}

async function runPreview(sourceOverride = null, entryOverride = null) {
  if (!entryOverride && !sourceOverride) readDraftFromForm();
  if (!sourceOverride) setPvMsg("Preparando…");
  const saved = (_state.catalog.basemaps || []).find((b) => b.id === _draft.id);
  let source;
  if (sourceOverride) {
    source = { ...sourceOverride };
  } else if (!entryOverride && _draft.proxy && saved?.proxy && !_draftIsNew) {
    source = {
      type: "raster",
      tiles: [apiUrl(`/api/visor/basemaps/${_draft.id}/tile/{z}/{x}/{y}`)],
      tileSize: Number(_draft.tileSize) || 256,
      minzoom: Number(_draft.minzoom) || 0,
      maxzoom: Number(_draft.maxzoom) || 19,
    };
  } else {
    const { res, data } = await adminFetch(`${API}/preview`, {
      method: "POST",
      body: JSON.stringify({ basemap: entryOverride || draftPayload() }),
    });
    if (!res?.ok) {
      setPvMsg(errMsg(data, "Revise los datos"), false);
      return;
    }
    source = data.source;
  }
  if (source.tiles) source.tiles = source.tiles.map(resolveUrl);
  if (source.url) source.url = resolveUrl(source.url);

  let ml;
  try {
    ml = await loadMaplibre();
  } catch (err) {
    setPvMsg(err.message, false);
    return;
  }
  const el = _host.querySelector("#gsbPvMap");
  if (!el) return;
  el.classList.remove("d-none");
  destroyPreview();
  let errors = 0;
  let loaded = 0;
  const bounds = Array.isArray(_draft.bounds) && _draft.bounds.length === 4 ? _draft.bounds : PREVIEW_BOUNDS;
  _pvMap = new ml.Map({
    container: el,
    style: { version: 8, sources: { pv: source }, layers: [{ id: "pv", type: "raster", source: "pv" }] },
    bounds,
  });
  _pvMap.addControl(new ml.NavigationControl({ showCompass: false }), "top-right");
  _pvMap.on("error", () => {
    errors += 1;
  });
  _pvMap.on("data", (e) => {
    if (e.dataType === "source" && e.tile) loaded += 1;
  });
  _pvMap.once("idle", () => {
    if (errors && !loaded) {
      setPvMsg(
        _draft.proxy
          ? "No cargó ninguna tesela. Revise URL y capas (la prueba directa puede fallar por CORS; guarde y pruebe con proxy)."
          : "No cargó ninguna tesela. Revise URL y capas, o active el proxy si el origen bloquea por CORS.",
        false,
      );
    } else if (errors) {
      setPvMsg(`Se ve, con ${errors} tesela(s) con error (puede ser normal fuera de cobertura).`);
    } else {
      setPvMsg("Se ve correctamente. Mueva el mapa para revisar otros zooms.");
    }
  });
}

// ------------------------------------------------------------------ eventos

async function onSaveDraft() {
  readDraftFromForm();
  const list = _state.catalog.basemaps.slice();
  const payload = draftPayload();
  if (!isFixed(_draft)) {
    const tested = _lastCheck && _lastCheck.key === JSON.stringify(payload);
    const warn = !tested
      ? "No ha probado la fuente con estos datos («Probar fuente»)."
      : !_lastCheck.ok
        ? "La última prueba de la fuente encontró problemas; en el portal podría verse gris."
        : "";
    if (warn && !window.confirm(`${warn}\n\n¿Guardar de todos modos?`)) return;
  }
  if (isFixed(_draft)) {
    const i = list.findIndex((b) => b.id === _draft.id);
    list[i] = { ...list[i], label: payload.label, short: payload.short };
  } else if (_draftIsNew) {
    list.push(payload);
  } else {
    const i = list.findIndex((b) => b.id === _draft.id);
    list[i] = payload;
  }
  const ok = await saveCatalog(catalogWith(list), `«${payload.label}» guardado.`);
  if (ok) {
    _draft = null;
    _caps = null;
    renderEditor();
  }
}

async function onClick(ev) {
  const btn = ev.target instanceof HTMLElement ? ev.target.closest("[data-act]") : null;
  if (!btn || btn.tagName === "INPUT") return;
  const act = btn.dataset.act;
  const i = Number(btn.dataset.i);
  const list = _state?.catalog?.basemaps || [];
  switch (act) {
    case "add":
      _draft = blankDraft();
      _draftIsNew = true;
      _caps = null;
      _lastCheck = null;
      renderEditor();
      _host.querySelector("#gsbF_label")?.focus();
      return;
    case "edit":
      _draft = { ...blankDraft(), ...JSON.parse(JSON.stringify(list[i])) };
      _draftIsNew = false;
      _caps = null;
      _lastCheck = null;
      renderEditor();
      _host.querySelector("#gsbEditor")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    case "cancel":
      _draft = null;
      _caps = null;
      renderEditor();
      return;
    case "type":
      readDraftFromForm();
      _draft.type = btn.dataset.type;
      if (_draft.type === "tilejson") _draft.proxy = false;
      _caps = null;
      renderEditor();
      return;
    case "caps":
      await readCaps();
      return;
    case "preview":
      await runPreview();
      return;
    case "check":
      await runCheck();
      return;
    case "apply-suggest":
      applySuggestions();
      return;
    case "internet": {
      const mode = btn.dataset.mode;
      if (!mode || mode === (_state.catalog.internet || "auto")) return;
      const labels = { auto: "automático (según la instalación)", online: "con internet", offline: "solo locales" };
      await saveCatalog(catalogWith(list, undefined, mode), `Mapas base: ${labels[mode]}.`);
      return;
    }
    case "save":
      await onSaveDraft();
      return;
    case "up":
    case "down": {
      const next = list.slice();
      const j = act === "up" ? i - 1 : i + 1;
      [next[i], next[j]] = [next[j], next[i]];
      await saveCatalog(catalogWith(next), "Orden guardado.");
      return;
    }
    case "delete": {
      const b = list[i];
      if (!window.confirm(`¿Quitar el mapa base «${b.label}»? Puede deshacerlo con «Deshacer último cambio».`)) return;
      const next = list.filter((_, k) => k !== i);
      const def = _state.catalog.default === b.id ? next.find((x) => x.enabled)?.id : undefined;
      await saveCatalog(catalogWith(next, def), `«${b.label}» quitado.`);
      if (_draft?.id === b.id) {
        _draft = null;
        renderEditor();
      }
      return;
    }
    case "restore": {
      if (!window.confirm("¿Volver a la versión anterior de los mapas base?")) return;
      const { res, data } = await adminFetch(`${API}/restore-previous`, { method: "POST" });
      if (!res?.ok) {
        setMsg(errMsg(data, "No se pudo restaurar"), false);
        return;
      }
      _state.catalog = data.catalog;
      _draft = null;
      renderEditor();
      renderList();
      setMsg("Versión anterior restaurada. Recargue el portal (F5) para verlo.");
      return;
    }
    default:
  }
}

async function onChange(ev) {
  const t = ev.target;
  if (!(t instanceof HTMLElement)) return;
  if (t.id === "gsbCapsLayer" && t.value !== "") {
    readDraftFromForm();
    applyCapsLayer(Number(t.value));
    return;
  }
  const list = _state?.catalog?.basemaps || [];
  if (t.dataset.act === "toggle") {
    const i = Number(t.dataset.i);
    const next = list.map((b, k) => (k === i ? { ...b, enabled: t.checked } : b));
    let def = _state.catalog.default;
    if (!t.checked && def === list[i].id) def = next.find((b) => b.enabled)?.id;
    const ok = await saveCatalog(catalogWith(next, def), t.checked ? "Visible en el portal." : "Oculto en el portal.");
    if (!ok) t.checked = !t.checked;
    return;
  }
  if (t.dataset.act === "default") {
    const i = Number(t.dataset.i);
    await saveCatalog(catalogWith(list, list[i].id), `Predeterminado: ${list[i].label}.`);
    return;
  }
  if (t.dataset.f === "tilematrixset" && _caps?.service === "wmts" && _draft?._capIndex != null) {
    const tms = _caps.layers[_draft._capIndex].tilematrixsets.find((x) => x.id === t.value);
    readDraftFromForm();
    if (tms) _draft.tilematrix_prefix = tms.prefix || "";
    renderEditor();
  }
}

function onInput(ev) {
  const t = ev.target;
  if (!_draft || !_draftIsNew || !(t instanceof HTMLInputElement)) return;
  if (t.id === "gsbF_label") {
    const idEl = _host.querySelector("#gsbF_id");
    if (idEl && (!idEl.dataset.touched || !idEl.value)) {
      idEl.value = slugify(t.value);
      _draft.id = idEl.value;
    }
    const shortEl = _host.querySelector("#gsbF_short");
    if (shortEl && !shortEl.dataset.touched) shortEl.value = t.value.slice(0, 12);
  } else if (t.id === "gsbF_id" || t.id === "gsbF_short") {
    t.dataset.touched = "1";
  } else if (t.id === "gsbF_url" && _draft.type === "wmts") {
    const wasRest = /\{tilematrix\}/i.test(_draft.url || "");
    const isRest = /\{tilematrix\}/i.test(t.value);
    if (wasRest !== isRest) {
      readDraftFromForm();
      renderEditor();
      _host.querySelector("#gsbF_url")?.focus();
    }
  }
}

/** @param {HTMLElement} host */
export async function mountVisorBasemapsStudio(host) {
  _host = host;
  host.classList.add("gsb-root");
  host.innerHTML = '<div class="gs2-card"><p class="gs2-card__sub mb-0">Cargando mapas base…</p></div>';
  host.addEventListener("click", (ev) => void onClick(ev));
  host.addEventListener("change", (ev) => void onChange(ev));
  host.addEventListener("input", onInput);
  try {
    const [, install] = await Promise.all([reload(), readInstallMode()]);
    _installOffline = install;
    renderShell();
  } catch (err) {
    host.innerHTML = `<div class="gs2-card"><p class="small text-danger mb-0">${esc(err.message)}</p></div>`;
  }
}

export function teardownVisorBasemapsStudio() {
  destroyPreview();
  _host = null;
  _state = null;
  _draft = null;
  _caps = null;
  _lastCheck = null;
}
