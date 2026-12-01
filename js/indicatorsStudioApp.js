/**
 * Indicators Studio — wizard admin del catálogo de indicadores (Fase 11).
 * Reutiliza la sesión JWT de Visor Studio (studioShell).
 */
import { adminFetch } from "./visorAdminAuth.js";
import { resetIndicatorsCatalogCache } from "./indicatorCatalog.js";
import { resetPresentationPresetsCache } from "./presentationPresets.js";
import {
  createStudioShell,
  studioIdsFromPrefix,
} from "./studioShell.js";
import {
  INDICATORS_WIZARD_STEPS,
  createNumberedWizardController,
} from "./indicatorsWizardSteps.js";
import {
  addMetricRow,
  buildCoreContractFromForm,
  buildRefreshMold,
  coreContractFromBundle,
  emptyMetricRow,
  fieldsFromCoreMetrics,
  metricsFromCatalogEntry,
  metricsFromCoreBundle,
  renderMetricsEditor,
  syncMetricsFromDom,
  validateCoreContractStep,
} from "./indicatorsStudioCoreContract.js";
import {
  bindNestBirthUi,
  confirmPublishWithoutNest,
  hydrateNestBirthSelect,
  nestBirthBlockHtml,
} from "./vigenciaNestBirth.js";

const $ = (id) => document.getElementById(id);

/** Nombre libre → clave interna válida (minúsculas, números y _). */
function slugifyClave(text, maxLen = 48) {
  let s = String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (s && !/^[a-z]/.test(s)) s = `v_${s}`;
  return s.slice(0, maxLen).replace(/_+$/g, "");
}

let _meta = null;
let _catalog = null;
let _editingId = null;
/** @type {Array<any>} */
let _coreList = [];
/** @type {"core"|"menu"} */
let _workspace = "core";
/** @type {string|null} */
let _editingCoreClave = null;
/** @type {any} */
let _pickedCoreBundle = null;
/** @type {Map<string, {enabled:boolean, has_data:boolean, rows:number, error:string|null}>} */
let _statusById = new Map();
let _coreLinks = new Set();
let _previewTimer = 0;
let _previewSeq = 0;

function publicationCoreKey(ind) {
  if (!ind || typeof ind !== "object") return "";
  const amigo = ind.amigo && typeof ind.amigo === "object" ? ind.amigo : {};
  const mold = ind.refresh_mold || amigo.mold || {};
  return String(
    ind.core_indicator_key ||
      ind.core_indicator_key ||
      amigo.core_clave ||
      amigo.core_clave ||
      mold.core_clave ||
      mold.core_clave ||
      ""
  ).trim();
}

function matchCoreClaveInList(candidates) {
  const list = _coreList || [];
  for (const raw of candidates || []) {
    const k = String(raw || "").trim();
    if (!k) continue;
    const hit = list.find((c) => c.clave === k);
    if (hit) return hit.clave;
  }
  return "";
}

function inferCoreClaveFromPublication(ind) {
  const id = String(ind?.id || $("fId")?.value || "").trim();
  const label = String(ind?.label || $("fLabel")?.value || "")
    .trim()
    .toLowerCase();
  const explicit = publicationCoreKey(ind);
  const stripped = id.replace(/^[a-z]+_/, "");
  const fromList = matchCoreClaveInList([explicit, id, stripped]);
  if (fromList) return fromList;
  if (explicit) return explicit;
  if (label) {
    const byName = (_coreList || []).find(
      (c) => String(c.nombre || "").trim().toLowerCase() === label
    );
    if (byName) return byName.clave;
  }
  return stripped || id || "";
}

async function resolveCoreClaveFromMoldSpec(templateId) {
  const tid = String(templateId || "").trim();
  if (!tid) return "";
  try {
    const { res, data } = await adminFetch(
      `/api/amigo/admin/mold-spec/${encodeURIComponent(tid)}`,
      { clearOn401: false }
    );
    if (!res?.ok) return "";
    return String(data?.spec?.core_clave || data?.core_clave || "").trim();
  } catch {
    return "";
  }
}

async function hydratePublicationCoreLink(ind) {
  const pub = ind || (_catalog?.indicators || []).find((x) => x.id === _editingId) || {
    id: $("fId")?.value || "",
    label: $("fLabel")?.value || "",
  };
  let key = inferCoreClaveFromPublication(pub);
  const listed = matchCoreClaveInList([key]);
  if (!listed && pub.id) {
    const fromSpec = await resolveCoreClaveFromMoldSpec(pub.id);
    if (fromSpec) key = fromSpec;
  }
  if (!key) return "";
  fillCorePickSelect(key);
  await refreshCorePickSummary();
  return key;
}

const wizardNav = createNumberedWizardController({
  steps: INDICATORS_WIZARD_STEPS,
  initialStep: 1,
});

function coreFormIds() {
  return {
    coreClave: $("fCoreClave"),
    nombre: $("fCoreNombre"),
    tema: $("fCoreTema"),
    descripcion: $("fCoreDescripcion"),
  };
}
/** Campos del formulario visibles según preset. */
const PRESET_FORM = {
  horizontal_bars: {
    fields: ["sort_by", "bar_metrics", "ranking", "ranking_size", "bar_colors", "bar_colors_series"],
    hint: "Barras por municipio. Marque qué valores se dibujan (p. ej. varios años) y cuántos municipios ver arriba y abajo.",
  },
  ranking_dual_bars: {
    fields: ["sort_by", "bar_metrics", "ranking", "ranking_size", "bar_colors", "bar_colors_series"],
    hint: "Barras por municipio. Marque qué valores se dibujan (p. ej. varios años) y cuántos municipios ver arriba y abajo.",
  },
  ranking_with_rates_table: {
    fields: ["sort_by", "bar_metrics", "ranking_size", "bar_colors", "bar_colors_simple"],
    hint: "Barras a la izquierda y columnas de detalle a la derecha.",
  },
  entity_bars_municipal_table: {
    fields: [
      "sort_by",
      "ranking_size",
      "entity_context",
      "bar_colors",
      "bar_colors_simple",
    ],
    hint:
      "Barras por entidad federativa y tabla de municipios. Opcional: barra Nacional y filas de contexto EUM / Entidad.",
  },
  multi_column_table: {
    fields: ["sort_by", "ranking_size"],
    hint: "Tabla con varias columnas. «Ordenar el ranking por» define quién queda arriba.",
  },
  vertical_bars: {
    fields: ["chart_metrics", "y_series", "bar_colors", "bar_colors_grouped"],
    hint: "Abajo, las categorías que marque; cada una con barras del país, el estado y/o el municipio.",
  },
  chartjs_grouped_bars: {
    fields: ["chart_metrics", "y_series", "bar_colors", "bar_colors_grouped"],
    hint: "Abajo, las categorías que marque; cada una con barras del país, el estado y/o el municipio.",
  },
  analfabetismo_composite: {
    fields: ["sort_by", "ranking_size", "bar_colors", "bar_colors_simple"],
    hint: "Vista de tres paneles (comparativo, entidades y municipios).",
  },
};

const PROFILE_LABELS = {
  ranking_municipal: "Solo municipios",
  ranking_with_national_state: "Municipios + filas del país y del estado",
  ranking_with_states: "Estados del país + municipios",
  ranking_entity_only: "Municipios + fila del estado",
  national_state_municipio: "País, estado y municipio",
};

/** Galería de tipos de gráfica: una tarjeta por familia; los alias se conservan si ya estaban. */
const PRESET_GALLERY = [
  {
    key: "horizontal",
    ids: ["horizontal_bars", "ranking_dual_bars"],
    title: "Barras horizontales",
    ideal: "Comparar municipios en uno o varios años.",
    svg: '<rect x="4" y="6" width="40" height="5" rx="1"/><rect x="4" y="15" width="30" height="5" rx="1"/><rect x="4" y="24" width="22" height="5" rx="1" class="hl"/><rect x="4" y="33" width="14" height="5" rx="1"/>',
  },
  {
    key: "rates",
    ids: ["ranking_with_rates_table"],
    title: "Barras + tabla",
    ideal: "Un valor principal con columnas de detalle al lado.",
    svg: '<rect x="4" y="6" width="22" height="5" rx="1"/><rect x="4" y="15" width="16" height="5" rx="1" class="hl"/><rect x="4" y="24" width="10" height="5" rx="1"/><rect x="32" y="6" width="24" height="3" class="t"/><rect x="32" y="15" width="24" height="3" class="t"/><rect x="32" y="24" width="24" height="3" class="t"/><rect x="32" y="33" width="24" height="3" class="t"/>',
  },
  {
    key: "entity",
    ids: ["entity_bars_municipal_table"],
    title: "Estados + municipios",
    ideal: "Ver el estado frente al país y el ranking de municipios.",
    svg: '<rect x="4" y="5" width="20" height="3" rx="1"/><rect x="4" y="11" width="16" height="3" rx="1"/><rect x="4" y="17" width="24" height="3" rx="1" class="hl"/><rect x="4" y="23" width="12" height="3" rx="1"/><rect x="4" y="29" width="18" height="3" rx="1"/><rect x="34" y="6" width="22" height="3" class="t"/><rect x="34" y="14" width="22" height="3" class="t"/><rect x="34" y="22" width="22" height="3" class="t"/><rect x="34" y="30" width="22" height="3" class="t"/>',
  },
  {
    key: "table",
    ids: ["multi_column_table"],
    title: "Tabla de varias columnas",
    ideal: "Muchos valores por municipio, sin gráfica.",
    svg: '<rect x="4" y="5" width="52" height="5" class="hl"/><rect x="4" y="13" width="52" height="3" class="t"/><rect x="4" y="19" width="52" height="3" class="t"/><rect x="4" y="25" width="52" height="3" class="t"/><rect x="4" y="31" width="52" height="3" class="t"/><rect x="22" y="5" width="1" height="30"/><rect x="39" y="5" width="1" height="30"/>',
  },
  {
    key: "vertical",
    ids: ["vertical_bars", "chartjs_grouped_bars"],
    title: "Barras verticales",
    ideal: "Comparar país, estado y municipio en varias categorías.",
    svg: '<rect x="6" y="18" width="5" height="20"/><rect x="12" y="10" width="5" height="28" class="hl"/><rect x="18" y="22" width="5" height="16" class="t"/><rect x="30" y="14" width="5" height="24"/><rect x="36" y="6" width="5" height="32" class="hl"/><rect x="42" y="20" width="5" height="18" class="t"/>',
  },
  {
    key: "special",
    ids: ["analfabetismo_composite"],
    title: "Vista especial",
    ideal: "Diseño a medida de un indicador existente.",
    onlyIfCurrent: true,
    svg: '<rect x="4" y="6" width="24" height="14" rx="2"/><rect x="32" y="6" width="24" height="14" rx="2" class="hl"/><rect x="4" y="24" width="52" height="12" rx="2" class="t"/>',
  },
];

function applyPresetFormVisibility() {
  const preset = $("fPreset")?.value || "multi_column_table";
  const conf = PRESET_FORM[preset] || { fields: ["sort_by"], hint: "" };
  const show = new Set(conf.fields || []);
  document.querySelectorAll("[data-studio-field]").forEach((node) => {
    const key = node.getAttribute("data-studio-field");
    if (key === "handler") return;
    const on = show.has(key);
    node.classList.toggle("d-none", !on);
  });
  const hint = $("indStudioPresetHint");
  if (hint) hint.textContent = conf.hint || "Elija el diseño visual.";
  refreshFieldKeySelects(true);
  renderSeriesColorPickers();
  renderPresetGallery();
  syncProfileForPreset();
  if (wizardNav.getStep() === 4) {
    document.querySelectorAll('[data-wizard-step="4"]').forEach((panel) => {
      if (panel.getAttribute("data-studio-field") === "bar_colors") return;
      panel.classList.remove("d-none");
    });
  }
}

function allowedProfilesFor(template) {
  const p = (_meta?.presets || []).find((x) => x.id === template);
  return Array.isArray(p?.response_profiles) ? p.response_profiles : [];
}

