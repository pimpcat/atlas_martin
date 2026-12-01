/**
 * Visor Studio → Análisis espacial → DENUE / CLUES: «Elementos de análisis».
 * Subconjuntos de la tabla definidos por reglas (AND dentro del grupo, OR entre grupos).
 * Solo aparecen en el análisis espacial del visor; no se publican en el mapa.
 */
import { adminFetch } from "../../../js/visorAdminAuth.js";

const API = "/api/visor/admin/analysis";

const OPS = [
  ["in", "es alguno de"],
  ["not_in", "no es ninguno de"],
  ["starts_with", "empieza con"],
  ["contains", "contiene (texto)"],
  ["gt", "mayor que"],
  ["gte", "mayor o igual que"],
  ["lt", "menor que"],
  ["lte", "menor o igual que"],
  ["between", "entre"],
  ["empty", "está vacío"],
  ["not_empty", "no está vacío"],
];
const LIST_OPS = new Set(["in", "not_in", "starts_with", "contains"]);
const SINGLE_OPS = new Set(["gt", "gte", "lt", "lte"]);
const LABEL_COLUMNS = { denue: { codigo_act: "nombre_act" } };
const DEFAULT_FIELD = { denue: "codigo_act", clues: "" };
const UNIT = { denue: "establecimientos", clues: "unidades" };
const MAX_CHIPS = 60;

let _box = null;
let _ctx = null;
let _draft = null;
let _search = null;
let _preview = null;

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

function fmt(n) {
  return Number(n || 0).toLocaleString("es-MX");
}

