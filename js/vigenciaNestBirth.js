/**
 * Tratamiento SVTI «anidar al nacer»: select de fuente + alta rápida inline.
 * Usado por Indicators Studio y el asistente de capas del Visor.
 */
import { adminFetch } from "./visorAdminAuth.js";

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Markup del bloque (insertar en formularios).
 * @param {{ selectId: string, createBtnId: string, panelId: string, statusId: string, emptyLabel?: string }} ids
 */
export function nestBirthBlockHtml(ids) {
  const empty =
    ids.emptyLabel ||
    "— Sin vincular (puede anidar después en Vigencia) —";
  return `<div class="vg-nest-birth border rounded p-2 mb-0" data-vg-nest-birth>
  <div class="d-flex flex-wrap align-items-start justify-content-between gap-2 mb-1">
    <div>
      <div class="fw-semibold small mb-0">Vigencia al nacer (SVTI)</div>
      <p class="form-text mb-0">
        Vincule este producto a una fuente oficial desde el alta para avisos de temporalidad
        y para exigir edición al actualizar datos.
      </p>
    </div>
    <button type="button" class="btn btn-sm btn-outline-primary flex-shrink-0" id="${escapeHtml(ids.createBtnId)}">
      + Nueva fuente
    </button>
  </div>
  <label class="form-label small mb-1" for="${escapeHtml(ids.selectId)}">Fuente de vigencia</label>
  <select id="${escapeHtml(ids.selectId)}" class="form-select form-select-sm">
    <option value="">${escapeHtml(empty)}</option>
  </select>
  <div id="${escapeHtml(ids.panelId)}" class="vg-nest-birth__create border rounded p-2 mt-2 d-none" hidden>
    <div class="small fw-semibold mb-2">Alta rápida de fuente</div>
    <div class="row g-2">
      <div class="col-md-4">
        <label class="form-label small mb-0">Clave *</label>
        <input type="text" class="form-control form-control-sm font-monospace" data-vg-nest="key" placeholder="denue, censos…" autocomplete="off" />
      </div>
      <div class="col-md-5">
        <label class="form-label small mb-0">Nombre *</label>
        <input type="text" class="form-control form-control-sm" data-vg-nest="name" placeholder="DENUE" />
      </div>
      <div class="col-md-3">
        <label class="form-label small mb-0">Política</label>
        <select class="form-select form-select-sm" data-vg-nest="policy">
          <option value="calendar">Calendario</option>
          <option value="irregular">Irregular</option>
          <option value="exempt">Sin temporalidad</option>
        </select>
      </div>
      <div class="col-md-4" data-vg-nest-freq-wrap>
        <label class="form-label small mb-0">Frecuencia</label>
        <select class="form-select form-select-sm" data-vg-nest="freq">
          <option value="ANNUAL">Anual</option>
          <option value="BIENNIAL">Bienal</option>
          <option value="QUINQUENNIAL">Quinquenal (5 años)</option>
          <option value="DECENNIAL">Decenal (10 años)</option>
          <option value="QUARTERLY">Trimestral</option>
          <option value="MONTHLY">Mensual</option>
        </select>
      </div>
      <div class="col-md-4">
        <label class="form-label small mb-0">Publicador</label>
        <input type="text" class="form-control form-control-sm" data-vg-nest="publisher" placeholder="INEGI" />
      </div>
      <div class="col-12 d-flex flex-wrap gap-2 align-items-center">
        <button type="button" class="btn btn-sm btn-primary" data-vg-nest="save">Crear y vincular</button>
        <button type="button" class="btn btn-sm btn-outline-secondary" data-vg-nest="cancel">Cancelar</button>
        <span class="small" data-vg-nest="status" id="${escapeHtml(ids.statusId)}"></span>
      </div>
    </div>
  </div>
</div>`;
}

/**
 * @param {HTMLSelectElement|null} sel
 * @param {string} [preferred]
 * @param {string} [emptyLabel]
 */
export async function hydrateNestBirthSelect(sel, preferred = "", emptyLabel) {
  if (!sel) return [];
  const empty =
    emptyLabel ||
    "— Sin vincular (puede anidar después en Vigencia) —";
  try {
    const { res, data } = await adminFetch("/api/vigencia/sources");
    const sources = res?.ok ? data?.sources || [] : [];
    const current = preferred || sel.value || "";
    sel.innerHTML =
      `<option value="">${escapeHtml(empty)}</option>` +
      sources
        .map(
          (s) =>
            `<option value="${escapeHtml(s.source_key)}">${escapeHtml(
              s.source_name || s.source_key
            )}</option>`
        )
        .join("");
    if (current) sel.value = current;
    return sources;
  } catch {
    return [];
  }
}