function renderPresetGallery() {
  const host = $("indStudioPresetGallery");
  const sel = $("fPreset");
  if (!host || !sel) return;
  const current = sel.value;
  const available = new Set([...sel.options].map((o) => o.value));
  host.innerHTML = "";
  for (const fam of PRESET_GALLERY) {
    const ids = fam.ids.filter((id) => available.has(id));
    if (!ids.length) continue;
    const isCurrent = ids.includes(current);
    if (fam.onlyIfCurrent && !isCurrent) continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ind-studio-gallery__card${isCurrent ? " is-active" : ""}`;
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", isCurrent ? "true" : "false");
    btn.dataset.family = fam.key;
    btn.innerHTML = `<svg viewBox="0 0 60 42" class="ind-studio-gallery__svg" aria-hidden="true">${fam.svg}</svg>
      <span class="ind-studio-gallery__title">${escapeHtml(fam.title)}</span>
      <span class="ind-studio-gallery__ideal">${escapeHtml(fam.ideal)}</span>`;
    btn.addEventListener("click", () => {
      if (ids.includes(sel.value)) return;
      sel.value = ids[0];
      sel.dispatchEvent(new Event("change"));
    });
    host.append(btn);
  }
}

/** El perfil de datos se deduce de la gráfica; solo se pregunta si hay más de una opción. */
function syncProfileForPreset() {
  const profSel = $("fProfile");
  if (!profSel) return;
  const template = $("fPreset")?.value || "";
  const known = new Set([...profSel.options].map((o) => o.value));
  const allowed = allowedProfilesFor(template).filter((p) => known.has(p));
  if (allowed.length && !allowed.includes(profSel.value)) profSel.value = allowed[0];
  const host = $("indStudioProfileChoice");
  if (!host) return;
  if (allowed.length <= 1) {
    host.innerHTML = "";
    return;
  }
  host.innerHTML = `<label class="form-label small mb-1 d-block">¿Qué filas incluye?</label>
    <div class="d-flex flex-wrap gap-3">${allowed
      .map(
        (p) => `<label class="form-check-label small"><input type="radio" class="form-check-input me-1"
          name="indStudioProfileRadio" value="${escapeHtml(p)}" ${p === profSel.value ? "checked" : ""} />
          ${escapeHtml(PROFILE_LABELS[p] || p)}</label>`
      )
      .join("")}</div>`;
  host.querySelectorAll('input[name="indStudioProfileRadio"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      profSel.value = radio.value;
      scheduleLivePreview();
    });
  });
}

/** Casillas visibles que reflejan los <select multiple> ocultos (evita Ctrl+clic). */
function renderMultiChecklists() {
  const fields = parseFieldsText($("fFields")?.value || "");
  const labelOf = (k) => fields.find((f) => f.key === k)?.label || k;
  document.querySelectorAll(".ind-studio-checklist[data-multi-for]").forEach((host) => {
    const sel = $(host.getAttribute("data-multi-for"));
    if (!sel) return;
    host.innerHTML = "";
    const opts = [...sel.options];
    if (!opts.length) {
      host.innerHTML = '<span class="small text-muted">Primero agregue columnas en el paso 3.</span>';
      return;
    }
    opts.forEach((opt) => {
      const lab = document.createElement("label");
      lab.className = "form-check-label small ind-studio-checklist__item";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "form-check-input me-1";
      cb.checked = opt.selected;
      cb.addEventListener("change", () => {
        opt.selected = cb.checked;
        sel.dispatchEvent(new Event("change"));
      });
      lab.append(cb, document.createTextNode(labelOf(opt.value)));
      host.append(lab);
    });
  });
}

function onEnterWizardStep(step) {
  if (step === 2) {
    const current = ($("fCorePick")?.value || "").trim();
    if (current) {
      fillCorePickSelect(current);
      void refreshCorePickSummary();
    } else {
      void hydratePublicationCoreLink();
    }
  }
  if (step === 4) {
    applyPresetFormVisibility();
    ensurePresetMetricDefaults();
  }
  if (step === 6) {
    renderReviewSummary();
    void loadViewHistory();
  }
  if (step === 3) {
    syncFieldsTextareaFromEditor();
    renderFieldsEditor(parseFieldsText($("fFields")?.value || ""));
  }
  const showPreview = step >= 3;
  $("indStudioLivePreviewCard")?.classList.toggle("d-none", !showPreview);
  if (showPreview) void ensurePreviewMunicipios();
  if (step === 4 || step === 6) scheduleLivePreview(50);
}

function renderWizardChrome() {
  wizardNav.renderChrome({
    host: $("indStudioSteps"),
    hintEl: $("indStudioStepHint"),
    backBtn: $("indStudioWizardBack"),
    nextBtn: $("indStudioWizardNext"),
    onGoto: (target) => {
      wizardNav.tryGoTo(target, {
        validateStep: validateWizardStep,
        onBlocked: (err) => showErr($("indStudioFormError"), err),
        onClearError: () => showErr($("indStudioFormError")),
        onEnter: onEnterWizardStep,
      });
      renderWizardChrome();
    },
  });
}

function showWizardStep(step) {
  wizardNav.showStep(step, { onEnter: onEnterWizardStep });
  renderWizardChrome();
}

function readCompareBlockFromForm() {
  if (!$("fCompareEnabled")?.checked) {
    return { enabled: false };
  }
  const cmp = { enabled: true };
  const mode = ($("fCompareMode")?.value || "").trim();
  if (mode) cmp.mode = mode;
  if ($("fCompareTemporalEnable")?.checked) {
    const from = ($("fCompareTemporalFrom")?.value || "").trim();
    const to = ($("fCompareTemporalTo")?.value || "").trim();
    if (from && to) cmp.temporal = { from, to };
  }
  if ($("fCompareHabxpolFallback")?.checked) {
    cmp.habxpol_fallback = true;
  }
  return cmp;
}

function writeCompareBlockToForm(compare) {
  const c = compare && typeof compare === "object" ? compare : {};
  if ($("fCompareEnabled")) $("fCompareEnabled").checked = c.enabled === true;
  if ($("fCompareMode")) $("fCompareMode").value = c.mode || "";
  const temporal = c.temporal && typeof c.temporal === "object" ? c.temporal : {};
  const hasTemporal = Boolean(temporal.from && temporal.to);
  if ($("fCompareTemporalEnable")) $("fCompareTemporalEnable").checked = hasTemporal;
  if ($("fCompareHabxpolFallback")) {
    $("fCompareHabxpolFallback").checked = c.habxpol_fallback === true;
  }
  refreshFieldKeySelects(true);
  if ($("fCompareTemporalFrom") && temporal.from) {
    $("fCompareTemporalFrom").value = temporal.from;
  }
  if ($("fCompareTemporalTo") && temporal.to) {
    $("fCompareTemporalTo").value = temporal.to;
  }
  syncCompareAdvancedUi(Boolean(hasTemporal || c.mode || c.habxpol_fallback));
}

function syncCompareAdvancedUi(expandAdvanced = false) {
  const on = Boolean($("fCompareEnabled")?.checked);
  $("indStudioCompareAdvancedWrap")?.classList.toggle("d-none", !on);
  const temporalOn = Boolean($("fCompareTemporalEnable")?.checked);
  $("fCompareTemporalFromWrap")?.classList.toggle("d-none", !temporalOn);
  $("fCompareTemporalToWrap")?.classList.toggle("d-none", !temporalOn);
  const body = $("indStudioCompareAdvancedBody");
  const btn = $("fCompareAdvancedToggle");
  if (expandAdvanced && on && body) {
    body.classList.remove("d-none");
    btn?.setAttribute("aria-expanded", "true");
  }
}

function toggleCompareAdvancedPanel() {
  const body = $("indStudioCompareAdvancedBody");
  const btn = $("fCompareAdvancedToggle");
  if (!body || !btn) return;
  body.classList.toggle("d-none");
  btn.setAttribute("aria-expanded", String(!body.classList.contains("d-none")));
}

function compareAdvancedReviewHtml() {
  if (!$("fCompareEnabled")?.checked) return "No";
  const parts = ["Habilitado (Analítica)"];
  const mode = ($("fCompareMode")?.value || "").trim();
  if (mode) parts.push(`modo ${mode}`);
  if ($("fCompareTemporalEnable")?.checked) {
    const from = ($("fCompareTemporalFrom")?.value || "").trim();
    const to = ($("fCompareTemporalTo")?.value || "").trim();
    if (from && to) parts.push(`variación ${from} → ${to}`);
  }
  if ($("fCompareHabxpolFallback")?.checked) parts.push("fallback hab/policía");
  return escapeHtml(parts.join(" · "));
}

function validateWizardStep(step) {
  if (step === 1) {
    const id = $("fId")?.value?.trim() || "";
    if (!($("fLabel")?.value || "").trim()) return "Escriba el nombre que verá el usuario en el menú.";
    if (!_editingId && !/^[a-z][a-z0-9_]*$/.test(id)) {
      return "La clave interna solo admite minúsculas, números y _ (y debe empezar con letra).";
    }
    if (!_editingId && (_catalog?.indicators || []).some((x) => x.id === id)) {
      return `Ya existe otro indicador con la clave «${id}». Cámbiela en «Clave interna».`;
    }
    if (!($("fGroup")?.value || "").trim()) return "Elija en qué parte del menú aparece.";
  }
  if (step === 2) {
    let key = ($("fCorePick")?.value || "").trim();
    if (!key) {
      key = inferCoreClaveFromPublication(
        (_catalog?.indicators || []).find((x) => x.id === _editingId)
      );
      if (key) fillCorePickSelect(key);
    }
    if (!key) return "Elija el indicador con sus valores. Si no existe, créelo en «1 · Datos del indicador».";
    return "";
  }
  if (step === 3) {
    syncFieldsTextareaFromEditor();
    const fields = parseFieldsText($("fFields")?.value || "");
    if (!fields.length) return "Agregue al menos una columna (o use «Usar estos valores en la gráfica» del paso 2).";
  }
  if (step === 4) {
    if (!($("fPreset")?.value || "").trim()) return "Elija un tipo de gráfica.";
    const metrics = ensurePresetMetricDefaults();
    if (!metrics.ok) return metrics.error;
    if ($("fCompareEnabled")?.checked) {
      const sortBy = ($("fSortBy")?.value || "").trim();
      if (!sortBy) {
        return "Para el comparador municipal indique «Ordenar el ranking por».";
      }
      const coreKey = ($("fCorePick")?.value || "").trim();
      if (!coreKey) {
        return "Para el comparador municipal elija el indicador con sus valores (paso 2).";
      }
      if ($("fCompareTemporalEnable")?.checked) {
        const from = ($("fCompareTemporalFrom")?.value || "").trim();
        const to = ($("fCompareTemporalTo")?.value || "").trim();
        if (!from || !to) {
          return "Indique métricas «desde» y «hasta» para la variación temporal del comparador.";
        }
        if (from === to) {
          return "Las métricas de variación temporal deben ser distintas.";
        }
      }
    }
  }
  if (step === 6 && $("fCompareEnabled")?.checked) {
    syncFieldsTextareaFromEditor();
    const fields = parseFieldsText($("fFields")?.value || "");
    if (!fields.length) {
      return "El comparador requiere al menos un campo de datos publicado.";
    }
  }
  return "";
}

function fillCorePickSelect(selected) {
  const sel = $("fCorePick");
  if (!sel) return;
  const cur = selected || sel.value || "";
  const items = [...(_coreList || [])].sort((a, b) =>
    String(a.clave || "").localeCompare(String(b.clave || ""), "es")
  );
  sel.innerHTML = '<option value="">— Elegir indicador —</option>';
  for (const c of items) {
    const opt = document.createElement("option");
    opt.value = c.clave;
    const n = c.n_metricas != null ? ` · ${c.n_metricas} valor(es)` : "";
    opt.textContent = `${c.nombre || c.clave} (${c.clave})${n}`;
    sel.append(opt);
  }
  if (cur && ![...sel.options].some((o) => o.value === cur)) {
    const opt = document.createElement("option");
    opt.value = cur;
    opt.textContent = `${cur} (vinculado a esta vista)`;
    sel.append(opt);
  }
  if (cur) sel.value = cur;
}

function coreSummaryHtml(bundle) {
  const ind = bundle?.indicator || {};
  const rows = metricsFromCoreBundle(bundle);
  if (!ind.clave && !rows.length) {
    return "No se pudo leer el indicador.";
  }
  const NIVEL_TXT = { NACIONAL: "País", ENTIDAD: "Estado", MUNICIPIO: "Municipio" };
  const mList = rows
    .map(
      (m) =>
        `<li>${escapeHtml(m.nombre || m.clave)}${m.periodo ? ` ${escapeHtml(m.periodo)}` : ""} · ${(m.niveles || [])
          .map((n) => NIVEL_TXT[n] || n)
          .join(", ")} <code class="small text-muted">${escapeHtml(m.clave)}</code></li>`
    )
    .join("");
  return `<div><strong>${escapeHtml(ind.nombre || ind.clave || "")}</strong> · ${rows.length} valor(es)<ul class="mb-0 ps-3">${
    mList || "<li class='text-muted'>Sin valores</li>"
  }</ul></div>`;
}

async function refreshCorePickSummary() {
  const host = $("indStudioCorePickSummary");
  const key = ($("fCorePick")?.value || "").trim();
  if (!host) return;
  if (!key) {
    _pickedCoreBundle = null;
    host.textContent = "Elija un indicador para ver sus valores.";
    return;
  }
  host.textContent = "Cargando valores…";
  const { res, data } = await adminFetch(`/api/amigo/admin/indicators/${encodeURIComponent(key)}`, {
    clearOn401: false,
  });
  if (!res?.ok) {
    _pickedCoreBundle = null;
    host.textContent = data?.detail?.message || `No existe el indicador «${key}». Créelo en «1 · Datos del indicador».`;
    return;
  }
  _pickedCoreBundle = data;
  host.innerHTML = coreSummaryHtml(data);
}

function applyWorkspace() {
  const isCore = _workspace === "core";
  $("indStudioWsCore")?.classList.toggle("btn-primary", isCore);
  $("indStudioWsCore")?.classList.toggle("btn-outline-secondary", !isCore);
  $("indStudioWsMenu")?.classList.toggle("btn-primary", !isCore);
  $("indStudioWsMenu")?.classList.toggle("btn-outline-secondary", isCore);
  if ($("indStudioListTitle")) {
    $("indStudioListTitle").textContent = isCore ? "Indicadores (datos)" : "Vistas en el Atlas";
  }
  if ($("indStudioNewBtn")) {
    $("indStudioNewBtn").textContent = isCore ? "+ Nuevo indicador" : "+ Nueva vista";
  }
  $("indStudioCopyBtn")?.classList.toggle("d-none", isCore || !_editingId);
  if (isCore) {
    $("indStudioForm")?.classList.add("d-none");
    const hasCore = Boolean(_editingCoreClave) || $("fCoreClave")?.value;
    const showingCore = !$("indStudioCoreForm")?.classList.contains("d-none");
    if (!showingCore && !hasCore) {
      $("indStudioCoreForm")?.classList.add("d-none");
      $("indStudioFormEmpty")?.classList.remove("d-none");
    }
  } else {
    $("indStudioCoreForm")?.classList.add("d-none");
    const showingPub = !$("indStudioForm")?.classList.contains("d-none");
    if (!showingPub) {
      $("indStudioFormEmpty")?.classList.remove("d-none");
    }
  }
  renderList();
}

function setSideTab(name) {
  const target = ["list", "versions", "audit"].includes(name) ? name : "list";
  document.querySelectorAll("[data-side-tab]").forEach((tab) => {
    const on = tab.dataset.sideTab === target;
    tab.classList.toggle("is-active", on);
    tab.setAttribute("aria-selected", on ? "true" : "false");
  });
  document.querySelectorAll("[data-side-pane]").forEach((pane) => {
    pane.classList.toggle("d-none", pane.dataset.sidePane !== target);
  });
}

function setWorkspace(mode) {
  _workspace = mode === "menu" ? "menu" : "core";
  applyWorkspace();
}

function showCoreEditor() {
  $("indStudioFormEmpty")?.classList.add("d-none");
  $("indStudioForm")?.classList.add("d-none");
  $("indStudioCoreForm")?.classList.remove("d-none");
  showErr($("indStudioCoreFormError"));
  showOk($("indStudioCoreFormOk"));
}

function hideEditors() {
  $("indStudioForm")?.classList.add("d-none");
  $("indStudioCoreForm")?.classList.add("d-none");
  $("indStudioFormEmpty")?.classList.remove("d-none");
}

function renderReviewSummary() {
  const host = $("indStudioReviewSummary");
  if (!host) return;
  syncFieldsTextareaFromEditor();
  syncMetricsFromDom();
  ensurePresetMetricDefaults();
  const fields = parseFieldsText($("fFields")?.value || "");
  const labelOf = (k) => fields.find((f) => f.key === k)?.label || k;
  const TYPE_TXT = { float: "Decimal", integer: "Entero", int: "Entero", percent: "Porcentaje", text: "Texto", string: "Texto" };
  const fieldList = fields
    .map((f) => `<li>${escapeHtml(f.label || f.key)} <span class="text-muted">(${escapeHtml(TYPE_TXT[f.type] || f.type)})</span></li>`)
    .join("");
  const bars = getMultiSelectValues($("fBarMetrics"));
  const charts = getMultiSelectValues($("fChartMetrics"));
  const presetUi = PRESET_FORM[$("fPreset")?.value || ""] || { fields: [] };
  let coreBlock = "<span class='text-muted'>Sin indicador de datos enlazado</span>";
  const pickKey = ($("fCorePick")?.value || "").trim();
  if (pickKey) {
    coreBlock = _pickedCoreBundle?.indicator
      ? escapeHtml(_pickedCoreBundle.indicator.nombre || pickKey)
      : escapeHtml(pickKey);
  }
  const selText = (id) => {
    const sel = $(id);
    return sel?.selectedOptions?.[0]?.textContent || sel?.value || "";
  };
  const fam = PRESET_GALLERY.find((g) => g.ids.includes($("fPreset")?.value || ""));
  const rows = [
    ["Nombre en el menú", escapeHtml($("fLabel")?.value || "")],
    ["Parte del menú", escapeHtml(selText("fGroup"))],
    ["Visible", $("fEnabled")?.value === "false" ? "No (borrador)" : "Sí"],
    ["Indicador (datos)", coreBlock],
    ["Tipo de gráfica", escapeHtml(fam?.title || $("fPreset")?.value || "")],
    ["Filas", escapeHtml(PROFILE_LABELS[$("fProfile")?.value] || $("fProfile")?.value || "")],
  ];
  if (presetUi.fields.includes("sort_by")) rows.push(["Ordenado por", escapeHtml(labelOf($("fSortBy")?.value || "") || "—")]);
  if (presetUi.fields.includes("bar_metrics")) rows.push(["Barras", bars.length ? escapeHtml(bars.map(labelOf).join(", ")) : "—"]);
  if (presetUi.fields.includes("chart_metrics")) rows.push(["Categorías", charts.length ? escapeHtml(charts.map(labelOf).join(", ")) : "—"]);
  rows.push(
    ["Colores", $("fColorsUseTheme")?.checked !== false ? "Paleta del Atlas" : "Personalizados"],
    [`Columnas (${fields.length})`, `<ul class="mb-0 ps-3">${fieldList || "<li class='text-muted'>Ninguna</li>"}</ul>`],
    ["Ficha técnica", $("fMetaEnabled")?.value === "false" ? "Oculta" : "Visible"],
    ["Comparador", compareAdvancedReviewHtml()],
    ["Clave interna", `<code>${escapeHtml($("fId")?.value || "")}</code>`]
  );
  host.innerHTML = `<dl class="row mb-0">${rows
    .map(([k, v]) => `<dt class="col-sm-3">${k}</dt><dd class="col-sm-9">${v}</dd>`)
    .join("")}</dl>`;
}

function fieldsEditorHtml(fields) {
  const list = fields || [];
  if (!list.length) {
    return `<p class="small text-muted mb-0">Sin columnas. Use «Usar estos valores en la gráfica» del paso 2, o «Ver columnas disponibles».</p>`;
  }
  const TYPE_TXT = { float: "Decimal", integer: "Entero", percent: "Porcentaje", text: "Texto" };
  const typeOpts = (selected) =>
    ["float", "integer", "percent", "text"]
      .map((t) => `<option value="${t}" ${t === selected ? "selected" : ""}>${TYPE_TXT[t]}</option>`)
      .join("");
  return list
    .map((f, idx) => {
      const key = escapeHtml(f.key || "");
      const column = escapeHtml(f.column || f.key || "");
      const label = escapeHtml(f.label || "");
      const type = String(f.type || "float").toLowerCase();
      const typeNorm = type === "int" || type === "number" ? "integer" : type === "string" ? "text" : type;
      return `<div class="ind-studio-field-row border rounded p-2 mb-1" data-field-idx="${idx}">
        <div class="d-flex gap-1 align-items-start">
          <div class="ind-studio-field-move d-flex flex-column gap-1">
            <button type="button" class="btn btn-outline-secondary btn-sm py-0 px-1" data-field-move="up" title="Subir">▲</button>
            <button type="button" class="btn btn-outline-secondary btn-sm py-0 px-1" data-field-move="down" title="Bajar">▼</button>
          </div>
          <div class="row g-1 flex-grow-1">
            <div class="col-md-3">
              <label class="form-label small mb-0">Clave interna</label>
              <input type="text" class="form-control form-control-sm font-monospace" data-field-key value="${key}" />
            </div>
            <div class="col-md-3">
              <label class="form-label small mb-0">Columna en la base</label>
              <input type="text" class="form-control form-control-sm font-monospace" data-field-column value="${column}" />
            </div>
            <div class="col-md-4">
              <label class="form-label small mb-0">Nombre que se muestra</label>
              <input type="text" class="form-control form-control-sm" data-field-label value="${label}" />
            </div>
            <div class="col-md-2">
              <label class="form-label small mb-0">Tipo</label>
              <select class="form-select form-select-sm" data-field-type>${typeOpts(typeNorm)}</select>
            </div>
          </div>
          <button type="button" class="btn btn-outline-danger btn-sm py-0" data-field-remove title="Quitar">×</button>
        </div>
      </div>`;
    })
    .join("");
}

function readFieldsFromEditorDom() {
  const host = $("indStudioFieldsEditor");
  if (!host) return parseFieldsText($("fFields")?.value || "");
  const defaultTable = $("fTable")?.value || "tab_municipal";
  const out = [];
  host.querySelectorAll(".ind-studio-field-row").forEach((row) => {
    const key = row.querySelector("[data-field-key]")?.value?.trim() || "";
    if (!key) return;
    const column = row.querySelector("[data-field-column]")?.value?.trim() || key;
    const label = row.querySelector("[data-field-label]")?.value?.trim() || humanizeColumnLabel(key);
    const type = row.querySelector("[data-field-type]")?.value?.trim() || "float";
    const field = { key, column, label, type, source_table: defaultTable };
    if (column !== key) field.column_aliases = [key];
    out.push(field);
  });
  return out;
}

function syncFieldsTextareaFromEditor() {
  const ta = $("fFields");
  if (!ta) return;
  const fields = readFieldsFromEditorDom();
  ta.value = fieldsToText(fields);
}

function renderFieldsEditor(fields) {
  const host = $("indStudioFieldsEditor");
  if (!host) return;
  host.innerHTML = fieldsEditorHtml(fields || []);
  host.querySelectorAll("[data-field-remove]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const row = btn.closest(".ind-studio-field-row");
      row?.remove();
      syncFieldsTextareaFromEditor();
      refreshFieldKeySelects(true);
      renderSeriesColorPickers();
      refreshColsPickerSelectedState();
    });
  });
  host.querySelectorAll("[data-field-move]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const row = btn.closest(".ind-studio-field-row");
      if (!row || !host) return;
      const dir = btn.getAttribute("data-field-move");
      if (dir === "up" && row.previousElementSibling) {
        host.insertBefore(row, row.previousElementSibling);
      } else if (dir === "down" && row.nextElementSibling) {
        host.insertBefore(row.nextElementSibling, row);
      }
      syncFieldsTextareaFromEditor();
      refreshFieldKeySelects(true);
    });
  });
  host.querySelectorAll("[data-field-key], [data-field-column], [data-field-label], [data-field-type]").forEach((el) => {
    el.addEventListener("input", () => {
      syncFieldsTextareaFromEditor();
      refreshFieldKeySelects(true);
      renderSeriesColorPickers();
      refreshColsPickerSelectedState();
    });
    el.addEventListener("change", () => {
      syncFieldsTextareaFromEditor();
      refreshFieldKeySelects(true);
      renderSeriesColorPickers();
      refreshColsPickerSelectedState();
    });
  });
}

function addEmptyFieldRow() {
  const cur = readFieldsFromEditorDom();
  const n = cur.length + 1;
  cur.push({
    key: `campo_${n}`,
    column: `campo_${n}`,
    label: `Campo ${n}`,
    type: "float",
    source_table: $("fTable")?.value || "tab_municipal",
  });
  if ($("fFields")) $("fFields").value = fieldsToText(cur);
  renderFieldsEditor(cur);
  refreshFieldKeySelects(true);
  refreshColsPickerSelectedState();
}

function showErr(el, msg) {
  if (!el) return;
  if (!msg) {
    el.classList.add("d-none");
    el.textContent = "";
    return;
  }
  el.textContent = msg;
  el.classList.remove("d-none");
}

function showOk(el, msg) {
  if (!el) return;
  if (!msg) {
    el.classList.add("d-none");
    el.textContent = "";
    return;
  }
  el.textContent = msg;
  el.classList.remove("d-none");
}

async function loadMetaAndCatalog() {
  const metaRes = await adminFetch("/api/indicators/admin/meta");
  if (!metaRes.res?.ok) throw new Error(metaRes.data?.detail?.message || "No se pudo cargar meta");
  _meta = metaRes.data;

  const catRes = await adminFetch("/api/indicators/admin/catalog");
  if (!catRes.res?.ok) throw new Error(catRes.data?.detail?.message || "No se pudo cargar catálogo");
  _catalog = catRes.data.catalog;
  _coreLinks = new Set(Object.values(catRes.data.core_links || {}));

  try {
    const coreRes = await adminFetch("/api/amigo/admin/indicators", {
      clearOn401: false,
    });
    if (coreRes.res?.ok) {
      _coreList = coreRes.data?.indicators || [];
    } else {
      _coreList = [];
    }
  } catch {
    _coreList = [];
  }

  fillSelects();
  applyWorkspace();
  void loadAuditLog();
  void loadCatalogVersions();
  void loadIndicatorsStatus();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatAuditWhen(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("es-MX", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

async function loadAuditLog() {
  const host = $("indStudioAudit");
  if (!host) return;
  host.innerHTML = '<p class="small text-muted mb-0">Cargando registro…</p>';
  const { res, data } = await adminFetch("/api/indicators/admin/audit?limit=60");
  if (!res?.ok) {
    host.innerHTML = `<p class="small text-danger mb-0">${escapeHtml(
      data?.detail?.message || "No se pudo cargar la auditoría"
    )}</p>`;
    return;
  }
  const entries = data?.entries || [];
  if (!entries.length) {
    host.innerHTML =
      '<p class="small text-muted mb-0">Sin registros aún. Al publicar, editar o eliminar un indicador quedará aquí.</p>';
    return;
  }
  host.innerHTML = `
    <p class="small text-muted mb-2 px-1">Últimas ${entries.length} de ${data?.total ?? entries.length} acciones.</p>
    <div class="table-responsive ind-studio-audit-wrap">
      <table class="table table-sm table-borderless ind-studio-audit-table mb-0">
        <thead>
          <tr>
            <th scope="col">Fecha</th>
            <th scope="col">Usuario</th>
            <th scope="col">Acción</th>
            <th scope="col">Detalle</th>
          </tr>
        </thead>
        <tbody>
          ${entries
            .map(
              (entry) => `
            <tr>
              <td class="text-nowrap">${escapeHtml(formatAuditWhen(entry.created_at))}</td>
              <td>${escapeHtml(entry.display_name || entry.username || "—")}</td>
              <td>${escapeHtml(entry.action_label || entry.action || "—")}</td>
              <td title="${escapeHtml(entry.indicator_id || "")}">${escapeHtml(
                entry.summary || entry.indicator_id || "—"
              )}</td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
}

async function loadViewHistory() {
  const host = $("indStudioViewHistory");
  if (!host) return;
  const id = _editingId;
  if (!id) {
    host.textContent = "Es una vista nueva: su historial empieza al publicarla.";
    return;
  }
  host.textContent = "Cargando historial…";
  const { res, data } = await adminFetch(
    `/api/indicators/admin/audit?limit=5&indicator_id=${encodeURIComponent(id)}`,
    { clearOn401: false }
  );
  if (id !== _editingId) return;
  if (!res?.ok) {
    host.textContent = data?.detail?.message || "No se pudo cargar el historial.";
    return;
  }
  const entries = data?.entries || [];
  if (!entries.length) {
    host.textContent = "Aún sin cambios registrados.";
    return;
  }
  host.innerHTML = `<ul class="mb-0 ps-3">${entries
    .map(
      (e) =>
        `<li>${escapeHtml(formatAuditWhen(e.created_at))} · ${escapeHtml(
          e.display_name || e.username || "—"
        )} · ${escapeHtml(e.action_label || e.action || "")}</li>`
    )
    .join("")}</ul>${
    (data?.total || 0) > entries.length
      ? `<button type="button" class="btn btn-link btn-sm p-0" data-open-audit>Ver todo en «Actividad»</button>`
      : ""
  }`;
  host.querySelector("[data-open-audit]")?.addEventListener("click", () => setSideTab("audit"));
}

async function loadCatalogVersions() {
  const host = $("indStudioVersions");
  if (!host) return;
  host.innerHTML = '<p class="small text-muted mb-0">Cargando versiones…</p>';
  const { res, data } = await adminFetch("/api/indicators/admin/versions", { clearOn401: false });
  if (!res?.ok) {
    host.innerHTML = `<p class="small text-danger mb-0">${escapeHtml(
      data?.detail?.message || "No se pudieron cargar las versiones"
    )}</p>`;
    return;
  }
  const versions = (data?.versions || []).filter((v) => v.valid);
  if (!versions.length) {
    host.innerHTML =
      '<p class="small text-muted mb-0">Aún no hay copias. Se guarda una automáticamente cada vez que publica.</p>';
    return;
  }
  host.innerHTML = "";
  versions.forEach((v) => {
    const row = document.createElement("div");
    row.className = "d-flex align-items-start justify-content-between gap-2 border-bottom py-1";
    const diff = [];
    if (v.added?.length) diff.push(`al restaurar vuelve(n): ${v.added.join(", ")}`);
    if (v.removed?.length) diff.push(`al restaurar se quita(n): ${v.removed.join(", ")}`);
    row.innerHTML = `<div class="small">
        <div>${escapeHtml(formatAuditWhen(v.created_at))} · ${v.indicators_count ?? "?"} indicador(es)</div>
        ${diff.length ? `<div class="text-muted" style="font-size:.78em">${escapeHtml(diff.join(" · "))}</div>` : ""}
      </div>`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-sm btn-outline-warning flex-shrink-0";
    btn.textContent = "Restaurar";
    btn.addEventListener("click", () => void restoreCatalogVersion(v));
    row.append(btn);
    host.append(row);
  });
}

async function restoreCatalogVersion(v) {
  const when = formatAuditWhen(v.created_at);
  if (
    !window.confirm(
      `¿Volver al menú de indicadores como estaba el ${when}?\n\nLa versión actual también se guarda, así que puede deshacer esto después.`
    )
  ) {
    return;
  }
  const { res, data } = await adminFetch("/api/indicators/admin/versions/restore", {
    method: "POST",
    body: JSON.stringify({ name: v.name }),
  });
  if (!res?.ok) {
    window.alert(data?.detail?.message || "No se pudo restaurar la versión.");
    return;
  }
  resetIndicatorsCatalogCache();
  _editingId = null;
  hideEditors();
  await loadMetaAndCatalog();
  window.alert(`Listo: se restauró la versión del ${when}. Recargue el Atlas (F5) para verla.`);
}

// --- Vista previa en vivo (mismo motor de dibujo que el Atlas) ---

async function ensurePreviewMunicipios() {
  ensurePreviewModal();
  const sel = $("fPreviewMun");
  const entKey = String(_meta?.cve_ent || "");
  if (!sel || (sel.dataset.loaded === "1" && sel.dataset.ent === entKey)) return;
  sel.dataset.loaded = "1";
  sel.dataset.ent = entKey;
  let rows = [];
  const ent = String(_meta?.cve_ent || "").trim();
  if (ent) {
    try {
      const { res, data } = await adminFetch(
        `/api/amigo/municipios?cve_ent=${encodeURIComponent(ent)}`,
        { clearOn401: false }
      );
      if (res?.ok && Array.isArray(data?.rows)) rows = data.rows;
    } catch {
      rows = [];
    }
  }
  if (!rows.length) {
    try {
      const { fetchMunicipios } = await import("./api.js");
      rows = await fetchMunicipios();
    } catch {
      rows = [];
    }
  }
  const prev = sel.value || "001";
  sel.innerHTML = "";
  const seen = new Set();
  for (const r of rows || []) {
    const cve = String(r?.cve_mun ?? "").replace(/\D/g, "").padStart(3, "0").slice(-3);
    if (!cve || seen.has(cve)) continue;
    seen.add(cve);
    const opt = document.createElement("option");
    opt.value = cve;
    opt.dataset.nom = String(r?.nomgeo || "");
    opt.textContent = r?.nomgeo ? `${r.nomgeo} (${cve})` : cve;
    sel.append(opt);
  }
  if (!sel.options.length) {
    for (let i = 1; i <= 125; i++) {
      const cve = String(i).padStart(3, "0");
      const opt = document.createElement("option");
      opt.value = cve;
      opt.textContent = `Municipio ${cve}`;
      sel.append(opt);
    }
  }
  sel.value = [...sel.options].some((o) => o.value === prev) ? prev : sel.options[0].value;
}

let _chartJsPromise = null;
function ensureChartJs() {
  if (window.Chart) return Promise.resolve();
  if (!_chartJsPromise) {
    _chartJsPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = new URL("../assets/chart.umd.js", import.meta.url).href;
      s.onload = () => resolve();
      s.onerror = () => {
        _chartJsPromise = null;
        reject(new Error("No se pudo cargar Chart.js"));
      };
      document.head.append(s);
    });
  }
  return _chartJsPromise;
}

/** Ventana de vista previa: vive en <body> para no quedar recortada por los contenedores con scroll. */
let _previewThemeBefore = null;

function ensurePreviewModal() {
  let modal = $("indStudioPreviewModal");
  if (modal) return modal;
  modal = document.createElement("div");
  modal.id = "indStudioPreviewModal";
  modal.className = "ind-studio-pv-modal d-none";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "indStudioPvTitle");
  modal.innerHTML = `
    <div class="ind-studio-pv-backdrop" data-pv-close></div>
    <div class="ind-studio-pv-dialog">
      <div class="ind-studio-pv-head">
        <div class="me-auto">
          <div class="fw-semibold" id="indStudioPvTitle">Vista previa — así se verá en el Atlas</div>
          <div class="small text-muted" id="indStudioPvStatus">Sin publicar.</div>
        </div>
        <div class="d-flex flex-wrap align-items-center gap-2">
          <select id="fPreviewMun" class="form-select form-select-sm" style="min-width:14rem" aria-label="Municipio">
            <option value="001">001</option>
          </select>
          <div class="btn-group btn-group-sm" role="group" aria-label="Tema">
            <button type="button" class="btn btn-outline-secondary" data-pv-theme="claro">Claro</button>
            <button type="button" class="btn btn-outline-secondary" data-pv-theme="oscuro">Oscuro</button>
          </div>
          <div class="btn-group btn-group-sm" role="group" aria-label="Tamaño de pantalla">
            <button type="button" class="btn btn-outline-secondary active" data-pv-size="full">Escritorio</button>
            <button type="button" class="btn btn-outline-secondary" data-pv-size="laptop">Laptop</button>
            <button type="button" class="btn btn-outline-secondary" data-pv-size="tablet">Tablet</button>
          </div>
          <button type="button" class="btn btn-sm btn-outline-primary" id="indStudioLivePreviewBtn">Actualizar</button>
          <button type="button" class="btn btn-sm btn-secondary" data-pv-close>Cerrar</button>
        </div>
      </div>
      <div class="ind-studio-pv-stage">
        <div class="card ind-studio-pv-frame" id="indStudioPvFrame" data-size="full">
          <div class="card-header small fw-semibold" id="indStudioPvCardTitle"></div>
          <div class="card-body position-relative">
            <div id="indStudioLivePreview" class="poblacion-viz-root" aria-live="polite"></div>
          </div>
        </div>
      </div>
    </div>`;
  document.body.append(modal);
  modal.querySelectorAll("[data-pv-close]").forEach((el) =>
    el.addEventListener("click", () => closePreviewModal())
  );
  modal.querySelectorAll("[data-pv-theme]").forEach((btn) =>
    btn.addEventListener("click", () => {
      document.documentElement.setAttribute("data-theme", btn.dataset.pvTheme);
      syncPreviewModalButtons();
      void runLivePreview();
    })
  );
  modal.querySelectorAll("[data-pv-size]").forEach((btn) =>
    btn.addEventListener("click", () => {
      $("indStudioPvFrame")?.setAttribute("data-size", btn.dataset.pvSize);
      syncPreviewModalButtons();
      void runLivePreview();
    })
  );
  $("indStudioLivePreviewBtn")?.addEventListener("click", () => void runLivePreview());
  $("fPreviewMun")?.addEventListener("change", () => void runLivePreview());
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !modal.classList.contains("d-none")) closePreviewModal();
  });
  return modal;
}

function syncPreviewModalButtons() {
  const modal = $("indStudioPreviewModal");
  if (!modal) return;
  const theme = document.documentElement.getAttribute("data-theme") || "oscuro";
  modal.querySelectorAll("[data-pv-theme]").forEach((b) =>
    b.classList.toggle("active", b.dataset.pvTheme === theme)
  );
  const size = $("indStudioPvFrame")?.getAttribute("data-size") || "full";
  modal.querySelectorAll("[data-pv-size]").forEach((b) =>
    b.classList.toggle("active", b.dataset.pvSize === size)
  );
}

function isPreviewModalOpen() {
  const modal = $("indStudioPreviewModal");
  return Boolean(modal && !modal.classList.contains("d-none"));
}

async function openPreviewModal() {
  const modal = ensurePreviewModal();
  _previewThemeBefore = document.documentElement.getAttribute("data-theme");
  modal.classList.remove("d-none");
  document.body.classList.add("ind-studio-pv-open");
  syncPreviewModalButtons();
  await ensurePreviewMunicipios();
  void runLivePreview();
}

function closePreviewModal() {
  const modal = $("indStudioPreviewModal");
  if (!modal) return;
  modal.classList.add("d-none");
  document.body.classList.remove("ind-studio-pv-open");
  if (_previewThemeBefore) document.documentElement.setAttribute("data-theme", _previewThemeBefore);
  _previewThemeBefore = null;
}

function setPreviewStatus(msg) {
  if ($("indStudioLivePreviewStatus")) $("indStudioLivePreviewStatus").textContent = msg;
  if ($("indStudioPvStatus")) $("indStudioPvStatus").textContent = msg;
}

function scheduleLivePreview(delay = 450) {
  if ($("indStudioLivePreviewCard")?.classList.contains("d-none")) return;
  window.clearTimeout(_previewTimer);
  _previewTimer = window.setTimeout(() => void runLivePreview(), delay);
}

function resetLivePreview() {
  window.clearTimeout(_previewTimer);
  _previewSeq += 1;
  if ($("indStudioLivePreview")) $("indStudioLivePreview").innerHTML = "";
  setPreviewStatus("Así se verá en el Atlas, sin publicar.");
}

/** Con la ventana cerrada solo comprueba datos (estado en la barra); abierta, además dibuja. */
async function runLivePreview() {
  const seq = ++_previewSeq;
  const draw = isPreviewModalOpen();
  const host = $("indStudioLivePreview");
  let entry;
  try {
    entry = buildIndicatorFromForm();
  } catch (e) {
    setPreviewStatus(`Complete los pasos anteriores: ${e.message || e}`);
    if (host && draw) host.innerHTML = "";
    return;
  }
  setPreviewStatus("Generando vista previa…");
  const munSel = $("fPreviewMun");
  const cve = munSel?.value || "001";
  const nom = munSel?.selectedOptions?.[0]?.dataset?.nom || "";
  const munTxt = munSel?.selectedOptions?.[0]?.textContent || cve;
  try {
    const { res, data } = await adminFetch("/api/indicators/admin/preview", {
      method: "POST",
      body: JSON.stringify({ indicator: entry, cve_mun: cve, nom_mun: nom || null }),
      clearOn401: false,
    });
    if (seq !== _previewSeq) return;
    if (!res?.ok) {
      if (host && draw) host.innerHTML = "";
      setPreviewStatus(data?.detail?.message || "No se pudo generar la vista previa.");
      return;
    }
    const summary = data?.data_summary;
    const statusTxt =
      summary && !summary.has_data
        ? `Sin valores para ${munTxt}: el indicador aún no tiene datos cargados (Actualización de datos).`
        : `Con datos · ${munTxt} · sin publicar.`;
    if (!draw || !host) {
      setPreviewStatus(statusTxt);
      return;
    }
    const { loadPresentationPresets } = await import("./presentationPresets.js");
    await loadPresentationPresets();
    const tpl = entry.presentation?.template || "";
    if (tpl === "vertical_bars" || tpl === "chartjs_grouped_bars") await ensureChartJs();
    const { renderIndicatorFromCatalog } = await import("./indicatorEngine.js");
    if (seq !== _previewSeq) return;
    if ($("indStudioPvCardTitle")) {
      $("indStudioPvCardTitle").textContent = entry.label || entry.id || "";
    }
    renderIndicatorFromCatalog(host, data, entry);
    setPreviewStatus(statusTxt);
  } catch (e) {
    if (seq !== _previewSeq) return;
    if (host && draw) host.innerHTML = "";
    setPreviewStatus(`No se pudo dibujar la vista previa: ${e.message || e}`);
  }
}

function fillSelects() {
  const g = $("fGroup");
  g.innerHTML = "";
  for (const group of _meta.groups || []) {
    const opt = document.createElement("option");
    opt.value = group.id;
    opt.textContent = group.label || group.id;
    g.append(opt);
  }

  const p = $("fProfile");
  p.innerHTML = "";
  for (const prof of _meta.profiles || []) {
    const opt = document.createElement("option");
    opt.value = prof;
    opt.textContent = PROFILE_LABELS[prof] || prof;
    p.append(opt);
  }

  const h = $("fHandler");
  h.innerHTML = '<option value="">(ninguno)</option>';
  for (const hand of _meta.handlers || []) {
    const opt = document.createElement("option");
    opt.value = hand;
    opt.textContent = hand;
    h.append(opt);
  }

  const pr = $("fPreset");
  pr.innerHTML = "";
  for (const preset of _meta.presets || []) {
    const opt = document.createElement("option");
    opt.value = preset.id;
    opt.textContent = preset.label || preset.id;
    pr.append(opt);
  }
}

function fieldKeysFromForm() {
  syncFieldsTextareaFromEditor();
  return parseFieldsText($("fFields")?.value).map((f) => f.key);
}

function setMultiSelectValues(sel, values) {
  if (!sel) return;
  const want = new Set(values || []);
  for (const opt of sel.options) {
    opt.selected = want.has(opt.value);
  }
  renderMultiChecklists();
}

function getMultiSelectValues(sel) {
  if (!sel) return [];
  return [...sel.selectedOptions].map((o) => o.value);
}

/**
 * Presets de barras/chart exigen métricas. Si el usuario no marcó ninguna
 * (Ctrl+clic poco intuitivo), usar todas las claves de fields.
 */
function ensurePresetMetricDefaults() {
  syncFieldsTextareaFromEditor();
  refreshFieldKeySelects(true);
  const template = $("fPreset")?.value || "";
  const presetUi = PRESET_FORM[template] || {};
  const fieldsUi = presetUi.fields || [];
  const keys = fieldKeysFromForm();
  if (!keys.length) return { ok: false, error: "Agregue al menos una columna en el paso 3." };

  if (fieldsUi.includes("bar_metrics")) {
    let bars = getMultiSelectValues($("fBarMetrics"));
    if (!bars.length) {
      setMultiSelectValues($("fBarMetrics"), keys);
      bars = keys;
      renderSeriesColorPickers();
    }
    if (!bars.length) {
      return {
        ok: false,
        error: "Esta gráfica necesita al menos una barra. Marque una casilla en «Barras que se dibujan».",
      };
    }
  }
  if (fieldsUi.includes("chart_metrics")) {
    let charts = getMultiSelectValues($("fChartMetrics"));
    if (!charts.length) {
      setMultiSelectValues($("fChartMetrics"), keys);
      charts = keys;
    }
    if (!charts.length) {
      return {
        ok: false,
        error: "Esta gráfica necesita al menos una categoría. Marque una casilla en «Categorías».",
      };
    }
  }
  if (fieldsUi.includes("sort_by") && !($("fSortBy")?.value || "").trim()) {
    if ($("fSortBy") && keys[0]) $("fSortBy").value = keys[0];
  }
  return { ok: true, error: "" };
}

function refreshFieldKeySelects(preserve = true) {
  const keys = fieldKeysFromForm();
  const labelByKey = new Map(
    parseFieldsText($("fFields")?.value || "").map((f) => [f.key, f.label || f.key])
  );
  const optionText = (k) => {
    const lab = labelByKey.get(k);
    return lab && lab !== k ? `${lab} (${k})` : k;
  };
  const sortPrev = preserve ? $("fSortBy")?.value : "";
  const barPrev = preserve ? getMultiSelectValues($("fBarMetrics")) : [];
  const chartPrev = preserve ? getMultiSelectValues($("fChartMetrics")) : [];
  const temporalFromPrev = preserve ? $("fCompareTemporalFrom")?.value : "";
  const temporalToPrev = preserve ? $("fCompareTemporalTo")?.value : "";

  const fillSingle = (sel, selected) => {
    if (!sel) return;
    sel.innerHTML = "";
    if (!keys.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "(agregue columnas en el paso 3)";
      sel.append(opt);
      return;
    }
    for (const k of keys) {
      const opt = document.createElement("option");
      opt.value = k;
      opt.textContent = optionText(k);
      sel.append(opt);
    }
    if (selected && keys.includes(selected)) sel.value = selected;
    else sel.value = keys[0];
  };

  const fillMulti = (sel, selected) => {
    if (!sel) return;
    sel.innerHTML = "";
    for (const k of keys) {
      const opt = document.createElement("option");
      opt.value = k;
      opt.textContent = optionText(k);
      opt.selected = (selected || []).includes(k);
      sel.append(opt);
    }
  };

  fillSingle($("fSortBy"), sortPrev);
  fillMulti($("fBarMetrics"), barPrev);
  fillMulti($("fChartMetrics"), chartPrev);
  fillSingle($("fCompareTemporalFrom"), temporalFromPrev);
  fillSingle($("fCompareTemporalTo"), temporalToPrev);
  renderMultiChecklists();
}

function renderList() {
  const root = $("indStudioList");
  if (!root) return;
  root.innerHTML = "";

  if (_workspace === "core") {
    const items = [...(_coreList || [])].sort((a, b) =>
      String(a.clave || "").localeCompare(String(b.clave || ""), "es")
    );
    if (!items.length) {
      root.innerHTML =
        '<p class="small text-muted mb-0 px-1">Aún no hay indicadores. Cree uno con «+ Nuevo indicador».</p>';
      return;
    }
    for (const c of items) {
      const row = document.createElement("div");
      row.className = "d-flex gap-1 mb-1 align-items-stretch";
      const btn = document.createElement("button");
      btn.type = "button";
      const active = c.clave === _editingCoreClave;
      btn.className =
        "btn btn-sm flex-grow-1 text-start " +
        (active ? "btn-primary" : "btn-outline-secondary");
      const n = c.n_metricas != null ? ` · ${c.n_metricas} valor(es)` : "";
      const published =
        (_catalog?.indicators || []).some(
          (x) => x.core_indicator_key === c.clave || x.amigo?.core_clave === c.clave || x.id === c.clave
        ) || _coreLinks.has(c.clave);
      btn.innerHTML = `${escapeHtml(c.nombre || c.clave)}<span class="small opacity-75">${escapeHtml(n)}</span>${
        published
          ? '<span class="badge rounded-pill text-bg-success ms-1">Con vista</span>'
          : '<span class="badge rounded-pill text-bg-light border ms-1" title="Aún no aparece en el Atlas">Sin vista</span>'
      }`;
      btn.title = c.clave;
      btn.addEventListener("click", () => void openCoreEditor(c.clave));
      row.append(btn);
      root.append(row);
    }
    return;
  }

  const items = [...(_catalog?.indicators || [])].sort((a, b) =>
    String(a.label || a.id).localeCompare(String(b.label || b.id), "es")
  );
  for (const ind of items) {
    const row = document.createElement("div");
    row.className = "d-flex gap-1 mb-1 align-items-stretch";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className =
      "btn btn-sm flex-grow-1 text-start " +
      (ind.id === _editingId ? "btn-primary" : "btn-outline-secondary");
    btn.innerHTML = `${escapeHtml(ind.label || ind.id)}${statusBadgesHtml(ind)}`;
    btn.title = ind.id;
    btn.addEventListener("click", () => openIndicator(ind.id));

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "btn btn-sm btn-outline-secondary px-2";
    copyBtn.title = "Crear otro a partir de este";
    copyBtn.setAttribute("aria-label", `Copiar ${ind.label || ind.id}`);
    copyBtn.textContent = "⧉";
    copyBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      copyIndicatorAsNew(ind.id);
    });

    row.append(btn, copyBtn);
    root.append(row);
  }
}

function statusBadgesHtml(ind) {
  const visible = ind.enabled !== false;
  let html = visible
    ? '<span class="badge rounded-pill text-bg-success ms-1">Visible</span>'
    : '<span class="badge rounded-pill text-bg-secondary ms-1">Oculto</span>';
  const st = _statusById.get(ind.id);
  if (st) {
    if (st.error) {
      html += `<span class="badge rounded-pill text-bg-danger ms-1" title="${escapeHtml(st.error)}">Revisar</span>`;
    } else if (st.has_data) {
      html += `<span class="badge rounded-pill text-bg-light border ms-1" title="${st.rows} fila(s) con valores">Con datos</span>`;
    } else {
      html += '<span class="badge rounded-pill text-bg-warning ms-1" title="Cargue valores en Actualización de datos">Sin datos</span>';
    }
  }
  return html;
}

async function loadIndicatorsStatus() {
  try {
    const { res, data } = await adminFetch("/api/indicators/admin/status", { clearOn401: false });
    if (res?.ok) _statusById = new Map((data?.indicators || []).map((s) => [s.id, s]));
  } catch {
    /* el estado es informativo */
  } finally {
    renderList();
  }
}

function suggestCopyId(baseId) {
  const base = String(baseId || "ind")
    .replace(/_copia\d*$/, "")
    .slice(0, 40);
  const existing = new Set((_catalog?.indicators || []).map((i) => i.id));
  let candidate = `${base}_copia`;
  let n = 2;
  while (existing.has(candidate)) {
    candidate = `${base}_copia${n}`;
    n += 1;
  }
  return candidate;
}

function setCopyHint(msg) {
  const el = $("indStudioCopyHint");
  if (!el) return;
  if (!msg) {
    el.classList.add("d-none");
    el.textContent = "";
    return;
  }
  el.textContent = msg;
  el.classList.remove("d-none");
}

function updateCopyButtonVisibility() {
  const canCopy = Boolean(_editingId);
  $("indStudioCopyBtn")?.classList.toggle("d-none", !canCopy);
  $("indStudioCopyBtnReview")?.classList.toggle("d-none", !canCopy);
}

/**
 * Duplica un indicador del catálogo como borrador nuevo (mismo espíritu que INV Studio).
 * Conserva fields, presentación, metadatos y perfil; el usuario revisa Id y publica.
 */
function copyIndicatorAsNew(sourceId) {
  const sid = sourceId || _editingId;
  const src = (_catalog?.indicators || []).find((x) => x.id === sid);
  if (!src) {
    showErr($("indStudioFormError"), "Seleccione un indicador para copiar.");
    return;
  }

  const clone = JSON.parse(JSON.stringify(src));
  const newId = suggestCopyId(src.id);
  clone.id = newId;
  clone.label = `${src.label || src.id} (copia)`;
  if (!clone.export || typeof clone.export !== "object") clone.export = {};
  clone.export.filename_prefix = newId;
  if (clone.api && typeof clone.api === "object") {
    delete clone.api.legacy_paths;
  }

  _editingId = null;
  fillForm(clone);
  $("fId").readOnly = false;
  setCopyHint(
    `Copia de «${src.label || src.id}». Id sugerido editable; fields, presentación y metadatos se conservaron. Publique cuando esté listo.`
  );
  showOk(
    $("indStudioFormOk"),
    "Borrador de copia listo: revise el Id y publique."
  );
  updateCopyButtonVisibility();
  renderList();
  $("fId")?.focus();
}

/**
 * Formatos admitidos (de corto a largo):
 *   clave
 *   clave|Etiqueta
 *   clave|Etiqueta|tipo
 *   clave|Etiqueta|tipo|tabla          (solo si el 4.º segmento es nombre de tabla)
 *   clave|columna_bd|Etiqueta|tipo
 *   clave|columna_bd|Etiqueta|tipo|tabla
 */
const SOURCE_TABLES = new Set(["tab_municipal", "tab_nacional", "c_mun"]);
const FIELD_TYPES = new Set(["float", "int", "integer", "percent", "string", "text", "number"]);

function isSourceTable(value) {
  return SOURCE_TABLES.has(String(value || "").trim());
}

function isFieldType(value) {
  return FIELD_TYPES.has(String(value || "").trim().toLowerCase());
}

function resolvePrimaryTableFromFields(fields, fallbackTable) {
  const tables = new Set((fields || []).map((f) => f.source_table).filter(Boolean));
  if (tables.has("tab_municipal") && tables.has("tab_nacional")) {
    return "atlas.tab_municipal+tab_nacional";
  }
  if (tables.has("tab_nacional")) return "atlas.tab_nacional";
  if (tables.has("c_mun")) return "atlas.c_mun";
  if (fallbackTable === "tab_nacional") return "atlas.tab_nacional";
  if (fallbackTable === "c_mun") return "atlas.c_mun";
  return "atlas.tab_municipal";
}

function parseFieldsText(text) {
  const defaultTable = $("fTable")?.value || "tab_municipal";
  const fields = [];
  for (const line of String(text || "").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const parts = t.split("|").map((x) => x.trim());
    const key = parts[0];
    if (!key) continue;

    let column = key;
    let label = humanizeColumnLabel(key);
    let type = "float";
    let source_table = defaultTable;
    let explicitTable = false;

    if (parts.length === 2) {
      label = parts[1] || label;
    } else if (parts.length === 3) {
      // clave|Etiqueta|tipo  (caso habitual al clicar columnas)
      label = parts[1] || label;
      type = parts[2] || type;
    } else if (parts.length === 4) {
      if (isSourceTable(parts[3])) {
        // clave|Etiqueta|tipo|tabla
        label = parts[1] || label;
        type = parts[2] || type;
        source_table = parts[3];
        explicitTable = true;
      } else {
        // clave|columna|Etiqueta|tipo
        column = parts[1] || key;
        label = parts[2] || label;
        type = parts[3] || type;
      }
    } else if (parts.length >= 5) {
      // clave|columna|Etiqueta|tipo[|tabla]
      column = parts[1] || key;
      label = parts[2] || label;
      type = parts[3] || type;
      if (parts[4]) {
        source_table = parts[4];
        explicitTable = true;
      }
    }

    const field = { key, column, label, type, source_table };
    if (explicitTable) field._explicitTable = true;
    if (column !== key) field.column_aliases = [key];
    fields.push(field);
  }
  return fields;
}

/** Conserva column_aliases y metadatos de fields al republicar desde el textarea. */
function mergeFieldsWithExisting(newFields, existingFields) {
  const byKey = new Map((existingFields || []).map((f) => [f.key, f]));
  return (newFields || []).map((f) => {
    const prev = byKey.get(f.key);
    if (!prev) {
      const { _explicitTable, ...clean } = f;
      return clean;
    }
    const merged = { ...f };
    if (prev.source_table && !merged._explicitTable) {
      merged.source_table = prev.source_table;
    }
    if (prev.column && (merged.column !== prev.column || isSourceTable(merged.type))) {
      merged.column = prev.column;
    }
    if (prev.label && (isFieldType(merged.label) || merged.label === merged.type)) {
      merged.label = prev.label;
    }
    if (prev.type && (isSourceTable(merged.type) || !isFieldType(merged.type))) {
      merged.type = prev.type;
    }
    delete merged._explicitTable;
    const aliases = new Set([
      ...(prev.column_aliases || []),
      ...(merged.column_aliases || []),
    ]);
    if (prev.column && prev.column !== merged.column) aliases.add(prev.column);
    if (prev.key && prev.key !== merged.column) aliases.add(prev.key);
    aliases.delete(merged.column);
    aliases.delete(merged.key);
    if (aliases.size) merged.column_aliases = [...aliases];
    return merged;
  });
}

function preserveIndicatorConfig(existing, built) {
  if (!existing) return built;
  built.fields = mergeFieldsWithExisting(built.fields, existing.fields);
  if (existing.legacy?.menu_flag) {
    built.legacy = { menu_flag: existing.legacy.menu_flag };
  }
  if (existing.api?.legacy_paths?.length) {
    built.api.legacy_paths = [...existing.api.legacy_paths];
  }
  const pres = built.presentation || {};
  const prevPres = existing.presentation || {};
  for (const key of [
    "root_class",
    "legend_labels",
    "table_metrics",
    "table_title",
    "state_metric",
    "municipal_metric",
    "period_keys",
    "section_labels",
    "ranking",
    "ranking_size",
    "include_nacional_in_chart",
    "show_entity_share",
    "show_national_state_summary",
  ]) {
    if (prevPres[key] != null && pres[key] == null) pres[key] = prevPres[key];
  }
  // Conservar colores de referencia (barra_nacional) si el form no los reescribió.
  const prevColors = prevPres.style?.colors;
  const nextColors = pres.style?.colors;
  if (prevColors && nextColors) {
    for (const theme of ["claro", "oscuro"]) {
      const prevT = prevColors[theme] || {};
      const nextT = nextColors[theme] || {};
      if (prevT.barra_nacional && nextT.barra_nacional == null) {
        nextT.barra_nacional = prevT.barra_nacional;
      }
      if (prevT.nacional && nextT.nacional == null && nextT.barra_nacional == null) {
        nextT.nacional = prevT.nacional;
      }
      nextColors[theme] = nextT;
    }
    pres.style = { ...(pres.style || {}), colors: nextColors };
  }
  delete pres.notes;
  built.presentation = pres;
  if (existing.computed_fields?.length) {
    built.computed_fields = existing.computed_fields;
  }
  if (existing.source?.primary_table) {
    built.source.primary_table = existing.source.primary_table;
  }
  if (existing.source?.scope && existing.source.scope !== "studio") {
    built.source.scope = existing.source.scope;
  }
  const exp = built.export || {};
  const prevExp = existing.export || {};
  if (prevExp.csv_columns?.length && !exp.csv_columns?.length) {
    exp.csv_columns = prevExp.csv_columns;
  }
  if (
    prevExp.target_selector &&
    (!exp.target_selector || exp.target_selector === "#indicatorFullVizRoot")
  ) {
    exp.target_selector = prevExp.target_selector;
  }
  built.export = exp;
  if (existing.compare && built.compare) {
    for (const key of ["temporal", "habxpol_fallback", "metric_keys", "mode", "sort_key"]) {
      if (existing.compare[key] != null && built.compare[key] == null) {
        built.compare[key] = existing.compare[key];
      }
    }
  } else if (existing.compare && !built.compare) {
    built.compare = existing.compare;
  }
  return built;
}

function fieldsToText(fields) {
  const tables = new Set((fields || []).map((f) => f.source_table).filter(Boolean));
  const multiTable = tables.size > 1;
  return (fields || [])
    .map((f) => {
      const key = f.key;
      const column = f.column || key;
      const label = f.label || humanizeColumnLabel(key);
      const type = f.type || "float";
      const table = f.source_table || "tab_municipal";
      if (column !== key || multiTable) {
        return [key, column, label, type, table].join("|");
      }
      return `${key}|${label}|${type}`;
    })
    .join("\n");
}

function stripMetaPrefix(text, prefix) {
  const t = (text || "").trim();
  if (t.toLowerCase().startsWith(prefix.toLowerCase())) {
    return t.slice(prefix.length).trim();
  }
  return t;
}

function normalizeMetadataFromCatalog(md, ind) {
  const m = md || {};
  const fuente = (m.fuente || m.source || "").trim();
  const notaGeneral = (m.nota_general || m.summary || m.body || "").trim();
  let notas = Array.isArray(m.notas) ? m.notas : [];
  if (!notas.length && (m.notes || "").trim()) {
    notas = [{ periodo: "", texto: stripMetaPrefix(m.notes, "Nota:") }];
  }
  const unit = (m.unidad_medida || ind?.unit || "").trim();
  return {
    enabled: m.enabled !== false,
    title: m.title || ind?.label || "",
    periodicidad: m.periodicidad || "",
    unidad_medida: unit ? unit.charAt(0).toUpperCase() + unit.slice(1) : "",
    fuente: stripMetaPrefix(fuente, "Fuente:"),
    nota_general: notaGeneral,
    notas: notas.map((n) => ({
      periodo: (n?.periodo || "").trim(),
      texto: (n?.texto || "").trim(),
    })),
    fecha_inicial: m.fecha_inicial || "",
    fecha_final: m.fecha_final || "",
    ultima_actualizacion: m.ultima_actualizacion || m.updated || "",
    show: normalizeMetadataShow(m.show),
  };
}

const META_SHOW_DEFAULTS = {
  periodicidad: true,
  unidad_medida: true,
  ultima_actualizacion: true,
  fuente: true,
  nota_general: true,
  notas: true,
  fecha_inicial: true,
  fecha_final: true,
};

const META_SHOW_FIELDS = [
  { key: "periodicidad", label: "Periodicidad" },
  { key: "unidad_medida", label: "Unidad de medida" },
  { key: "ultima_actualizacion", label: "Última actualización" },
  { key: "fuente", label: "Fuente" },
  { key: "nota_general", label: "Nota general" },
  { key: "notas", label: "Notas por periodo" },
  { key: "fecha_inicial", label: "Fecha inicial" },
  { key: "fecha_final", label: "Fecha final" },
];

function normalizeMetadataShow(show) {
  const out = { ...META_SHOW_DEFAULTS };
  if (show && typeof show === "object") {
    for (const key of Object.keys(META_SHOW_DEFAULTS)) {
      if (show[key] === false) out[key] = false;
    }
  }
  return out;
}

function metadataShowForCatalog(show) {
  const norm = normalizeMetadataShow(show);
  const off = {};
  let anyOff = false;
  for (const [key, visible] of Object.entries(norm)) {
    if (!visible) {
      off[key] = false;
      anyOff = true;
    }
  }
  return anyOff ? off : undefined;
}

function readMetaShowFromForm() {
  const out = { ...META_SHOW_DEFAULTS };
  $("fMetaShowHost")?.querySelectorAll("[data-meta-show]").forEach((btn) => {
    const key = btn.dataset.metaShow;
    if (key in out) out[key] = btn.classList.contains("is-on");
  });
  return out;
}

function syncMetaFieldVisibility(show) {
  const norm = normalizeMetadataShow(show);
  document.querySelectorAll("[data-meta-field]").forEach((el) => {
    const key = el.dataset.metaField;
    el.classList.toggle("is-meta-field-off", norm[key] === false);
  });
}

function renderMetaShowToggles(show) {
  const host = $("fMetaShowHost");
  if (!host) return;
  const norm = normalizeMetadataShow(show);
  host.innerHTML = "";
  META_SHOW_FIELDS.forEach(({ key, label }) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ind-studio-meta-chip${norm[key] ? " is-on" : ""}`;
    btn.dataset.metaShow = key;
    btn.textContent = label;
    btn.setAttribute("aria-pressed", norm[key] ? "true" : "false");
    btn.addEventListener("click", () => {
      const on = !btn.classList.contains("is-on");
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      syncMetaFieldVisibility(readMetaShowFromForm());
    });
    host.append(btn);
  });
  syncMetaFieldVisibility(norm);
}

function setAllMetaShow(visible) {
  $("fMetaShowHost")?.querySelectorAll("[data-meta-show]").forEach((btn) => {
    btn.classList.toggle("is-on", visible);
    btn.setAttribute("aria-pressed", visible ? "true" : "false");
  });
  syncMetaFieldVisibility(readMetaShowFromForm());
}

function readMetaNotasFromForm() {
  const host = $("fMetaNotasHost");
  if (!host) return [];
  return [...host.querySelectorAll(".ind-studio-meta-nota")].map((row) => ({
    periodo: row.querySelector("[data-meta-periodo]")?.value.trim() || "",
    texto: row.querySelector("[data-meta-texto]")?.value.trim() || "",
  })).filter((n) => n.texto);
}

function renderMetaNotaRow(periodo = "", texto = "") {
  const row = document.createElement("div");
  row.className = "ind-studio-meta-nota border rounded p-2";
  row.innerHTML = `
    <div class="row g-2 align-items-start">
      <div class="col-md-3">
        <label class="form-label small mb-1">Periodo</label>
        <input type="text" class="form-control form-control-sm" data-meta-periodo placeholder="2010, 1995 -" value="${escapeHtmlAttr(periodo)}" />
      </div>
      <div class="col-md-8">
        <label class="form-label small mb-1">Texto</label>
        <textarea class="form-control form-control-sm" rows="2" data-meta-texto placeholder="Nota para este periodo…">${escapeHtml(texto)}</textarea>
      </div>
      <div class="col-md-1 d-flex align-items-end">
        <button type="button" class="btn btn-sm btn-outline-danger w-100" data-meta-remove title="Quitar nota">×</button>
      </div>
    </div>`;
  row.querySelector("[data-meta-remove]")?.addEventListener("click", () => row.remove());
  return row;
}

function escapeHtmlAttr(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
}

function renderMetaNotasEditor(notas = []) {
  const host = $("fMetaNotasHost");
  if (!host) return;
  host.innerHTML = "";
  const items = notas.length ? notas : [];
  if (!items.length) {
    host.append(renderMetaNotaRow());
    return;
  }
  items.forEach((n) => host.append(renderMetaNotaRow(n.periodo, n.texto)));
}

function normalizeFooterInput(raw) {
  return String(raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();
}

/** Texto completo del pie de página tal como está en el catálogo. */
function resolveFooterText(ind) {
  return normalizeFooterInput(
    ind?.presentation?.footer || ind?.export?.footer || ""
  );
}

/** Extrae la línea Fuente: del pie para metadata.fuente (sin alterar el pie). */
function extractFuenteFromFooter(footerText) {
  const text = normalizeFooterInput(footerText);
  if (!text) return "";
  const fuenteLine = text
    .split("\n")
    .map((l) => l.trim())
    .find((l) => /^fuente:/i.test(l));
  if (fuenteLine) return stripMetaPrefix(fuenteLine, "Fuente:");
  if (!/^nota:/i.test(text)) return stripMetaPrefix(text, "Fuente:");
  return "";
}

const SERIES_COLOR_DEFAULTS_CLARO = [
  "#6342ff",
  "#d08200",
  "#d160c7",
  "#8906b5",
  "#2a9d96",
  "#1a4971",
  "#c0392b",
  "#27ae60",
];
const SERIES_COLOR_DEFAULTS_OSCURO = [
  "#1a4971",
  "#3dbdbd",
  "#8e44ad",
  "#5b2c83",
  "#2db3b3",
  "#6342ff",
  "#e74c3c",
  "#2ecc71",
];

/** @type {object|null} */
let _pendingColors = null;

function renderSeriesColorPickers() {
  const host = $("indStudioSeriesColorsHost");
  if (!host) return;
  const keys = getMultiSelectValues($("fBarMetrics"));
  const fields = parseFieldsText($("fFields")?.value || "");
  const labelOf = (key) => {
    const f = fields.find((x) => x.key === key);
    return (f && f.label) || key;
  };
  const prevClaro = [];
  const prevOscuro = [];
  host.querySelectorAll("input[data-serie-i][data-theme='claro']").forEach((inp) => {
    prevClaro[Number(inp.dataset.serieI)] = inp.value;
  });
  host.querySelectorAll("input[data-serie-i][data-theme='oscuro']").forEach((inp) => {
    prevOscuro[Number(inp.dataset.serieI)] = inp.value;
  });
  const pending = _pendingColors || {};
  const pClaro = pending.claro?.series || [
    pending.claro?.serie1,
    pending.claro?.serie2,
  ].filter(Boolean);
  const pOscuro = pending.oscuro?.series || [
    pending.oscuro?.serie1,
    pending.oscuro?.serie2,
  ].filter(Boolean);

  host.innerHTML = "";
  if (!keys.length) {
    host.innerHTML =
      '<div class="col-12 small text-muted">Elija primero las series de las barras.</div>';
    return;
  }
  keys.forEach((key, i) => {
    const wrap = document.createElement("div");
    wrap.className = "col-md-6 col-lg-4";
    const name = labelOf(key);
    const vClaro =
      prevClaro[i] ||
      pClaro[i] ||
      SERIES_COLOR_DEFAULTS_CLARO[i % SERIES_COLOR_DEFAULTS_CLARO.length];
    const vOscuro =
      prevOscuro[i] ||
      pOscuro[i] ||
      SERIES_COLOR_DEFAULTS_OSCURO[i % SERIES_COLOR_DEFAULTS_OSCURO.length];
    wrap.innerHTML = `
      <div class="small fw-semibold mb-1">${name}</div>
      <div class="d-flex gap-2 align-items-center">
        <label class="small text-muted mb-0">Claro
          <input type="color" class="form-control form-control-color form-control-sm"
            data-serie-i="${i}" data-theme="claro" value="${vClaro}" />
        </label>
        <label class="small text-muted mb-0 ind-studio-dark-color">Oscuro
          <input type="color" class="form-control form-control-color form-control-sm"
            data-serie-i="${i}" data-theme="oscuro" value="${vOscuro}" />
        </label>
      </div>`;
    host.append(wrap);
  });
}

/** Aclara un color #rrggbb mezclándolo con blanco (para el tema oscuro). */
function lightenHex(hex, amount = 0.28) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const mix = (c) => Math.round(c + (255 - c) * amount);
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

function syncColorsUi() {
  const useTheme = $("fColorsUseTheme")?.checked !== false;
  const custom = $("indStudioColorsCustom");
  custom?.classList.toggle("d-none", useTheme);
  custom?.classList.toggle("is-manual-dark", Boolean($("fColorsManualDark")?.checked));
}

function readColorsFromForm(template) {
  if ($("fColorsUseTheme")?.checked !== false) return null;
  const colors = readCustomColorsFromForm(template);
  if (colors && !$("fColorsManualDark")?.checked) {
    const o = {};
    for (const [k, v] of Object.entries(colors.claro)) {
      o[k] = Array.isArray(v) ? v.map((x) => lightenHex(x)) : lightenHex(v);
    }
    colors.oscuro = o;
  }
  return colors;
}

function readCustomColorsFromForm(template) {
  const presetUi = PRESET_FORM[template] || {};
  const fields = presetUi.fields || [];
  const colors = { claro: {}, oscuro: {} };
  if (fields.includes("bar_colors_simple")) {
    colors.claro.barra = $("fColorBarClaro")?.value;
    colors.claro.barra_hl = $("fColorBarHlClaro")?.value;
    colors.oscuro.barra = $("fColorBarOscuro")?.value;
    colors.oscuro.barra_hl = $("fColorBarHlOscuro")?.value;
    if ($("fColorBarNatClaro")?.value) {
      colors.claro.barra_nacional = $("fColorBarNatClaro").value;
    }
    if ($("fColorBarNatOscuro")?.value) {
      colors.oscuro.barra_nacional = $("fColorBarNatOscuro").value;
    }
  }
  if (fields.includes("bar_colors_series")) {
    const seriesClaro = [];
    const seriesOscuro = [];
    const host = $("indStudioSeriesColorsHost");
    const n = getMultiSelectValues($("fBarMetrics")).length;
    for (let i = 0; i < n; i++) {
      const cInp = host?.querySelector(
        `input[data-serie-i="${i}"][data-theme="claro"]`
      );
      const oInp = host?.querySelector(
        `input[data-serie-i="${i}"][data-theme="oscuro"]`
      );
      seriesClaro.push(
        cInp?.value ||
          SERIES_COLOR_DEFAULTS_CLARO[i % SERIES_COLOR_DEFAULTS_CLARO.length]
      );
      seriesOscuro.push(
        oInp?.value ||
          SERIES_COLOR_DEFAULTS_OSCURO[i % SERIES_COLOR_DEFAULTS_OSCURO.length]
      );
    }
    colors.claro.series = seriesClaro;
    colors.oscuro.series = seriesOscuro;
    if (seriesClaro[0]) colors.claro.serie1 = seriesClaro[0];
    if (seriesClaro[1]) colors.claro.serie2 = seriesClaro[1];
    if (seriesOscuro[0]) colors.oscuro.serie1 = seriesOscuro[0];
    if (seriesOscuro[1]) colors.oscuro.serie2 = seriesOscuro[1];
  }
  if (fields.includes("bar_colors_grouped")) {
    colors.claro.nacional = $("fColorNatClaro")?.value;
    colors.claro.estatal = $("fColorEstClaro")?.value;
    colors.claro.municipio = $("fColorMunClaro")?.value;
    colors.oscuro.nacional = $("fColorNatOscuro")?.value;
    colors.oscuro.estatal = $("fColorEstOscuro")?.value;
    colors.oscuro.municipio = $("fColorMunOscuro")?.value;
  }
  const has =
    Object.values(colors.claro).some(Boolean) ||
    Object.values(colors.oscuro).some(Boolean);
  return has ? colors : null;
}

function writeColorsToForm(colors) {
  _pendingColors = colors || null;
  const c = colors?.claro || {};
  const o = colors?.oscuro || {};
  const hasColors = Boolean(colors && (Object.keys(c).length || Object.keys(o).length));
  if ($("fColorsUseTheme")) $("fColorsUseTheme").checked = !hasColors;
  if ($("fColorsManualDark")) $("fColorsManualDark").checked = hasColors;
  syncColorsUi();
  if ($("fColorBarClaro")) $("fColorBarClaro").value = c.barra || "#5b8def";
  if ($("fColorBarHlClaro")) $("fColorBarHlClaro").value = c.barra_hl || "#0d8a8a";
  if ($("fColorBarOscuro")) $("fColorBarOscuro").value = o.barra || "#5b8def";
  if ($("fColorBarHlOscuro")) $("fColorBarHlOscuro").value = o.barra_hl || "#2dbdb5";
  if ($("fColorBarNatClaro")) {
    $("fColorBarNatClaro").value =
      c.barra_nacional || c.nacional || "#7d8796";
  }
  if ($("fColorBarNatOscuro")) {
    $("fColorBarNatOscuro").value =
      o.barra_nacional || o.nacional || "#c0cad8";
  }
  if ($("fColorNatClaro")) $("fColorNatClaro").value = c.nacional || "#00264d";
  if ($("fColorEstClaro")) $("fColorEstClaro").value = c.estatal || "#00756e";
  if ($("fColorMunClaro")) $("fColorMunClaro").value = c.municipio || "#4d535c";
  if ($("fColorNatOscuro")) $("fColorNatOscuro").value = o.nacional || "#2a6aaf";
  if ($("fColorEstOscuro")) $("fColorEstOscuro").value = o.estatal || "#2dbdb5";
  if ($("fColorMunOscuro")) $("fColorMunOscuro").value = o.municipio || "#9aa3ad";
  renderSeriesColorPickers();
}

function buildIndicatorFromForm() {
  syncFieldsTextareaFromEditor();
  const metricsReady = ensurePresetMetricDefaults();
  if (!metricsReady.ok) {
    throw new Error(metricsReady.error || "Revise presentación (métricas del preset).");
  }
  const id = $("fId").value.trim();
  const profile = $("fProfile").value;
  const handler = $("fHandler").value.trim();
  const template = $("fPreset").value;
  const sortBy = $("fSortBy").value.trim();
  const barMetrics = getMultiSelectValues($("fBarMetrics"));
  const chartMetrics = getMultiSelectValues($("fChartMetrics"));
  const fields = parseFieldsText($("fFields").value);
  const table = $("fTable").value;

  const existing = (_catalog?.indicators || []).find((x) => x.id === id);
  const prevStyle = existing?.presentation?.style || {};

  const presentation = {
    template,
    sort_by: sortBy || (fields[0] && fields[0].key) || id,
    sections: ["top5", "middle", "bottom5"],
  };
  const presetUi = PRESET_FORM[template] || {};
  const usesBars = (presetUi.fields || []).includes("bar_metrics");
  const usesChart = (presetUi.fields || []).includes("chart_metrics");
  if (usesBars && barMetrics.length) presentation.bar_metrics = barMetrics;
  if (usesChart && chartMetrics.length) presentation.chart_metrics = chartMetrics;
  if ($("fTitle").value.trim()) presentation.title = $("fTitle").value.trim();
  const footerText = normalizeFooterInput($("fFooter").value);
  if (footerText) presentation.footer = footerText;

  if ((presetUi.fields || []).includes("ranking")) {
    presentation.ranking = $("fRanking")?.value !== "false";
  }
  if ((presetUi.fields || []).includes("ranking_size")) {
    const n = parseInt($("fRankingSize")?.value, 10);
    if (Number.isFinite(n) && n >= 1 && n <= 50) {
      presentation.ranking_size = n;
    }
  }
  const wantsEntityContext = (presetUi.fields || []).includes("entity_context");
  if (wantsEntityContext) {
    presentation.include_nacional_in_chart = Boolean(
      $("fIncludeNacionalInChart")?.checked
    );
  }
  if ((presetUi.fields || []).includes("y_series")) {
    const ySeries = [];
    if ($("fYNacional")?.checked) ySeries.push("nacional");
    if ($("fYEstatal")?.checked) ySeries.push("estatal");
    if ($("fYMunicipio")?.checked) ySeries.push("municipio");
    if (!ySeries.length) {
      throw new Error("Marque al menos una serie: país, estado o municipio.");
    }
    presentation.y_series = ySeries;
  }

  const colors = readColorsFromForm(template);
  const style = { ...prevStyle };
  if (colors) style.colors = colors;
  else delete style.colors;
  if (Object.keys(style).length) presentation.style = style;

  if (profile === "ranking_with_states") {
    const secs = ["states", "top5", "middle", "bottom5"];
    if (wantsEntityContext && $("fSectionTablaNacional")?.checked) {
      secs.splice(1, 0, "tabla_nacional");
    }
    if (wantsEntityContext && $("fSectionTablaEntidad")?.checked) {
      const at = secs.indexOf("tabla_nacional") >= 0 ? 2 : 1;
      secs.splice(at, 0, "tabla_entidad");
    }
    presentation.sections = secs;
  }
  if (profile === "ranking_with_national_state") {
    presentation.sections = ["top5", "middle", "bottom5", "national", "state"];
  }
  if (profile === "national_state_municipio") {
    presentation.sections = ["national", "state", "municipio"];
  }

  const primary = resolvePrimaryTableFromFields(fields, table);

  const label = $("fLabel").value.trim();
  const metaFuente =
    $("fMetaFuente").value.trim() || extractFuenteFromFooter(footerText);
  const metaShow = metadataShowForCatalog(readMetaShowFromForm());

  const ind = {
    id,
    group_id: $("fGroup").value,
    label,
    subtitle: $("fSubtitle").value.trim(),
    unit: $("fUnit").value.trim(),
    enabled: $("fEnabled").value === "true",
    migration_status: "studio",
    source: { primary_table: primary, scope: "studio" },
    fields,
    presentation,
    metadata: {
      enabled: $("fMetaEnabled").value === "true",
      title: $("fMetaTitle").value.trim() || label,
      periodicidad: $("fMetaPeriodicidad").value.trim(),
      unidad_medida: $("fMetaUnidad").value.trim(),
      fuente: metaFuente,
      nota_general: $("fMetaNotaGeneral").value.trim(),
      notas: readMetaNotasFromForm(),
      fecha_inicial: $("fMetaFechaInicial").value.trim(),
      fecha_final: $("fMetaFechaFinal").value.trim(),
      ultima_actualizacion: $("fMetaUltimaAct").value.trim(),
      ...(metaShow ? { show: metaShow } : {}),
    },
    api: {
      path: `/api/indicators/${id}`,
      params: ["cve_mun", "nom_mun"],
      response_profile: profile,
    },
    export: {
      filename_prefix: $("fExportPrefix").value.trim() || id,
      formats: ["png", "csv", "xlsx"],
      target_selector: "#indicatorFullVizRoot",
      footer: presentation.footer || undefined,
    },
    legacy: {
      menu_flag:
        existing?.legacy?.menu_flag || id.replace(/[^a-zA-Z0-9]/g, "_"),
    },
  };
  if (handler) ind.api.handler = handler;
  if (existing?.api?.legacy_paths?.length) {
    ind.api.legacy_paths = [...existing.api.legacy_paths];
  }

  // Publicación: enlaza un indicador CORE ya guardado (no upsert de métricas).
  const coreKey = ($("fCorePick")?.value || "").trim();
  if (!coreKey) {
    throw new Error("Elija el indicador con sus valores (paso 2).");
  }
  let contract = _pickedCoreBundle ? coreContractFromBundle(_pickedCoreBundle) : null;
  if (!contract?.clave) {
    contract = { clave: coreKey, nombre: coreKey, metrics: [] };
  }
  ind.core_indicator_key = coreKey;
  ind.refresh_mold = contract.metrics?.length
    ? buildRefreshMold(contract)
    : existing?.refresh_mold;
  if (!ind.amigo || typeof ind.amigo !== "object") ind.amigo = {};
  ind.amigo.core_clave = coreKey;

  ind.compare = readCompareBlockFromForm();

  const vsk = ($("fVigenciaSource")?.value || "").trim();
  if (vsk) ind.vigencia_source_key = vsk;
  else if (existing?.vigencia_source_key) delete ind.vigencia_source_key;

  return preserveIndicatorConfig(existing, ind);
}

let _indNestBirthUnbind = null;

function ensureIndicatorNestBirthBlock() {
  const host = $("indStudioVigenciaNestHost");
  if (!host) return;
  if (!host.querySelector("[data-vg-nest-birth]")) {
    host.innerHTML = nestBirthBlockHtml({
      selectId: "fVigenciaSource",
      createBtnId: "fVigenciaNewSourceBtn",
      panelId: "fVigenciaNewSourcePanel",
      statusId: "fVigenciaNewSourceStatus",
    });
  }
  try {
    _indNestBirthUnbind?.();
  } catch {
    /* ignore */
  }
  _indNestBirthUnbind = bindNestBirthUi({
    root: host,
    selectId: "fVigenciaSource",
    createBtnId: "fVigenciaNewSourceBtn",
    panelId: "fVigenciaNewSourcePanel",
  });
}

async function hydrateVigenciaSourceSelect(preferred) {
  ensureIndicatorNestBirthBlock();
  const sel = $("fVigenciaSource");
  if (!sel) return;
  let pref = String(preferred || "").trim();
  const iid = String($("fId")?.value || _editingId || "").trim();
  // Olfatear vínculo en BD (igual que capas vía requirement / consumer).
  if (!pref && iid) {
    try {
      const params = new URLSearchParams({ template_id: iid });
      const { res, data } = await adminFetch(
        `/api/admin/vigencia/requirement?${params}`
      );
      const sk =
        data?.linked_source?.source_key || data?.source?.source_key || "";
      if (res?.ok && sk) pref = String(sk).trim();
    } catch {
      /* opcional */
    }
    if (!pref) {
      const ind = (_catalog?.indicators || []).find((x) => x.id === iid);
      pref = String(ind?.vigencia_source_key || "").trim();
    }
  }
  await hydrateNestBirthSelect(sel, pref);
}

function fillForm(ind) {
  $("indStudioFormEmpty")?.classList.add("d-none");
  $("indStudioCoreForm")?.classList.add("d-none");
  $("indStudioForm")?.classList.remove("d-none");
  showErr($("indStudioFormError"));
  showOk($("indStudioFormOk"));
  $("indStudioPreview").classList.add("d-none");
  resetLivePreview();

  $("fId").value = ind.id || "";
  $("fId").readOnly = Boolean(_editingId);
  delete $("fId").dataset.auto;
  $("fGroup").value = ind.group_id || (_meta.groups[0] && _meta.groups[0].id) || "socio";
  $("fEnabled").value = ind.enabled === false ? "false" : "true";
  $("fLabel").value = ind.label || "";
  $("fSubtitle").value = ind.subtitle || "";
  $("fUnit").value = ind.unit || "";
  $("fProfile").value = ind.api?.response_profile || "ranking_municipal";
  $("fHandler").value = ind.api?.handler || "";
  $("fPreset").value = ind.presentation?.template || "ranking_dual_bars";
  $("fTitle").value = ind.presentation?.title || "";
  $("fFooter").value = resolveFooterText(ind);
  $("fExportPrefix").value = ind.export?.filename_prefix || ind.id || "";
  const st = ind.fields?.[0]?.source_table || "tab_municipal";
  $("fTable").value = st;
  $("fFields").value = fieldsToText(ind.fields || []);
  renderFieldsEditor(ind.fields || []);
  refreshFieldKeySelects(false);
  if (ind.presentation?.sort_by) $("fSortBy").value = ind.presentation.sort_by;
  setMultiSelectValues($("fBarMetrics"), ind.presentation?.bar_metrics || []);
  setMultiSelectValues($("fChartMetrics"), ind.presentation?.chart_metrics || []);
  if ($("fRanking")) {
    $("fRanking").value = ind.presentation?.ranking === false ? "false" : "true";
  }
  if ($("fRankingSize")) {
    $("fRankingSize").value = String(ind.presentation?.ranking_size ?? 5);
  }
  const secs = ind.presentation?.sections || [];
  if ($("fIncludeNacionalInChart")) {
    $("fIncludeNacionalInChart").checked =
      ind.presentation?.include_nacional_in_chart === true ||
      secs.includes("nacional_bar");
  }
  if ($("fSectionTablaNacional")) {
    $("fSectionTablaNacional").checked =
      secs.includes("tabla_nacional") || secs.includes("national");
  }
  if ($("fSectionTablaEntidad")) {
    $("fSectionTablaEntidad").checked =
      secs.includes("tabla_entidad") ||
      secs.includes("state") ||
      secs.includes("entity");
  }
  const ySeries = ind.presentation?.y_series || [
    "nacional",
    "estatal",
    "municipio",
  ];
  if ($("fYNacional")) $("fYNacional").checked = ySeries.includes("nacional");
  if ($("fYEstatal")) $("fYEstatal").checked = ySeries.includes("estatal");
  if ($("fYMunicipio")) $("fYMunicipio").checked = ySeries.includes("municipio");
  writeColorsToForm(ind.presentation?.style?.colors);
  applyPresetFormVisibility();
  if (ind.presentation?.sort_by) $("fSortBy").value = ind.presentation.sort_by;
  setMultiSelectValues($("fBarMetrics"), ind.presentation?.bar_metrics || []);
  setMultiSelectValues($("fChartMetrics"), ind.presentation?.chart_metrics || []);
  renderSeriesColorPickers();
  writeCompareBlockToForm(ind.compare);

  const md = normalizeMetadataFromCatalog(ind.metadata, ind);
  $("fMetaEnabled").value = md.enabled === false ? "false" : "true";
  $("fMetaTitle").value = md.title || "";
  $("fMetaPeriodicidad").value = md.periodicidad || "";
  $("fMetaUnidad").value = md.unidad_medida || "";
  $("fMetaFuente").value =
    md.fuente || extractFuenteFromFooter(resolveFooterText(ind));
  $("fMetaNotaGeneral").value = md.nota_general || "";
  $("fMetaFechaInicial").value = md.fecha_inicial || "";
  $("fMetaFechaFinal").value = md.fecha_final || "";
  $("fMetaUltimaAct").value = md.ultima_actualizacion || "";
  renderMetaNotasEditor(md.notas);
  renderMetaShowToggles(md.show);
  void hydrateVigenciaSourceSelect(ind.vigencia_source_key || "");

  const coreKey = inferCoreClaveFromPublication(ind);
  fillCorePickSelect(coreKey);
  void refreshCorePickSummary();

  showWizardStep(1);
  updateCopyButtonVisibility();
}

function openNew() {
  if (_workspace === "menu") {
    openNewPublication();
    return;
  }
  openNewCore();
}

function openNewPublication() {
  _editingId = null;
  _workspace = "menu";
  setCopyHint("");
  fillForm({
    id: "",
    group_id: "socio",
    enabled: true,
    fields: [],
    presentation: { template: "ranking_dual_bars", sort_by: "" },
    metadata: {
      enabled: true,
      title: "",
      periodicidad: "",
      unidad_medida: "",
      fuente: "",
      nota_general: "",
      notas: [],
      fecha_inicial: "",
      fecha_final: "",
      ultima_actualizacion: "",
    },
    api: { response_profile: "ranking_municipal" },
    export: { filename_prefix: "" },
  });
  $("fId").readOnly = false;
  $("fId").dataset.auto = "1";
  fillCorePickSelect("");
  void refreshCorePickSummary();
  updateCopyButtonVisibility();
  applyWorkspace();
}

function openNewCore() {
  _editingCoreClave = null;
  _workspace = "core";
  showCoreEditor();
  if ($("fCoreClave")) {
    $("fCoreClave").value = "";
    $("fCoreClave").readOnly = false;
    $("fCoreClave").dataset.auto = "1";
  }
  if ($("fCoreNombre")) $("fCoreNombre").value = "";
  if ($("fCoreTema")) $("fCoreTema").value = "";
  if ($("fCoreDescripcion")) $("fCoreDescripcion").value = "";
  renderMetricsEditor($("indStudioMetricsHost"), {
    replaceState: [emptyMetricRow()],
  });
  if ($("indStudioCoreStatus")) {
    $("indStudioCoreStatus").textContent =
      "Escriba el nombre y los valores. Al guardar, luego podrá crear su vista en el Atlas y cargar datos.";
  }
  applyWorkspace();
  $("fCoreNombre")?.focus();
}

async function openCoreEditor(clave) {
  const key = (clave || "").trim();
  if (!key) return;
  _workspace = "core";
  _editingCoreClave = key;
  showCoreEditor();
  if ($("indStudioCoreStatus")) $("indStudioCoreStatus").textContent = "Cargando…";
  const { res, data } = await adminFetch(
    `/api/amigo/admin/indicators/${encodeURIComponent(key)}`,
    { clearOn401: false }
  );
  if (!res?.ok) {
    showErr(
      $("indStudioCoreFormError"),
      data?.detail?.message || `No existe el indicador «${key}».`
    );
    applyWorkspace();
    return;
  }
  if ($("fCoreClave")) {
    $("fCoreClave").value = data.indicator?.clave || key;
    $("fCoreClave").readOnly = true;
    delete $("fCoreClave").dataset.auto;
  }
  if ($("fCoreNombre")) $("fCoreNombre").value = data.indicator?.nombre || "";
  if ($("fCoreTema")) $("fCoreTema").value = data.indicator?.tema || "";
  if ($("fCoreDescripcion")) $("fCoreDescripcion").value = data.indicator?.descripcion || "";
  const rows = metricsFromCoreBundle(data);
  renderMetricsEditor($("indStudioMetricsHost"), {
    replaceState: rows.length ? rows : [emptyMetricRow()],
  });
  if ($("indStudioCoreStatus")) {
    $("indStudioCoreStatus").textContent = `«${data.indicator?.nombre || key}»: ${rows.length} valor(es).`;
  }
  applyWorkspace();
}

async function saveCoreIndicator() {
  showErr($("indStudioCoreFormError"));
  showOk($("indStudioCoreFormOk"));
  let contract;
  try {
    contract = buildCoreContractFromForm(coreFormIds());
  } catch (e) {
    showErr($("indStudioCoreFormError"), e.message || String(e));
    return;
  }
  const { res, data } = await adminFetch("/api/amigo/admin/indicators", {
    method: "POST",
    body: JSON.stringify(contract),
  });
  if (!res?.ok) {
    showErr(
      $("indStudioCoreFormError"),
      data?.detail?.message || data?.message || `Error HTTP ${res?.status}`
    );
    return;
  }
  _editingCoreClave = contract.clave;
  if ($("fCoreClave")) $("fCoreClave").readOnly = true;
  await loadMetaAndCatalog();
  await openCoreEditor(contract.clave);
  showOk(
    $("indStudioCoreFormOk"),
    `Indicador «${contract.nombre || contract.clave}» guardado. Siguiente: crear su vista en el Atlas, o cargar sus valores en Actualización de datos.`
  );
}

function startPublicationFromCore() {
  const key = ($("fCoreClave")?.value || _editingCoreClave || "").trim();
  if (!key || !_editingCoreClave) {
    showErr($("indStudioCoreFormError"), "Primero guarde los datos del indicador.");
    return;
  }
  _workspace = "menu";
  const existing = (_catalog?.indicators || []).find(
    (x) =>
      x.id === key ||
      x.core_indicator_key === key ||
      x.amigo?.core_clave === key
  );
  if (existing) {
    openIndicator(existing.id);
    showWizardStep(2);
    return;
  }
  openNewPublication();
  if ($("fId")) {
    $("fId").value = key;
    delete $("fId").dataset.auto;
  }
  if ($("fLabel") && !$("fLabel").value) $("fLabel").value = $("fCoreNombre")?.value || key;
  fillCorePickSelect(key);
  void refreshCorePickSummary();
  showWizardStep(2);
}

function syncCoreMetricsToDataFields() {
  try {
    const bundle = _pickedCoreBundle;
    const cc = bundle
      ? coreContractFromBundle(bundle)
      : { clave: ($("fCorePick")?.value || "").trim(), metrics: [] };
    if (!cc.clave) throw new Error("Seleccione un indicador CORE.");
    if (!cc.metrics?.length) throw new Error("Ese indicador CORE no tiene métricas.");
    const table = $("fTable")?.value || "tab_municipal";
    const fields = fieldsFromCoreMetrics(cc, table);
    if ($("fFields")) $("fFields").value = fieldsToText(fields);
    renderFieldsEditor(fields);
    refreshFieldKeySelects(true);
    const sort = $("fSortBy");
    if (sort && fields[0]) sort.value = fields[0].key;
    setMultiSelectValues(
      $("fBarMetrics"),
      fields.map((f) => f.key)
    );
    showOk(
      $("indStudioFormOk"),
      `Sincronizados ${fields.length} campos desde métricas CORE. Revise el paso Datos.`
    );
    showWizardStep(3);
  } catch (e) {
    showErr($("indStudioFormError"), e.message || String(e));
  }
}

async function openIndicator(id) {
  const ind = (_catalog.indicators || []).find((x) => x.id === id);
  if (!ind) return;
  _editingId = id;
  _workspace = "menu";
  setCopyHint("");
  fillForm(ind);
  await hydratePublicationCoreLink(ind);
  updateCopyButtonVisibility();
  applyWorkspace();
}

async function onPublish(ev) {
  ev.preventDefault();
  showErr($("indStudioFormError"));
  showOk($("indStudioFormOk"));
  let ind;
  try {
    ind = buildIndicatorFromForm();
  } catch (e) {
    showErr($("indStudioFormError"), e.message || String(e));
    return;
  }
  const vsk = String(ind.vigencia_source_key || "").trim();
  if (!vsk) {
    if (!confirmPublishWithoutNest("indicator")) {
      showWizardStep(1);
      $("fVigenciaSource")?.focus();
      return;
    }
  }
  const { res, data } = await adminFetch("/api/indicators/admin/indicators", {
    method: "POST",
    body: JSON.stringify({ indicator: ind }),
  });
  if (!res?.ok) {
    showErr(
      $("indStudioFormError"),
      data?.detail?.message || data?.message || `Error HTTP ${res?.status}`
    );
    return;
  }
  resetIndicatorsCatalogCache();
  resetPresentationPresetsCache();
  await loadMetaAndCatalog();
  _editingId = ind.id;
  openIndicator(ind.id);
  const st = _statusById.get(ind.id);
  const tail =
    ind.enabled === false
      ? "Está oculto (borrador): no aparece en el menú hasta marcar «Visible: Sí»."
      : st && !st.has_data
        ? "Aún no tiene valores: cárguelos en Actualización de datos y luego recargue el Atlas (F5)."
        : "Recargue el Atlas (F5) para verlo.";
  showOk(
    $("indStudioFormOk"),
    data?.core_error
      ? `Publicado «${ind.label || ind.id}». Aviso: ${data.core_error}`
      : `Publicado «${ind.label || ind.id}». ${tail}`
  );
}

async function onDelete() {
  if (!_editingId) return;
  const cur = (_catalog?.indicators || []).find((x) => x.id === _editingId);
  if (
    !window.confirm(
      `¿Quitar «${cur?.label || _editingId}» del menú del Atlas?\n\nLos valores cargados no se borran y puede recuperarlo desde «Versiones anteriores».`
    )
  ) {
    return;
  }
  const { res, data } = await adminFetch(
    `/api/indicators/admin/indicators/${encodeURIComponent(_editingId)}`,
    { method: "DELETE" }
  );
  if (!res?.ok) {
    showErr($("indStudioFormError"), data?.detail?.message || "No se pudo eliminar");
    return;
  }
  resetIndicatorsCatalogCache();
  _editingId = null;
  $("indStudioForm").classList.add("d-none");
  $("indStudioFormEmpty").classList.remove("d-none");
  await loadMetaAndCatalog();
  showOk($("indStudioFormOk"), "Eliminado del menú. Recargue el Atlas (F5).");
}

async function onPreview() {
  const pre = $("indStudioPreview");
  if (pre && !pre.classList.contains("d-none")) {
    pre.classList.add("d-none");
    return;
  }
  let draft = null;
  try {
    draft = buildIndicatorFromForm();
  } catch (e) {
    showErr($("indStudioFormError"), e.message || String(e));
    return;
  }
  const { res, data } = await adminFetch("/api/indicators/admin/preview", {
    method: "POST",
    body: JSON.stringify({ indicator: draft, cve_mun: $("fPreviewMun")?.value || "001" }),
  });
  pre.classList.remove("d-none");
  if (!res?.ok) {
    pre.textContent = JSON.stringify(data?.detail || data, null, 2);
    return;
  }
  pre.textContent = JSON.stringify(
    {
      ok: data.ok,
      indicator_id: data.indicator_id,
      response_profile: data.response_profile,
      handler: data.handler,
      top5: data.top5?.slice?.(0, 2),
      states: data.states?.slice?.(0, 2),
      keys: Object.keys(data),
    },
    null,
    2
  );
}

function mapDbTypeToFieldType(dataType) {
  const t = String(dataType || "").toLowerCase();
  if (
    t.includes("int") ||
    t === "smallint" ||
    t === "bigint" ||
    t === "serial" ||
    t === "bigserial"
  ) {
    return "integer";
  }
  if (
    t.includes("numeric") ||
    t.includes("decimal") ||
    t.includes("double") ||
    t.includes("real") ||
    t.includes("float")
  ) {
    return "float";
  }
  return "text";
}

function humanizeColumnLabel(name) {
  return String(name || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function existingFieldKeys() {
  return new Set(parseFieldsText($("fFields")?.value || "").map((f) => f.key));
}

function addFieldLineFromColumn(col) {
  const name = (col?.name || "").trim();
  if (!name) return;
  syncFieldsTextareaFromEditor();
  const keys = existingFieldKeys();
  if (keys.has(name)) {
    if ($("indStudioColsHint")) {
      $("indStudioColsHint").textContent = `«${name}» ya está en la lista.`;
    }
    return;
  }
  const type = mapDbTypeToFieldType(col.data_type);
  const label = humanizeColumnLabel(name);
  const fields = parseFieldsText($("fFields")?.value || "");
  fields.push({
    key: name,
    column: name,
    label,
    type,
    source_table: $("fTable")?.value || "tab_municipal",
  });
  if ($("fFields")) $("fFields").value = fieldsToText(fields);
  renderFieldsEditor(fields);
  refreshFieldKeySelects(true);
  renderSeriesColorPickers();
  refreshColsPickerSelectedState();
  if ($("indStudioColsHint")) {
    $("indStudioColsHint").textContent = `Añadida «${label}» (${name}). Clic en otra para seguir armando la lista.`;
  }
}

function refreshColsPickerSelectedState() {
  const host = $("indStudioColsPicker");
  if (!host) return;
  const keys = existingFieldKeys();
  host.querySelectorAll("[data-col-name]").forEach((btn) => {
    const name = btn.getAttribute("data-col-name");
    const on = keys.has(name);
    btn.classList.toggle("is-added", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.title = on
      ? `${name} (ya en la lista)`
      : `Añadir ${name} a columnas de la vista`;
  });
}

function renderColsPicker(table, columns) {
  const host = $("indStudioColsPicker");
  const hint = $("indStudioColsHint");
  if (!host) return;
  if (!columns.length) {
    host.classList.add("d-none");
    host.innerHTML = "";
    if (hint) hint.textContent = `No hay columnas en ${table}.`;
    return;
  }
  host.classList.remove("d-none");
  host.innerHTML = "";
  const intro = document.createElement("p");
  intro.className = "small text-muted mb-2";
  intro.textContent = `Columnas en ${table} — haga clic para agregarlas a la lista:`;
  host.append(intro);
  const wrap = document.createElement("div");
  wrap.className = "ind-studio-cols-picker__list";
  for (const col of columns) {
    const name = col.name;
    if (!name) continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-sm ind-studio-col-chip";
    btn.setAttribute("data-col-name", name);
    btn.textContent = name;
    btn.addEventListener("click", () => addFieldLineFromColumn(col));
    wrap.append(btn);
  }
  host.append(wrap);
  refreshColsPickerSelectedState();
  if (hint) {
    hint.textContent = `${columns.length} columnas. Clic para armar la lista.`;
  }
}

async function onLoadCols() {
  const table = $("fTable").value;
  const hint = $("indStudioColsHint");
  if (hint) hint.textContent = "Cargando columnas…";
  const { res, data } = await adminFetch(
    `/api/indicators/admin/tables/${encodeURIComponent(table)}/columns`
  );
  if (!res?.ok) {
    if (hint) {
      hint.textContent = data?.detail?.message || "Error al cargar columnas";
    }
    $("indStudioColsPicker")?.classList.add("d-none");
    return;
  }
  renderColsPicker(table, data.columns || []);
}

function bindForm() {
  $("indStudioForm")?.addEventListener("submit", onPublish);
  $("indStudioNewBtn")?.addEventListener("click", openNew);
  $("indStudioCopyBtn")?.addEventListener("click", () => {
    if (_editingId) copyIndicatorAsNew(_editingId);
  });
  $("indStudioCopyBtnReview")?.addEventListener("click", () => {
    if (_editingId) copyIndicatorAsNew(_editingId);
  });
  $("indStudioDeleteBtn")?.addEventListener("click", () => void onDelete());
  $("indStudioPreviewBtn")?.addEventListener("click", () => void onPreview());
  $("indStudioLoadColsBtn")?.addEventListener("click", () => void onLoadCols());
  $("indStudioAuditRefreshBtn")?.addEventListener("click", () => void loadAuditLog());
  $("indStudioFieldAddBtn")?.addEventListener("click", () => addEmptyFieldRow());
  $("indStudioMetricAddBtn")?.addEventListener("click", () =>
    addMetricRow($("indStudioMetricsHost"))
  );
  $("indStudioCoreSaveBtn")?.addEventListener("click", () => void saveCoreIndicator());
  $("indStudioCoreToPubBtn")?.addEventListener("click", () => startPublicationFromCore());
  $("indStudioCoreOpenEditorBtn")?.addEventListener("click", () => {
    const key = ($("fCorePick")?.value || "").trim();
    if (key) void openCoreEditor(key);
  });
  $("indStudioCoreSyncFieldsBtn")?.addEventListener("click", () =>
    syncCoreMetricsToDataFields()
  );
  $("indStudioWsCore")?.addEventListener("click", () => setWorkspace("core"));
  $("indStudioWsMenu")?.addEventListener("click", () => setWorkspace("menu"));
  $("fCorePick")?.addEventListener("change", () => void refreshCorePickSummary());
  $("indStudioWizardBack")?.addEventListener("click", () => {
    showErr($("indStudioFormError"));
    showWizardStep(wizardNav.getStep() - 1);
  });
  $("indStudioWizardNext")?.addEventListener("click", () => {
    const err = validateWizardStep(wizardNav.getStep());
    if (err) {
      showErr($("indStudioFormError"), err);
      return;
    }
    showErr($("indStudioFormError"));
    showWizardStep(wizardNav.getStep() + 1);
  });
  $("fPreset")?.addEventListener("change", () => {
    applyPresetFormVisibility();
    ensurePresetMetricDefaults();
    scheduleLivePreview(150);
  });
  $("fProfile")?.addEventListener("change", () => {
    syncProfileForPreset();
    scheduleLivePreview();
  });
  $("fColorsUseTheme")?.addEventListener("change", () => {
    syncColorsUi();
    scheduleLivePreview();
  });
  $("fColorsManualDark")?.addEventListener("change", () => syncColorsUi());
  $("indStudioLivePreviewOpenBtn")?.addEventListener("click", () => void openPreviewModal());
  document.querySelectorAll("[data-side-tab]").forEach((tab) => {
    tab.addEventListener("click", () => setSideTab(tab.dataset.sideTab));
  });
  $("indStudioVersionsRefreshBtn")?.addEventListener("click", () => void loadCatalogVersions());
  const stepFourPanel = document.querySelector('[data-wizard-step="4"]');
  stepFourPanel?.addEventListener("change", (ev) => {
    if (ev.target?.id === "fPreset" || ev.target?.id === "fProfile") return;
    scheduleLivePreview();
  });
  $("indStudioColorsBlock")?.addEventListener("input", () => scheduleLivePreview(700));
  $("fLabel")?.addEventListener("input", () => {
    const idInp = $("fId");
    if (!idInp || _editingId || idInp.readOnly || idInp.dataset.auto !== "1") return;
    idInp.value = slugifyClave($("fLabel").value);
  });
  $("fId")?.addEventListener("input", () => {
    delete $("fId").dataset.auto;
  });
  $("fCoreNombre")?.addEventListener("input", () => {
    const c = $("fCoreClave");
    if (!c || c.readOnly || c.dataset.auto !== "1") return;
    c.value = slugifyClave($("fCoreNombre").value);
  });
  $("fCoreClave")?.addEventListener("input", () => {
    delete $("fCoreClave").dataset.auto;
  });
  $("fCompareEnabled")?.addEventListener("change", () => syncCompareAdvancedUi());
  $("fCompareTemporalEnable")?.addEventListener("change", () => syncCompareAdvancedUi());
  $("fCompareAdvancedToggle")?.addEventListener("click", () => toggleCompareAdvancedPanel());
  $("fTable")?.addEventListener("change", () => {
    $("indStudioColsPicker")?.classList.add("d-none");
    if ($("indStudioColsHint")) $("indStudioColsHint").textContent = "";
  });
  $("fBarMetrics")?.addEventListener("change", () => renderSeriesColorPickers());
  $("fMetaNotasAdd")?.addEventListener("click", () => {
    $("fMetaNotasHost")?.append(renderMetaNotaRow());
  });
  $("fMetaShowAll")?.addEventListener("click", () => setAllMetaShow(true));
  $("fMetaShowNone")?.addEventListener("click", () => setAllMetaShow(false));
  $("fUnit")?.addEventListener("input", () => {
    if (!$("fMetaUnidad").value.trim() && $("fUnit").value.trim()) {
      const u = $("fUnit").value.trim();
      $("fMetaUnidad").value = u.charAt(0).toUpperCase() + u.slice(1);
    }
  });
}

async function main() {
  const errBox = $("indStudioError");
  try {
    const shell = createStudioShell(
      studioIdsFromPrefix("indStudio", { loginError: "indStudioError" }),
      {
        activeNav: "indicators",
        onEnterDashboard: () => loadMetaAndCatalog(),
        onDashboardError: (err) =>
          showErr($("indStudioError"), err?.message || String(err)),
      }
    );
    await shell.boot();
  } catch (err) {
    console.error(err);
    if (errBox) {
      errBox.classList.remove("d-none");
      errBox.textContent = err?.message || String(err);
    }
  }
  try {
    bindForm();
  } catch (err) {
    console.error("bindForm", err);
  }
}

/** Shell v2 — enlazar UI tras montar panel en #gs2StudioMount */
export function bindIndicatorsStudioUi() {
  bindForm();
}

/** Shell v2 — cargar meta y catálogo */
export function enterIndicatorsStudioDashboard() {
  return loadMetaAndCatalog();
}

if (document.getElementById("indStudioLoginForm")) {
  main();
}
