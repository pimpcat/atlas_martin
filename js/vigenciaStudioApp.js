/**
 * Panel admin SVTI — vigencia de insumos.
 */
import { adminFetch, getAdminUser } from "./visorAdminAuth.js";
import { createStudioShell, studioIdsFromPrefix } from "./studioShell.js";

const $ = (id) => document.getElementById(id);

let _uiBound = false;
/** @type {Record<string, object>} */
let _sourcesByKey = {};
/** @type {{ indicator: {id:string,label:string}[], layer: {id:string,label:string}[], table: {id:string,label:string}[] }} */
let _consumerOptions = { indicator: [], layer: [], table: [] };

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function setMsg(msg, ok = true) {
  const el = $("vgStatusMsg");
  if (!el) return;
  el.textContent = msg || "";
  el.className = `small mb-2 ${ok ? "text-success" : "text-danger"}`;
}

function badgeClass(status) {
  const s = String(status || "").toUpperCase();
  if (s === "CURRENT") return "vigencia-badge vigencia-badge--current";
  if (s === "UPCOMING_REVIEW") return "vigencia-badge vigencia-badge--upcoming";
  if (s === "REVIEW_REQUIRED") return "vigencia-badge vigencia-badge--review";
  if (s === "TEMPORALITY_MISSING") return "vigencia-badge vigencia-badge--missing";
  if (s === "NEW_EDITION_RECORDED") return "vigencia-badge vigencia-badge--new";
  return "vigencia-badge vigencia-badge--unknown";
}

function statusLabel(st) {
  const map = {
    CURRENT: "Vigente",
    UPCOMING_REVIEW: "Próxima revisión",
    REVIEW_REQUIRED: "Revisión vencida (corresponde actualizar)",
    TEMPORALITY_MISSING: "Sin temporalidad",
    NEW_EDITION_RECORDED: "Edición posterior",
    EXEMPT: "Sin temporalidad (estática)",
    UNKNOWN: "Desconocido",
  };
  return map[st] || st || "—";
}

function frequencyLabel(freq) {
  const map = {
    ANNUAL: "Anual",
    BIENNIAL: "Bienal",
    QUINQUENNIAL: "Quinquenal (5 años)",
    DECENNIAL: "Decenal (10 años)",
    QUARTERLY: "Trimestral",
    MONTHLY: "Mensual",
    IRREGULAR: "Irregular",
    NONE: "Sin ciclo",
  };
  return map[String(freq || "").toUpperCase()] || freq || "—";
}

const _CAL_FIXED = new Set(["ANNUAL", "BIENNIAL", "QUINQUENNIAL", "DECENNIAL"]);

function policySummary(src) {
  const mode = String(src?.policy_mode || "").toLowerCase();
  if (mode === "exempt") return "Sin temporalidad / estática";
  if (mode === "irregular") return "Irregular (manual)";
  const freqRaw = String(src?.frequency_type || "ANNUAL").toUpperCase();
  const freq = frequencyLabel(freqRaw);
  const m = src?.expected_release_month;
  const d = src?.expected_release_day;
  if (m && _CAL_FIXED.has(freqRaw)) {
    return `${freq} · mes ${m}/${d || 1}`;
  }
  return freq;
}

function clearEditionForm() {
  ["vgEdLabel", "vgEdPeriod", "vgEdPub", "vgEdUrl", "vgEdNotes"].forEach((id) => {
    const el = $(id);
    if (el) el.value = "";
  });
  const pending = $("vgEdPending");
  if (pending) pending.checked = false;
}

function clearReviewForm() {
  const c = $("vgReviewComment");
  const u = $("vgReviewUrl");
  if (c) c.value = "";
  if (u) u.value = "";
}

function toDateInputValue(raw) {
  if (!raw) return "";
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return "";
}

/** Rellena el formulario de edición con la edición activa (o vacío si no hay). */
function prefillEditionForm(sourceKey) {
  clearEditionForm();
  const src = _sourcesByKey[sourceKey];
  if (!src) return;
  const ed = src.active_edition || {};
  const hasEdition = !!(ed.edition_label || ed.reference_period_label || ed.publication_date);
  if (!hasEdition) return;
  if ($("vgEdLabel")) $("vgEdLabel").value = ed.edition_label || "";
  if ($("vgEdPeriod")) $("vgEdPeriod").value = ed.reference_period_label || "";
  if ($("vgEdPub")) $("vgEdPub").value = toDateInputValue(ed.publication_date);
  if ($("vgEdUrl")) {
    $("vgEdUrl").value = ed.source_url_at_load || src.source_url || "";
  }
  if ($("vgEdNotes")) $("vgEdNotes").value = ed.temporal_notes || "";
}