/**
 * Enlaza el botón «+ Nueva fuente» y el alta rápida.
 * @param {{ root?: ParentNode|null, selectId: string, createBtnId: string, panelId: string, onLinked?: (key: string) => void }} opts
 */
export function bindNestBirthUi(opts) {
  const root = opts.root || document;
  const sel = root.querySelector(`#${opts.selectId}`) || document.getElementById(opts.selectId);
  const btn = root.querySelector(`#${opts.createBtnId}`) || document.getElementById(opts.createBtnId);
  const panel = root.querySelector(`#${opts.panelId}`) || document.getElementById(opts.panelId);
  if (!btn || !panel) return () => {};

  const setStatus = (msg, ok) => {
    const el = panel.querySelector('[data-vg-nest="status"]');
    if (!el) return;
    el.textContent = msg || "";
    el.className = `small ${ok ? "text-success" : "text-danger"}`;
  };

  const syncFreq = () => {
    const policy = panel.querySelector('[data-vg-nest="policy"]')?.value;
    const wrap = panel.querySelector("[data-vg-nest-freq-wrap]");
    if (wrap) wrap.classList.toggle("d-none", policy !== "calendar");
  };

  const showPanel = (on) => {
    panel.classList.toggle("d-none", !on);
    panel.hidden = !on;
    if (on) {
      syncFreq();
      panel.querySelector('[data-vg-nest="key"]')?.focus();
    }
  };

  const onCreateClick = () => showPanel(panel.hidden || panel.classList.contains("d-none"));
  const onCancel = () => showPanel(false);
  const onPolicy = () => syncFreq();

  const onSave = async () => {
    const key = (panel.querySelector('[data-vg-nest="key"]')?.value || "").trim();
    const name = (panel.querySelector('[data-vg-nest="name"]')?.value || "").trim();
    if (!key || !name) {
      setStatus("Clave y nombre son obligatorios.", false);
      return;
    }
    const policy_mode = (panel.querySelector('[data-vg-nest="policy"]')?.value || "calendar").trim();
    let frequency_type = (panel.querySelector('[data-vg-nest="freq"]')?.value || "ANNUAL").trim().toUpperCase();
    if (policy_mode === "irregular") frequency_type = "IRREGULAR";
    if (policy_mode === "exempt") frequency_type = "NONE";
    const body = {
      source_key: key,
      source_name: name,
      publisher: (panel.querySelector('[data-vg-nest="publisher"]')?.value || "").trim() || null,
      requires_temporality: policy_mode !== "exempt",
      policy_mode,
      frequency_type,
      expected_release_month: policy_mode === "calendar" ? 5 : null,
      expected_release_day: policy_mode === "calendar" ? 1 : null,
    };
    setStatus("Guardando…", true);
    const { res, data } = await adminFetch("/api/admin/vigencia/sources", {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (!res?.ok) {
      setStatus(
        data?.detail?.message ||
          (typeof data?.detail === "string" ? data.detail : null) ||
          "No se pudo crear la fuente",
        false
      );
      return;
    }
    await hydrateNestBirthSelect(sel, key);
    if (sel) sel.value = key;
    opts.onLinked?.(key);
    setStatus(`Fuente «${key}» creada y seleccionada.`, true);
    showPanel(false);
  };

  btn.addEventListener("click", onCreateClick);
  panel.querySelector('[data-vg-nest="cancel"]')?.addEventListener("click", onCancel);
  panel.querySelector('[data-vg-nest="policy"]')?.addEventListener("change", onPolicy);
  panel.querySelector('[data-vg-nest="save"]')?.addEventListener("click", () => void onSave());
  syncFreq();

  return () => {
    btn.removeEventListener("click", onCreateClick);
  };
}

/** Mensaje de confirmación al publicar sin fuente. */
export function confirmPublishWithoutNest(kind) {
  const label = kind === "layer" ? "capa" : "indicador";
  return window.confirm(
    `Este ${label} no está vinculado a una fuente SVTI.\n\n` +
      "Sin vínculo no habrá avisos de vigencia ni se pedirá edición al actualizar datos.\n\n" +
      "¿Publicar de todos modos?\n" +
      "(Puede vincularlo después en Vigencia de insumos → Administrar, o usar «+ Nueva fuente» al alta.)"
  );
}