function splitValues(text) {
  return String(text || "")
    .split(/[,;\n\t]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

function newRule() {
  const cols = _ctx?.cols || [];
  const field = DEFAULT_FIELD[_ctx.family] && cols.some((c) => c.name === DEFAULT_FIELD[_ctx.family])
    ? DEFAULT_FIELD[_ctx.family]
    : cols[0]?.name || "";
  return { field, op: "in", values: [] };
}

function newDraft() {
  return {
    id: null,
    etiqueta: "",
    descripcion: "",
    familia: _ctx.family,
    enabled: true,
    filter: { groups: [{ rules: [newRule()] }] },
  };
}

function setLocalMsg(text, ok = true) {
  const el = _box?.querySelector("#gsaElMsg");
  if (!el) return;
  el.textContent = text || "";
  el.className = `small mt-2 ${ok ? "text-success" : "text-danger"}`;
}

// ------------------------------------------------------------------ render

function renderList() {
  const items = (_ctx.elements || []).filter((e) => e.familia === _ctx.family);
  let html = `
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mt-4 mb-1">
      <h3 class="h6 mb-0">Elementos de análisis (personalizados)</h3>
      ${_draft ? "" : `<button type="button" class="gs2-btn gs2-btn--primary gs2-btn--sm" data-ea="new">+ Nuevo elemento</button>`}
    </div>
    <p class="small text-muted mb-2">Subconjuntos de <code>${esc(_ctx.table)}</code> definidos con reglas. Aparecen en el análisis espacial del visor
      (grupo «Personalizados») con el mismo detalle, sumas y desglose de arriba. No se publican en el mapa.</p>`;
  if (!items.length) {
    html += `<p class="small text-muted mb-2">Aún no hay elementos personalizados.</p>`;
  } else {
    html += `<table class="table table-sm align-middle mb-2"><thead><tr><th>Elemento</th><th>Reglas</th><th style="width:5rem">Activo</th><th style="width:9rem"></th></tr></thead><tbody>`;
    for (const el of items) {
      html += `<tr>
        <td><strong>${esc(el.etiqueta)}</strong>${el.descripcion ? `<div class="small text-muted">${esc(el.descripcion)}</div>` : ""}</td>
        <td class="small">${esc(el.resumen)}</td>
        <td><div class="form-check form-switch mb-0"><input class="form-check-input" type="checkbox" data-el-toggle="${esc(el.id)}"${el.enabled ? " checked" : ""} /></div></td>
        <td class="text-nowrap">
          <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-ea="edit" data-id="${esc(el.id)}">Editar</button>
          <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm text-danger" data-ea="delete" data-id="${esc(el.id)}">Borrar</button>
        </td></tr>`;
    }
    html += `</tbody></table>`;
  }
  return html;
}

function fieldOptions(selected) {
  let found = !selected;
  let html = "";
  for (const c of _ctx.cols) {
    const sel = c.name === selected;
    if (sel) found = true;
    html += `<option value="${esc(c.name)}"${sel ? " selected" : ""}>${esc(c.name)}${c.numeric ? " (número)" : ""}</option>`;
  }
  if (!found) html += `<option value="${esc(selected)}" selected>${esc(selected)} (no existe)</option>`;
  return html;
}

function renderValues(rule, g, r) {
  if (rule.op === "empty" || rule.op === "not_empty") return `<span class="small text-muted">sin valor</span>`;
  if (rule.op === "between") {
    const [a = "", b = ""] = rule.values || [];
    return `<div class="d-flex gap-1 align-items-center">
      <input class="form-control form-control-sm" style="max-width:8rem" data-eg="${g}" data-er="${r}" data-ev="0" value="${esc(a)}" inputmode="decimal" />
      <span class="small">y</span>
      <input class="form-control form-control-sm" style="max-width:8rem" data-eg="${g}" data-er="${r}" data-ev="1" value="${esc(b)}" inputmode="decimal" />
    </div>`;
  }
  if (SINGLE_OPS.has(rule.op)) {
    return `<input class="form-control form-control-sm" style="max-width:10rem" data-eg="${g}" data-er="${r}" data-ev="0" value="${esc(rule.values?.[0] ?? "")}" inputmode="decimal" />`;
  }
  const vals = rule.values || [];
  const chips = vals
    .slice(0, MAX_CHIPS)
    .map(
      (v, i) =>
        `<span class="badge text-bg-light border me-1 mb-1">${esc(v)} <button type="button" class="btn-close btn-close-sm ms-1" style="font-size:.55rem" data-ea="chip-del" data-g="${g}" data-r="${r}" data-i="${i}" aria-label="Quitar"></button></span>`,
    )
    .join("");
  const more = vals.length > MAX_CHIPS ? `<span class="small text-muted">+${vals.length - MAX_CHIPS} más</span>` : "";
  const hint =
    rule.op === "starts_with"
      ? "Ej. 6111 (todas las clases que empiezan con 6111)"
      : rule.op === "contains"
        ? "Ej. farmacia"
        : "Escriba y Enter; o pegue varios separados por coma";
  return `<div>${chips}${more}${vals.length ? ` <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-ea="chips-clear" data-g="${g}" data-r="${r}">Quitar todos</button>` : ""}</div>
    <div class="d-flex gap-1 mt-1">
      <input class="form-control form-control-sm" data-eadd="${g}:${r}" placeholder="${esc(hint)}" />
      <button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm" data-ea="val-add" data-g="${g}" data-r="${r}">Agregar</button>
      <button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm" data-ea="search-open" data-g="${g}" data-r="${r}" title="Buscar valores existentes en la tabla">Buscar…</button>
    </div>`;
}

function renderSearch(g, r) {
  if (!_search || _search.g !== g || _search.r !== r) return "";
  const rows = (_search.results || [])
    .map((v, i) => {
      const checked = _search.selected.has(v.valor) ? " checked" : "";
      return `<div class="form-check small mb-0">
        <input class="form-check-input" type="checkbox" id="gsaSr${i}" data-esel="${esc(v.valor)}"${checked} />
        <label class="form-check-label" for="gsaSr${i}"><code>${esc(v.valor)}</code>${v.etiqueta ? ` — ${esc(v.etiqueta)}` : ""} <span class="text-muted">(${fmt(v.total)})</span></label>
      </div>`;
    })
    .join("");
  const labelCol = LABEL_COLUMNS[_ctx.family]?.[_draft.filter.groups[g].rules[r].field];
  return `<div class="border rounded p-2 mt-2 bg-light">
    <div class="d-flex gap-1 mb-2">
      <input class="form-control form-control-sm" id="gsaSearchQ" value="${esc(_search.q)}" placeholder="${labelCol ? `Buscar por código o por ${esc(labelCol)}` : "Buscar valor"}" />
      <button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm" data-ea="search-run">Buscar</button>
      <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-ea="search-close">Cerrar</button>
    </div>
    <div style="max-height:16rem;overflow:auto">${_search.loading ? `<span class="small text-muted">Buscando…</span>` : rows || `<span class="small text-muted">Sin resultados.</span>`}</div>
    <div class="d-flex gap-2 mt-2">
      <button type="button" class="gs2-btn gs2-btn--primary gs2-btn--sm" data-ea="search-apply"${_search.selected.size ? "" : " disabled"}>Agregar ${_search.selected.size || ""} seleccionado(s)</button>
      <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-ea="search-all">Seleccionar todos los mostrados</button>
    </div>
  </div>`;
}

function renderEditor() {
  const d = _draft;
  let html = `
    <div class="border rounded p-2 mt-2">
      <h4 class="h6 mb-2">${d.id ? `Editar elemento «${esc(d.etiqueta)}»` : "Nuevo elemento de análisis"}</h4>
      <div class="row g-2 mb-2">
        <div class="col-md-5">
          <label class="form-label small mb-0">Nombre (así aparece en el visor)</label>
          <input class="form-control form-control-sm" data-emeta="etiqueta" value="${esc(d.etiqueta)}" placeholder="Ej. Escuelas privadas de nivel básico" />
        </div>
        <div class="col-md-5">
          <label class="form-label small mb-0">Descripción (opcional)</label>
          <input class="form-control form-control-sm" data-emeta="descripcion" value="${esc(d.descripcion)}" />
        </div>
        <div class="col-md-2 d-flex align-items-end">
          <div class="form-check form-switch mb-1">
            <input class="form-check-input" type="checkbox" id="gsaElEnabled" data-emeta="enabled"${d.enabled ? " checked" : ""} />
            <label class="form-check-label small" for="gsaElEnabled">Activo</label>
          </div>
        </div>
      </div>
      <p class="small text-muted mb-2">Un registro entra al elemento si cumple <strong>todas</strong> las reglas de <strong>algún</strong> grupo.</p>`;
  d.filter.groups.forEach((grp, g) => {
    if (g > 0) html += `<div class="text-center small fw-semibold text-primary my-1">— O —</div>`;
    html += `<div class="border rounded p-2 mb-1">
      <div class="d-flex justify-content-between align-items-center mb-1">
        <span class="small fw-semibold">Grupo ${g + 1} · se cumplen todas</span>
        ${d.filter.groups.length > 1 ? `<button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm text-danger" data-ea="group-del" data-g="${g}">Quitar grupo</button>` : ""}
      </div>`;
    grp.rules.forEach((rule, r) => {
      if (r > 0) html += `<div class="small text-muted ms-1">y</div>`;
      html += `<div class="row g-1 align-items-start mb-1">
        <div class="col-md-3"><select class="form-select form-select-sm" data-eg="${g}" data-er="${r}" data-ek="field">${fieldOptions(rule.field)}</select></div>
        <div class="col-md-2"><select class="form-select form-select-sm" data-eg="${g}" data-er="${r}" data-ek="op">${OPS.map(([v, l]) => `<option value="${v}"${v === rule.op ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></div>
        <div class="col-md-6">${renderValues(rule, g, r)}${renderSearch(g, r)}</div>
        <div class="col-md-1 text-end">${grp.rules.length > 1 || d.filter.groups.length > 1 ? `<button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm text-danger" data-ea="rule-del" data-g="${g}" data-r="${r}" title="Quitar regla">✕</button>` : ""}</div>
      </div>`;
    });
    html += `<button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-ea="rule-add" data-g="${g}">+ Regla (y)</button></div>`;
  });
  html += `<button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-ea="group-add">+ Grupo (o)</button>`;
  if (_preview) {
    const unit = UNIT[_ctx.family] || "registros";
    html += `<div class="alert alert-info py-2 small mt-2 mb-0">Coinciden <strong>${fmt(_preview.total)}</strong> ${unit} en toda la tabla.`;
    if (_preview.muestra?.length) {
      html += `<div class="mt-1" style="max-height:10rem;overflow:auto">${_preview.muestra
        .map((m) => `<div><code>${esc(m.valor)}</code> ${esc(m.etiqueta || "")} <span class="text-muted">(${fmt(m.total)})</span></div>`)
        .join("")}</div>`;
    }
    html += `</div>`;
  }
  html += `
      <div class="d-flex flex-wrap gap-2 mt-2">
        <button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm" data-ea="preview">Probar (contar coincidencias)</button>
        <button type="button" class="gs2-btn gs2-btn--primary gs2-btn--sm" data-ea="save">Guardar elemento</button>
        <button type="button" class="gs2-btn gs2-btn--ghost gs2-btn--sm" data-ea="cancel">Cancelar</button>
      </div>
    </div>`;
  return html;
}

function render() {
  if (!_box || !_ctx) return;
  _box.innerHTML = `${renderList()}${_draft ? renderEditor() : ""}<div id="gsaElMsg" class="small mt-2"></div>`;
}

// ------------------------------------------------------------------ acciones

function ruleAt(g, r) {
  return _draft?.filter.groups[g]?.rules[r];
}

function addTypedValues(g, r) {
  const input = _box.querySelector(`[data-eadd="${g}:${r}"]`);
  const rule = ruleAt(g, r);
  if (!input || !rule) return;
  const vals = splitValues(input.value);
  if (!vals.length) return;
  const set = new Set(rule.values || []);
  for (const v of vals) set.add(v);
  rule.values = [...set];
  _preview = null;
  render();
  _box.querySelector(`[data-eadd="${g}:${r}"]`)?.focus();
}

async function runSearch() {
  const rule = ruleAt(_search.g, _search.r);
  if (!rule) return;
  _search.loading = true;
  render();
  const labelCol = LABEL_COLUMNS[_ctx.family]?.[rule.field] || "";
  const qs = new URLSearchParams({ q: _search.q || "", limit: "100" });
  if (labelCol) qs.set("label_column", labelCol);
  const { res, data } = await adminFetch(
    `${API}/values/${encodeURIComponent(_ctx.family)}/${encodeURIComponent(rule.field)}?${qs}`,
  );
  _search.loading = false;
  if (!res?.ok) {
    _search.results = [];
    render();
    setLocalMsg(errMsg(data, "No se pudo buscar"), false);
    return;
  }
  _search.results = data.values || [];
  render();
  _box.querySelector("#gsaSearchQ")?.focus();
}

function draftBody() {
  const d = _draft;
  return {
    etiqueta: d.etiqueta,
    descripcion: d.descripcion,
    familia: d.familia,
    enabled: d.enabled,
    filter: d.filter,
  };
}

async function runPreview() {
  setLocalMsg("Contando…");
  const { res, data } = await adminFetch(`${API}/elements/preview`, {
    method: "POST",
    body: JSON.stringify(draftBody()),
  });
  if (!res?.ok) {
    _preview = null;
    render();
    setLocalMsg(errMsg(data, "No se pudo contar"), false);
    return;
  }
  _preview = data;
  render();
}

async function saveDraft() {
  if (!_draft.etiqueta.trim()) {
    setLocalMsg("Ponga un nombre al elemento.", false);
    return;
  }
  setLocalMsg("Guardando…");
  const url = _draft.id ? `${API}/elements/${encodeURIComponent(_draft.id)}` : `${API}/elements`;
  const { res, data } = await adminFetch(url, {
    method: _draft.id ? "PUT" : "POST",
    body: JSON.stringify(draftBody()),
  });
  if (!res?.ok) {
    setLocalMsg(errMsg(data, "No se pudo guardar"), false);
    return;
  }
  _draft = null;
  _search = null;
  _preview = null;
  await _ctx.reload();
  _ctx.setMsg(`Elemento «${data.element?.etiqueta || ""}» guardado. En el visor aparece en DENUE → Personalizados (Ctrl+F5).`);
}

async function onClick(ev) {
  const btn = ev.target instanceof HTMLElement ? ev.target.closest("button[data-ea]") : null;
  if (!btn || !_box?.contains(btn)) return;
  ev.stopPropagation();
  const act = btn.dataset.ea;
  const g = +btn.dataset.g;
  const r = +btn.dataset.r;
  switch (act) {
    case "new":
      _draft = newDraft();
      _preview = null;
      _search = null;
      break;
    case "edit": {
      const el = (_ctx.elements || []).find((e) => e.id === btn.dataset.id);
      if (!el) return;
      _draft = {
        id: el.id,
        etiqueta: el.etiqueta,
        descripcion: el.descripcion,
        familia: el.familia,
        enabled: el.enabled,
        filter: clone(el.filter),
      };
      _preview = null;
      _search = null;
      break;
    }
    case "delete": {
      const el = (_ctx.elements || []).find((e) => e.id === btn.dataset.id);
      if (!el || !window.confirm(`¿Borrar el elemento «${el.etiqueta}»?`)) return;
      const { res, data } = await adminFetch(`${API}/elements/${encodeURIComponent(el.id)}`, { method: "DELETE" });
      if (!res?.ok) {
        setLocalMsg(errMsg(data, "No se pudo borrar"), false);
        return;
      }
      if (_draft?.id === el.id) _draft = null;
      await _ctx.reload();
      _ctx.setMsg(`Elemento «${el.etiqueta}» borrado.`);
      return;
    }
    case "cancel":
      _draft = null;
      _search = null;
      _preview = null;
      break;
    case "group-add":
      _draft.filter.groups.push({ rules: [newRule()] });
      break;
    case "group-del":
      _draft.filter.groups.splice(g, 1);
      _search = null;
      break;
    case "rule-add":
      _draft.filter.groups[g].rules.push(newRule());
      break;
    case "rule-del":
      _draft.filter.groups[g].rules.splice(r, 1);
      if (!_draft.filter.groups[g].rules.length) _draft.filter.groups.splice(g, 1);
      if (!_draft.filter.groups.length) _draft.filter.groups.push({ rules: [newRule()] });
      _search = null;
      break;
    case "chip-del":
      ruleAt(g, r)?.values.splice(+btn.dataset.i, 1);
      break;
    case "chips-clear":
      if (ruleAt(g, r)) ruleAt(g, r).values = [];
      break;
    case "val-add":
      addTypedValues(g, r);
      return;
    case "search-open":
      _search = { g, r, q: "", results: [], selected: new Set(), loading: false };
      await runSearch();
      return;
    case "search-run":
      _search.q = _box.querySelector("#gsaSearchQ")?.value || "";
      await runSearch();
      return;
    case "search-close":
      _search = null;
      break;
    case "search-all":
      for (const v of _search.results || []) _search.selected.add(v.valor);
      break;
    case "search-apply": {
      const rule = ruleAt(_search.g, _search.r);
      if (rule) rule.values = [...new Set([...(rule.values || []), ..._search.selected])];
      _search = null;
      break;
    }
    case "preview":
      await runPreview();
      return;
    case "save":
      await saveDraft();
      return;
    default:
      return;
  }
  _preview = act.startsWith("search") ? _preview : null;
  render();
  if (act === "new" || act === "edit") {
    _box.querySelector("[data-emeta='etiqueta']")?.scrollIntoView({ behavior: "smooth", block: "center" });
    _box.querySelector("[data-emeta='etiqueta']")?.focus({ preventScroll: true });
  }
}

function onInput(ev) {
  const t = ev.target;
  if (!(t instanceof HTMLElement) || !_draft) return;
  if (t.dataset.emeta && t.dataset.emeta !== "enabled") {
    _draft[t.dataset.emeta] = t.value;
  } else if (t.dataset.ev !== undefined) {
    const rule = ruleAt(+t.dataset.eg, +t.dataset.er);
    if (!rule) return;
    const vals = [...(rule.values || [])];
    vals[+t.dataset.ev] = t.value;
    rule.values = vals;
    _preview = null;
  }
  ev.stopPropagation();
}

async function onChange(ev) {
  const t = ev.target;
  if (!(t instanceof HTMLElement)) return;
  ev.stopPropagation();
  if (t instanceof HTMLInputElement && t.dataset.elToggle) {
    const el = (_ctx.elements || []).find((e) => e.id === t.dataset.elToggle);
    if (!el) return;
    t.disabled = true;
    const { res, data } = await adminFetch(`${API}/elements/${encodeURIComponent(el.id)}`, {
      method: "PUT",
      body: JSON.stringify({ ...el, enabled: t.checked }),
    });
    t.disabled = false;
    if (!res?.ok) {
      t.checked = !t.checked;
      setLocalMsg(errMsg(data, "No se pudo cambiar"), false);
      return;
    }
    el.enabled = t.checked;
    setLocalMsg(`«${el.etiqueta}»: ${t.checked ? "activo" : "inactivo"} en el análisis.`);
    return;
  }
  if (!_draft) return;
  if (t instanceof HTMLInputElement && t.dataset.emeta === "enabled") {
    _draft.enabled = t.checked;
    return;
  }
  if (t instanceof HTMLInputElement && t.dataset.esel !== undefined) {
    if (t.checked) _search.selected.add(t.dataset.esel);
    else _search.selected.delete(t.dataset.esel);
    const applyBtn = _box.querySelector('[data-ea="search-apply"]');
    if (applyBtn) {
      applyBtn.disabled = !_search.selected.size;
      applyBtn.textContent = `Agregar ${_search.selected.size || ""} seleccionado(s)`;
    }
    return;
  }
  if (t.dataset.ek) {
    const rule = ruleAt(+t.dataset.eg, +t.dataset.er);
    if (!rule) return;
    const prevOp = rule.op;
    rule[t.dataset.ek] = t.value;
    const listToList = LIST_OPS.has(prevOp) && LIST_OPS.has(rule.op);
    if (t.dataset.ek === "field" || !listToList) rule.values = [];
    _search = null;
    _preview = null;
    render();
  }
}

function onKeydown(ev) {
  const t = ev.target;
  if (ev.key !== "Enter" || !(t instanceof HTMLInputElement)) return;
  if (t.dataset.eadd) {
    ev.preventDefault();
    const [g, r] = t.dataset.eadd.split(":").map(Number);
    addTypedValues(g, r);
  } else if (t.id === "gsaSearchQ" && _search) {
    ev.preventDefault();
    _search.q = t.value;
    void runSearch();
  }
}

/**
 * @param {HTMLElement} box
 * @param {{family:string, table:string, cols:Array, elements:Array, reload:() => Promise<void>, setMsg:(t:string, ok?:boolean) => void}} ctx
 */
export function mountAnalysisElements(box, ctx) {
  _box = box;
  _ctx = ctx;
  if (_draft && _draft.familia !== ctx.family) {
    _draft = null;
    _search = null;
    _preview = null;
  }
  box.addEventListener("click", (ev) => void onClick(ev));
  box.addEventListener("input", onInput);
  box.addEventListener("change", (ev) => void onChange(ev));
  box.addEventListener("keydown", onKeydown);
  render();
}

export function resetAnalysisElements() {
  _box = null;
  _ctx = null;
  _draft = null;
  _search = null;
  _preview = null;
}