function setVigenciaTab(tab) {
  const id = tab === "admin" || tab === "banner" ? tab : "review";
  const panels = {
    review: $("vgTabReview"),
    admin: $("vgTabAdmin"),
    banner: $("vgTabBanner"),
  };
  const buttons = {
    review: $("vgTabBtnReview"),
    admin: $("vgTabBtnAdmin"),
    banner: $("vgTabBtnBanner"),
  };
  for (const key of Object.keys(panels)) {
    const on = key === id;
    if (panels[key]) panels[key].hidden = !on;
    const btn = buttons[key];
    if (!btn) continue;
    btn.classList.toggle("active", on);
    btn.classList.toggle("btn-primary", on);
    btn.classList.toggle("btn-outline-secondary", !on);
    btn.setAttribute("aria-selected", on ? "true" : "false");
  }
  if (id === "banner") void loadBannerSettingsForm();
}

function fillBannerSettingsForm(banner) {
  const b = banner || {};
  if ($("vgBannerTitle")) $("vgBannerTitle").value = b.title || "";
  if ($("vgBannerText")) $("vgBannerText").value = b.text || "";
  if ($("vgBannerHint")) $("vgBannerHint").value = b.detail_hint || "";
  const meta = $("vgBannerMeta");
  if (meta) {
    const when = b.updated_at ? String(b.updated_at).replace("T", " ").slice(0, 19) : "";
    meta.textContent = when
      ? `Última actualización: ${when}`
      : "Textos por defecto de la instancia (aún no personalizados).";
  }
}

async function loadBannerSettingsForm() {
  const { res, data } = await adminFetch("/api/admin/vigencia/banner-settings");
  if (!res?.ok) {
    setMsg(
      data?.detail?.message ||
        (typeof data?.detail === "string" ? data.detail : null) ||
        "No se pudieron cargar los textos del aviso",
      false
    );
    return;
  }
  fillBannerSettingsForm(data.banner || {});
}

async function saveBannerSettingsForm() {
  const title = ($("vgBannerTitle")?.value || "").trim();
  const text = ($("vgBannerText")?.value || "").trim();
  const detail_hint = ($("vgBannerHint")?.value || "").trim();
  if (!title || !text || !detail_hint) {
    setMsg("Complete título, texto breve y texto de ayuda.", false);
    return;
  }
  const { res, data } = await adminFetch("/api/admin/vigencia/banner-settings", {
    method: "PUT",
    body: JSON.stringify({ title, text, detail_hint }),
  });
  if (!res?.ok) {
    setMsg(
      data?.detail?.message ||
        (typeof data?.detail === "string" ? data.detail : null) ||
        "No se pudieron guardar los textos",
      false
    );
    return;
  }
  fillBannerSettingsForm(data.banner || {});
  setMsg("Textos del aviso del portal guardados para esta instancia.", true);
}

function setAdminFormMode(mode) {
  const isNew = mode !== "edit";
  const title = $("vgAdmFormTitle");
  const badge = $("vgAdmFormModeBadge");
  const hint = $("vgAdmFormHint");
  const saveBtn = $("vgAdmSaveSourceBtn");
  const formHost = title?.closest(".col-lg-5");
  if (title) title.textContent = isNew ? "Crear fuente" : "Editar fuente";
  if (badge) {
    badge.textContent = isNew ? "Nueva" : "Edición";
    badge.className = isNew ? "badge text-bg-primary" : "badge text-bg-secondary";
  }
  if (hint) {
    hint.innerHTML = isNew
      ? "Escriba clave y nombre; luego <strong>Guardar fuente</strong>."
      : "Está editando una fuente existente. Guarde para aplicar cambios, o pulse <strong>+ Crear fuente</strong> para empezar una nueva.";
  }
  if (saveBtn) {
    saveBtn.textContent = isNew ? "Guardar fuente nueva" : "Guardar cambios";
    saveBtn.classList.toggle("btn-primary", true);
    saveBtn.classList.toggle("btn-outline-primary", false);
  }
  if (formHost) {
    formHost.classList.toggle("vg-admin-form--new", isNew);
    formHost.classList.toggle("vg-admin-form--edit", !isNew);
  }
}

