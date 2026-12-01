/**
 * Visor Studio — pestaña «Análisis espacial»: INV / ITER (secciones y campos),
 * DENUE / CLUES (detalle, sumas, desglose, capas activas) y capas del wizard (solo lectura).
 */
import { adminFetch } from "../../../js/visorAdminAuth.js";
import { mountAnalysisElements, resetAnalysisElements } from "./visorAnalysisElements.js";

const API = "/api/visor/admin/analysis";
const FAMILY_LABELS = { denue: "DENUE", clues: "CLUES (salud)" };

let _host = null;
let _state = null;
let _source = null;
let _draft = null;
const _columns = new Map();

function esc(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function clone(v) {
  return JSON.parse(JSON.stringify(v ?? null));
}

function errMsg(data, fallback) {
  return data?.detail?.message || data?.message || fallback;
}

function setMsg(text, ok = true) {
  const el = _host?.querySelector("#gsaMsg");
  if (!el) return;
  el.textContent = text || "";
  el.className = `small mt-2 ${ok ? "text-success" : "text-danger"}`;
}

async function loadColumns(source) {
  if (_columns.has(source)) return _columns.get(source);
  const { res, data } = await adminFetch(`${API}/columns/${encodeURIComponent(source)}`);
  if (!res?.ok) throw new Error(errMsg(data, "No se pudieron leer las columnas"));
  _columns.set(source, data.columns || []);
  return data.columns || [];
}

function columnOptions(cols, selected, { aggregatableOnly = false, allowEmpty = false, emptyLabel = "—" } = {}) {
  let html = allowEmpty ? `<option value="">${esc(emptyLabel)}</option>` : "";
  let found = !selected;
  for (const c of cols) {
    if (aggregatableOnly && !c.aggregatable) continue;
    const sel = c.name === selected;
    if (sel) found = true;
    const hint = c.numeric ? "" : c.aggregatable ? " · texto→número" : " · texto";
    html += `<option value="${esc(c.name)}"${sel ? " selected" : ""}>${esc(c.name)} (${esc(c.type)}${hint})</option>`;
  }
  if (!found) html += `<option value="${esc(selected)}" selected>${esc(selected)} (no existe en la tabla)</option>`;
  return html;
}

function moveItem(list, i, delta) {
  const j = i + delta;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
}

// ------------------------------------------------------------------ censales

function renderCensal(entry, cols) {
  const locked = entry.locked || {};
  const lockedTxt = [
    locked.tabla && `tabla ${locked.tabla}`,
    locked.geom_tabla && `geometría de ${locked.geom_tabla} (join ${locked.join_column || "cvegeo"})`,
    locked.srid_almacenamiento && `SRID ${locked.srid_almacenamiento}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const ui = _draft.ui || {};
  let html = `
    <p class="small text-muted mb-2">${esc(entry.descripcion)}${lockedTxt ? ` — <span title="No editable">${esc(lockedTxt)}</span>` : ""}</p>
    <div class="row g-2 mb-3">
      <div class="col-md-4">
        <label class="form-label small mb-0" for="gsaUnidad">Unidad en resultados</label>
        <input id="gsaUnidad" class="form-control form-control-sm" data-ui="unidad_registro" value="${esc(ui.unidad_registro)}" placeholder="manzana(s)" />
      </div>
      <div class="col-md-8">
        <label class="form-label small mb-0" for="gsaEmpty">Mensaje si no hay resultados</label>
        <input id="gsaEmpty" class="form-control form-control-sm" data-ui="empty_msg" value="${esc(ui.empty_msg)}" />
      </div>
    </div>`;
  _draft.sections.forEach((sec, si) => {
    html += `
    <div class="border rounded p-2 mb-3" data-sec="${si}">
      <div class="d-flex gap-2 align-items-center mb-2">
        <input class="form-control form-control-sm fw-semibold" data-sec-title="${si}" value="${esc(sec.titulo)}" placeholder="Título de la sección" />
        <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-act="sec-up" data-i="${si}" title="Subir">↑</button>
        <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-act="sec-down" data-i="${si}" title="Bajar">↓</button>
        <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm text-danger" data-act="sec-del" data-i="${si}" title="Quitar sección">✕</button>
      </div>
      <table class="table table-sm align-middle mb-2">
        <thead><tr><th style="width:34%">Columna</th><th>Etiqueta</th><th style="width:9rem">Agregación</th><th style="width:7.5rem"></th></tr></thead>
        <tbody>`;
    sec.campos.forEach((f, fi) => {
      html += `
          <tr>
            <td><select class="form-select form-select-sm" data-field="columna" data-s="${si}" data-f="${fi}">${columnOptions(cols, f.columna, { aggregatableOnly: true })}</select></td>
            <td><input class="form-control form-control-sm" data-field="etiqueta" data-s="${si}" data-f="${fi}" value="${esc(f.etiqueta)}" /></td>
            <td><select class="form-select form-select-sm" data-field="agregacion" data-s="${si}" data-f="${fi}">
              <option value="sum"${f.agregacion !== "avg" ? " selected" : ""}>Suma</option>
              <option value="avg"${f.agregacion === "avg" ? " selected" : ""}>Promedio</option>
            </select></td>
            <td class="text-nowrap">
              <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-act="f-up" data-s="${si}" data-f="${fi}">↑</button>
              <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-act="f-down" data-s="${si}" data-f="${fi}">↓</button>
              <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm text-danger" data-act="f-del" data-s="${si}" data-f="${fi}">✕</button>
            </td>
          </tr>`;
    });
    html += `
        </tbody>
      </table>
      <button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm" data-act="f-add" data-s="${si}">+ Campo</button>
    </div>`;
  });
  html += `
    <div class="d-flex flex-wrap gap-2">
      <button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm" data-act="sec-add">+ Sección</button>
      <button type="button" class="gs2-btn gs2-btn--primary gs2-btn--sm" data-act="save-censal">Guardar ${esc(entry.etiqueta)}</button>
    </div>`;
  return html;
}

function firstUnusedColumn(cols, used, { aggregatableOnly = true } = {}) {
  return cols.find((c) => (!aggregatableOnly || c.aggregatable) && !used.has(c.name))?.name || "";
}

function censalUsed() {
  return new Set(_draft.sections.flatMap((s) => s.campos.map((f) => f.columna)));
}

// ---------------------------------------------------------------- familias

function renderFamily(fam, info, cols) {
  const d = _draft;
  const bd = d.breakdown || {};
  let html = `<p class="small text-muted mb-2">Tabla <code>${esc(info.table)}</code>. La configuración aplica a todas las capas ${esc(FAMILY_LABELS[fam])} del análisis.</p>`;

  html += `<h3 class="h6 mt-2">Capas incluidas en el análisis</h3><div class="mb-3">`;
  if (!info.layers.length) html += `<p class="small text-muted mb-0">No hay capas de esta familia en el catálogo.</p>`;
  for (const l of info.layers) {
    html += `
      <div class="form-check form-switch">
        <input class="form-check-input" type="checkbox" id="gsaL_${esc(l.id)}" data-layer-toggle="${esc(l.id)}"${l.enabled ? " checked" : ""} />
        <label class="form-check-label small" for="gsaL_${esc(l.id)}">${esc(l.label)} <span class="text-muted">(${esc(l.id)})</span></label>
      </div>`;
  }
  html += `</div>`;

  const listBlock = (key, title, help, withAgg) => {
    let b = `<h3 class="h6 mt-3 mb-1">${esc(title)}</h3><p class="small text-muted mb-2">${esc(help)}</p>
      <table class="table table-sm align-middle mb-2"><thead><tr><th style="width:34%">Columna</th><th>Etiqueta</th>${withAgg ? '<th style="width:9rem">Agregación</th>' : ""}<th style="width:7.5rem"></th></tr></thead><tbody>`;
    d[key].forEach((f, i) => {
      b += `<tr>
        <td><select class="form-select form-select-sm" data-list="${key}" data-i="${i}" data-field="columna">${columnOptions(cols, f.columna, { aggregatableOnly: withAgg })}</select></td>
        <td><input class="form-control form-control-sm" data-list="${key}" data-i="${i}" data-field="etiqueta" value="${esc(f.etiqueta)}" /></td>
        ${
          withAgg
            ? `<td><select class="form-select form-select-sm" data-list="${key}" data-i="${i}" data-field="agregacion">
                <option value="sum"${f.agregacion !== "avg" ? " selected" : ""}>Suma</option>
                <option value="avg"${f.agregacion === "avg" ? " selected" : ""}>Promedio</option></select></td>`
            : ""
        }
        <td class="text-nowrap">
          <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-act="l-up" data-list="${key}" data-i="${i}">↑</button>
          <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-act="l-down" data-list="${key}" data-i="${i}">↓</button>
          <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm text-danger" data-act="l-del" data-list="${key}" data-i="${i}">✕</button>
        </td></tr>`;
    });
    b += `</tbody></table><button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm" data-act="l-add" data-list="${key}">+ Columna</button>`;
    return b;
  };

  html += listBlock(
    "detail_columns",
    "Columnas de la tabla detalle y del Excel",
    "Vacío = tabla detalle de fábrica.",
    false,
  );
  html += listBlock(
    "conteo_campos",
    "Sumar o promediar campos",
    "Además del número de elementos, calcula estos indicadores sobre los elementos dentro del polígono.",
    true,
  );

  html += `
    <h3 class="h6 mt-3 mb-1">Desglose del conteo</h3>
    <p class="small text-muted mb-2">Cuenta los elementos agrupados por una columna (p. ej. estrato de personal ocupado).</p>
    <div class="row g-2 mb-3">
      <div class="col-md-4">
        <label class="form-label small mb-0">Agrupar por</label>
        <select class="form-select form-select-sm" data-bd="columna">${columnOptions(cols, bd.columna || "", { allowEmpty: true, emptyLabel: "— Sin desglose —" })}</select>
      </div>
      <div class="col-md-3">
        <label class="form-label small mb-0">Columna con nombre (opcional)</label>
        <select class="form-select form-select-sm" data-bd="columna_etiqueta">${columnOptions(cols, bd.columna_etiqueta || "", { allowEmpty: true, emptyLabel: "— La misma —" })}</select>
      </div>
      <div class="col-md-3">
        <label class="form-label small mb-0">Título</label>
        <input class="form-control form-control-sm" data-bd="etiqueta" value="${esc(bd.etiqueta)}" placeholder="Personal ocupado" />
      </div>
      <div class="col-md-2">
        <label class="form-label small mb-0">Máx. categorías</label>
        <input type="number" min="1" max="100" class="form-control form-control-sm" data-bd="max_items" value="${esc(bd.max_items || 20)}" />
      </div>
    </div>
    <button type="button" class="gs2-btn gs2-btn--primary gs2-btn--sm" data-act="save-family">Guardar ${esc(FAMILY_LABELS[fam])}</button>
    <div id="gsaElements"></div>`;
  return html;
}

// ------------------------------------------------------------------ render

function renderStudioLayers() {
  const layers = _state.studio_layers || [];
  if (!layers.length) return `<p class="small text-muted mb-0">No hay capas del wizard con análisis configurado.</p>`;
  let html = `<p class="small text-muted mb-2">Estas capas se configuran en <strong>Catálogo de capas → Gestionar capas → Editar</strong> (paso Identificación).</p>
    <table class="table table-sm mb-0"><thead><tr><th>Capa</th><th>Modo</th><th>Activa</th></tr></thead><tbody>`;
  for (const l of layers) {
    html += `<tr><td>${esc(l.label)} <span class="text-muted small">(${esc(l.id)})</span></td><td>${esc(l.modo || "—")}</td><td>${l.enabled ? "Sí" : "No"}</td></tr>`;
  }
  return `${html}</tbody></table>`;
}

async function renderEditor() {
  const box = _host.querySelector("#gsaEditor");
  if (!box) return;
  if (_source === "studio") {
    box.innerHTML = renderStudioLayers();
    return;
  }
  box.innerHTML = `<p class="small text-muted mb-0">Cargando columnas…</p>`;
  try {
    const censal = (_state.censales || []).find((c) => c.id === _source);
    const cols = await loadColumns(_source);
    if (censal) box.innerHTML = renderCensal(censal, cols);
    else {
      const info = _state.families[_source];
      box.innerHTML = renderFamily(_source, info, cols);
      const elBox = box.querySelector("#gsaElements");
      if (elBox) {
        mountAnalysisElements(elBox, {
          family: _source,
          table: info.table,
          cols,
          elements: _state.elements || [],
          reload: () => reloadState(),
          setMsg,
        });
      }
    }
  } catch (err) {
    box.innerHTML = `<p class="small text-danger mb-0">${esc(err.message)}</p>`;
  }
}

function selectSource(source) {
  _source = source;
  const censal = (_state.censales || []).find((c) => c.id === source);
  if (censal) {
    _draft = { sections: clone(censal.sections) || [], ui: clone(censal.ui) || {} };
  } else if (_state.families?.[source]) {
    const cfg = _state.families[source].config || {};
    _draft = {
      detail_columns: clone(cfg.detail_columns) || [],
      conteo_campos: clone(cfg.conteo_campos) || [],
      breakdown: clone(cfg.breakdown) || {},
    };
  } else {
    _draft = null;
  }
  _host.querySelectorAll("[data-source]").forEach((b) => {
    b.classList.toggle("gs2-btn--primary", b.dataset.source === source);
    b.classList.toggle("gs2-btn--secondary", b.dataset.source !== source);
  });
  void renderEditor();
}

function renderShell() {
  const sources = [
    ...(_state.censales || []).map((c) => ({ id: c.id, label: c.etiqueta })),
    ...Object.keys(_state.families || {}).map((f) => ({ id: f, label: FAMILY_LABELS[f] || f })),
    { id: "studio", label: "Capas del wizard" },
  ];
  _host.innerHTML = `
    <div class="gs2-card">
      <div class="gs2-card__head d-flex flex-wrap justify-content-between align-items-center gap-2">
        <h2 class="gs2-card__title mb-0">Análisis espacial</h2>
        <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-act="restore"${_state.backups ? "" : " disabled"}>Deshacer último cambio</button>
      </div>
      <p class="gs2-card__sub gs2-mb-sm">Campos que el visor ofrece al analizar un polígono. Archivo: <code>${esc(_state.catalog_path)}</code></p>
      <div class="d-flex flex-wrap gap-2 mb-3">
        ${sources.map((s) => `<button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm" data-source="${esc(s.id)}">${esc(s.label)}</button>`).join("")}
      </div>
      <div id="gsaEditor"></div>
      <div id="gsaMsg" class="small mt-2"></div>
    </div>`;
  selectSource(_source && sources.some((s) => s.id === _source) ? _source : sources[0]?.id);
}

async function reloadState(keepSource = true) {
  const { res, data } = await adminFetch(API);
  if (!res?.ok) throw new Error(errMsg(data, "No se pudo leer el catálogo de análisis"));
  _state = data;
  if (!keepSource) _source = null;
  renderShell();
}

// ------------------------------------------------------------------ eventos

async function save(url, body, okText) {
  setMsg("Guardando…");
  const { res, data } = await adminFetch(url, { method: "PUT", body: JSON.stringify(body) });
  if (!res?.ok) {
    setMsg(errMsg(data, "No se pudo guardar"), false);
    return;
  }
  await reloadState();
  setMsg(okText);
}

function onInput(ev) {
  const t = ev.target;
  if (!_draft || !(t instanceof HTMLElement)) return;
  if (t.dataset.ui) _draft.ui[t.dataset.ui] = t.value;
  else if (t.dataset.secTitle !== undefined) _draft.sections[+t.dataset.secTitle].titulo = t.value;
  else if (t.dataset.s !== undefined && t.dataset.field) {
    const f = _draft.sections[+t.dataset.s].campos[+t.dataset.f];
    f[t.dataset.field] = t.value;
    if (t.dataset.field === "columna" && !f.etiqueta) f.etiqueta = t.value;
  } else if (t.dataset.list && t.dataset.field) {
    const f = _draft[t.dataset.list][+t.dataset.i];
    f[t.dataset.field] = t.value;
  } else if (t.dataset.bd) {
    _draft.breakdown[t.dataset.bd] = t.dataset.bd === "max_items" ? Number(t.value) || 20 : t.value;
  }
}

async function onClick(ev) {
  const btn = ev.target instanceof HTMLElement ? ev.target.closest("button") : null;
  if (!btn) return;
  if (btn.dataset.source) {
    selectSource(btn.dataset.source);
    return;
  }
  const act = btn.dataset.act;
  if (!act) return;
  const cols = _columns.get(_source) || [];
  const s = +btn.dataset.s;
  const f = +btn.dataset.f;
  const i = +btn.dataset.i;
  switch (act) {
    case "sec-add":
      _draft.sections.push({ titulo: "Nueva sección", campos: [] });
      break;
    case "sec-up":
      moveItem(_draft.sections, i, -1);
      break;
    case "sec-down":
      moveItem(_draft.sections, i, 1);
      break;
    case "sec-del":
      if (!window.confirm("¿Quitar la sección y sus campos?")) return;
      _draft.sections.splice(i, 1);
      break;
    case "f-add": {
      const col = firstUnusedColumn(cols, censalUsed());
      _draft.sections[s].campos.push({ columna: col, etiqueta: col, agregacion: "sum" });
      break;
    }
    case "f-up":
      moveItem(_draft.sections[s].campos, f, -1);
      break;
    case "f-down":
      moveItem(_draft.sections[s].campos, f, 1);
      break;
    case "f-del":
      _draft.sections[s].campos.splice(f, 1);
      break;
    case "l-add": {
      const key = btn.dataset.list;
      const used = new Set(_draft[key].map((x) => x.columna));
      const col = firstUnusedColumn(cols, used, { aggregatableOnly: key === "conteo_campos" });
      _draft[key].push(key === "conteo_campos" ? { columna: col, etiqueta: col, agregacion: "sum" } : { columna: col, etiqueta: col });
      break;
    }
    case "l-up":
      moveItem(_draft[btn.dataset.list], i, -1);
      break;
    case "l-down":
      moveItem(_draft[btn.dataset.list], i, 1);
      break;
    case "l-del":
      _draft[btn.dataset.list].splice(i, 1);
      break;
    case "save-censal":
      await save(`${API}/censales/${encodeURIComponent(_source)}`, _draft, "Guardado. El visor ya usa los campos nuevos (Ctrl+F5 en el visor).");
      return;
    case "save-family": {
      const bd = _draft.breakdown || {};
      await save(
        `${API}/shared/${encodeURIComponent(_source)}`,
        {
          detail_columns: _draft.detail_columns,
          conteo_campos: _draft.conteo_campos,
          breakdown: bd.columna ? bd : null,
        },
        "Guardado. Aplica a todas las capas de la familia (Ctrl+F5 en el visor).",
      );
      return;
    }
    case "restore": {
      if (!window.confirm("¿Volver a la versión anterior del catálogo de análisis?")) return;
      const { res, data } = await adminFetch(`${API}/restore-previous`, { method: "POST" });
      if (!res?.ok) {
        setMsg(errMsg(data, "No se pudo restaurar"), false);
        return;
      }
      _columns.clear();
      await reloadState();
      setMsg(`Restaurado desde ${data.restored_from}.`);
      return;
    }
    default:
      return;
  }
  void renderEditor();
}

async function onChange(ev) {
  const t = ev.target;
  if (t instanceof HTMLInputElement && t.dataset.layerToggle) {
    const id = t.dataset.layerToggle;
    t.disabled = true;
    const { res, data } = await adminFetch(`${API}/layers/${encodeURIComponent(id)}/enabled`, {
      method: "PUT",
      body: JSON.stringify({ enabled: t.checked }),
    });
    t.disabled = false;
    if (!res?.ok) {
      t.checked = !t.checked;
      setMsg(errMsg(data, "No se pudo cambiar la capa"), false);
      return;
    }
    const layer = _state.families[_source]?.layers.find((l) => l.id === id);
    if (layer) layer.enabled = t.checked;
    setMsg(`${id}: ${t.checked ? "incluida" : "excluida"} del análisis.`);
    return;
  }
  onInput(ev);
}

/** @param {HTMLElement} host */
export async function mountVisorAnalysisStudio(host) {
  _host = host;
  _columns.clear();
  host.innerHTML = `<div class="gs2-card"><p class="gs2-card__sub mb-0">Cargando catálogo de análisis…</p></div>`;
  host.addEventListener("input", onInput);
  host.addEventListener("change", (ev) => void onChange(ev));
  host.addEventListener("click", (ev) => void onClick(ev));
  try {
    await reloadState(false);
  } catch (err) {
    host.innerHTML = `<div class="gs2-card"><p class="small text-danger mb-0">${esc(err.message)}</p></div>`;
  }
}

export function teardownVisorAnalysisStudio() {
  resetAnalysisElements();
  _host = null;
  _state = null;
  _draft = null;
  _source = null;
  _columns.clear();
}