function clearAdminSourceForm({ focus = true } = {}) {
  if ($("vgAdmKey")) {
    $("vgAdmKey").value = "";
    $("vgAdmKey").readOnly = false;
  }
  if ($("vgAdmName")) $("vgAdmName").value = "";
  if ($("vgAdmPublisher")) $("vgAdmPublisher").value = "";
  if ($("vgAdmUrl")) $("vgAdmUrl").value = "";
  if ($("vgAdmPolicy")) $("vgAdmPolicy").value = "calendar";
  if ($("vgAdmFreq")) $("vgAdmFreq").value = "ANNUAL";
  if ($("vgAdmMonth")) $("vgAdmMonth").value = "5";
  if ($("vgAdmDay")) $("vgAdmDay").value = "1";
  if ($("vgAdmReqTemp")) $("vgAdmReqTemp").checked = true;
  if ($("vgAdmLinkSource")) $("vgAdmLinkSource").value = "";
  setAdminFormMode("new");
  syncAdminPolicyUi();
  renderAdminConsumersList();
  if (focus) {
    $("vgAdmKey")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    window.setTimeout(() => $("vgAdmKey")?.focus(), 200);
  }
}

function fillAdminFormFromSource(key) {
  const src = _sourcesByKey[key];
  if (!src || !$("vgAdmKey")) return;
  $("vgAdmKey").value = src.source_key || "";
  $("vgAdmKey").readOnly = true;
  if ($("vgAdmName")) $("vgAdmName").value = src.source_name || "";
  if ($("vgAdmPublisher")) $("vgAdmPublisher").value = src.publisher || "";
  if ($("vgAdmUrl")) $("vgAdmUrl").value = src.source_url || "";
  if ($("vgAdmReqTemp")) $("vgAdmReqTemp").checked = src.requires_temporality !== false;
  const mode = (src.policy_mode || "calendar").toLowerCase();
  if ($("vgAdmPolicy")) {
    $("vgAdmPolicy").value = ["calendar", "irregular", "exempt"].includes(mode)
      ? mode
      : "calendar";
  }
  const freq = String(src.frequency_type || "ANNUAL").toUpperCase();
  if ($("vgAdmFreq")) {
    const allowed = [
      "ANNUAL",
      "BIENNIAL",
      "QUINQUENNIAL",
      "DECENNIAL",
      "QUARTERLY",
      "MONTHLY",
    ];
    $("vgAdmFreq").value = allowed.includes(freq) ? freq : "ANNUAL";
  }
  if ($("vgAdmMonth") && src.expected_release_month)
    $("vgAdmMonth").value = String(src.expected_release_month);
  if ($("vgAdmDay") && src.expected_release_day)
    $("vgAdmDay").value = String(src.expected_release_day);
  if ($("vgAdmLinkSource")) $("vgAdmLinkSource").value = key;
  setAdminFormMode("edit");
  syncAdminPolicyUi({ preserveReqTemp: true });
  renderAdminConsumersList();
}

function pulseEl(el) {
  if (!el) return;
  el.classList.remove("vg-focus-pulse");
  void el.offsetWidth;
  el.classList.add("vg-focus-pulse");
  window.setTimeout(() => el.classList.remove("vg-focus-pulse"), 1300);
}

/** Usar: abre pestaña Revisión, rellena formularios y hace scroll visible. */
function selectSource(key) {
  if (!key) return;
  setVigenciaTab("review");
  if ($("vgReviewSource")) $("vgReviewSource").value = key;
  if ($("vgEdSource")) $("vgEdSource").value = key;
  clearReviewForm();
  prefillEditionForm(key);
  fillAdminFormFromSource(key);

  const body = $("vgSourcesBody");
  body?.querySelectorAll("tr.vg-source-row-active").forEach((tr) => {
    tr.classList.remove("vg-source-row-active");
  });
  body?.querySelectorAll("button.vg-pick").forEach((btn) => {
    if (btn.getAttribute("data-key") === key) {
      btn.closest("tr")?.classList.add("vg-source-row-active");
    }
  });

  const target = $("vgActionForms") || $("vgEditionCard") || $("vgReviewCard");
  if (target) {
    target.scrollIntoView({ behavior: "smooth", block: "nearest" });
    pulseEl($("vgEditionCard") || target);
  }
  const src = _sourcesByKey[key];
  const name = src?.source_name || key;
  setMsg(`Fuente seleccionada: ${name}. Complete revisión o registre una edición abajo.`, true);
  const focusEl = $("vgEdLabel") || $("vgReviewComment");
  window.setTimeout(() => focusEl?.focus(), 280);
}

function fillSourceSelects(sources) {
  for (const id of ["vgReviewSource", "vgEdSource", "vgAdmLinkSource"]) {
    const sel = $(id);
    if (!sel) continue;
    const cur = sel.value;
    const blank =
      id === "vgAdmLinkSource"
        ? `<option value="">— Elija fuente —</option>`
        : "";
    sel.innerHTML =
      blank +
      (sources || [])
        .map(
          (s) =>
            `<option value="${escapeHtml(s.source_key)}">${escapeHtml(
              s.source_name || s.source_key
            )}</option>`
        )
        .join("");
    if (cur && [...sel.options].some((o) => o.value === cur)) sel.value = cur;
  }
  renderAdminConsumersList();
}

/** Resumen compacto; detalle solo al expandir (evita ruido de ids técnicos). */
function formatConsumersCell(consumers) {
  const list = Array.isArray(consumers) ? consumers : [];
  if (!list.length) return `<span class="text-muted">Sin vínculos</span>`;
  const nLayer = list.filter((c) => c.consumer_type === "layer").length;
  const nTable = list.filter((c) => c.consumer_type === "table").length;
  const nInd = list.filter((c) => c.consumer_type === "indicator").length;
  const parts = [];
  if (nInd) parts.push(`${nInd} indicador${nInd === 1 ? "" : "es"}`);
  if (nLayer) parts.push(`${nLayer} capa${nLayer === 1 ? "" : "s"}`);
  if (nTable) parts.push(`${nTable} tabla${nTable === 1 ? "" : "s"}`);
  const tipoLabel = (t) =>
    t === "layer" ? "capa" : t === "table" ? "tabla" : t === "indicator" ? "indicador" : t || "?";
  const items = list
    .slice()
    .sort((a, b) =>
      String(a.consumer_type).localeCompare(String(b.consumer_type)) ||
      String(a.consumer_id).localeCompare(String(b.consumer_id))
    )
    .map(
      (c) =>
        `<li><span class="text-muted">${escapeHtml(tipoLabel(c.consumer_type))}:</span> ${escapeHtml(
          c.consumer_id
        )}</li>`
    )
    .join("");
  return `<details class="vg-consumers-details">
    <summary class="vg-consumers-summary">${escapeHtml(parts.join(" · "))}</summary>
    <ul class="list-unstyled mb-0 vg-consumers">${items}</ul>
  </details>`;
}

async function loadSources() {
  const { res, data } = await adminFetch("/api/vigencia/sources");
  if (!res?.ok) {
    throw new Error(
      data?.detail?.message ||
        (typeof data?.detail === "string" ? data.detail : null) ||
        `HTTP ${res?.status}`
    );
  }
  const sources = data.sources || [];
  _sourcesByKey = {};
  for (const s of sources) {
    if (s?.source_key) _sourcesByKey[s.source_key] = s;
  }
  fillSourceSelects(sources);
  const body = $("vgSourcesBody");
  if (!body) return sources;
  if (!sources.length) {
    body.innerHTML = `<tr><td colspan="8" class="text-muted px-3">Sin fuentes en el catálogo.</td></tr>`;
    return sources;
  }
  body.innerHTML = sources
    .map((s) => {
      const ed = s.active_edition || {};
      const st = s.status || s.freshness?.status || "—";
      const next = s.next_review_at || s.freshness?.next_review_at || "—";
      const hint =
        st === "REVIEW_REQUIRED"
          ? `La fecha de revisión (${escapeHtml(String(next))}) ya pasó; conviene comprobar si hay edición más reciente.`
          : escapeHtml(s.status_reason || "");
      const consumers = Array.isArray(s.consumers) ? s.consumers : [];
      const consumersHtml = formatConsumersCell(consumers);
      return `<tr>
        <td>
          <div class="fw-semibold">${escapeHtml(s.source_name || s.source_key)}</div>
          <div class="text-muted">${escapeHtml(s.source_key)}</div>
          <div class="small text-muted">${escapeHtml(policySummary(s))}</div>
        </td>
        <td><span class="${badgeClass(st)}">${escapeHtml(statusLabel(st))}</span>
          <div class="small text-muted">${hint}</div>
        </td>
        <td class="small">${consumersHtml}</td>
        <td>${escapeHtml(ed.edition_label || "—")}</td>
        <td>${escapeHtml(ed.reference_period_label || "—")}</td>
        <td>${escapeHtml(ed.publication_date || "—")}</td>
        <td>${escapeHtml(String(next))}</td>
        <td class="text-nowrap">
          <button type="button" class="btn btn-outline-secondary btn-sm py-0 vg-pick" data-key="${escapeHtml(
            s.source_key
          )}">Usar</button>
        </td>
      </tr>`;
    })
    .join("");
  body.querySelectorAll(".vg-pick").forEach((btn) => {
    btn.addEventListener("click", () => selectSource(btn.getAttribute("data-key")));
  });
  return sources;
}

async function loadHistory() {
  const { res, data } = await adminFetch("/api/admin/vigencia/history?limit=40");
  const body = $("vgHistoryBody");
  if (!body) return;
  if (!res?.ok) {
    body.innerHTML = `<tr><td colspan="4" class="text-danger px-3">No se pudo cargar el historial</td></tr>`;
    return;
  }
  const rows = data.reviews || [];
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="4" class="text-muted px-3">Sin revisiones aún.</td></tr>`;
    return;
  }
  body.innerHTML = rows
    .map(
      (r) => `<tr>
      <td>${escapeHtml(String(r.created_at || "").replace("T", " ").slice(0, 19))}</td>
      <td>${escapeHtml(r.source_key)}</td>
      <td>${escapeHtml(r.action)}</td>
      <td>${escapeHtml(r.comment || r.evidence_url || "—")}</td>
    </tr>`
    )
    .join("");
}

async function confirmReview() {
  const source_key = ($("vgReviewSource")?.value || "").trim();
  if (!source_key) {
    setMsg("Elija una fuente.", false);
    return;
  }
  if (
    !confirm(
      "¿Confirmar que revisó la fuente y no hay una edición más reciente disponible?\nEsto no cambia los datos cargados."
    )
  ) {
    return;
  }
  const { res, data } = await adminFetch("/api/admin/vigencia/reviews", {
    method: "POST",
    body: JSON.stringify({
      source_key,
      comment: ($("vgReviewComment")?.value || "").trim() || null,
      evidence_url: ($("vgReviewUrl")?.value || "").trim() || null,
    }),
  });
  if (!res?.ok) {
    setMsg(
      data?.detail?.message ||
        (typeof data?.detail === "string" ? data.detail : null) ||
        "No se pudo registrar la revisión",
      false
    );
    return;
  }
  setMsg("Revisión confirmada. Próxima fecha de revisión recalculada.", true);
  clearReviewForm();
  await loadSources();
  await loadHistory();
}

async function registerEdition() {
  const source_key = ($("vgEdSource")?.value || "").trim();
  const edition_label = ($("vgEdLabel")?.value || "").trim();
  if (!source_key || !edition_label) {
    setMsg("Fuente y edición/corte son obligatorios.", false);
    return;
  }
  const pending = !!$("vgEdPending")?.checked;
  const { res, data } = await adminFetch("/api/admin/vigencia/editions", {
    method: "POST",
    body: JSON.stringify({
      source_key,
      edition_label,
      reference_period_label: ($("vgEdPeriod")?.value || "").trim() || null,
      publication_date: ($("vgEdPub")?.value || "").trim() || null,
      source_url: ($("vgEdUrl")?.value || "").trim() || null,
      temporal_notes: ($("vgEdNotes")?.value || "").trim() || null,
      pending_incorporation: pending,
      activate: !pending,
    }),
  });
  if (!res?.ok) {
    setMsg(
      data?.detail?.message ||
        (typeof data?.detail === "string" ? data.detail : null) ||
        "No se pudo registrar la edición",
      false
    );
    return;
  }
  setMsg(
    pending
      ? "Edición posterior registrada (pendiente de incorporar)."
      : "Edición registrada y activada.",
    true
  );
  clearEditionForm();
  await loadSources();
  await loadHistory();
}

function renderAdminConsumersList() {
  const host = $("vgAdmConsumersList");
  const key = ($("vgAdmLinkSource")?.value || "").trim();
  if (!host) return;
  if (!key) {
    host.innerHTML = `<span class="text-muted">Elija una fuente para ver vínculos.</span>`;
    return;
  }
  const src = _sourcesByKey[key];
  const consumers = Array.isArray(src?.consumers) ? src.consumers : [];
  if (!consumers.length) {
    host.innerHTML = `<span class="text-muted">Sin productos vinculados.</span>`;
    return;
  }
  const tipo = (t) =>
    t === "layer" ? "capa" : t === "table" ? "tabla" : t === "indicator" ? "indicador" : t;
  host.innerHTML = `<ul class="list-unstyled mb-0">${consumers
    .map((c) => {
      const nice = consumerLabel(c.consumer_type, c.consumer_id);
      return `<li class="d-flex justify-content-between align-items-center gap-2 py-1 border-bottom">
        <span><span class="text-muted">${escapeHtml(tipo(c.consumer_type))}:</span>
          ${escapeHtml(nice)}</span>
        <button type="button" class="btn btn-outline-danger btn-sm py-0 vg-adm-unlink"
          data-key="${escapeHtml(key)}"
          data-type="${escapeHtml(c.consumer_type)}"
          data-id="${escapeHtml(c.consumer_id)}">Quitar</button>
      </li>`;
    })
    .join("")}</ul>`;
  host.querySelectorAll(".vg-adm-unlink").forEach((btn) => {
    btn.addEventListener("click", () => {
      void unlinkConsumerAdmin(
        btn.getAttribute("data-key"),
        btn.getAttribute("data-type"),
        btn.getAttribute("data-id")
      );
    });
  });
}

function syncAdminPolicyUi(opts = {}) {
  const mode = ($("vgAdmPolicy")?.value || "calendar").trim();
  const freq = ($("vgAdmFreq")?.value || "ANNUAL").trim().toUpperCase();
  const freqWrap = $("vgAdmFreqWrap");
  const calWrap = $("vgAdmCalendarWrap");
  const hint = $("vgAdmCalendarHint");
  const showFreq = mode === "calendar";
  const showCal = mode === "calendar" && _CAL_FIXED.has(freq);
  if (freqWrap) freqWrap.classList.toggle("d-none", !showFreq);
  if (calWrap) calWrap.classList.toggle("d-none", !showCal);
  if (hint) {
    hint.textContent = showCal
      ? "Mes y día del ciclo esperado (p. ej. DENUE anual → mayo 1; CPV decenal → marzo 1)."
      : freq === "MONTHLY" || freq === "QUARTERLY"
        ? "La próxima revisión se calcula desde la fecha de publicación o de la última revisión."
        : "";
  }
  if (!opts.preserveReqTemp && $("vgAdmReqTemp")) {
    if (mode === "exempt") $("vgAdmReqTemp").checked = false;
    else if (mode === "calendar") $("vgAdmReqTemp").checked = true;
  }
}

async function saveSourceAdmin() {
  const source_key = ($("vgAdmKey")?.value || "").trim();
  const source_name = ($("vgAdmName")?.value || "").trim();
  if (!source_key || !source_name) {
    setMsg("Clave y nombre de la fuente son obligatorios.", false);
    return;
  }
  const policy_mode = ($("vgAdmPolicy")?.value || "calendar").trim();
  let frequency_type = ($("vgAdmFreq")?.value || "ANNUAL").trim().toUpperCase();
  if (policy_mode === "irregular") frequency_type = "IRREGULAR";
  if (policy_mode === "exempt") frequency_type = "NONE";
  const useCalendarDate =
    policy_mode === "calendar" && _CAL_FIXED.has(frequency_type);
  const body = {
    source_key,
    source_name,
    publisher: ($("vgAdmPublisher")?.value || "").trim() || null,
    source_url: ($("vgAdmUrl")?.value || "").trim() || null,
    requires_temporality: !!$("vgAdmReqTemp")?.checked,
    policy_mode,
    frequency_type,
    expected_release_month: useCalendarDate
      ? parseInt($("vgAdmMonth")?.value || "5", 10) || 5
      : null,
    expected_release_day: useCalendarDate
      ? parseInt($("vgAdmDay")?.value || "1", 10) || 1
      : frequency_type === "MONTHLY" || frequency_type === "QUARTERLY"
        ? parseInt($("vgAdmDay")?.value || "1", 10) || 1
        : null,
  };
  const { res, data } = await adminFetch("/api/admin/vigencia/sources", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!res?.ok) {
    setMsg(
      data?.detail?.message ||
        (typeof data?.detail === "string" ? data.detail : null) ||
        "No se pudo guardar la fuente",
      false
    );
    return;
  }
  setMsg(`Fuente «${source_key}» guardada.`, true);
  await loadSources();
  if ($("vgAdmLinkSource")) $("vgAdmLinkSource").value = source_key;
  fillAdminFormFromSource(source_key);
}

async function linkConsumerAdmin() {
  const source_key = ($("vgAdmLinkSource")?.value || "").trim();
  const consumer_type = ($("vgAdmConsType")?.value || "").trim();
  const consumer_id = ($("vgAdmConsId")?.value || "").trim();
  if (!source_key || !consumer_type || !consumer_id) {
    setMsg("Elija fuente, tipo y un producto del listado.", false);
    return;
  }
  const { res, data } = await adminFetch("/api/admin/vigencia/consumers", {
    method: "POST",
    body: JSON.stringify({ source_key, consumer_type, consumer_id }),
  });
  if (!res?.ok) {
    setMsg(
      data?.detail?.message ||
        (typeof data?.detail === "string" ? data.detail : null) ||
        "No se pudo vincular",
      false
    );
    return;
  }
  setMsg(`Vinculado ${consumer_type}:${consumer_id} → ${source_key}.`, true);
  fillConsumerProductSelect();
  await loadSources();
  if ($("vgAdmLinkSource")) $("vgAdmLinkSource").value = source_key;
  renderAdminConsumersList();
}

async function unlinkConsumerAdmin(source_key, consumer_type, consumer_id) {
  const { res, data } = await adminFetch("/api/admin/vigencia/consumers", {
    method: "DELETE",
    body: JSON.stringify({ source_key, consumer_type, consumer_id }),
  });
  if (!res?.ok) {
    setMsg(
      data?.detail?.message ||
        (typeof data?.detail === "string" ? data.detail : null) ||
        "No se pudo quitar el vínculo",
      false
    );
    return;
  }
  setMsg("Vínculo eliminado.", true);
  await loadSources();
  if ($("vgAdmLinkSource")) $("vgAdmLinkSource").value = source_key;
  renderAdminConsumersList();
}

function consumerLabel(type, id) {
  const list = _consumerOptions[type] || [];
  const hit = list.find((o) => o.id === id);
  if (hit?.label && hit.label !== id) return `${hit.label} (${id})`;
  return id;
}

function fillConsumerProductSelect() {
  const sel = $("vgAdmConsId");
  if (!sel || sel.tagName !== "SELECT") return;
  const type = ($("vgAdmConsType")?.value || "indicator").trim();
  const opts = _consumerOptions[type] || [];
  const tipoTxt =
    type === "layer" ? "capa" : type === "table" ? "tabla" : "indicador";
  const hint = $("vgAdmConsHint");
  if (hint) {
    hint.textContent = opts.length
      ? `${opts.length} ${tipoTxt}${opts.length === 1 ? "" : "s"} disponible${opts.length === 1 ? "" : "s"}.`
      : `No hay ${tipoTxt}s publicados para listar.`;
  }
  sel.innerHTML =
    `<option value="">— Elija un ${tipoTxt} —</option>` +
    opts
      .map((o) => {
        const shown =
          o.label && o.label !== o.id
            ? `${o.label} (${o.id})`
            : o.id;
        return `<option value="${escapeHtml(o.id)}">${escapeHtml(shown)}</option>`;
      })
      .join("");
}

async function hydrateConsumerOptions() {
  const indicators = [];
  const layers = [];
  const tablesMap = new Map();
  try {
    const { res, data } = await adminFetch("/api/indicators/admin/catalog");
    const inds = res?.ok ? data?.catalog?.indicators || data?.indicators || [] : [];
    for (const i of inds) {
      const id = String(i?.id || "").trim();
      if (!id) continue;
      indicators.push({
        id,
        label: String(i.label || i.nombre || i.title || id).trim() || id,
      });
    }
  } catch {
    /* opcional */
  }
  try {
    const { res, data } = await adminFetch("/api/visor/admin/layers");
    const list = res?.ok ? data?.layers || [] : [];
    for (const L of list) {
      const id = String(L?.layer_id || L?.id || "").trim();
      if (!id) continue;
      const label = String(L?.label || L?.title || L?.name || id).trim() || id;
      layers.push({ id, label });
      const table = String(L?.data?.table || L?.table || "").trim();
      if (table && !tablesMap.has(table)) {
        tablesMap.set(table, label !== id ? `${table} · ${label}` : table);
      }
    }
  } catch {
    /* opcional */
  }
  const byId = (a, b) =>
    a.label.localeCompare(b.label, "es") || a.id.localeCompare(b.id);
  _consumerOptions = {
    indicator: indicators.sort(byId),
    layer: layers.sort(byId),
    table: [...tablesMap.entries()]
      .map(([id, label]) => ({ id, label }))
      .sort(byId),
  };
  fillConsumerProductSelect();
}

export async function enterVigenciaStudioDashboard() {
  const welcome = $("vgWelcome");
  const u = getAdminUser();
  if (welcome && u) {
    welcome.textContent = `Sesión: ${u.username || "admin"}${
      u.cve_ent ? ` · ${u.entidad || u.instancia_clave || ""} (${u.cve_ent})` : ""
    }`;
  }
  // Fuentes e historial en paralelo (antes eran 2 round-trips seguidos).
  await Promise.all([loadSources(), loadHistory()]);
  void hydrateConsumerOptions();
}

/** @type {AbortController|null} */
let _uiAbort = null;

export function teardownVigenciaStudioUi() {
  try {
    _uiAbort?.abort();
  } catch {
    /* ignore */
  }
  _uiAbort = null;
  _uiBound = false;
}

export function bindVigenciaStudioUi() {
  teardownVigenciaStudioUi();
  _uiBound = true;
  _uiAbort = new AbortController();
  const signal = _uiAbort.signal;
  const on = (id, type, fn) => {
    $(id)?.addEventListener(type, fn, { signal });
  };
  on("vgRefreshBtn", "click", () => {
    void enterVigenciaStudioDashboard().catch((err) =>
      setMsg(err?.message || "Error", false)
    );
  });
  on("vgTabBtnReview", "click", () => setVigenciaTab("review"));
  on("vgTabBtnAdmin", "click", () => setVigenciaTab("admin"));
  on("vgTabBtnBanner", "click", () => setVigenciaTab("banner"));
  on("vgBannerSaveBtn", "click", () => void saveBannerSettingsForm());
  on("vgBannerReloadBtn", "click", () => void loadBannerSettingsForm());
  on("vgReviewBtn", "click", () => void confirmReview());
  on("vgEdBtn", "click", () => void registerEdition());
  on("vgEdSource", "change", () => {
    prefillEditionForm(($("vgEdSource")?.value || "").trim());
  });
  on("vgReviewSource", "change", () => {
    clearReviewForm();
  });
  on("vgAdmPolicy", "change", () => syncAdminPolicyUi());
  on("vgAdmFreq", "change", () => syncAdminPolicyUi({ preserveReqTemp: true }));
  on("vgAdmSaveSourceBtn", "click", () => void saveSourceAdmin());
  on("vgAdmNewSourceBtn", "click", () => clearAdminSourceForm({ focus: true }));
  on("vgAdmClearFormBtn", "click", () => clearAdminSourceForm({ focus: true }));
  on("vgAdmLinkBtn", "click", () => void linkConsumerAdmin());
  on("vgAdmConsType", "change", () => fillConsumerProductSelect());
  on("vgAdmLinkSource", "change", () => {
    const key = ($("vgAdmLinkSource")?.value || "").trim();
    if (key) fillAdminFormFromSource(key);
    else clearAdminSourceForm({ focus: false });
  });
  setVigenciaTab("review");
  setAdminFormMode("new");
  syncAdminPolicyUi();
}

async function initStandalone() {
  bindVigenciaStudioUi();
  const ids = {
    ...studioIdsFromPrefix("vg"),
    nav: "vgStudioNav",
  };
  const shell = createStudioShell(ids, {
    activeNav: "vigencia",
    onEnterDashboard: () => enterVigenciaStudioDashboard(),
  });
  await shell.boot();
}

// Solo arranque standalone (página propia). En Studio v2 monta el módulo.
if (
  document.getElementById("vgLoginForm") &&
  !document.getElementById("gs2StudioMount")
) {
  void initStandalone();
}
