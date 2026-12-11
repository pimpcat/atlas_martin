/**
 * Vigilancia INEGI — módulo nativo Studio v2 (MGN + DCAH + AGEEML + DENUE).
 */
import { staleCheck } from "../shell/mountGuard.js";
import { adminDownloadBlob, adminFetch } from "../../../js/visorAdminAuth.js";

export const VIEW_ID = "inegi-watcher";

export const VIEW_META = {
  id: VIEW_ID,
  title: "Vigilancia INEGI",
  subtitle:
    "Visor geográfico + Indicadores + Análisis + Explorador municipal — latest → staging → paquete → apply",
  navActiveId: "inegi-watcher",
};

/** Familias de vigilancia (UI). */
const FAMILY_TABS = [
  { id: "visor", label: "Visor geográfico" },
  { id: "indicadores", label: "Indicadores" },
  { id: "analisis", label: "Análisis" },
  { id: "explorador_municipal", label: "Explorador municipal" },
];

/**
 * Fuentes por familia. `group` alimenta <optgroup> del combo.
 * Indicadores: mismos grupos del panel lateral / catalog.json
 * (Sociodemografía, Vivienda, Economía, Gobierno).
 */
const SOURCE_TABS = [
  { id: "marco_geoestadistico", label: "Marco (MGN)", family: "visor", group: "Territorio" },
  { id: "colonias_dcah", label: "Colonias (DCAH)", family: "visor", group: "Territorio" },
  { id: "localidades_ageeml", label: "Localidades (AGEEML)", family: "visor", group: "Territorio" },
  { id: "denue", label: "DENUE", family: "visor", group: "Economía / UE" },
  { id: "agua_saneamiento", label: "Agua/saneamiento (APS)", family: "visor", group: "Infraestructura" },
  { id: "residuos_solidos", label: "Residuos (RSU)", family: "visor", group: "Infraestructura" },
  { id: "clues", label: "Salud (CLUES)", family: "visor", group: "Salud" },
  { id: "red_nacional_caminos", label: "Caminos (RNC)", family: "visor", group: "Infraestructura" },
  // Sociodemografía (orden ≈ catalog.json)
  { id: "indicadores_poblacion", label: "Población (CPV)", family: "indicadores", group: "Sociodemografía" },
  { id: "indicadores_crecimiento", label: "Crecimiento (CPV)", family: "indicadores", group: "Sociodemografía" },
  { id: "indicadores_edad_mediana", label: "Edad mediana (CPV)", family: "indicadores", group: "Sociodemografía" },
  { id: "indicadores_nacimientos", label: "Nacimientos (ENR)", family: "indicadores", group: "Sociodemografía" },
  { id: "indicadores_defunciones", label: "Defunciones (EDR)", family: "indicadores", group: "Sociodemografía" },
  { id: "indicadores_unidades_medicas", label: "Unidades médicas (CLUES)", family: "indicadores", group: "Sociodemografía" },
  { id: "indicadores_escolaridad", label: "Escolaridad (CPV)", family: "indicadores", group: "Sociodemografía" },
  { id: "indicadores_analfabetismo", label: "Analfabetismo (CPV)", family: "indicadores", group: "Sociodemografía" },
  // Vivienda
  { id: "indicadores_participacion_vivh", label: "Participación vivh (CPV)", family: "indicadores", group: "Vivienda" },
  { id: "indicadores_servicios_vivh", label: "Servicios vivh (CPV)", family: "indicadores", group: "Vivienda" },
  { id: "indicadores_viviendas_particulares", label: "Viviendas particulares (ITER)", family: "explorador_municipal", group: "Inicio" },
  { id: "explorador_pobreza", label: "Población en pobreza", family: "explorador_municipal", group: "Inicio" },
  { id: "explorador_rezago", label: "Rezago social", family: "explorador_municipal", group: "Inicio" },
  { id: "explorador_marginacion", label: "Marginación", family: "explorador_municipal", group: "Inicio" },
  // Economía
  { id: "indicadores_poblacion_ocupada", label: "Población ocupada (CPV)", family: "indicadores", group: "Economía" },
  { id: "indicadores_caracteristicas_economicas", label: "Características económicas (CE)", family: "indicadores", group: "Economía" },
  { id: "indicadores_unidades_economicas", label: "Unidades económicas (DENUE)", family: "indicadores", group: "Economía" },
  { id: "indicadores_superficie_agricultura", label: "Superficie con agricultura (AMCA)", family: "indicadores", group: "Economía" },
  // Gobierno
  { id: "indicadores_inversion_publica", label: "Inversión pública (24.10)", family: "indicadores", group: "Gobierno" },
  { id: "indicadores_instituciones_admin", label: "Instituciones administración pública (CNGMD)", family: "indicadores", group: "Gobierno" },
  { id: "indicadores_habitantes_por_policia", label: "Habitantes por policía (CNGMD)", family: "indicadores", group: "Gobierno" },
  { id: "iter_localidades", label: "ITER localidades (CPV)", family: "analisis", group: "Censos" },
  { id: "inv_manzanas", label: "INV manzanas", family: "analisis", group: "Censos" },
];

function sourceSelectHtml(familySources, selectedId) {
  const groups = [];
  const seen = new Set();
  for (const t of familySources) {
    const g = t.group || "Otros";
    if (!seen.has(g)) {
      seen.add(g);
      groups.push(g);
    }
  }
  const opts = groups
    .map((g) => {
      const items = familySources
        .filter((t) => (t.group || "Otros") === g)
        .map(
          (t) =>
            `<option value="${esc(t.id)}" ${
              t.id === selectedId ? "selected" : ""
            }>${esc(t.label)}</option>`,
        )
        .join("");
      return `<optgroup label="${esc(g)}">${items}</optgroup>`;
    })
    .join("");
  return `
    <div class="d-flex flex-wrap align-items-center gap-2 mb-3" id="inegiWatcherSourceTabs">
      <label class="form-label mb-0 small text-muted" for="inegiWatcherSourceSelect">Fuente</label>
      <select id="inegiWatcherSourceSelect" class="form-select form-select-sm" style="min-width:16rem;max-width:32rem">
        ${opts}
      </select>
      <span class="small text-muted">${familySources.length} watchers</span>
    </div>`;
}

let currentFamilyId = "visor";
let currentSourceId = "marco_geoestadistico";
/** Invalida respuestas async al cambiar de fuente (evita pintar Marco sobre Escolaridad, etc.). */
let panelSeq = 0;

/** Preferencia Studio: tras deliver DENUE, ofrecer pipe del indicador UE. */
const LS_DENUE_UE_FOLLOWUP = "grosig.iw.denueFollowUpUe";
/** Evita re-ofrecer el follow-up en cada poll del mismo deliver. */
let denueUeFollowUpShownFor = null;

function getDenueUeFollowUpPref() {
  try {
    return localStorage.getItem(LS_DENUE_UE_FOLLOWUP) === "no" ? "no" : "yes";
  } catch (_) {
    return "yes";
  }
}

function setDenueUeFollowUpPref(value) {
  try {
    localStorage.setItem(LS_DENUE_UE_FOLLOWUP, value === "no" ? "no" : "yes");
  } catch (_) {
    /* ignore */
  }
}

/**
 * Cambia familia+fuente en UI (Visor ↔ Indicadores) y refresca panel.
 * @param {string} sid
 * @param {{ refresh?: boolean }} [opts]
 */
function navigateWatcherSource(sid, opts = {}) {
  const next = String(sid || "").trim();
  if (!next || next === currentSourceId) return;
  const fam = familyOfSource(next);
  currentFamilyId = fam;
  currentSourceId = next;
  panelSeq += 1;
  document.querySelectorAll("#inegiWatcherFamilyTabs .nav-link").forEach((el) => {
    el.classList.toggle("active", el.getAttribute("data-family-id") === fam);
  });
  const host = document.getElementById("inegiWatcherSourceTabs");
  if (host) {
    const familySources = sourcesForFamily(fam);
    const wrap = document.createElement("div");
    wrap.innerHTML = sourceSelectHtml(familySources, next).trim();
    const node = wrap.firstElementChild;
    if (node) {
      host.replaceWith(node);
      document.getElementById("inegiWatcherSourceSelect")?.addEventListener("change", (ev) => {
        navigateWatcherSource(ev.target?.value);
      });
    }
  }
  const lab = document.getElementById("inegiWatcherSourceLabel");
  if (lab) {
    lab.textContent = SOURCE_TABS.find((t) => t.id === next)?.label || next;
  }
  syncSourceChrome();
  stopDownloadPoll();
  stopDeliverPoll();
  stopPackagePoll();
  stopPipelinePoll();
  lastDownloadArtifact = null;
  lastDeliverSummary = null;
  deliverModalShownFor = null;
  denueUeFollowUpShownFor = null;
  if (opts.refresh !== false) void refreshPanel();
  // Si «Correr todo (instancia)» va en esta fuente, reanuda la barra de abajo.
  // Cambiar de pestaña solo cambia la vista: no cancela la corrida.
  void pollRunAll();
}

function sourcesForFamily(familyId) {
  return SOURCE_TABS.filter((t) => t.family === (familyId || "visor"));
}

function familyOfSource(sourceId) {
  return SOURCE_TABS.find((t) => t.id === sourceId)?.family || "visor";
}

function isAgeeml() {
  return currentSourceId === "localidades_ageeml";
}

function isIterLocalidad() {
  return currentSourceId === "iter_localidades";
}

function isInvManzanas() {
  return currentSourceId === "inv_manzanas";
}

function isDenue() {
  return currentSourceId === "denue";
}

function isAps() {
  return currentSourceId === "agua_saneamiento";
}

function isRsu() {
  return currentSourceId === "residuos_solidos";
}

function isClues() {
  return currentSourceId === "clues";
}

function isRnc() {
  return currentSourceId === "red_nacional_caminos";
}

function isIndicadorPoblacion() {
  return currentSourceId === "indicadores_poblacion";
}

function isIndicadorCrecimiento() {
  return currentSourceId === "indicadores_crecimiento";
}

function isIndicadorParticipacionVivh() {
  return currentSourceId === "indicadores_participacion_vivh";
}

function isIndicadorServiciosVivh() {
  return currentSourceId === "indicadores_servicios_vivh";
}

function isIndicadorViviendasParticulares() {
  return currentSourceId === "indicadores_viviendas_particulares";
}

function isExploradorPobreza() {
  return currentSourceId === "explorador_pobreza";
}

function isExploradorRezago() {
  return currentSourceId === "explorador_rezago";
}

function isExploradorMarginacion() {
  return currentSourceId === "explorador_marginacion";
}

/** KPIs de Inicio en Explorador municipal (pobreza / rezago / marginación). */
function isExploradorInicioKpi() {
  return isExploradorPobreza() || isExploradorRezago() || isExploradorMarginacion();
}

function isIndicadorEdadMediana() {
  return currentSourceId === "indicadores_edad_mediana";
}

function isIndicadorEscolaridad() {
  return currentSourceId === "indicadores_escolaridad";
}

function isIndicadorAnalfabetismo() {
  return currentSourceId === "indicadores_analfabetismo";
}

function isIndicadorPoblacionOcupada() {
  return currentSourceId === "indicadores_poblacion_ocupada";
}

function isIndicadorCaracteristicasEconomicas() {
  return currentSourceId === "indicadores_caracteristicas_economicas";
}

function isIndicadorUnidadesEconomicas() {
  return currentSourceId === "indicadores_unidades_economicas";
}

function isIndicadorSuperficieAgricultura() {
  return currentSourceId === "indicadores_superficie_agricultura";
}

function isIndicadorInversionPublica() {
  return currentSourceId === "indicadores_inversion_publica";
}

function isIndicadorInstitucionesAdmin() {
  return currentSourceId === "indicadores_instituciones_admin";
}

function isIndicadorHabitantesPorPolicia() {
  return currentSourceId === "indicadores_habitantes_por_policia";
}

function isIndicadorNacimientos() {
  return currentSourceId === "indicadores_nacimientos";
}

function isIndicadorDefunciones() {
  return currentSourceId === "indicadores_defunciones";
}

function isIndicadorUnidadesMedicas() {
  return currentSourceId === "indicadores_unidades_medicas";
}

/** ENR/EDR: moldes municipal + nacional. */
function isIndicadorVitalDual() {
  return isIndicadorNacimientos() || isIndicadorDefunciones();
}

/** Dual mold (municipal + nacional): ENR/EDR + Escolaridad/Analfabetismo/Ocupada CPV. */
function isIndicadorDualMold() {
  return (
    isIndicadorVitalDual() ||
    isIndicadorEscolaridad() ||
    isIndicadorAnalfabetismo() ||
    isIndicadorPoblacionOcupada()
  );
}

/** Indicadores con molde Excel → Data Refresh (sin SHP). */
function isIndicadorMolde() {
  return (
    isIndicadorPoblacion() ||
    isIndicadorCrecimiento() ||
    isIndicadorParticipacionVivh() ||
    isIndicadorServiciosVivh() ||
    isIndicadorEdadMediana() ||
    isIndicadorEscolaridad() ||
    isIndicadorAnalfabetismo() ||
    isIndicadorPoblacionOcupada() ||
    isIndicadorCaracteristicasEconomicas() ||
    isIndicadorUnidadesEconomicas() ||
    isIndicadorSuperficieAgricultura() ||
    isIndicadorInversionPublica() ||
    isIndicadorInstitucionesAdmin() ||
    isIndicadorHabitantesPorPolicia() ||
    isIndicadorViviendasParticulares() ||
    isExploradorPobreza() ||
    isExploradorRezago() ||
    isExploradorMarginacion() ||
    isIndicadorNacimientos() ||
    isIndicadorDefunciones() ||
    isIndicadorUnidadesMedicas()
  );
}

/** APS/RSU: ZIP nacional multi-SHP → una capa amigo. */
function isNacionalMerge() {
  return isAps() || isRsu();
}

/** Fuentes con novedad por edición/fingerprint (no UPC de biblioteca). */
function isEditionSource() {
  return isAgeeml() || isDenue() || isClues() || isIndicadorMolde() || isIterLocalidad() || isInvManzanas();
}

function iwUrl(path, extraQuery) {
  const u = new URL(path, window.location.origin);
  u.searchParams.set("source_id", currentSourceId || "marco_geoestadistico");
  if (extraQuery && typeof extraQuery === "object") {
    Object.entries(extraQuery).forEach(([k, v]) => {
      if (v != null && v !== "") u.searchParams.set(k, String(v));
    });
  }
  return u.pathname + u.search;
}

function iwFetch(path, opts, extraQuery) {
  return adminFetch(iwUrl(path, extraQuery), opts);
}

let runAllTimer = null;
/** Último estado de «Correr todo (instancia)» (para no lanzar follow-ups manuales a medias). */
let lastRunAllStatus = null;

function isRunAllActive() {
  const st = String(lastRunAllStatus?.status || "");
  return st === "running" || st === "run_all_started" || st === "run_all_in_progress";
}

function formatElapsed(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n < 0) return "";
  const m = Math.floor(n / 60);
  const s = Math.floor(n % 60);
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h} h ${m % 60} min`;
  }
  if (m > 0) return `${m} min ${String(s).padStart(2, "0")} s`;
  return `${s} s`;
}

function renderRunAll(data) {
  const el = document.getElementById("inegiWatcherRunAllStatus");
  const btn = document.getElementById("inegiWatcherRunAllBtn");
  if (!el) return;
  lastRunAllStatus = data || null;
  const st = String(data?.status || "idle");
  const running = st === "running" || st === "run_all_started" || st === "run_all_in_progress";
  if (btn) {
    btn.disabled = running;
    btn.textContent = running ? "Corriendo instancia…" : "Correr todo (instancia)";
  }
  if (st === "idle") {
    el.textContent = "";
    return;
  }
  const ent = data?.cve_ent ? ` · entidad ${data.cve_ent}` : "";
  const done = `${data?.done ?? 0}/${data?.total ?? 0}`;
  const elapsedFrom = (sec, iso) => {
    if (Number.isFinite(Number(sec))) return formatElapsed(sec);
    const t0 = Date.parse(iso || "");
    return Number.isFinite(t0) ? formatElapsed((Date.now() - t0) / 1000) : "";
  };
  const totalElapsed = elapsedFrom(data?.elapsed_seconds, data?.started_at);
  const totalNote = totalElapsed ? ` · total ${totalElapsed}` : "";
  if (running) {
    const curElapsed = elapsedFrom(data?.current_elapsed_seconds, data?.current_started_at);
    const since = curElapsed ? ` (${curElapsed})` : "";
    const here = data?.current && data.current === currentSourceId;
    el.textContent = `Instancia${ent}: ${done}${totalNote}${data?.current ? ` · ${data.current}${since}` : ""}${
      here
        ? " · avance abajo (cambiar de pestaña no cancela)"
        : " · cambie a esa pestaña para ver la barra (no cancela)"
    }`;
    if (here && !pipelinePollTimer) startPipelinePoll();
    return;
  }
  if (st === "interrupted") {
    el.textContent = `Instancia${ent}: interrumpida en ${done}${totalNote} (la API se reinició). Vuelva a pulsar «Correr todo (instancia)».`;
    return;
  }
  const failed = Array.isArray(data?.failed) ? data.failed : [];
  const results = Array.isArray(data?.results) ? data.results : [];
  const head = failed.length
    ? `Instancia${ent}: terminó ${done}${totalNote} · con error: ${failed.join(", ")}`
    : `Instancia${ent}: terminó ${done}${totalNote} sin errores`;
  if (!results.length) {
    el.textContent = head;
    return;
  }
  const LABEL = { pipeline_done: "aplicado", up_to_date: "sin novedad", error: "error" };
  const rows = results
    .map((r) => {
      const cls = !r.ok ? "text-danger" : r.status === "pipeline_done" ? "text-success" : "text-muted";
      const dur = formatElapsed(r.elapsed_seconds);
      return `<li class="${cls}"><code>${esc(r.source_id)}</code> · ${esc(LABEL[r.status] || r.status)}${
        dur ? ` · ${esc(dur)}` : ""
      }${r.message ? ` — ${esc(String(r.message).slice(0, 140))}` : ""}</li>`;
    })
    .join("");
  el.innerHTML = `<details open><summary>${esc(head)}</summary><ul class="small mb-0 ps-3">${rows}</ul></details>`;
}

async function pollRunAll() {
  const r = await adminFetch("/api/admin/inegi-watcher/run-all");
  if (!fetchOk(r)) return;
  renderRunAll(r.data);
  if (runAllTimer) clearTimeout(runAllTimer);
  if (String(r.data?.status || "") === "running") {
    runAllTimer = setTimeout(() => void pollRunAll(), 5000);
  }
}

async function runAllInstance() {
  if (
    !window.confirm(
      "¿Correr todas las fuentes habilitadas de la instancia de su sesión?\n" +
        "Una por una: detecta, descarga, empaqueta y aplica solo lo que sea nuevo.\n" +
        "Puede tardar bastante; el avance se muestra junto al botón."
    )
  ) {
    return;
  }
  const r = await adminFetch("/api/admin/inegi-watcher/run-all", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirm: true, only_if_new: true }),
  });
  if (!fetchOk(r)) {
    window.alert(r?.data?.detail?.message || r?.data?.message || "No se pudo iniciar «Correr todo (instancia)».");
    return;
  }
  renderRunAll(r.data);
  runAllTimer = setTimeout(() => void pollRunAll(), 3000);
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** adminFetch devuelve { res, data, networkError } — el HTTP está en .res */
function fetchOk(r) {
  return !!(r && !r.networkError && r.res && r.res.ok);
}

/** Ciudad de México: America/Mexico_City = UTC−6 todo el año (sin DST desde 2022). */
function formatCdmx(isoOrDate) {
  if (isoOrDate == null || isoOrDate === "") return "—";
  let d;
  if (isoOrDate instanceof Date) d = isoOrDate;
  else {
    const raw = String(isoOrDate).trim();
    d = new Date(/Z$|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : raw + "Z");
  }
  if (Number.isNaN(d.getTime())) return String(isoOrDate);
  const text = new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d);
  return `${text} CDMX`;
}

function fetchStatus(r) {
  return r?.res?.status ?? 0;
}

function fetchErrMsg(r, fallback = "Error") {
  const d = r?.data?.detail;
  if (typeof d === "string" && d.trim()) return d;
  if (d && (d.message || d.error)) return d.message || d.error;
  return r?.data?.message || r?.data?.error || fallback;
}

function statusBadge(status) {
  const st = String(status || "").toLowerCase();
  let cls = "text-bg-secondary";
  if (
    st === "ok" ||
    st === "probe_ok" ||
    st === "downloaded" ||
    st === "already_present" ||
    st === "inventoried" ||
    st === "packaged" ||
    st === "package_already_present" ||
    st === "deleted" ||
    st === "already_clean" ||
    st === "download_started" ||
    st === "deliver_started" ||
    st === "delivered" ||
    st === "pipeline_done" ||
    st === "pipeline_started" ||
    st === "up_to_date" ||
    st === "done"
  ) {
    cls = "text-bg-success";
  } else if (
    st === "new_edition" ||
    st === "download_in_progress" ||
    st === "downloading" ||
    st === "starting" ||
    st === "deliver_in_progress" ||
    st === "pipeline_in_progress" ||
    st === "preparing" ||
    st === "comparing" ||
    st === "applying" ||
    st === "bootstrap" ||
    st === "derived" ||
    st === "dry_run" ||
    st === "inventory" ||
    st === "package" ||
    st === "deliver" ||
    st === "cleanup" ||
    st === "queued" ||
    st === "delivered_with_reconcile_warning" ||
    st === "delivered_with_derived_warning" ||
    st === "delivered_with_warnings"
  ) {
    cls = "text-bg-warning";
  } else if (st === "empty" || st === "never_run" || st === "disabled") {
    cls = "text-bg-info";
  } else if (
    st === "error" ||
    st === "probe_failed" ||
    st === "download_failed" ||
    st === "zip_not_found" ||
    st === "missing_on_disk"
  ) {
    cls = "text-bg-danger";
  }
  return `<span class="badge ${cls}">${esc(status || "—")}</span>`;
}

function sourceHintText() {
  if (isIndicadorEscolaridad()) {
    return (
      "CPV escolaridad: latest → Educación EUM hoja <code>14</code> col N (entidades) + " +
      "ITER <code>GRAPROES</code> (Total del Municipio) → moldes " +
      "<code>socio_escolaridad</code> + <code>__nacional</code> → Data Refresh dual."
    );
  }
  if (isIndicadorAnalfabetismo()) {
    return (
      "CPV analfabetismo: latest → Educación entidad+EUM hoja <code>04</code> (Total/Total) + " +
      "prev_latest alfabetismo estatal → moldes " +
      "<code>socio_analfabetismo</code> + <code>__nacional</code> → Data Refresh dual."
    );
  }
  if (isIndicadorPoblacionOcupada()) {
    return (
      "CPV población ocupada: latest → Características económicas entidad+EUM hoja <code>04</code> " +
      "(Sexo=Total; col Ocupada; pivote escolaridad) → moldes " +
      "<code>eco_poblacion_ocupada</code> + <code>__nacional</code> (<code>pea_ocup</code>) → Data Refresh dual."
    );
  }
  if (isIndicadorCaracteristicasEconomicas()) {
    return (
      "CE datos abiertos: latest quinquenal → ZIP entidad + nacional → " +
      "<code>CODIGO=TOTAL DE SECTOR</code> + <code>ID_ESTRATO</code> vacío → " +
      "<code>UE</code>/<code>H001A</code>/<code>A111A</code> → " +
      "<code>molde_eco_caracteristicas_economicas.xlsx</code> (mun + Nacional + Estatal) → Data Refresh."
    );
  }
  if (isIndicadorUnidadesEconomicas()) {
    return (
      "DENUE → indicador: reusa edición/ZIP del watcher espacial DENUE (o cuenta <code>geo.c_denue</code>) → " +
      "<code>molde_eco_unidades_economicas.xlsx</code> (<code>ue_den</code>; Estatal=suma) → Data Refresh + ficha."
    );
  }
  if (isIndicadorSuperficieAgricultura()) {
    return (
      "AMCA cuadro 07 → <code>molde_eco_superficie_agricultura.xlsx</code> " +
      "(<code>sup_cieloabtot</code> / sembrada total·temporal·riego; entidad activa) → Data Refresh + ficha."
    );
  }
  if (isIndicadorInversionPublica()) {
    return (
      "México en Cifras · De integración · latest → cuadro <code>24.10</code> de la entidad activa → " +
      "nombres a <code>cve_mun</code> CORE → <code>molde_gov_inversion_publica.xlsx</code> " +
      "(municipios + Estatal; Nacional vacío) → Data Refresh + ficha."
    );
  }
  if (isIndicadorInstitucionesAdmin()) {
    return (
      "CNGMD · todos los años → latest «Estructura organizacional y recursos» → " +
      "hoja 1 (instituciones) + hoja 4 (personal) de la entidad activa → " +
      "<code>molde_gov_instituciones_admin_publica.xlsx</code> (municipios + Nacional + Estatal)."
    );
  }
  if (isIndicadorHabitantesPorPolicia()) {
    return (
      "CNGMD datos abiertos · Seguridad pública · Recursos humanos → suma <code>sexostt</code> " +
      "+ población del censo latest → <code>molde_gov_habitantes_por_policia.xlsx</code> " +
      "(<code>pob_tot</code> / <code>pol_prev</code> / <code>habxpol</code>)."
    );
  }
  if (isIndicadorEdadMediana()) {
    return (
      "CPV edad mediana: latest → hoja <code>04</code> col F → " +
      "<code>molde_socio_edad_mediana.xlsx</code> → Data Refresh. " +
      "Multi-estado: <code>{abbr}</code> en el nombre del XLSX (p. ej. gro)."
    );
  }
  if (isIndicadorCrecimiento()) {
    return (
      "CPV crecimiento: 3 censos (latest/prev/prev_prev) → " +
      "<code>molde_socio_crecimiento.xlsx</code> (<code>dist_porc</code>, <code>creci_00_10</code>, <code>creci_10_20</code>) → Data Refresh. " +
      "Periodos CAGR editables en este perfil."
    );
  }
  if (isIndicadorParticipacionVivh()) {
    return (
      "CPV participación vivh: 3 censos vivienda (latest/prev/prev_prev) → " +
      "<code>molde_viv_participacion_vivh.xlsx</code> (<code>part_por_vivh</code>, <code>creci_viv_pp_prev</code>, <code>creci_viv_prev_latest</code>) → Data Refresh. " +
      "Periodos CAGR editables en este perfil."
    );
  }
  if (isIndicadorPoblacion()) {
    return (
      "CPV: olfatea años de censo → descarga tabulados latest+prev → " +
      "receta Excel → <code>molde_socio_poblacion.xlsx</code> → Data Refresh indicadores. " +
      "Contrato fijo: <code>pob_tot</code>=latest, <code>pob_tot_2010</code>=prev."
    );
  }
  if (isRnc()) {
    return (
      "RNC (programas/rnc): latest = edición anual. GPKG/SHP nacional capa <code>red_vial</code> → " +
      "clip PostGIS con <code>geo.c_mun</code> → apply."
    );
  }
  return (
    "Latest canónico: año del título = edición; se excluyen «censo»/«encuesta». " +
    "Flujo: validar/descargar → inventariar → empaquetar → " +
    "<strong>Aplicar a AMIGO</strong> (prepare+apply+bootstrap)."
  );
}

function renderShell() {
  const familySources = sourcesForFamily(currentFamilyId);
  return `
  <div class="gs2-studio-module gs2-studio-inegi-watcher gs2-scroll p-3 pb-5" id="inegiWatcherRoot">
    <ul class="nav nav-pills mb-2 gap-1" id="inegiWatcherFamilyTabs" role="tablist">
      ${FAMILY_TABS.map(
        (f) => `
        <li class="nav-item" role="presentation">
          <button type="button" class="nav-link ${f.id === currentFamilyId ? "active" : ""}"
            data-family-id="${esc(f.id)}" role="tab">${esc(f.label)}</button>
        </li>`
      ).join("")}
    </ul>
    ${sourceSelectHtml(familySources, currentSourceId)}
    <div class="alert alert-secondary py-2 px-3 small mb-3" role="status" id="inegiWatcherSourceHint">
      Fuente activa: <strong id="inegiWatcherSourceLabel">${esc(
        SOURCE_TABS.find((t) => t.id === currentSourceId)?.label || currentSourceId
      )}</strong>.
      <span id="inegiWatcherSourceHintText">${sourceHintText()}</span>
    </div>
    <div class="row g-3">
      <div class="col-lg-5">
        <div class="card shadow-sm mb-3">
          <div class="card-header fw-semibold d-flex justify-content-between align-items-center">
            <span>Estado</span>
            <button type="button" class="btn btn-sm btn-outline-secondary" id="inegiWatcherRefreshBtn">Actualizar</button>
          </div>
          <div class="card-body small" id="inegiWatcherStatusBody">
            <p class="text-muted mb-0">Cargando…</p>
          </div>
          <div class="card-footer d-flex flex-wrap gap-2">
            <button type="button" class="btn btn-sm btn-primary" id="inegiWatcherRunBtn">Ejecutar dry-run</button>
            <button type="button" class="btn btn-sm gs2-iw-btn-accept" id="inegiWatcherAcceptBtn" title="Marca el latest canónico como last_known">
              Aceptar último como conocido
            </button>
            <button type="button" class="btn btn-sm btn-outline-primary" id="inegiWatcherProbeBtn" title="HEAD/probe del ZIP estatal del latest canónico">
              Validar URL ZIP
            </button>
            <button type="button" class="btn btn-sm btn-outline-success" id="inegiWatcherDownloadBtn" title="Descarga el ZIP estatal a staging (progreso en vivo)">
              Descargar ZIP staging
            </button>
            <button type="button" class="btn btn-sm btn-outline-secondary" id="inegiWatcherInventoryBtn" title="Clasifica SHP del ZIP en staging (visor vs diferidos)">
              Inventariar SHP
            </button>
            <button type="button" class="btn btn-sm btn-outline-primary" id="inegiWatcherPackageBtn" title="Empaqueta capas visor → manifest + amigo_key.zip (local)">
              Empaquetar bandeja
            </button>
            <button type="button" class="btn btn-sm btn-outline-dark" id="inegiWatcherPackageXlsxBtn" title="Descarga atributos del paquete empaquetado como XLSX (solo lectura; no altera ZIPs ni entra en Correr todo)">
              Descargar XLSX empaquetado
            </button>
            <button type="button" class="btn btn-sm btn-outline-primary" id="inegiWatcherPackageXlsxNacionalBtn" hidden title="Descarga el molde nacional (01–32) del paquete">
              Descargar molde nacional
            </button>
            <button type="button" class="btn btn-sm btn-success" id="inegiWatcherDeliverBtn" title="Prepare + apply por capa + bootstrap Martin (reconcile_all)">
              Aplicar a AMIGO (completo)
            </button>
            <button type="button" class="btn btn-sm btn-warning" id="inegiWatcherPipelineBtn" title="Dry-run → download → package → apply → cleanup">
              Correr todo
            </button>
            <button type="button" class="btn btn-sm btn-dark" id="inegiWatcherRunAllBtn" title="Pipe completo de todas las fuentes habilitadas de la instancia de la sesión, en serie (solo novedades)">
              Correr todo (instancia)
            </button>
            <span class="small text-muted align-self-center" id="inegiWatcherRunAllStatus"></span>
            <button type="button" class="btn btn-sm btn-outline-danger" id="inegiWatcherDeleteBtn" title="Borra ZIP/meta de staging del UPC actual">
              Borrar staging
            </button>
            <label class="btn btn-sm btn-outline-dark mb-0" id="inegiWatcherUploadWrap" hidden title="Subir CSV UTF-8 o DBF AGEEML a staging">
              Subir CSV/DBF
              <input type="file" id="inegiWatcherUploadInput" accept=".csv,.dbf,.CSV,.DBF" hidden />
            </label>
          </div>
        </div>
        <div class="card shadow-sm">
          <div class="card-header fw-semibold">Última detección / comparación</div>
          <div class="card-body small" id="inegiWatcherCompareBody">
            <p class="text-muted mb-0">Sin datos.</p>
          </div>
        </div>
        <div class="card shadow-sm mt-3">
          <div class="card-header fw-semibold d-flex justify-content-between align-items-center">
            <span>Staging / entrega AMIGO</span>
            <button type="button" class="btn btn-sm btn-outline-primary" id="inegiWatcherDeliverReportBtn" hidden>
              Ver resumen
            </button>
          </div>
          <div class="card-body small" id="inegiWatcherDownloadBody">
            <p class="text-muted mb-0">Sin descarga.</p>
          </div>
        </div>
        <div class="card shadow-sm mt-3">
          <div class="card-header fw-semibold d-flex justify-content-between align-items-center">
            <span>Historial de corridas</span>
            <button type="button" class="btn btn-sm btn-outline-secondary" id="inegiWatcherRunsRefreshBtn" title="Actualizar lista">
              Actualizar
            </button>
          </div>
          <div class="card-body small" id="inegiWatcherRunsBody">
            <p class="text-muted mb-0">Cargando…</p>
          </div>
        </div>
      </div>
      <dialog id="inegiWatcherDeliverDialog" class="gs2-iw-deliver-dialog">
        <div class="p-3" style="min-width:min(40rem,92vw);max-width:52rem">
          <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
            <h2 class="h5 mb-0">Resumen de entrega a AMIGO</h2>
            <button type="button" class="btn btn-sm btn-outline-secondary" id="inegiWatcherDeliverDialogClose">Cerrar</button>
          </div>
          <div id="inegiWatcherDeliverDialogBody" class="small"></div>
        </div>
      </dialog>
      <dialog id="inegiWatcherRunDialog" class="gs2-iw-deliver-dialog">
        <div class="p-3" style="min-width:min(36rem,92vw);max-width:48rem">
          <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
            <h2 class="h5 mb-0">Detalle de corrida</h2>
            <button type="button" class="btn btn-sm btn-outline-secondary" id="inegiWatcherRunDialogClose">Cerrar</button>
          </div>
          <div id="inegiWatcherRunDialogBody" class="small"></div>
        </div>
      </dialog>
      <div class="col-lg-7">
        <details class="card shadow-sm gs2-iw-profile-details">
          <summary class="card-header fw-semibold gs2-iw-profile-summary">
            <span>Perfil (URLs y reglas)</span>
            <span class="text-muted fw-normal small ms-2">clic para expandir / configurar</span>
          </summary>
          <div class="card-body small">
            <form id="inegiWatcherProfileForm" class="row g-2">
              <div class="col-md-6">
                <label class="form-label mb-0" for="iwCatalogUrl">catalog_url</label>
                <input class="form-control form-control-sm" id="iwCatalogUrl" name="catalog_url" />
              </div>
              <div class="col-md-6">
                <label class="form-label mb-0" for="iwCatalogFetchUrl">catalog_fetch_url (fallback HTML)</label>
                <input class="form-control form-control-sm" id="iwCatalogFetchUrl" name="catalog_fetch_url" />
              </div>
              <div class="col-md-4">
                <label class="form-label mb-0" for="iwScrapeMode">scrape_mode</label>
                <select class="form-select form-select-sm" id="iwScrapeMode" name="scrape_mode">
                  <option value="api">api</option>
                  <option value="html">html</option>
                  <option value="auto">auto</option>
                  <option value="cpv_years">cpv_years</option>
                  <option value="cpv_years_triple">cpv_years_triple</option>
                  <option value="cpv_years_latest">cpv_years_latest</option>
                  <option value="ageeml">ageeml</option>
                  <option value="denue">denue</option>
                  <option value="clues">clues</option>
                  <option value="mec_integracion_24_10">mec_integracion_24_10</option>
                  <option value="cngmd_est_org_rec">cngmd_est_org_rec</option>
                  <option value="cngmd_rec_huma_sp">cngmd_rec_huma_sp</option>
                  <option value="cpv_iter_localidades">cpv_iter_localidades</option>
                  <option value="cpv_iter_viviendas">cpv_iter_viviendas</option>
                  <option value="coneval_pobreza_municipal">coneval_pobreza_municipal</option>
                  <option value="coneval_rezago_municipal">coneval_rezago_municipal</option>
                  <option value="conapo_marginacion_municipal">conapo_marginacion_municipal</option>
                  <option value="inv_manzanas">inv_manzanas</option>
                </select>
              </div>
              <div class="col-md-8">
                <label class="form-label mb-0" for="iwApiUrl">api_resultados_url</label>
                <input class="form-control form-control-sm" id="iwApiUrl" name="api_resultados_url" />
              </div>
              <div class="col-md-3">
                <label class="form-label mb-0" for="iwApiTema">api_tema</label>
                <input class="form-control form-control-sm" id="iwApiTema" name="api_tema" />
              </div>
              <div class="col-md-3">
                <label class="form-label mb-0" for="iwApiTitg">api_titg</label>
                <input class="form-control form-control-sm" id="iwApiTitg" name="api_titg" />
              </div>
              <div class="col-md-3">
                <label class="form-label mb-0" for="iwApiEnti">api_enti</label>
                <input class="form-control form-control-sm" id="iwApiEnti" name="api_enti" />
              </div>
              <div class="col-md-3">
                <label class="form-label mb-0" for="iwApiPageSize">api_page_size</label>
                <input type="number" min="10" max="100" class="form-control form-control-sm" id="iwApiPageSize" name="api_page_size" />
              </div>
              <div class="col-md-6">
                <label class="form-label mb-0" for="iwFichaTpl">ficha_url_template</label>
                <input class="form-control form-control-sm" id="iwFichaTpl" name="ficha_url_template" />
              </div>
              <div class="col-md-6">
                <label class="form-label mb-0" for="iwZipTpl">state_zip_url_template</label>
                <input class="form-control form-control-sm" id="iwZipTpl" name="state_zip_url_template" />
              </div>
              <div class="col-md-3">
                <label class="form-label mb-0" for="iwCveEnt">cve_ent</label>
                <input class="form-control form-control-sm" id="iwCveEnt" name="cve_ent" maxlength="2" />
              </div>
              <div class="col-md-3">
                <label class="form-label mb-0" for="iwSlug">slug</label>
                <input class="form-control form-control-sm" id="iwSlug" name="slug" />
              </div>
              <div class="col-md-3" id="iwCreciYearsOlderWrap" hidden>
                <label class="form-label mb-0" for="iwCreciYearsOlder" title="Años entre prev_prev y prev (CAGR creci_00_10 / creci_viv_pp_prev)">Años prev_prev→prev</label>
                <input type="number" step="0.0001" min="0.0001" class="form-control form-control-sm" id="iwCreciYearsOlder" name="period_years_prev_prev_to_prev" title="Crecimiento / Participación vivh. Default 10.3233 (2000→2010)" />
              </div>
              <div class="col-md-3" id="iwCreciYearsNewerWrap" hidden>
                <label class="form-label mb-0" for="iwCreciYearsNewer" title="Años entre prev y latest (CAGR creci_10_20 / creci_viv_prev_latest)">Años prev→latest</label>
                <input type="number" step="0.0001" min="0.0001" class="form-control form-control-sm" id="iwCreciYearsNewer" name="period_years_prev_to_latest" title="Crecimiento / Participación vivh. Default 9.7589 (2010→2020)" />
              </div>
              <div class="col-md-3">
                <label class="form-label mb-0" for="iwTimeout">Tiempo de espera (seg)</label>
                <input type="number" min="5" max="120" class="form-control form-control-sm" id="iwTimeout" name="timeout_seconds" />
              </div>
              <div class="col-md-3">
                <label class="form-label mb-0" for="iwSourceKey">Clave de fuente</label>
                <input class="form-control form-control-sm" id="iwSourceKey" name="source_key" />
              </div>
              <div class="col-md-6">
                <label class="form-label mb-0" for="iwTitleRe">Filtro de título (regex)</label>
                <input class="form-control form-control-sm" id="iwTitleRe" name="title_include_regex" />
              </div>
              <div class="col-md-6">
                <label class="form-label mb-0" for="iwUpcRe">Patrón UPC (regex)</label>
                <input class="form-control form-control-sm" id="iwUpcRe" name="upc_regex" />
              </div>
              <div class="col-md-3">
                <label class="form-label mb-0" for="iwDenueHint">DENUE edición (YYYY/MM)</label>
                <input class="form-control form-control-sm" id="iwDenueHint" name="denue_edition_hint" placeholder="2026/11" title="Solo mayo/noviembre (05|11). Vacío = auto (boletín). No uses Last-Modified del CDN (p. ej. 2026/01)." />
              </div>
              <div class="col-12">
                <div class="form-check form-check-inline">
                  <input class="form-check-input" type="checkbox" id="iwEnabled" name="enabled" />
                  <label class="form-check-label" for="iwEnabled" title="Activa o pausa el watcher">Watcher activo</label>
                </div>
                <div class="form-check form-check-inline">
                  <input class="form-check-input" type="checkbox" id="iwSchedule" name="schedule_enabled" />
                  <label class="form-check-label" for="iwSchedule" title="Revisa solo según calendario o intervalo">Programación automática</label>
                </div>
                <div class="form-check form-check-inline">
                  <input class="form-check-input" type="checkbox" id="iwAutoPipe" name="auto_pipeline_on_new" />
                  <label class="form-check-label" for="iwAutoPipe" title="Si hay novedad, corre el proceso completo solo">Al detectar novedad, aplicar todo</label>
                </div>
                <div class="form-check form-check-inline">
                  <input class="form-check-input" type="checkbox" id="iwCleanup" name="cleanup_after_deliver" />
                  <label class="form-check-label" for="iwCleanup" title="Borra el ZIP de staging tras apply exitoso">Limpiar staging al terminar</label>
                </div>
                <div class="form-check form-check-inline">
                  <input class="form-check-input" type="checkbox" id="iwCleanupPkgs" name="cleanup_include_packages" />
                  <label class="form-check-label" for="iwCleanupPkgs" title="También borra packages/mg-…">Incluir paquetes en la limpieza</label>
                </div>
              </div>
              <div class="col-md-3">
                <label class="form-label mb-0" for="iwScheduleMode">Modo de programación</label>
                <select class="form-select form-select-sm" id="iwScheduleMode">
                  <option value="calendar">Por fecha (mes/día, hora CDMX)</option>
                  <option value="interval">Por intervalo (cada N minutos)</option>
                </select>
              </div>
              <div class="col-md-3">
                <label class="form-label mb-0" for="iwSchedRecurrence">Recurrencia</label>
                <select class="form-select form-select-sm" id="iwSchedRecurrence" title="Cada cuánto se abre la ventana de vigilancia (hora CDMX)">
                  <option value="mensual">Mensual</option>
                  <option value="semestral">Semestral</option>
                  <option value="anual">Anual</option>
                  <option value="bianual">Bianual (cada 2 años)</option>
                  <option value="quinquenal">Quinquenal (cada 5 años)</option>
                  <option value="decenal">Decenal (cada 10 años)</option>
                </select>
              </div>
              <div class="col-md-2">
                <label class="form-label mb-0" for="iwSchedAnchorYear">Año ancla</label>
                <input type="number" class="form-control form-control-sm" id="iwSchedAnchorYear" min="1990" max="2100" placeholder="p. ej. 2020" title="Solo bianual/quinquenal/decenal: años due = ancla, ancla+N, …" />
              </div>
              <div class="col-md-2">
                <label class="form-label mb-0" for="iwSchedMonth">Mes</label>
                <input type="number" class="form-control form-control-sm" id="iwSchedMonth" min="1" max="12" title="Mes esperado de publicación (diciembre = 12). Semestral: también mes+6." />
              </div>
              <div class="col-md-2">
                <label class="form-label mb-0" for="iwSchedDay">Día de inicio</label>
                <input type="number" class="form-control form-control-sm" id="iwSchedDay" min="1" max="31" title="Día en que empieza a vigilar" />
              </div>
              <div class="col-md-2">
                <label class="form-label mb-0" for="iwSchedWindow">Días de vigilancia</label>
                <input type="number" class="form-control form-control-sm" id="iwSchedWindow" min="1" max="90" title="Cuántos días seguidos vigilar desde el día de inicio" />
              </div>
              <div class="col-md-2">
                <label class="form-label mb-0" for="iwSchedHour">Hora CDMX</label>
                <input type="number" class="form-control form-control-sm" id="iwSchedHour" min="0" max="23" title="A partir de esta hora (Ciudad de México) empieza a consultar" />
              </div>
              <div class="col-md-3">
                <label class="form-label mb-0" for="iwScheduleMins">Cada cuántos minutos revisar</label>
                <input type="number" class="form-control form-control-sm" id="iwScheduleMins" min="30" max="1440"
                  title="Solo dentro de la ventana de fechas: cada cuántos minutos pregunta a INEGI si ya hay novedad. 360 = cada 6 horas." />
              </div>
              <div class="col-12 small text-muted">
                Zona horaria: <strong>Ciudad de México (UTC−6)</strong>, sin DST. La «Hora CDMX» es la que respeta el scheduler.
                Recurrencia + mes/día abren la ventana; dentro de ella se consulta cada N minutos.
                CPV tipico: recurrencia <code>decenal</code>, ancla <code>2020</code>, mes 12.
              </div>
              <div class="col-12 d-flex gap-2">
                <button type="submit" class="btn btn-sm btn-primary">Guardar perfil</button>
                <button type="button" class="btn btn-sm btn-outline-secondary" id="inegiWatcherScheduleTickBtn" title="Ejecuta una revisión ahora, sin esperar el calendario">
                  Revisar ahora (programación)
                </button>
                <span class="text-muted align-self-center" id="inegiWatcherProfileHint"></span>
              </div>
            </form>
          </div>
        </details>
        <div class="card shadow-sm mt-3">
          <div class="card-header fw-semibold">Productos detectados (última corrida)</div>
          <div class="card-body p-0">
            <div class="table-responsive" style="max-height:16rem">
              <table class="table table-sm table-hover mb-0 small align-middle">
                <thead>
                  <tr>
                    <th id="inegiWatcherItemsColId">UPC</th>
                    <th id="inegiWatcherItemsColEdition">Edición</th>
                    <th>Título</th>
                    <th>Latest</th>
                  </tr>
                </thead>
                <tbody id="inegiWatcherItemsBody">
                  <tr><td colspan="4" class="text-muted px-3">Sin corrida.</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

function fillProfileForm(profile) {
  const p = profile || {};
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val ?? "";
  };
  set("iwCatalogUrl", p.catalog_url);
  set("iwCatalogFetchUrl", p.catalog_fetch_url);
  set("iwScrapeMode", p.scrape_mode || "api");
  set("iwApiUrl", p.api_resultados_url);
  set("iwApiTema", p.api_tema);
  set("iwApiTitg", p.api_titg);
  set("iwApiEnti", p.api_enti);
  set("iwApiPageSize", p.api_page_size);
  set("iwFichaTpl", p.ficha_url_template);
  set("iwZipTpl", p.state_zip_url_template);
  set("iwCveEnt", p.cve_ent);
  set("iwSlug", p.slug);
  set("iwCreciYearsOlder", p.period_years_prev_prev_to_prev ?? 10.3233);
  set("iwCreciYearsNewer", p.period_years_prev_to_latest ?? 9.7589);
  set("iwTimeout", p.timeout_seconds);
  set("iwSourceKey", p.source_key);
  set("iwTitleRe", p.title_include_regex);
  set("iwUpcRe", p.upc_regex);
  set("iwDenueHint", p.denue_edition_hint);
  const en = document.getElementById("iwEnabled");
  if (en) en.checked = Boolean(p.enabled);
  const sch = document.getElementById("iwSchedule");
  if (sch) sch.checked = Boolean(p.schedule_enabled);
  const autoPipe = document.getElementById("iwAutoPipe");
  if (autoPipe) autoPipe.checked = p.auto_pipeline_on_new !== false;
  const cleanup = document.getElementById("iwCleanup");
  if (cleanup) cleanup.checked = p.cleanup_after_deliver !== false;
  const cleanupPkgs = document.getElementById("iwCleanupPkgs");
  if (cleanupPkgs) cleanupPkgs.checked = p.cleanup_include_packages !== false;
  const mode = document.getElementById("iwScheduleMode");
  if (mode) mode.value = p.schedule_mode === "interval" ? "interval" : "calendar";
  const rec = document.getElementById("iwSchedRecurrence");
  if (rec) {
    const ok = ["mensual", "semestral", "anual", "bianual", "quinquenal", "decenal"];
    const v = String(p.schedule_recurrence || "anual").toLowerCase();
    rec.value = ok.includes(v) ? v : "anual";
  }
  const setN = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = String(val ?? "");
  };
  setN("iwSchedAnchorYear", p.schedule_anchor_year ?? "");
  setN("iwSchedMonth", p.schedule_month ?? 12);
  setN("iwSchedDay", p.schedule_day ?? 1);
  setN("iwSchedWindow", p.schedule_window_days ?? 21);
  setN("iwSchedHour", p.schedule_hour_local ?? 6);
  setN(
    "iwScheduleMins",
    p.schedule_poll_minutes_in_window || p.schedule_interval_minutes || 360
  );
  const hint = document.getElementById("inegiWatcherProfileHint");
  if (hint) hint.textContent = p.profile_path ? `Archivo: ${p.profile_path}` : "";
}

function renderStatus(data) {
  const body = document.getElementById("inegiWatcherStatusBody");
  if (!body) return;
  const health = data?.health || {};
  const last = data?.last_run || {};
  // Preferir estado de la fuente activa (last_run / health de esta fuente).
  const srcHealth =
    (Array.isArray(health.sources)
      ? health.sources.find((s) => s?.source_id === (data?.source_id || currentSourceId))
      : null) || health;
  const statusShown = last.status || srcHealth.status || health.status;
  const msgShown = last.message || srcHealth.message || health.message || "";
  const isNewShown = Boolean(
    last.is_new != null ? last.is_new : srcHealth.is_new != null ? srcHealth.is_new : health.is_new
  );
  const lines = [
    `<div class="mb-2"><span class="fw-semibold">Health:</span> ${statusBadge(statusShown)} ${esc(msgShown)}</div>`,
    `<div><span class="text-muted">Última corrida</span>: ${esc(
      formatCdmx(last.ran_at || health.last_run_at)
    )}</div>`,
    `<div><span class="text-muted">Ítems</span>: ${esc(last.items_count ?? "—")}</div>`,
    `<div><span class="text-muted">¿Novedad?</span>: ${isNewShown ? "<strong>sí</strong>" : "no"}</div>`,
  ];
  const sched = data?.scheduler || {};
  const win = sched.calendar_window || {};
  const schedDetail =
    sched.schedule_mode === "interval"
      ? `cada ${esc(String(sched.schedule_interval_minutes ?? "—"))} min`
      : `recurrencia <code>${esc(sched.schedule_recurrence || "anual")}</code>${
          sched.schedule_anchor_year
            ? ` · ancla ${esc(String(sched.schedule_anchor_year))}`
            : ""
        } · fecha ${esc(String(sched.schedule_day ?? "—"))}/${esc(
          String(sched.schedule_month ?? "—")
        )} · ${esc(String(sched.schedule_window_days ?? "—"))} días · desde las ${esc(
          String(sched.schedule_hour_local ?? 6)
        )}:00 CDMX`;
  lines.push(
    `<div class="mt-2"><span class="text-muted">Programación</span>: ${
      sched.schedule_enabled ? "<strong>activa</strong>" : "apagada"
    } · ${schedDetail} · al detectar novedad aplicar todo: <code>${esc(
      String(!!sched.auto_pipeline_on_new)
    )}</code></div>`
  );
  if (win.window_start && win.window_end) {
    lines.push(
      `<div class="text-muted small">Periodo de vigilancia ${esc(win.window_start)} → ${esc(
        win.window_end
      )} · hoy CDMX ${esc(win.today_cdmx || "—")} · ${
        win.should_run ? "<strong>en curso</strong>" : "en espera"
      }</div>`
    );
  }
  if (sched.last_tick?.message) {
    lines.push(
      `<div class="text-muted small">Última revisión: ${esc(sched.last_tick.message)}${
        sched.last_tick.at ? ` · ${esc(formatCdmx(sched.last_tick.at))}` : ""
      }</div>`
    );
  }
  if (health.hint || last.hint) {
    lines.push(`<div class="alert alert-warning py-2 px-2 mt-2 mb-0">${esc(health.hint || last.hint)}</div>`);
  }
  body.innerHTML = lines.join("");
}

function syncSourceChrome() {
  const ageeml = isAgeeml();
  const denue = isDenue();
  const aps = isAps();
  const rsu = isRsu();
  const clues = isClues();
  const rnc = isRnc();
  const indPob = isIndicadorPoblacion();
  const indCreci = isIndicadorCrecimiento();
  const indVivh = isIndicadorParticipacionVivh();
  const indServ = isIndicadorServiciosVivh();
  const indEdad = isIndicadorEdadMediana();
  const indEsc = isIndicadorEscolaridad();
  const indAna = isIndicadorAnalfabetismo();
  const indOcup = isIndicadorPoblacionOcupada();
  const indCeco = isIndicadorCaracteristicasEconomicas();
  const indUe = isIndicadorUnidadesEconomicas();
  const indAmca = isIndicadorSuperficieAgricultura();
  const indInv = isIndicadorInversionPublica();
  const indInst = isIndicadorInstitucionesAdmin();
  const indHab = isIndicadorHabitantesPorPolicia();
  const indNac = isIndicadorNacimientos();
  const indDef = isIndicadorDefunciones();
  const indUm = isIndicadorUnidadesMedicas();
  const indVital = isIndicadorVitalDual();
  const indDual = isIndicadorDualMold();
  const indMolde = isIndicadorMolde();
  const iter = isIterLocalidad();
  const viv = isIndicadorViviendasParticulares();
  const pob = isExploradorPobreza();
  const rez = isExploradorRezago();
  const marg = isExploradorMarginacion();
  const invMza = isInvManzanas();
  const nat = isNacionalMerge();
  const showCreciYears = indCreci || indVivh;
  const creciOlderWrap = document.getElementById("iwCreciYearsOlderWrap");
  const creciNewerWrap = document.getElementById("iwCreciYearsNewerWrap");
  if (creciOlderWrap) creciOlderWrap.hidden = !showCreciYears;
  if (creciNewerWrap) creciNewerWrap.hidden = !showCreciYears;
  const hint = document.getElementById("inegiWatcherSourceHintText");
  if (hint) {
    if (iter) {
      hint.innerHTML = `Tabla <strong>ITER por localidad</strong> (CPV): olfatea los censos y toma el latest con XLSX. Microdatos, <em>Principales resultados por localidad</em>, entidad de la instancia. Quita «Total de la Entidad», «Total del Municipio» y <code>MUN 000</code> / <code>LOC 0000</code>. El resto, con todas las columnas, reemplaza las filas de esa entidad en <code>geo.iter</code>. Antes deja una copia para rollback.`;
    } else if (invMza) {
      hint.innerHTML = `Shape <strong>Manzanas INV</strong>: Descarga masiva, pestaña INV, entidad de la instancia. Solo la fila <em>Manzanas</em> (no frentes ni SCINCE). Empaqueta <code>c_inv.zip</code> y reemplaza <code>geo.c_inv</code>. El visor INV y el análisis espacial leen esa tabla. El apply deja una versión en Data Refresh para rollback.`;
    } else if (indUm) {
      hint.innerHTML = `Indicador <strong>Unidades médicas</strong> (CLUES): mismo XLSX DGIS que la capa espacial → filtro <code>cve_ent</code> + excluye <code>BAJA</code> → cuenta <code>CLAVE DE LA INS ADM</code> (IMSS, ISSSTE, SEMAR, IMB, SESA, SSA; Total=suma) → molde <code>socio_unidades_medicas</code> → Data Refresh + snapshot rollback.`;
    } else if (indEsc) {
      hint.innerHTML = `Indicador <strong>Grado promedio de escolaridad</strong> (CPV): olfatea latest → Educación EUM hoja <strong>14</strong> col N (entidades) + ITER entidad (<code>NOM_LOC</code>=Total del Municipio, <code>GRAPROES</code>) → moldes <code>socio_escolaridad</code> + <code>__nacional</code> → Data Refresh dual + ficha/fuente.`;
    } else if (indAna) {
      hint.innerHTML = `Indicador <strong>Tasa de analfabetismo</strong> (CPV): latest → Educación entidad+EUM hoja <strong>04</strong> (Sexo/Grupos=<code>Total</code>; Analfabeta/Pob15+×100) + prev_latest alfabetismo estatal → moldes <code>socio_analfabetismo</code> + <code>__nacional</code> → Data Refresh dual + ficha/fuente.`;
    } else if (indOcup) {
      hint.innerHTML = `Indicador <strong>Población ocupada</strong> (CPV): olfatea latest → Características económicas entidad+EUM hoja <strong>04</strong> (Sexo=<code>Total</code>; col Ocupada; pivote escolaridad → <code>sin_escol</code>/<code>primaria</code>/<code>secund</code>/<code>med_sup</code>/<code>superior</code>/<code>no_esp</code>) → moldes <code>eco_poblacion_ocupada</code> + <code>__nacional</code> (<code>pea_ocup</code>) → Data Refresh dual + ficha/fuente.`;
    } else if (indCeco) {
      hint.innerHTML = `Indicador <strong>Características económicas</strong> (CE): olfatea latest quinquenal → ZIP datos abiertos entidad + nacional → <code>CODIGO=TOTAL DE SECTOR</code> + <code>ID_ESTRATO</code> vacío → <code>UE</code>/<code>H001A</code>/<code>A111A</code> → <code>molde_eco_caracteristicas_economicas.xlsx</code> (mun + Nacional + Estatal) → Data Refresh + ficha/fuente.`;
    } else if (indUe) {
      hint.innerHTML = `Indicador <strong>Unidades económicas</strong> (DENUE): olfatea misma edición que el watcher espacial → reusa ZIP <code>denue_{cve}_shp.zip</code> (o cuenta <code>geo.c_denue</code>) → <code>molde_eco_unidades_economicas.xlsx</code> (<code>ue_den</code>; Estatal=suma; Nacional vacío) → Data Refresh + ficha/fuente. No actualiza la capa <code>c_denue</code>.`;
    } else if (indAmca) {
      hint.innerHTML = `Indicador <strong>Superficie con agricultura</strong> (AMCA): descarga <code>amca_{ed}_07.xlsx</code> → filtra entidad activa → <code>molde_eco_superficie_agricultura.xlsx</code> (<code>sup_cieloabtot</code> / sembrada total·temporal·riego; Nacional/Estatal) → Data Refresh + ficha.`;
    } else if (indInv) {
      hint.innerHTML = `Indicador <strong>Inversión pública</strong>: México en Cifras, entidad activa, De integración, año latest, cuadro <code>24.10</code> (Gobierno / Finanzas públicas). Nombres de municipio → clave CORE. Molde <code>gov_inversion_publica</code> (municipios + Estatal; Nacional vacío). Si la entidad no desglosa, los municipios quedan en 0 y el monto va en Estatal.`;
    } else if (indInst) {
      hint.innerHTML = `Indicador <strong>Instituciones administración pública</strong>: CNGMD, olfatea todos los años y toma el latest. Tabulado <em>Estructura organizacional y recursos</em>. Hoja <code>1</code>: total / centralizada / paraestatal. Hoja <code>4</code>: personal. Nacional = <code>CVE_GEO 00000</code>. Estatal = <code>CVE_MUN 000</code> de la entidad activa.`;
    } else if (indHab) {
      hint.innerHTML = `Indicador <strong>Habitantes por policía</strong>: CNGMD, olfatea todos los años y toma el latest. Datos abiertos, Seguridad pública, <em>Recursos humanos</em> (<code>m3s1p22</code>). Suma <code>sexostt</code> = policías preventivos. Población = censo latest del watcher de población. <code>habxpol</code> = población / policías, sin decimales. Si no hay policías, el valor es la población.`;
    } else if (indNac) {
      hint.innerHTML = `Indicador <strong>Nacimientos</strong> (ENR): olfatea microdatos → latest año de datos + banner <em>Publicación reciente</em> → ZIP DBF nacional → agrega <code>Ent_resid</code>/<code>Mun_resid</code> → moldes <code>socio_nacimientos</code> + <code>__nacional</code> → Data Refresh dual + ficha.`;
    } else if (indDef) {
      hint.innerHTML = `Indicador <strong>Defunciones</strong> (EDR): olfatea microdatos → latest año + banner <em>Publicación reciente</em> → ZIP DBF nacional → agrega <code>Ent_resid</code>/<code>Mun_resid</code> → moldes <code>socio_defunciones</code> + <code>__nacional</code> → Data Refresh dual + ficha.`;
    } else if (indEdad) {
      hint.innerHTML = `Indicador <strong>Edad mediana</strong> (CPV): olfatea latest → descarga tabulado población (≥2020 <code>cpv{year}_b_{abbr}_01_poblacion.xlsx</code>) → hoja <strong>04</strong>, Municipio≠Total, col F → <code>molde_socio_edad_mediana.xlsx</code> → Data Refresh.`;
    } else if (indCreci) {
      hint.innerHTML = `Indicador <strong>Crecimiento</strong> (CPV): olfatea 3 censos → <strong>latest + prev + prev_prev</strong> → <code>dist_porc</code>, <code>creci_00_10</code>, <code>creci_10_20</code> (periodos editables) → <code>molde_socio_crecimiento.xlsx</code> → Data Refresh. Multi-estado: <code>{Abbr}</code> en CPV 2000 (p. ej. Gro).`;
    } else if (indVivh) {
      hint.innerHTML = `Indicador <strong>Participación vivh</strong> (CPV): olfatea 3 censos vivienda → <strong>latest + prev + prev_prev</strong> → <code>part_por_vivh</code>, <code>creci_viv_pp_prev</code>, <code>creci_viv_prev_latest</code> (periodos editables) → <code>molde_viv_participacion_vivh.xlsx</code> → Data Refresh. Multi-estado: <code>{Abbr}</code> en CPV 2000 (p. ej. Gro).`;
    } else if (viv) {
      hint.innerHTML = `<strong>Explorador municipal</strong> · viviendas particulares (ITER): entidad de la instancia, fila de total municipal (<code>LOC 0000</code>). <code>vivpar_hab</code> = <code>VIVPAR_HAB</code>. <code>tvivpar</code> = <code>TVIVPAR</code>. Llena el panel de Inicio. No guarda localidades ni el total de la entidad.`;
    } else if (pob) {
      hint.innerHTML = `<strong>Explorador municipal</strong> · población en pobreza: el CSV directo de datos.gob.mx responde 403, así que se consulta la API del mismo recurso (base completa). <code>clave_municipio</code> a 5 dígitos: entidad = 2 de la izquierda, municipio = 3 de la derecha. Se queda el año más reciente y <code>pobreza_poblacion</code> → <code>pob_pobre</code> de la entidad activa.`;
    } else if (rez) {
      hint.innerHTML = `<strong>Explorador municipal</strong> · rezago social: IRS municipal 2020 de datos.gob.mx. Misma API que pobreza (el CSV directo responde 403). <code>clave_municipio</code> a 5 dígitos. Columna <code>grs</code> → <code>grado_rezago_social</code> en <code>municipio_resumen</code>. No pisa superficie, región ni marginación.`;
    } else if (marg) {
      hint.innerHTML = `<strong>Explorador municipal</strong> · marginación: base municipal CONAPO (IMM). Olfatea la más reciente en la ficha de índices. <code>CVE_MUN</code> a 5 dígitos. Columna <code>GM_YYYY</code> → <code>grado_marginacion</code> en <code>municipio_resumen</code>. No pisa superficie, región ni rezago.`;
    } else if (indServ) {
      hint.innerHTML = `Indicador <strong>Servicios vivh</strong> (CPV): olfatea latest → descarga automática <strong>ITER</strong> entidad activa + nacional (<code>VPH_C_ELEC</code>/<code>VPH_AGUADV</code>/<code>VPH_DRENAJ</code> ÷ <code>VIVPARH_CV</code>; mismos % que OLAP Viviendas) → <code>molde_viv_servicios_vivh.xlsx</code> (mun + Nacional + Estatal) → Data Refresh. Sin upload.`;
    } else if (indPob) {
      hint.innerHTML = `Indicador <strong>Población</strong> (CPV): olfatea años de censo → descarga tabulados <strong>latest + prev</strong> → receta Excel (Municipio≠Total, Sexo/Edad=Total) → <code>molde_socio_poblacion.xlsx</code> (<code>pob_tot</code>=latest, <code>pob_tot_2010</code>=prev) → Data Refresh. Multi-estado: <code>{abbr}</code> (p. ej. gro).`;
    } else if (ageeml) {
      hint.innerHTML = `Novedad por <strong>fecha de corte</strong> AGEEML (no UPC). Flujo: dry-run → GAIA/CSV/DBF → SHP puntos → <code>c_loc_punto.zip</code> → <strong>Aplicar a AMIGO</strong> (incluye recálculo de <code>municipio_conteos</code>).`;
    } else if (denue) {
      hint.innerHTML = `DENUE Descarga masiva (<code>ti=6</code>): Guerrero → edición latest (p. ej. <strong>2026/11</strong>). Flujo: probe ZIP → <code>denue_12_shp.zip</code> → <code>c_denue.zip</code> → apply + <strong>reconcile Martin</strong> (vistas <code>denue_*</code>) + <code>municipio_conteos</code>.`;
    } else if (aps) {
      hint.innerHTML = `APS (<code>programas/aps</code>): latest = <strong>Edición</strong> (p. ej. <strong>2025</strong>, UPC <code>794551132197</code>). ZIP nacional 5 SHP → merge + campo <code>tipo</code> + filtro <code>cve_ent</code> → <code>c_agua_sanea.zip</code> → apply + reconcile Martin.`;
    } else if (rsu) {
      hint.innerHTML = `RSU (<code>programas/rsu</code>): latest = <strong>Edición</strong> (p. ej. <strong>2025</strong>, UPC <code>794551132203</code>). ZIP nacional 4 SHP → merge + <code>tipo</code> + filtro <code>cve_ent</code> → <code>c_residuo_solido.zip</code> → apply + reconcile Martin.`;
    } else if (clues) {
      hint.innerHTML = `CLUES (DGIS): un solo XLSX vigente. Latest = <code>ESTABLECIMIENTO_SALUD_YYYYMM</code> + <code>?V=</code>. Filtro <code>cve_ent</code> (territorio) + excluye <code>ULTIMO MOVIMIENTO=BAJA</code> → <code>c_clues.zip</code> → apply + reconcile Martin.`;
    } else if (rnc) {
      hint.innerHTML = `RNC (<code>programas/rnc</code>): latest = edición anual (p. ej. <strong>2025</strong>). GPKG/SHP nacional capa <code>red_vial</code> → clip PostGIS con <code>geo.c_mun</code> (municipios, no manzanas) → <code>cve_ent</code>/<code>cve_mun</code>/<code>cvegeo</code>/<code>nomgeo</code> → <code>c_rnc.zip</code> → apply + reconcile Martin. Requiere <code>c_mun</code> del MGN ya aplicado.`;
    } else {
      hint.innerHTML = `Latest canónico: año del título = edición; se excluyen «censo»/«encuesta». Flujo: validar/descargar → inventariar → empaquetar → <strong>Aplicar a AMIGO</strong> (prepare+apply+bootstrap). Sin drop Supabase.`;
    }
  }
  const probe = document.getElementById("inegiWatcherProbeBtn");
  const dl = document.getElementById("inegiWatcherDownloadBtn");
  const inv = document.getElementById("inegiWatcherInventoryBtn");
  const pkg = document.getElementById("inegiWatcherPackageBtn");
  const up = document.getElementById("inegiWatcherUploadWrap");
  if (probe) {
    probe.textContent = viv
      ? "Olfatear ITER viviendas"
      : pob
      ? "Olfatear pobreza"
      : rez
      ? "Olfatear rezago"
      : marg
      ? "Olfatear marginación"
      : invMza
      ? "Olfatear INV"
      : iter
      ? "Olfatear ITER"
      : indUm || clues
      ? "Validar XLSX CLUES"
      : indNac
        ? "Olfatear microdatos ENR"
        : indDef
          ? "Olfatear microdatos EDR"
          : indCeco
            ? "Olfatear años CE"
          : indUe
            ? "Olfatear edición DENUE"
          : indAmca
            ? "Olfatear AMCA cuadro 07"
          : indInv
            ? "Olfatear cuadro 24.10"
          : indInst
            ? "Olfatear años CNGMD"
          : indHab
            ? "Olfatear años CNGMD"
          : indMolde
            ? "Olfatear años CPV"
            : ageeml
              ? "Validar staging"
              : denue
                ? "Validar ZIP DENUE"
                : aps
                  ? "Validar ZIP APS"
                  : rsu
                    ? "Validar ZIP RSU"
                    : rnc
                      ? "Validar RNC"
                      : "Validar URL ZIP";
    probe.title = viv
      ? "Dry-run: localiza el XLSX ITER de la entidad activa (Principales resultados por localidad)"
      : invMza
      ? "Dry-run: pestaña INV de Descarga masiva y localiza el SHP de manzanas de la entidad activa"
      : iter
      ? "Dry-run: menú CPV, todos los censos, y localiza el XLSX ITER de la entidad activa"
      : indUm || clues
      ? "Scrape ficha DGIS + HEAD del XLSX ESTABLECIMIENTO_SALUD_*.xlsx"
      : indNac
        ? "Dry-run: listado microdatos ENR + banner Publicación reciente"
        : indDef
          ? "Dry-run: listado microdatos EDR + banner Publicación reciente"
          : indEsc
            ? "Dry-run: lista años CPV y elige latest (censo) para Educación + ITER"
            : indAna
              ? "Dry-run: lista años CPV y elige latest+prev (Educación 04 + alfabetismo prev)"
              : indOcup
                ? "Dry-run: lista años CPV y elige latest (Características económicas entidad+EUM)"
              : indCeco
                ? "Dry-run: lista años CE quinquenales y elige latest (ZIP datos abiertos nac+ent)"
              : indUe
                ? "Dry-run: misma edición DENUE que el watcher espacial (ZIP estatal o capa geo.c_denue)"
              : indAmca
                ? "Dry-run: AMCA cuadro 07 (XLSX nacional; molde filtra entidad activa)"
              : indInv
                ? "Dry-run: latest De integración de la entidad activa y localiza el cuadro 24.10"
              : indInst
                ? "Dry-run: menú CNGMD, todos los años, y localiza Estructura organizacional y recursos"
              : indHab
                ? "Dry-run: menú CNGMD, todos los años, y localiza Recursos humanos de Seguridad pública"
              : indServ
                ? "Dry-run: lista años CPV y elige latest (ITER entidad + nacional)"
              : indEdad
                ? "Dry-run: lista años CPV y elige latest (censo)"
                : indCreci || indVivh
                  ? "Dry-run: lista años CPV y elige latest + prev + prev_prev (censos)"
                  : indPob
                    ? "Dry-run: lista años CPV y elige latest + prev (censos)"
                    : ageeml
                      ? "Revisa si ya hay CSV/DBF AGEEML en staging"
                      : denue
                        ? "HEAD del ZIP estatal contenidos/masiva/denue/denue_{cve}_shp.zip"
                        : aps
                          ? "Probe Range del ZIP nacional servicio_aguas_saneamiento/{upc}_s.zip"
                          : rsu
                            ? "Probe Range del ZIP nacional residuos_solidos_urbanos/{upc}_s.zip"
                            : rnc
                              ? "Probe URL GPKG/ZIP RNC del latest (o valida artefacto en staging)"
                              : "HEAD/probe del ZIP estatal del latest canónico";
  }
  if (dl) {
    dl.textContent = viv
      ? "Descargar ITER viviendas"
      : pob
      ? "Descargar CSV pobreza"
      : rez
      ? "Descargar CSV rezago"
      : marg
      ? "Descargar IMM marginación"
      : invMza
      ? "Descargar manzanas SHP"
      : iter
      ? "Descargar ITER XLSX"
      : indUm || clues
      ? "Descargar XLSX CLUES"
      : indNac
        ? "Descargar ENR latest"
        : indDef
          ? "Descargar EDR latest"
          : indEsc
            ? "Descargar Educación + ITER"
            : indAna
              ? "Descargar Educación + prev alfabetismo"
              : indOcup
                ? "Descargar Economía entidad+EUM"
              : indCeco
                ? "Descargar CE entidad+nacional"
              : indUe
                ? "Descargar / reusar ZIP DENUE"
              : indAmca
                ? "Descargar AMCA cuadro 07"
              : indInv
                ? "Descargar cuadro 24.10"
              : indInst
                ? "Descargar tabulado CNGMD"
              : indHab
                ? "Descargar Recursos humanos"
              : indServ
                ? "Descargar ITER entidad+00"
              : indEdad
                ? "Descargar CPV latest"
                : indCreci || indVivh
                  ? "Descargar CPV triple"
                  : indPob
                    ? "Descargar CPV latest+prev"
                    : ageeml
                      ? "Descargar GAIA/CSV"
                      : denue
                        ? "Descargar DENUE SHP"
                        : aps
                          ? "Descargar APS SHP"
                          : rsu
                            ? "Descargar RSU SHP"
                            : rnc
                              ? "Descargar RNC GPKG/ZIP"
                              : "Descargar ZIP staging";
    dl.title = viv
      ? "Descarga el XLSX ITER de la entidad activa. El molde se queda con el total municipal."
      : invMza
      ? "Descarga el SHP de manzanas INV de la entidad activa, con barra de progreso"
      : iter
      ? "Descarga el ZIP XLSX de Principales resultados por localidad de la entidad activa, con barra de progreso"
      : indUm || clues
      ? "Descarga XLSX nacional DGIS (~26 MB) a staging (compartido con capa c_clues)"
      : indNac
        ? "Descarga ZIP DBF nacional de microdatos ENR (latest) a staging"
        : indDef
          ? "Descarga ZIP DBF nacional de microdatos EDR (latest) a staging"
          : indEsc
            ? "Descarga Educación EUM (XLSX) + ITER entidad (ZIP CSV) del latest CPV a staging"
            : indAna
              ? "Descarga Educación entidad+EUM (hoja 04) + prev alfabetismo estatal a staging"
              : indOcup
                ? "Descarga Características económicas entidad activa + EUM (hoja 04) a staging"
              : indCeco
                ? "Descarga ZIPs CE datos abiertos (entidad activa + nacional) a staging"
              : indUe
                ? "Reusa/descarga denue_{cve}_shp.zip a staging del indicador (no actualiza c_denue); barra de progreso"
              : indAmca
                ? "Descarga amca_{ed}_07.xlsx (nacional) a staging con barra de progreso; el molde filtra entidad activa"
              : indInv
                ? "Descarga 24.10.xls de la entidad activa (México en Cifras) con barra de progreso"
              : indInst
                ? "Descarga el XLSX latest de Estructura organizacional y recursos con barra de progreso"
              : indHab
                ? "Descarga el ZIP latest de Recursos humanos (Seguridad pública) y la población del censo latest, con barra de progreso"
              : indServ
                ? "Descarga ITER CSV entidad activa + ITER nacional (00); ~1.7 MB + ~36 MB, cacheable"
              : indEdad
                ? "Descarga tabulado CPV latest (XLSX población) a staging; reusa si ya bajó Población/Crecimiento"
                : indVivh
                  ? "Descarga tabulados CPV vivienda latest+prev+prev_prev (XLSX/XLS) a staging"
                  : indCreci
                    ? "Descarga tabulados CPV latest+prev+prev_prev (XLSX/XLS) a staging"
                    : indPob
                      ? "Descarga tabulados CPV latest+prev (XLSX/XLS) a staging"
                      : ageeml
                        ? "Descarga localidades estatales vía GAIA wscatgeo → CSV UTF-8"
                        : denue
                          ? "Descarga denue_{cve_ent}_shp.zip (todas las actividades del estado)"
                          : aps
                            ? "Descarga ZIP nacional APS (~5 MB, 5 capas) por UPC de biblioteca"
                            : rsu
                              ? "Descarga ZIP nacional RSU (~3 MB, 4 capas) por UPC de biblioteca"
                              : rnc
                                ? "Descarga GPKG/ZIP nacional RNC (red_vial) a staging — archivo grande"
                                : "Descarga el ZIP estatal a staging (progreso en vivo)";
  }
  if (inv) {
    inv.hidden = ageeml || denue || nat || clues || rnc || indMolde || iter || invMza;
  }
  if (pkg) {
    pkg.textContent = viv
      ? "Armar molde viviendas"
      : pob
      ? "Armar molde pobreza"
      : rez
      ? "Armar molde rezago"
      : marg
      ? "Armar molde marginación"
      : invMza
      ? "Empaquetar c_inv"
      : iter
      ? "Armar localidades ITER"
      : indUm
      ? "Armar molde unidades médicas"
      : indEsc
        ? "Armar moldes escolaridad"
        : indAna
          ? "Armar moldes analfabetismo"
          : indOcup
            ? "Armar moldes población ocupada"
          : indCeco
            ? "Armar molde características económicas"
          : indUe
            ? "Armar molde unidades económicas"
          : indAmca
            ? "Armar molde superficie con agricultura"
          : indInv
            ? "Armar molde inversión pública"
          : indInst
            ? "Armar molde instituciones admin"
          : indHab
            ? "Armar molde habitantes por policía"
          : indNac
            ? "Armar moldes nacimientos"
            : indDef
              ? "Armar moldes defunciones"
              : indEdad
                ? "Armar molde edad mediana"
                : indVivh
                  ? "Armar molde participación vivh"
                  : indServ
                    ? "Armar molde servicios vivh"
                  : indCreci
                    ? "Armar molde crecimiento"
                    : indPob
                      ? "Armar molde población"
                      : ageeml
                        ? "Empaquetar c_loc_punto"
                        : denue
                          ? "Empaquetar c_denue"
                          : aps
                            ? "Empaquetar c_agua_sanea"
                            : rsu
                              ? "Empaquetar c_residuo_solido"
                              : clues
                                ? "Empaquetar c_clues"
                                : rnc
                                  ? "Empaquetar c_rnc"
                                  : "Empaquetar bandeja";
    pkg.title = viv
      ? "ITER → totales municipales → molde home_kpi_viviendas (vivpar_hab, tvivpar)"
      : pob
      ? "CSV nacional → año más reciente → molde home_kpi_pobreza (pob_pobre)"
      : rez
      ? "CSV nacional IRS 2020 → grs → grado_rezago_social en municipio_resumen"
      : marg
      ? "IMM nacional CONAPO → GM_YYYY → grado_marginacion en municipio_resumen"
      : invMza
      ? "ZIP de manzanas → c_inv.zip (todos los atributos del shape)"
      : iter
      ? "XLSX → quita totales → CSV de localidades (todas las columnas, claves a 2/3/4/9 dígitos)"
      : indUm
      ? "XLSX CLUES → conteo INS ADM → molde_socio_unidades_medicas.xlsx"
      : indEsc
        ? "Educación hoja 14 + ITER GRAPROES → molde_socio_escolaridad.xlsx + __nacional"
        : indAna
          ? "Educación 04 + prev alfabetismo → molde_socio_analfabetismo.xlsx + __nacional"
          : indOcup
            ? "Economía 04 entidad+EUM → molde_eco_poblacion_ocupada.xlsx + __nacional"
          : indCeco
            ? "CE datos abiertos ent+nac → molde_eco_caracteristicas_economicas.xlsx (mun+Nacional+Estatal)"
          : indUe
            ? "DENUE ZIP o geo.c_denue → molde_eco_unidades_economicas.xlsx (ue_den)"
          : indAmca
            ? "AMCA cuadro 07 → molde_eco_superficie_agricultura.xlsx (cielo abierto / sembrada)"
          : indInv
            ? "Cuadro 24.10 → molde_gov_inversion_publica.xlsx (cve por nombre CORE + Estatal)"
          : indInst
            ? "Hojas 1 y 4 → molde_gov_instituciones_admin_publica.xlsx (Nacional 00000 + Estatal 000)"
          : indHab
            ? "sexostt + población CPV latest → molde_gov_habitantes_por_policia.xlsx (habxpol redondeado)"
          : indNac
            ? "DBF ENR → molde_socio_nacimientos.xlsx + __nacional (descargables)"
            : indDef
              ? "DBF EDR → molde_socio_defunciones.xlsx + __nacional (descargables)"
              : indEdad
                ? "CPV latest hoja 04 → molde_socio_edad_mediana.xlsx (descargable)"
                : indVivh
                  ? "CPV vivienda triple → molde_viv_participacion_vivh.xlsx (descargable)"
                  : indCreci
                    ? "CPV triple → molde_socio_crecimiento.xlsx (descargable)"
                    : indPob
                      ? "CPV latest+prev → molde_socio_poblacion.xlsx (descargable)"
                      : ageeml
                        ? "CSV/DBF → SHP puntos → packages/ageeml-…/c_loc_punto.zip"
                        : denue
                          ? "SHP estatal → packages/denue-…/c_denue.zip"
                        : aps
                          ? "Merge 5 SHP + tipo + filtro cve_ent → packages/aps-…/c_agua_sanea.zip"
                          : rsu
                            ? "Merge 4 SHP + tipo + filtro cve_ent → packages/rsu-…/c_residuo_solido.zip"
                          : clues
                            ? "XLSX → filtro entidad/BAJA → packages/clues-…/c_clues.zip"
                            : rnc
                              ? "red_vial + clip geo.c_mun → packages/rnc-…/c_rnc.zip (limpia staging PostGIS)"
                              : "Empaqueta capas visor → manifest + amigo_key.zip (local)";
  }
  if (up) {
    up.hidden = !(ageeml || denue || nat || clues || rnc);
    const input = document.getElementById("inegiWatcherUploadInput");
    if (input) {
      input.accept = clues
          ? ".xlsx,.XLSX,.xls,.XLS"
          : rnc
            ? ".gpkg,.GPKG,.zip,.ZIP"
            : denue || nat
              ? ".zip,.ZIP"
              : ".csv,.dbf,.CSV,.DBF";
    }
    up.title = denue
        ? "Subir ZIP SHP DENUE estatal (fallback Descarga masiva)"
        : aps
          ? "Subir ZIP SHP APS nacional (fallback ficha biblioteca)"
          : rsu
            ? "Subir ZIP SHP RSU nacional (fallback ficha biblioteca)"
            : clues
              ? "Subir XLSX CLUES (fallback ficha DGIS)"
              : rnc
                ? "Subir GPKG o ZIP RNC nacional (capa red_vial)"
                : "Subir CSV UTF-8 o DBF AGEEML a staging";
  }
  const colId = document.getElementById("inegiWatcherItemsColId");
  if (colId) {
    colId.textContent = iter
      ? "Censo"
      : indInst || indHab
      ? "Programa"
      : indInv
        ? "Integración"
        : indVital
        ? "Año"
        : ageeml || denue || clues || indMolde
          ? "Edición"
          : "UPC";
  }
  const colEd = document.getElementById("inegiWatcherItemsColEdition");
  if (colEd) colEd.textContent = indInv || indInst || indHab ? "Dato" : "Edición";
  const delBtn = document.getElementById("inegiWatcherDeliverBtn");
  if (delBtn) {
    delBtn.textContent = iter
      ? "Aplicar geo.iter"
      : isExploradorInicioKpi()
        ? "Aplicar a municipio_resumen"
      : indMolde
        ? "Aplicar indicador (Data Refresh)"
        : "Aplicar a AMIGO (completo)";
    delBtn.title = iter
      ? "Reemplaza las localidades de la entidad en geo.iter y guarda copia para rollback"
      : isExploradorMarginacion()
        ? "Escribe grado_marginacion en municipio_resumen (solo esa columna)"
      : isExploradorRezago()
        ? "Escribe grado_rezago_social en municipio_resumen (solo esa columna)"
      : isExploradorPobreza()
        ? "Data Refresh del molde home_kpi_pobreza (pob_pobre)"
      : indMolde
        ? "Data Refresh indicadores: prepare + apply del molde"
        : "Prepare + apply por capa + bootstrap Martin (reconcile_all)";
  }
  const xlsxBtn = document.getElementById("inegiWatcherPackageXlsxBtn");
  const xlsxNatBtn = document.getElementById("inegiWatcherPackageXlsxNacionalBtn");
  if (xlsxBtn) {
    xlsxBtn.textContent = iter
      ? "Descargar localidades XLSX"
      : indDual
        ? "Descargar molde municipal"
        : indMolde
          ? "Descargar molde"
          : "Descargar XLSX empaquetado";
    xlsxBtn.title = iter
      ? "Excel de las localidades ya filtradas (no es el archivo original de INEGI)"
      : indDual
        ? "Molde municipal (entidad activa). El nacional está en el botón azul al lado."
        : indMolde
          ? "Descarga el molde XLSX del paquete (solo lectura)"
          : "Descarga atributos del paquete empaquetado como XLSX (solo lectura; no altera ZIPs ni entra en Correr todo)";
  }
  if (xlsxNatBtn) {
    xlsxNatBtn.hidden = !indDual;
    xlsxNatBtn.title = indEsc
      ? "Molde nacional: ent / nom_ent / graproes (01–32 + Nacional)"
      : indAna
        ? "Molde nacional: ent / tasa_an2010 / tasa_an2020 (01–32 + Nacional)"
        : indOcup
          ? "Molde nacional: ent / nom_ent / pea_ocup (01–32 + Nacional)"
        : indDef
          ? "Molde nacional: ent / defu / por_def_ent (01–32)"
          : "Molde nacional: ent / naci / por_naci_ent (01–32)";
  }
}

function _latestFromPayload(data, runResult) {
  const preview = data?.last_run?.items_preview;
  const fromPreview =
    Array.isArray(preview) && preview.length && typeof preview[0] === "object"
      ? preview[0]
      : null;
  return (
    runResult?.comparison?.latest ||
    runResult?.latest ||
    data?.last_run?.latest ||
    data?.last_run?.comparison?.latest ||
    data?.health?.latest_detected ||
    data?.comparison?.latest ||
    data?.latest ||
    fromPreview ||
    null
  );
}

function renderCompare(data, runResult) {
  const body = document.getElementById("inegiWatcherCompareBody");
  if (!body) return;
  const known = data?.last_known || runResult?.last_known || {};
  const latest = _latestFromPayload(data, runResult);
  const ageeml = isAgeeml();
  const denue = isDenue();
  const editionSrc = isEditionSource();
  const indMolde = isIndicadorMolde();
  const expKpi = isExploradorInicioKpi();
  // Explorador Inicio: fingerprint real (UPC). CPV moldes: edition/upc.
  const knownKey = expKpi
    ? String(known.upc || known.edition || known.corte || "").trim()
    : indMolde
      ? String(known.edition || known.upc || known.corte || "").trim()
      : editionSrc
        ? String(known.corte || known.edition || known.upc || "").trim()
        : String(known.upc || "").trim();
  const latestKey = expKpi
    ? String(latest?.upc || latest?.edition || latest?.corte || "").trim()
    : indMolde
      ? String(latest?.edition || latest?.upc || latest?.corte || "").trim()
      : editionSrc
        ? String(latest?.corte || latest?.edition || latest?.upc || "").trim()
        : String(latest?.upc || "").trim();
  const isNew =
    Boolean(knownKey && latestKey)
      ? knownKey !== latestKey
      : Boolean(
          runResult?.comparison?.is_new ??
            data?.last_run?.is_new ??
            data?.last_run?.comparison?.is_new
        );
  const deliver =
    runResult?.last_deliver || data?.last_deliver || lastDeliverSummary || null;
  const deliverUpc = String(
    deliver?.upc || deliver?.edition || deliver?.periodo || ""
  ).trim();
  const deliverOk =
    deliver &&
    ["delivered", "ok", "success"].includes(String(deliver.status || "").toLowerCase());
  const deliverMatches =
    Boolean(
      deliverOk &&
        knownKey &&
        deliverUpc &&
        (deliverUpc === knownKey ||
          deliverUpc === String(known.edition || "").trim() ||
          deliverUpc === String(known.periodo || "").trim())
    );
  const upserted = deliver?.upserted != null ? Number(deliver.upserted) : null;

  let syncBanner = "";
  if (!latestKey) {
    syncBanner = `<div class="alert alert-secondary py-2 px-2 mb-3" role="status">${
      ageeml
        ? "Sin corte AGEEML detectado."
        : denue
          ? "Sin ZIP DENUE sondeado."
          : indMolde
            ? "Sin fingerprint detectado (ejecute dry-run)."
            : "Sin latest canónico para comparar."
    }</div>`;
  } else if (!knownKey) {
    syncBanner = `<div class="alert alert-warning py-2 px-2 mb-3" role="status">Aún no hay <code>last_known</code>. Acepte el latest o corra una entrega para fijar la edición de AMIGO.</div>`;
  } else if (isNew) {
    syncBanner = `<div class="alert alert-warning py-2 px-2 mb-3" role="status"><strong>Hay una edición más reciente</strong> que aún no está como conocida/aplicada en AMIGO (${
      expKpi || editionSrc ? "edición/fingerprint distinto" : "UPC distinto"
    }).</div>`;
  } else if (deliverMatches) {
    const nNote =
      upserted != null && !Number.isNaN(upserted)
        ? ` (${upserted} municipios).`
        : ".";
    syncBanner = `<div class="alert alert-success py-2 px-2 mb-3" role="status"><strong>Ya aplicado en AMIGO</strong> para esta edición${nNote} El aviso no bloquea: si necesita repetir, use <em>Armar molde</em> y luego <em>Aplicar</em>, o <em>Correr todo</em>.</div>`;
  } else {
    syncBanner = `<div class="alert alert-success py-2 px-2 mb-3" role="status"><strong>AMIGO ya cuenta con la versión más reciente</strong> (latest = <code>last_known</code>). Puede aplicar de nuevo si lo necesita.</div>`;
  }

  const knownLine = ageeml
    ? `Corte: <code>${esc(known.corte || known.edition || "—")}</code>${
        known.published ? ` · Pub: ${esc(known.published)}` : ""
      }`
    : denue
      ? `Edición: <code>${esc(known.edition || known.corte || "—")}</code> · fp: <code>${esc(known.upc || "—")}</code>`
      : `UPC: <code>${esc(known.upc || "—")}</code> · Edición: ${esc(known.edition || "—")}`;
  const latestLine = latest
    ? ageeml
      ? `<div>Corte: <code>${esc(latest.corte || latest.edition || "—")}</code>${
          latest.published ? ` · Pub: ${esc(latest.published)}` : ""
        }</div>
         <div class="text-muted">${esc(latest.title || "")}</div>
         ${
           latest.ficha_url
             ? `<div class="mt-1"><a href="${esc(latest.ficha_url)}" target="_blank" rel="noopener">Catálogo AGEEML</a></div>`
             : ""
         }`
      : denue
        ? `<div>Edición: <code>${esc(latest.edition || "—")}</code> · fp: <code>${esc(latest.upc || "—")}</code></div>
           <div class="text-muted">${esc(latest.title || "")}</div>
           ${
             latest.state_zip_url
               ? `<div class="mt-1"><a href="${esc(latest.state_zip_url)}" target="_blank" rel="noopener">ZIP DENUE estatal</a>
                  · <a href="${esc(latest.ficha_url || "https://www.inegi.org.mx/app/descarga/?ti=6")}" target="_blank" rel="noopener">Descarga masiva</a></div>`
               : ""
           }`
      : `<div>UPC: <code>${esc(latest.upc)}</code> · Edición: ${esc(latest.edition || "—")}</div>
             <div class="text-muted">${esc(latest.title || "")}</div>
             ${
               latest.ficha_url
                 ? `<div class="mt-1"><a href="${esc(latest.ficha_url)}" target="_blank" rel="noopener">Ficha</a>
             ${
               latest.state_zip_url
                 ? ` · <a href="${esc(latest.state_zip_url)}" target="_blank" rel="noopener">${
                     isClues() || isIndicadorUnidadesMedicas()
                       ? "XLSX CLUES"
                       : "ZIP estatal (plantilla)"
                   }</a>`
                 : ""
             }</div>`
                 : ""
             }`
    : `<div class="text-muted">${
        ageeml
          ? "Sin corte detectado."
          : denue
            ? "Sin ZIP DENUE sondeado."
            : "Sin candidato canónico (todos filtrados o lista vacía)."
      }</div>`;

  body.innerHTML = `
    ${syncBanner}
    <div class="mb-2">
      <div class="fw-semibold">last_known</div>
      <div>${knownLine}</div>
      <div class="text-muted">${esc(known.title || "")}</div>
    </div>
    <div class="mb-2">
      <div class="fw-semibold">Detectado ${
        ageeml
          ? "(corte AGEEML)"
          : denue
            ? "(ZIP DENUE)"
            : "(latest canónico)"
      } ${isNew ? statusBadge("new_edition") : statusBadge("ok")}</div>
      <div class="text-muted mb-1">${
        ageeml
          ? "Reglas: corte de ObtenerFecCorLoc ≠ last_known.corte"
          : denue
            ? "Reglas: fingerprint size/etag/Last-Modified del ZIP estatal"
            : indMolde
              ? "Reglas: fingerprint latest|prev(|prev_prev) vs last_known"
              : "Reglas: año título = edición; excluye censo/encuesta"
      }</div>
      ${latestLine}
    </div>`;
}

function renderItems(items) {
  const tbody = document.getElementById("inegiWatcherItemsBody");
  if (!tbody) return;
  const list = Array.isArray(items) ? items : [];
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="4" class="text-muted px-3">Sin productos en la última corrida.</td></tr>`;
    return;
  }
  const ageeml = isAgeeml();
  const editionSrc = isEditionSource();
  tbody.innerHTML = list
    .slice(0, 40)
    .map((it) => {
      // Solo el latest canónico (una fila). Elegible≠canónico → «no».
      const ok = it.latest_eligible === true;
      const reason = it.latest_skip_reason
        ? esc(it.latest_skip_reason)
        : ok
          ? "elegible"
          : "—";
      const badge = ok
        ? `<span class="badge text-bg-success">sí</span>`
        : `<span class="badge text-bg-secondary" title="${reason}">no</span>`;
      const idCell = editionSrc
        ? esc(it.corte || it.edition || "—")
        : `<code>${esc(it.upc)}</code>`;
      return `<tr class="${ok ? "" : "table-secondary"}">
        <td>${idCell}</td>
        <td>${esc(it.edition || it.published || "—")}</td>
        <td>${esc(it.title || "—")}${it.latest_skip_reason ? ` <span class="text-muted">(${reason})</span>` : ""}</td>
        <td>${badge}</td>
      </tr>`;
    })
    .join("");
}

/** Último probe/descarga en esta sesión (para el confirm de descarga). */
let lastDownloadArtifact = null;
let lastProbeOk = false;
let downloadPollTimer = null;
let deliverPollTimer = null;
let packagePollTimer = null;

function formatBytesUi(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return "?";
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  if (v < 1024 * 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(1)} MB`;
  return `${(v / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function stopDownloadPoll() {
  if (downloadPollTimer) {
    clearInterval(downloadPollTimer);
    downloadPollTimer = null;
  }
}

function stopDeliverPoll() {
  if (deliverPollTimer) {
    clearInterval(deliverPollTimer);
    deliverPollTimer = null;
  }
}

function stopPackagePoll() {
  if (packagePollTimer) {
    clearInterval(packagePollTimer);
    packagePollTimer = null;
  }
}

function progressBarHtml(progress) {
  const p = progress || {};
  const status = String(p.status || "");
  const active = [
    "starting",
    "downloading",
    "download_in_progress",
    "packaging",
    "package_started",
  ].includes(status);
  const done = [
    "done",
    "already_present",
    "downloaded",
    "packaged",
    "already_packaged",
  ].includes(status);
  let pct =
    p.percent != null
      ? Math.max(0, Math.min(100, Number(p.percent)))
      : null;
  if (
    pct == null &&
    p.bytes_total != null &&
    Number(p.bytes_total) > 0 &&
    p.bytes_done != null
  ) {
    pct = Math.max(
      0,
      Math.min(100, Math.round((Number(p.bytes_done) * 100) / Number(p.bytes_total)))
    );
  }
  if (pct == null) {
    pct = active ? null : done ? 100 : 0;
  }
  const label =
    pct != null
      ? `${pct}%`
      : active
        ? "…"
        : "—";
  const doneH = p.bytes_done_human || formatBytesUi(p.bytes_done);
  const totalH = p.bytes_total_human || formatBytesUi(p.bytes_total);
  const barCls = done
    ? "bg-success"
    : status === "error"
      ? "bg-danger"
      : "bg-primary progress-bar-striped progress-bar-animated";
  const width = pct != null ? pct : active ? 15 : 0;
  return `
    <div class="mt-2 mb-1">
      <div class="d-flex justify-content-between small mb-1">
        <span>${statusBadge(status || "—")} ${esc(p.message || "")}</span>
        <span class="text-muted">${esc(doneH)} / ${esc(totalH)} (${esc(label)})</span>
      </div>
      <div class="progress" style="height:0.65rem" role="progressbar" aria-valuenow="${esc(String(pct ?? 0))}" aria-valuemin="0" aria-valuemax="100">
        <div class="progress-bar ${barCls}" style="width:${width}%"></div>
      </div>
    </div>`;
}

function renderDownload(data, actionResult) {
  const body = document.getElementById("inegiWatcherDownloadBody");
  if (!body) return;
  const ld = actionResult?.artifact || data?.last_download || null;
  const progress = actionResult?.progress || data?.download_progress || null;
  const staging = actionResult?.artifact?.staging_root || data?.staging_root || "";
  if (actionResult?.artifact) {
    lastDownloadArtifact = actionResult.artifact;
  }
  if (actionResult?.status === "probe_ok") {
    lastProbeOk = true;
  } else if (actionResult?.status === "probe_failed") {
    lastProbeOk = false;
  }

  const size = ld?.bytes ?? ld?.probe?.content_length ?? progress?.bytes_total ?? null;
  const human =
    ld?.bytes_human ||
    ld?.probe?.content_length_human ||
    progress?.bytes_total_human ||
    (size != null ? formatBytesUi(size) : null);
  const url = ld?.url || ld?.probe?.url || progress?.url || "";
  const warn = ld?.probe?.size_warning || "";
  const path = ld?.path || progress?.path || "";
  const ageeml = isAgeeml();
  const indMolde = isIndicadorMolde();

  if (actionResult || progress || ld) {
    const topStatus = actionResult?.status || progress?.status || ld?.status || "";
    const topMsg = actionResult?.message || progress?.message || "";
    let detailHtml = "";
    if (indMolde) {
      const files =
        actionResult?.files ||
        ld?.files ||
        data?.last_download?.files ||
        [];
      const fileRows = (Array.isArray(files) ? files : [])
        .map((f) => {
          const y = f?.year != null ? String(f.year) : "—";
          const role = f?.role ? ` · ${String(f.role)}` : "";
          const cve = f?.cve_ent != null ? ` · ent ${String(f.cve_ent).padStart(2, "0")}` : "";
          const p = f?.path || "";
          const b = f?.bytes != null ? formatBytesUi(f.bytes) : "";
          const u = f?.url || "";
          return `<li><code>CPV ${esc(y)}${esc(role)}${esc(cve)}</code>${b ? ` · ${esc(b)}` : ""}${
            p ? ` · <span class="text-break">${esc(p)}</span>` : ""
          }${
            u
              ? ` · <a href="${esc(u)}" target="_blank" rel="noopener">URL</a>`
              : ""
          }</li>`;
        })
        .join("");
      const moldTpl = isIndicadorEscolaridad()
        ? "socio_escolaridad (+ nacional)"
        : isIndicadorAnalfabetismo()
          ? "socio_analfabetismo (+ nacional)"
          : isIndicadorPoblacionOcupada()
            ? "eco_poblacion_ocupada (+ nacional)"
          : isIndicadorCaracteristicasEconomicas()
            ? "eco_caracteristicas_economicas"
          : isIndicadorUnidadesEconomicas()
            ? "eco_unidades_economicas"
          : isIndicadorSuperficieAgricultura()
            ? "eco_superficie_agricultura"
          : isIndicadorInversionPublica()
            ? "gov_inversion_publica"
          : isIndicadorInstitucionesAdmin()
            ? "gov_instituciones_admin_publica"
          : isIndicadorHabitantesPorPolicia()
            ? "gov_habitantes_por_policia"
          : isIndicadorEdadMediana()
            ? "socio_edad_mediana"
            : isIndicadorParticipacionVivh()
              ? "viv_participacion_vivh"
              : isIndicadorServiciosVivh()
                ? "viv_servicios_vivh"
              : isIndicadorCrecimiento()
                ? "socio_crecimiento"
                : isIndicadorNacimientos()
                  ? "socio_nacimientos (+ nacional)"
                  : isIndicadorDefunciones()
                    ? "socio_defunciones (+ nacional)"
                    : isIndicadorUnidadesMedicas()
                      ? "socio_unidades_medicas"
                      : isExploradorPobreza()
                        ? "home_kpi_pobreza"
                        : isExploradorRezago()
                          ? "municipio_resumen (grado_rezago_social)"
                        : isExploradorMarginacion()
                          ? "municipio_resumen (grado_marginacion)"
                        : isIndicadorViviendasParticulares()
                          ? "home_kpi_viviendas"
                          : "socio_poblacion";
      const moldYears =
        isIndicadorEscolaridad() ||
        isIndicadorAnalfabetismo() ||
        isIndicadorPoblacionOcupada() ||
        isIndicadorCaracteristicasEconomicas() ||
        isIndicadorUnidadesEconomicas() ||
        isIndicadorSuperficieAgricultura() ||
        isIndicadorInversionPublica() ||
        isIndicadorInstitucionesAdmin() ||
        isIndicadorHabitantesPorPolicia() ||
        isIndicadorEdadMediana() ||
        isIndicadorServiciosVivh() ||
        isExploradorMarginacion()
        ? "latest"
        : isIndicadorCrecimiento() || isIndicadorParticipacionVivh()
          ? "latest+prev+prev_prev"
          : isExploradorPobreza()
            ? "año más reciente"
            : isExploradorRezago()
              ? "2020"
            : isIndicadorViviendasParticulares()
              ? "latest"
              : "latest+prev";
      const dlHint = isIndicadorEscolaridad()
        ? "Descargar Educación + ITER"
        : isIndicadorAnalfabetismo()
          ? "Descargar Educación + prev alfabetismo"
          : isIndicadorPoblacionOcupada()
            ? "Descargar Economía entidad+EUM"
          : isIndicadorCaracteristicasEconomicas()
            ? "Descargar CE entidad+nacional"
          : isIndicadorUnidadesEconomicas()
            ? "Descargar / reusar ZIP DENUE"
          : isIndicadorSuperficieAgricultura()
            ? "Descargar AMCA cuadro 07"
          : isIndicadorInversionPublica()
            ? "Descargar cuadro 24.10"
          : isIndicadorInstitucionesAdmin()
            ? "Descargar tabulado CNGMD"
          : isIndicadorHabitantesPorPolicia()
            ? "Descargar Recursos humanos"
          : isIndicadorServiciosVivh()
            ? "Descargar ITER entidad+00"
          : isIndicadorEdadMediana()
            ? "Descargar CPV latest"
            : isIndicadorCrecimiento() || isIndicadorParticipacionVivh()
              ? "Descargar CPV triple"
              : isExploradorPobreza()
                ? "Descargar CSV pobreza"
                : isExploradorRezago()
                  ? "Descargar CSV rezago"
                : isExploradorMarginacion()
                  ? "Descargar IMM marginación"
                : isIndicadorViviendasParticulares()
                  ? "Descargar ITER viviendas"
                  : "Descargar CPV latest+prev";
      detailHtml = `
        <div class="mt-2">Destino: molde <code>${moldTpl}</code> · ${moldYears}${
          isIndicadorCaracteristicasEconomicas()
            ? " CE · ZIP datos abiertos ent+nac"
            : isIndicadorUnidadesEconomicas()
              ? " DENUE · ue_den (capa o ZIP)"
            : isIndicadorSuperficieAgricultura()
              ? " AMCA · cuadro 07 (entidad activa)"
            : isIndicadorInversionPublica()
              ? " México en Cifras · cuadro 24.10 (entidad activa)"
            : isIndicadorInstitucionesAdmin()
              ? " CNGMD · estructura organizacional (entidad activa)"
            : isIndicadorHabitantesPorPolicia()
              ? " CNGMD · Recursos humanos + censo de población"
            : isIndicadorServiciosVivh()
              ? " CPV · ITER entidad+nacional"
              : isExploradorPobreza()
                ? " CONEVAL · CSV nacional, filtro de la entidad activa"
                : isExploradorRezago()
                  ? " CONEVAL · IRS 2020, solo grado_rezago_social"
                : isExploradorMarginacion()
                  ? " CONAPO · IMM municipal, solo grado_marginacion"
                : isIndicadorViviendasParticulares()
                  ? " CPV · ITER municipal"
                  : " CPV"
        }</div>
        ${
          fileRows
            ? `<ul class="mb-0 ps-3 small">${fileRows}</ul>`
            : path
              ? `<div class="text-muted text-break">Staging: ${esc(path)}</div>`
              : `<div class="small text-muted mt-1">Sin tabulados aún. Use <strong>${dlHint}</strong>.</div>`
        }`;
    } else if (ageeml) {
      const stagingDir = ld?.staging_dir || "";
      const fmt = ld?.format || (path ? String(path).split(".").pop() : "") || "";
      const src = ld?.source || "";
      const hasFile = Boolean(path);
      detailHtml = `
        <div class="mt-2">
          Destino: <code>c_loc_punto</code>
          · modo <code>${esc(src || "gaia")}</code>
          ${fmt ? ` · <code>${esc(fmt)}</code>` : ""}
          ${human ? ` · ${esc(human)}` : ""}
          ${size != null ? ` <span class="text-muted">(${esc(String(size))} bytes)</span>` : ""}
        </div>
        ${
          hasFile
            ? `<div class="text-muted text-break">Tabular: ${esc(path)}</div>`
            : `<div class="small text-muted mt-1">Sin CSV/DBF aún. Use <strong>Descargar GAIA/CSV</strong> o <strong>Subir CSV/DBF</strong>.</div>`
        }
        ${stagingDir ? `<div class="text-muted text-break small">Carpeta: ${esc(stagingDir)}</div>` : ""}
        ${
          ld?.file_exists === false || topStatus === "missing_on_disk"
            ? `<div class="alert alert-danger py-1 px-2 mt-2 mb-0">${esc(ld.status_note || "Archivo ausente en disco — vuelva a descargar o subir.")}</div>`
            : ""
        }`;
    } else if (ld || url) {
      detailHtml = `<div class="mt-2">UPC: <code>${esc(ld?.upc || progress?.upc || "—")}</code>
               · ${esc(ld?.cve_ent || progress?.cve_ent || "")}_${esc(ld?.slug || progress?.slug || "")}
               · ${esc(human || "—")}${size != null ? ` <span class="text-muted">(${esc(String(size))} bytes)</span>` : ""}</div>
             ${
               url
                 ? `<div class="mt-1">URL: <a class="text-break" href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a></div>`
                 : `<div class="text-warning small">Sin URL — pulse Validar URL ZIP.</div>`
             }
             ${path ? `<div class="text-muted text-break">Staging: ${esc(path)}</div>` : ""}
             ${warn ? `<div class="alert alert-warning py-1 px-2 mt-2 mb-0">${esc(warn)}</div>` : ""}
             ${
               ld?.file_exists === false || topStatus === "missing_on_disk"
                 ? `<div class="alert alert-danger py-1 px-2 mt-2 mb-0">${esc(ld.status_note || "ZIP ausente en disco — vuelva a descargar.")}</div>`
                 : ""
             }
             ${ld?.sha256 ? `<div><span class="text-muted">sha256</span> <code class="small">${esc(ld.sha256)}</code></div>` : ""}`;
    } else if (!progress) {
      detailHtml = `<p class="text-muted mb-0">Sin descarga en staging.${staging ? ` Root: <code>${esc(staging)}</code>` : ""}</p>`;
    }
    const lp = data?.last_package || null;
    const pkgStrip =
      lp?.package_id || lp?.package_dir
        ? `<div class="mt-2 pt-2 border-top">
            <div class="small">Paquete: <code>${esc(lp.package_id || "—")}</code></div>
            ${lp.package_dir ? `<div class="text-muted text-break small">${esc(lp.package_dir)}</div>` : ""}
            ${packageXlsxActionsHtml(lp.package_id || "")}
          </div>`
        : "";
    body.innerHTML = `
      <div class="mb-1">${statusBadge(topStatus)} <span class="${String(topStatus).includes("fail") || topStatus === "error" ? "text-danger" : ""}">${esc(topMsg)}</span></div>
      ${progress ? progressBarHtml(progress) : ""}
      ${detailHtml}
      ${pkgStrip}`;
    if (pkgStrip) bindPackageXlsxButtons(body);
    return;
  }
  const lpOnly = data?.last_package || null;
  if (lpOnly?.package_id || lpOnly?.package_dir) {
    body.innerHTML = `
      <p class="text-muted mb-1">Sin descarga en staging.${staging ? ` Root: <code>${esc(staging)}</code>` : ""}</p>
      <div class="small">Paquete: <code>${esc(lpOnly.package_id || "—")}</code></div>
      ${lpOnly.package_dir ? `<div class="text-muted text-break small">${esc(lpOnly.package_dir)}</div>` : ""}
      ${packageXlsxActionsHtml(lpOnly.package_id || "")}`;
    bindPackageXlsxButtons(body);
    return;
  }
  body.innerHTML = `<p class="text-muted mb-0">Sin descarga en staging.${staging ? ` Root: <code>${esc(staging)}</code>` : ""}</p>`;
}

function isProgressActive(progress) {
  const st = String(progress?.status || "");
  return ["starting", "downloading", "download_in_progress"].includes(st);
}

function isPackageActive(progress) {
  const st = String(progress?.status || "");
  return ["starting", "packaging", "package_started"].includes(st);
}

function isDeliverActive(progress) {
  const st = String(progress?.status || "");
  return [
    "queued",
    "starting",
    "preparing",
    "comparing",
    "derived",
    "applying",
    "bootstrap",
    "deliver_in_progress",
    "deliver_started",
  ].includes(st);
}

function isDeliverTerminal(progress) {
  const st = String(progress?.status || "");
  return [
    "delivered",
    "delivered_with_reconcile_warning",
    "delivered_with_derived_warning",
    "delivered_with_warnings",
    "done",
    "error",
  ].includes(st);
}

function fmtCount(n) {
  if (n == null || n === "") return "—";
  const v = Number(n);
  if (!Number.isFinite(v)) return esc(String(n));
  return v.toLocaleString("es-MX");
}

function fmtDelta(n) {
  if (n == null || n === "") return "—";
  const v = Number(n);
  if (!Number.isFinite(v)) return esc(String(n));
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toLocaleString("es-MX")}`;
}

function resolveDeliverSummary(progress, actionResult, lastDeliver) {
  return (
    actionResult?.deliver ||
    lastDeliver ||
    progress?.result ||
    actionResult?.progress?.result ||
    null
  );
}

function isIndicatorDeliverSummary(summary) {
  if (!summary || typeof summary !== "object") return false;
  return (
    summary.kind === "indicator_mold" ||
    (Array.isArray(summary.scopes) && summary.scopes.length > 0) ||
    Boolean(summary.template_id && summary.data_year != null && !summary.reconcile)
  );
}

function layersTableHtml(layers) {
  const rows = Array.isArray(layers) ? layers : [];
  if (!rows.length) return `<p class="text-muted mb-0">Sin capas en el resumen.</p>`;
  const trs = rows
    .map((x) => {
      const warn =
        Array.isArray(x.warnings) && x.warnings.length
          ? `<div class="text-warning small">${esc(x.warnings[0])}</div>`
          : x.key_diff_skipped
            ? `<div class="text-muted small">Diff clave omitido</div>`
            : "";
      return `<tr>
        <td><code>${esc(x.amigo_key || x.target_table || "—")}</code></td>
        <td class="text-end">${fmtCount(x.production_count)}</td>
        <td class="text-end">${fmtCount(x.staging_count)}</td>
        <td class="text-end">${fmtDelta(x.delta_count)}</td>
        <td class="text-end fw-semibold">${fmtCount(x.final_count)}</td>
        <td class="text-muted"><code class="small">${esc(
          String(x.job_id || "").slice(0, 10)
        )}${x.job_id ? "…" : ""}</code>${warn}</td>
      </tr>`;
    })
    .join("");
  return `
    <div class="table-responsive">
      <table class="table table-sm table-striped align-middle mb-0">
        <thead>
          <tr>
            <th>Capa</th>
            <th class="text-end">Antes</th>
            <th class="text-end">Staging</th>
            <th class="text-end">Δ</th>
            <th class="text-end">Después</th>
            <th>Job</th>
          </tr>
        </thead>
        <tbody>${trs}</tbody>
      </table>
    </div>`;
}

function indicatorScopesTableHtml(scopes) {
  const rows = Array.isArray(scopes) ? scopes : [];
  if (!rows.length) return `<p class="text-muted mb-0">Sin ámbitos en el resumen.</p>`;
  const trs = rows
    .map((x) => {
      const metrics = Array.isArray(x.metrics) ? x.metrics.join(", ") : "";
      return `<tr>
        <td><span class="badge text-bg-secondary">${esc(x.scope || "—")}</span>
          <div><code class="small">${esc(x.template_id || x.amigo_key || "—")}</code></div>
        </td>
        <td class="text-end">${fmtCount(x.rows_in)}</td>
        <td class="text-end text-success">${fmtCount(x.upserts_inserted)}</td>
        <td class="text-end">${fmtCount(x.upserts_updated)}</td>
        <td class="text-end fw-semibold">${fmtCount(x.cells_written)}</td>
        <td class="text-muted small">
          <code>${esc(String(x.job_id || "").slice(0, 10))}${x.job_id ? "…" : ""}</code>
          ${metrics ? `<div class="text-muted">${esc(metrics)}</div>` : ""}
          ${x.periodo ? `<div>periodo <code>${esc(String(x.periodo))}</code></div>` : ""}
        </td>
      </tr>`;
    })
    .join("");
  return `
    <div class="table-responsive">
      <table class="table table-sm table-striped align-middle mb-0">
        <thead>
          <tr>
            <th>Ámbito / plantilla</th>
            <th class="text-end">Filas molde</th>
            <th class="text-end">Insertadas</th>
            <th class="text-end">Actualizadas</th>
            <th class="text-end">Celdas</th>
            <th>Job / métricas</th>
          </tr>
        </thead>
        <tbody>${trs}</tbody>
      </table>
    </div>`;
}

function catalogPatchBannerHtml(patch) {
  if (!patch || typeof patch !== "object") return "";
  if (patch.ok === false || patch.error) {
    return `<div class="alert alert-warning py-1 px-2 mt-2 mb-0 small">
      Aviso ficha/catálogo: ${esc(patch.error || "patch falló")}
    </div>`;
  }
  const title = patch.presentation_title || patch.title || "";
  return `<div class="alert alert-info py-1 px-2 mt-2 mb-0 small">
    Ficha actualizada
    ${patch.data_year != null ? ` · año <code>${esc(String(patch.data_year))}</code>` : ""}
    ${patch.published_at ? ` · pub <code>${esc(patch.published_at)}</code>` : ""}
    ${title ? ` · ${esc(title)}` : ""}.
  </div>`;
}

function cleanupBannerHtml(cleanup) {
  if (!cleanup) {
    return `<div class="small text-muted mt-2">Staging: use «Borrar staging» si aún conserva el ZIP.</div>`;
  }
  if (cleanup.skipped) {
    return `<div class="small text-muted mt-2">Limpieza omitida (${esc(
      cleanup.reason || "cleanup off"
    )}). Puede borrar el ZIP con el botón abajo.</div>`;
  }
  if (cleanup.status === "deleted" || (cleanup.ok && (cleanup.deleted || []).length)) {
    return `<div class="alert alert-secondary py-1 px-2 mt-2 mb-0 small">
      Staging limpiado automáticamente
      ${cleanup.upc ? ` (UPC <code>${esc(cleanup.upc)}</code>)` : ""}.
      El reporte de entrega se conserva en <code>deliver_reports/</code>.
    </div>`;
  }
  if (cleanup.status === "already_clean") {
    return `<div class="small text-muted mt-2">${esc(cleanup.message || "Staging ya estaba limpio.")}</div>`;
  }
  if (cleanup.ok === false || cleanup.error) {
    return `<div class="alert alert-warning py-1 px-2 mt-2 mb-0 small">
      Limpieza con aviso: ${esc(cleanup.error || cleanup.message || cleanup.status || "—")}
    </div>`;
  }
  return "";
}

function stagingActionsHtml() {
  return `
    <div class="d-flex flex-wrap gap-2 mt-2">
      <button type="button" class="btn btn-sm btn-outline-primary" id="inegiWatcherOpenDeliverSummaryBtn">Ver resumen completo</button>
      <button type="button" class="btn btn-sm btn-outline-danger" id="inegiWatcherDeleteFromSummaryBtn" title="Borra ZIP/meta de staging del UPC">
        Borrar staging (ZIP)
      </button>
    </div>`;
}

function deliverSummaryHtml(summary, { compact = false } = {}) {
  if (!summary) return "";
  const st = String(summary.status || "delivered");
  const ok = st !== "error";
  const ind = isIndicatorDeliverSummary(summary);
  const layers = summary.layers_applied || [];
  const scopes = summary.scopes || [];
  const recon = summary.reconcile || {};
  const finished = formatCdmx(summary.finished_at || summary.ran_at);
  const path = summary.report_path || summary.package_report_path || "";
  const totals = summary.totals || {};
  if (ind) {
    const nScopes = scopes.length || layers.length || totals.scopes || 0;
    return `
    <div class="alert ${ok ? "alert-success" : "alert-danger"} py-2 px-3 mb-2" role="status">
      ${statusBadge(st)} Indicador aplicado
      · <code>${esc(summary.package_id || "—")}</code>
      ${summary.data_year != null ? ` · año <strong>${esc(String(summary.data_year))}</strong>` : ""}
      · ${esc(String(nScopes))} ámbito(s)
      ${totals.cells_written != null ? ` · ${esc(String(totals.cells_written))} celdas` : ""}
      · ${esc(finished)}
    </div>
    ${
      summary.message
        ? `<div class="small text-muted mb-2">${esc(summary.message)}</div>`
        : ""
    }
    ${
      scopes.length
        ? indicatorScopesTableHtml(compact ? scopes.slice(0, 4) : scopes)
        : layersTableHtml(compact ? layers.slice(0, 4) : layers)
    }
    <div class="small text-muted mt-2">
      Data Refresh (AMIGO valor)
      ${path ? ` · reporte: <code class="text-break">${esc(path)}</code>` : ""}
    </div>
    ${catalogPatchBannerHtml(summary.catalog_patch)}
    ${warningsBannerHtml(summary.warnings)}
    ${lastKnownBannerHtml(summary)}
    ${cleanupBannerHtml(summary.cleanup)}
    ${compact ? stagingActionsHtml() : ""}`;
  }
  return `
    <div class="alert ${ok ? (st.includes("warning") ? "alert-warning" : "alert-success") : "alert-danger"} py-2 px-3 mb-2" role="status">
      ${statusBadge(st)} Entrega a AMIGO ${ok ? "completada con éxito" : "con error"}
      · <code>${esc(summary.package_id || "—")}</code>
      · ${esc(String(summary.layers_count ?? layers.length))} capa(s)
      · ${esc(finished)}
    </div>
    ${compact ? layersTableHtml(layers.slice(0, 5)) : layersTableHtml(layers)}
    <div class="small text-muted mt-2">
      Bootstrap Martin: ${
        summary.reconcile_ok === false
          ? `<span class="text-warning">aviso</span>${
              summary.reconcile_error ? ` — ${esc(summary.reconcile_error)}` : ""
            }`
          : recon.status
            ? `<span class="text-success">${esc(recon.status)}</span>`
            : summary.reconcile_ok
              ? '<span class="text-success">OK</span>'
              : "—"
      }
      ${path ? ` · reporte: <code class="text-break">${esc(path)}</code>` : ""}
    </div>
    ${derivedBannerHtml(summary.derived)}
    ${denueUeFollowUpBannerHtml(summary)}
    ${lastKnownBannerHtml(summary)}
    ${cleanupBannerHtml(summary.cleanup)}
    ${compact ? stagingActionsHtml() : ""}`;
}

function lastKnownBannerHtml(summary) {
  if (!summary?.accepted_as_last_known || !summary.last_known) return "";
  const k = summary.last_known;
  const label = k.corte || k.upc || k.edition || "—";
  return `<div class="alert alert-info py-1 px-2 mt-2 mb-0 small">
    <code>last_known</code> actualizado a lo aplicado:
    <code>${esc(label)}</code>
    ${k.published ? ` · pub ${esc(k.published)}` : ""}.
    Ya no se marcará como novedad hasta el próximo corte/UPC.
  </div>`;
}

function derivedBannerHtml(derived) {
  if (!derived || typeof derived !== "object") return "";
  if (derived.ok) {
    const n = derived.municipios_actualizados;
    const src = Array.isArray(derived.sources_used)
      ? derived.sources_used.join(", ")
      : "";
    return `<div class="alert alert-success py-1 px-2 mt-2 mb-0 small">
      <code>municipio_conteos</code> recalculado
      ${n != null ? ` · <strong>${esc(String(n))}</strong> municipios` : ""}
      ${derived.cve_ent ? ` · ent <code>${esc(derived.cve_ent)}</code>` : ""}
      ${src ? ` · fuentes: ${esc(src)}` : ""}.
    </div>`;
  }
  return `<div class="alert alert-warning py-1 px-2 mt-2 mb-0 small">
    Aviso <code>municipio_conteos</code>: ${esc(derived.error || "falló el recálculo")}
  </div>`;
}

function denueDeliverHasCDenue(summary) {
  const layers = Array.isArray(summary?.layers_applied) ? summary.layers_applied : [];
  if (
    layers.some((l) => {
      const k = String(l?.amigo_key || l?.target_table || "").toLowerCase();
      return k === "c_denue" || k.endsWith(".c_denue") || k.includes("c_denue");
    })
  ) {
    return true;
  }
  return Number(summary?.layers_count || 0) > 0 && isDenue();
}

/** Banner post-deliver DENUE: ofrecer indicador ue_den (sin auto-lanzar). */
function denueUeFollowUpBannerHtml(summary) {
  if (!isDenue() || !summary) return "";
  const st = String(summary.status || "");
  if (st === "error" || !denueDeliverHasCDenue(summary)) return "";
  if (isRunAllActive()) {
    return `
    <div class="alert alert-secondary py-2 px-3 mt-2 mb-0 small" role="status">
      <code>ue_den</code> lo actualizará «Correr todo (instancia)» en la fuente Unidades económicas; no hace falta lanzarlo aquí.
    </div>`;
  }
  const prefYes = getDenueUeFollowUpPref() === "yes";
  return `
    <div class="alert alert-primary py-2 px-3 mt-2 mb-0" id="iwDenueUeFollowUp" role="region" aria-label="Seguir con indicador Unidades económicas">
      <div class="fw-semibold mb-1">¿Actualizar también Unidades económicas (<code>ue_den</code>)?</div>
      <div class="small mb-2">
        La capa <code>c_denue</code> y el KPI <code>n_denue</code> ya quedaron.
        El ranking/ficha del portal usa el indicador Economía (mismo DENUE; no reescribe la capa).
      </div>
      <div class="d-flex flex-wrap gap-2 align-items-center">
        <button type="button" class="btn btn-sm ${prefYes ? "btn-primary" : "btn-outline-primary"}" id="iwDenueUeFollowUpYes">
          Sí, correr indicador
        </button>
        <button type="button" class="btn btn-sm ${prefYes ? "btn-outline-secondary" : "btn-secondary"}" id="iwDenueUeFollowUpNo">
          Ahora no
        </button>
        <label class="small mb-0 ms-1">
          <input type="checkbox" id="iwDenueUeFollowUpRemember" ${prefYes ? "checked" : ""} />
          Recordar preferencia (${prefYes ? "default: sí" : "default: no"})
        </label>
      </div>
    </div>`;
}

function bindDenueUeFollowUpButtons(root) {
  const host = root || document;
  host.querySelector("#iwDenueUeFollowUpYes")?.addEventListener("click", () => {
    const remember = Boolean(host.querySelector("#iwDenueUeFollowUpRemember")?.checked);
    if (remember) setDenueUeFollowUpPref("yes");
    void runUeIndicatorFollowUpFromDenue();
  });
  host.querySelector("#iwDenueUeFollowUpNo")?.addEventListener("click", () => {
    const remember = Boolean(host.querySelector("#iwDenueUeFollowUpRemember")?.checked);
    if (remember) setDenueUeFollowUpPref("no");
    host.querySelector("#iwDenueUeFollowUp")?.remove();
  });
}

/** Tras DENUE OK: pipe del indicador UE (cambia a pestaña Economía). */
async function runUeIndicatorFollowUpFromDenue() {
  navigateWatcherSource("indicadores_unidades_economicas", { refresh: false });
  const body = document.getElementById("inegiWatcherDownloadBody");
  if (body) {
    body.innerHTML = `<p class="text-muted mb-0">Seguimiento DENUE → Unidades económicas: iniciando pipe (conteo <code>geo.c_denue</code> / ZIP)…</p>`;
  }
  stopDownloadPoll();
  stopDeliverPoll();
  stopPipelinePoll();
  const res = await iwFetch("/api/admin/inegi-watcher/pipeline", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      confirm: true,
      background: true,
      deliver: true,
      accept_latest: true,
      force_package: true,
    }),
  });
  if (!fetchOk(res)) {
    if (body) {
      body.innerHTML = `<p class="text-danger mb-0">${esc(
        fetchErrMsg(res, "Error al iniciar pipe de Unidades económicas")
      )}</p>`;
    }
    await refreshPanel();
    return;
  }
  renderPipelineProgress(res.data?.progress, res.data);
  startPipelinePoll();
}

function warningsBannerHtml(warnings) {
  const list = Array.isArray(warnings)
    ? warnings.map((w) => String(w || "").trim()).filter(Boolean)
    : [];
  if (!list.length) return "";
  return `<div class="alert alert-warning py-2 px-3 mt-2 mb-0 small" role="status">
    <div class="fw-semibold mb-1">Avisos</div>
    <ul class="mb-0 ps-3">${list.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
  </div>`;
}

/**
 * Confirm opcional tras deliver DENUE (respeta preferencia localStorage).
 * El banner en el resumen sigue disponible si el operador cancela.
 */
function maybeConfirmDenueUeFollowUp(summary, key) {
  if (!isDenue() || !summary || !denueDeliverHasCDenue(summary)) return;
  if (String(summary.status || "") === "error") return;
  if (denueUeFollowUpShownFor === key) return;
  // En «Correr todo (instancia)» ue_den va después como fuente propia: no preguntar ni lanzar otro pipe.
  if (isRunAllActive()) return;
  denueUeFollowUpShownFor = key;
  if (getDenueUeFollowUpPref() !== "yes") return;
  const ok = window.confirm(
    "DENUE espacial y KPI (n_denue) listos.\n\n" +
      "¿Actualizar también el indicador Unidades económicas (ue_den)?\n" +
      "Correrá el watcher de Economía (molde + Data Refresh). No reescribe la capa c_denue.\n\n" +
      "Cancelar deja el banner en el resumen por si cambia de opinión."
  );
  if (ok) void runUeIndicatorFollowUpFromDenue();
}

function setDeliverReportButtonVisible(visible) {
  const btn = document.getElementById("inegiWatcherDeliverReportBtn");
  if (btn) btn.hidden = !visible;
}

function openDeliverSummaryModal(summary) {
  const dlg = document.getElementById("inegiWatcherDeliverDialog");
  const body = document.getElementById("inegiWatcherDeliverDialogBody");
  if (!dlg || !body || !summary) return;
  const ind = isIndicatorDeliverSummary(summary);
  body.innerHTML = `
    <p class="mb-2">${
      ind
        ? "Resumen Data Refresh del molde: filas del Excel, celdas insertadas/actualizadas en <code>indicadores.valor</code> (municipal y/o nacional) y patch de ficha."
        : "Comparación tipo Data Refresh: registros en producción <em>antes</em>, conteo en staging tras importar, delta y conteo <em>después</em> del swap."
    }</p>
    ${deliverSummaryHtml(summary, { compact: false })}
    <p class="small text-muted mt-3 mb-0">Queda guardado en staging bajo
      <code>deliver_reports/</code>${
        ind ? "" : " (y <code>deliver_report.json</code> junto al paquete)"
      }
      para consultarlo después con «Ver resumen».</p>`;
  bindDenueUeFollowUpButtons(body);
  if (typeof dlg.showModal === "function") dlg.showModal();
  else dlg.setAttribute("open", "open");
}

function closeDeliverSummaryModal() {
  const dlg = document.getElementById("inegiWatcherDeliverDialog");
  if (!dlg) return;
  if (typeof dlg.close === "function") dlg.close();
  else dlg.removeAttribute("open");
}

/** @type {any} */
let lastDeliverSummary = null;
/** Evita reabrir el modal en cada poll; solo al pasar a terminal. */
let deliverModalShownFor = null;

function renderDeliverProgress(progress, actionResult) {
  const body = document.getElementById("inegiWatcherDownloadBody");
  if (!body) return;
  const p = progress || actionResult?.progress || {};
  const summary = resolveDeliverSummary(progress, actionResult, lastDeliverSummary);
  if (summary) lastDeliverSummary = summary;
  const st = String(p.status || summary?.status || actionResult?.status || "");
  const pct = p.progress != null ? Math.max(0, Math.min(100, Number(p.progress))) : null;
  const label = p.label || (isDeliverActive(p) ? "Entrega en curso…" : actionResult?.message) || "";
  const done = ["delivered", "delivered_with_reconcile_warning", "done"].includes(st);
  const err = st === "error";
  const active = isDeliverActive(p) || st === "deliver_started";
  const barCls = done
    ? "bg-success"
    : err
      ? "bg-danger"
      : "bg-primary progress-bar-striped progress-bar-animated";
  const width = pct != null ? pct : active ? 8 : done ? 100 : 0;

  if (done && summary) {
    setDeliverReportButtonVisible(true);
    body.innerHTML = deliverSummaryHtml(summary, { compact: true });
    document.getElementById("inegiWatcherOpenDeliverSummaryBtn")?.addEventListener("click", () => {
      openDeliverSummaryModal(summary);
    });
    document.getElementById("inegiWatcherDeleteFromSummaryBtn")?.addEventListener("click", () => {
      void runDeleteStaging();
    });
    bindDenueUeFollowUpButtons(body);
    const key = `${summary.package_id || ""}:${summary.finished_at || st}`;
    if (deliverModalShownFor !== key) {
      deliverModalShownFor = key;
      openDeliverSummaryModal(summary);
      maybeConfirmDenueUeFollowUp(summary, key);
    }
    return;
  }

  setDeliverReportButtonVisible(Boolean(summary));
  const alertCls = err ? "alert-danger" : "alert-info";
  body.innerHTML = `
    <div class="alert ${alertCls} py-2 px-3 mb-2" role="status">
      ${statusBadge(st || "—")} ${esc(label || "—")}
    </div>
    <div class="progress mb-2" style="height:0.85rem" role="progressbar" aria-valuenow="${esc(
      String(pct ?? 0)
    )}" aria-valuemin="0" aria-valuemax="100">
      <div class="progress-bar ${barCls}" style="width:${width}%"></div>
    </div>
    <div class="small">
      ${p.amigo_key ? `Capa: <code>${esc(p.amigo_key)}</code> · ` : ""}
      ${p.index != null ? `<strong>${esc(p.index)}/${esc(p.total)}</strong> · ` : ""}
      ${pct != null ? `<strong>${esc(pct)}%</strong>` : active ? "en curso…" : ""}
      ${p.updated_at ? ` <span class="text-muted">· ${esc(formatCdmx(p.updated_at))}</span>` : ""}
    </div>
    ${
      active
        ? `<p class="small text-muted mt-2 mb-0">Espere en este panel. Al terminar se abrirá el resumen (antes / staging / después).</p>`
        : ""
    }
    ${
      p.error
        ? `<div class="alert alert-danger py-1 px-2 mt-2 mb-0">${esc(p.error)}</div>`
        : ""
    }`;
}

async function pollDownloadOnce() {
  const res = await iwFetch("/api/admin/inegi-watcher/download");
  if (!fetchOk(res)) return null;
  const data = res.data || {};
  renderDownload(
    {
      last_download: data.last_download,
      download_progress: data.progress,
      staging_root: data.staging_root,
    },
    null
  );
  return data.progress || null;
}

function startDownloadPoll() {
  stopDownloadPoll();
  downloadPollTimer = setInterval(() => {
    void (async () => {
      const progress = await pollDownloadOnce();
      if (!isProgressActive(progress)) {
        stopDownloadPoll();
        // refrescar status completo al terminar
        try {
          await refreshPanel();
        } catch (_) {
          /* ignore */
        }
      }
    })();
  }, 1000);
}

async function runDownload({ dryRun, force }) {
  const body = document.getElementById("inegiWatcherDownloadBody");
  if (body) {
    body.innerHTML = `<p class="text-muted mb-0">${dryRun ? "Validando URL…" : "Iniciando descarga…"}</p>`;
  }
  const res = await iwFetch("/api/admin/inegi-watcher/download", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      dry_run: Boolean(dryRun),
      force: Boolean(force),
      background: !dryRun,
    }),
  });
  if (!fetchOk(res)) {
    if (body) {
      body.innerHTML = `<p class="text-danger mb-0">${esc(fetchErrMsg(res, "Error en descarga"))}</p>`;
    }
    return res.data || null;
  }
  const data = res.data || {};
  if (data.artifact) lastDownloadArtifact = data.artifact;
  if (data.status === "probe_ok") lastProbeOk = true;
  if (data.status === "probe_failed") lastProbeOk = false;
  renderDownload(null, data);
  if (
    !dryRun &&
    (data.status === "download_started" ||
      data.status === "download_in_progress" ||
      isProgressActive(data.progress))
  ) {
    startDownloadPoll();
  }
  return data;
}

async function runInventory() {
  stopDownloadPoll();
  const body = document.getElementById("inegiWatcherDownloadBody");
  if (body) {
    body.innerHTML = `<p class="text-muted mb-0">Inventariando SHP del ZIP en staging…</p>`;
  }
  const res = await iwFetch("/api/admin/inegi-watcher/inventory", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  if (!fetchOk(res)) {
    if (body) {
      body.innerHTML = `<p class="text-danger mb-0">${esc(fetchErrMsg(res, "Error en inventario"))}</p>`;
    }
    return;
  }
  const data = res.data || {};
  const inv = data.inventory || {};
  const visor = Array.isArray(inv.visor_layers) ? inv.visor_layers : [];
  const list = visor
    .map((x) => `<li><code>${esc(x.stem)}</code> → <code>${esc(x.amigo_key)}</code></li>`)
    .join("");
  if (body) {
    body.innerHTML = `
      <div class="mb-1">${statusBadge(data.status)} <span class="text-success">${esc(data.message || "")}</span></div>
      <div class="text-muted text-break mb-1">${esc(inv.zip_path || "")}</div>
      ${list ? `<ul class="mb-0 ps-3">${list}</ul>` : ""}
      <div class="text-muted small mt-2">${esc(String(inv.deferred_count ?? 0))} diferidas (CORE / otras fuentes / sin capa visor).</div>`;
  }
}

function packageXlsxActionsHtml(packageId) {
  const pid = packageId ? String(packageId) : "";
  if (isIterLocalidad()) {
    return `
    <div class="border rounded px-2 py-2 mt-2 bg-light">
      <div class="fw-semibold small mb-1">Descargar localidades (XLSX)</div>
      <div class="text-muted small mb-2">Copia de las localidades ya filtradas. Las claves salen como texto.</div>
      <button type="button" class="btn btn-sm btn-outline-dark" data-iw-xlsx-pkg="${esc(pid)}">Descargar localidades XLSX</button>
      <div class="text-muted small mt-1" data-iw-xlsx-hint></div>
    </div>`;
  }
  const indMolde = isIndicadorMolde();
  const indDual = isIndicadorDualMold();
  const moldStem = isIndicadorNacimientos()
    ? "molde_socio_nacimientos"
    : isIndicadorDefunciones()
      ? "molde_socio_defunciones"
      : isIndicadorEscolaridad()
        ? "molde_socio_escolaridad"
        : isIndicadorAnalfabetismo()
          ? "molde_socio_analfabetismo"
          : isIndicadorPoblacionOcupada()
            ? "molde_eco_poblacion_ocupada"
          : null;
  const munMetric = isIndicadorEscolaridad()
    ? "graproes"
    : isIndicadorAnalfabetismo()
      ? "tasa_an_red"
      : isIndicadorPoblacionOcupada()
        ? "ocupada"
      : isIndicadorDefunciones()
        ? "por_def_mun"
        : "por_naci_mun";
  const natMetrics = isIndicadorEscolaridad()
    ? "ent / graproes"
    : isIndicadorAnalfabetismo()
      ? "ent / tasa_an2010 / tasa_an2020"
      : isIndicadorPoblacionOcupada()
        ? "ent / pea_ocup"
      : isIndicadorDefunciones()
        ? "ent / defu / por_def_ent"
        : "ent / naci / por_naci_ent";
  const moldName = moldStem
    ? `${moldStem}.xlsx`
    : isIndicadorEdadMediana()
      ? "molde_socio_edad_mediana.xlsx"
      : isIndicadorParticipacionVivh()
        ? "molde_viv_participacion_vivh.xlsx"
        : isIndicadorServiciosVivh()
          ? "molde_viv_servicios_vivh.xlsx"
        : isIndicadorCaracteristicasEconomicas()
          ? "molde_eco_caracteristicas_economicas.xlsx"
        : isIndicadorUnidadesEconomicas()
          ? "molde_eco_unidades_economicas.xlsx"
        : isIndicadorSuperficieAgricultura()
          ? "molde_eco_superficie_agricultura.xlsx"
        : isIndicadorInversionPublica()
          ? "molde_gov_inversion_publica.xlsx"
        : isIndicadorInstitucionesAdmin()
          ? "molde_gov_instituciones_admin_publica.xlsx"
        : isIndicadorHabitantesPorPolicia()
          ? "molde_gov_habitantes_por_policia.xlsx"
        : isIndicadorViviendasParticulares()
          ? "molde_home_kpi_viviendas.xlsx"
        : isExploradorPobreza()
          ? "molde_home_kpi_pobreza.xlsx"
        : isExploradorRezago()
          ? "molde_municipio_resumen_rezago.xlsx"
        : isExploradorMarginacion()
          ? "molde_municipio_resumen_marginacion.xlsx"
        : isIndicadorCrecimiento()
          ? "molde_socio_crecimiento.xlsx"
          : "molde_socio_poblacion.xlsx";
  const dualVital = indDual
    ? `
      <button type="button" class="btn btn-sm btn-outline-dark" data-iw-xlsx-pkg="${esc(pid)}" data-iw-mold="municipal" title="Descargar molde municipal (cve_mun / ${munMetric})">
        Molde municipal
      </button>
      <button type="button" class="btn btn-sm btn-outline-primary" data-iw-xlsx-pkg="${esc(pid)}" data-iw-mold="nacional" title="Descargar molde nacional (${natMetrics} · 01–32)">
        Molde nacional
      </button>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-iw-xlsx-pkg-force="${esc(pid)}" data-iw-mold="municipal" title="Regenerar caché municipal y descargar">
        Regenerar municipal
      </button>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-iw-xlsx-pkg-force="${esc(pid)}" data-iw-mold="nacional" title="Regenerar caché nacional y descargar">
        Regenerar nacional
      </button>`
    : `
      <button type="button" class="btn btn-sm btn-outline-dark" data-iw-xlsx-pkg="${esc(pid)}" title="${
        indMolde ? `Descargar ${moldName}` : "Descargar XLSX del paquete"
      }">
        ${indMolde ? "Descargar molde" : "Descargar XLSX"}
      </button>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-iw-xlsx-pkg-force="${esc(pid)}" data-iw-mold="municipal" title="Regenerar caché y descargar">
        Regenerar XLSX
      </button>`;
  return `
    <div class="border rounded px-2 py-2 mt-2 bg-light">
      <div class="fw-semibold small mb-1">${
        indDual
          ? "Descargar moldes (XLSX)"
          : indMolde
            ? "Descargar molde (XLSX)"
            : "Exportar empaquetado (XLSX)"
      }</div>
      <div class="text-muted small mb-2">${
        indDual
          ? `Municipal = entidad activa (<code>cve_mun</code>). Nacional = 01–32 (<code>${natMetrics.replace(
              / \/ /g,
              "</code>/<code>"
            )}</code>). Archivo: <code>${moldStem}[__nacional].xlsx</code>.`
          : indMolde
            ? `Copia de ${moldName} · no altera el paquete · fuera de «Correr todo»`
            : isInvManzanas()
              ? "Todas las variables del shape, sin recortar columnas. La primera descarga arma el Excel; un clic basta."
              : "Atributos del SHP empaquetado · no modifica ZIPs · fuera de «Correr todo»"
      }</div>
      <div class="d-flex flex-wrap gap-2">
        ${dualVital}
      </div>
      <div class="text-muted small mt-1" data-iw-xlsx-hint></div>
    </div>`;
}

function bindPackageXlsxButtons(root) {
  const scope = root || document;
  scope.querySelectorAll("[data-iw-xlsx-pkg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      void downloadPackageXlsx({
        packageId: btn.getAttribute("data-iw-xlsx-pkg") || "",
        force: false,
        mold: btn.getAttribute("data-iw-mold") || "municipal",
        hintEl: scope.querySelector("[data-iw-xlsx-hint]"),
      });
    });
  });
  scope.querySelectorAll("[data-iw-xlsx-pkg-force]").forEach((btn) => {
    btn.addEventListener("click", () => {
      void downloadPackageXlsx({
        packageId: btn.getAttribute("data-iw-xlsx-pkg-force") || "",
        force: true,
        mold: btn.getAttribute("data-iw-mold") || "municipal",
        hintEl: scope.querySelector("[data-iw-xlsx-hint]"),
      });
    });
  });
}

async function downloadPackageXlsx({
  packageId = "",
  force = false,
  mold = "municipal",
  hintEl = null,
} = {}) {
  const hint =
    hintEl || document.querySelector("#inegiWatcherDownloadBody [data-iw-xlsx-hint]");
  const setHint = (msg, isErr) => {
    if (!hint) return;
    hint.className = `small mt-1 ${isErr ? "text-danger" : "text-muted"}`;
    hint.textContent = msg;
  };
  const moldScope = mold === "nacional" ? "nacional" : "municipal";
  setHint(
    force
      ? `Regenerando XLSX (${moldScope})…`
      : `Preparando descarga XLSX (${moldScope})…`,
    false
  );
  const q = { mold: moldScope };
  if (packageId) q.package_id = packageId;
  if (force) q.force = "true";
  const path = iwUrl("/api/admin/inegi-watcher/package/xlsx", q);
  // Nombre inequívoco del molde fuente (no el id de paquete).
  const forcedName = isIndicadorNacimientos()
    ? moldScope === "nacional"
      ? "molde_socio_nacimientos__nacional.xlsx"
      : "molde_socio_nacimientos.xlsx"
    : isIndicadorDefunciones()
      ? moldScope === "nacional"
        ? "molde_socio_defunciones__nacional.xlsx"
        : "molde_socio_defunciones.xlsx"
      : isIndicadorEscolaridad()
        ? moldScope === "nacional"
          ? "molde_socio_escolaridad__nacional.xlsx"
          : "molde_socio_escolaridad.xlsx"
        : isIndicadorAnalfabetismo()
          ? moldScope === "nacional"
            ? "molde_socio_analfabetismo__nacional.xlsx"
            : "molde_socio_analfabetismo.xlsx"
          : isIndicadorPoblacionOcupada()
            ? moldScope === "nacional"
              ? "molde_eco_poblacion_ocupada__nacional.xlsx"
              : "molde_eco_poblacion_ocupada.xlsx"
          : packageId
            ? `${packageId}${moldScope === "nacional" ? "__nacional" : ""}.xlsx`
            : undefined;
  const res = await adminDownloadBlob(path, { filename: forcedName });
  if (!res.ok) {
    const msg = res.message || "No se pudo descargar el XLSX. Empaquete primero.";
    setHint(msg, true);
    if (!hint) window.alert(msg);
    return;
  }
  setHint(`Descargado: ${res.filename || "paquete.xlsx"} (${moldScope})`, false);
}

function renderPackageResult(data) {
  const body = document.getElementById("inegiWatcherDownloadBody");
  if (!body) return;
  if (!data?.ok && data?.status !== "package_already_present") {
    const diag = data?.diag || {};
    const stats = data?.stats || {};
    const statsBits = [
      stats.source_path ? `src=${stats.source_path}` : "",
      stats.cve_ent != null ? `cve_ent=${stats.cve_ent}` : "",
      stats.c_mun_count != null ? `c_mun=${stats.c_mun_count}` : "",
      stats.raw_count != null ? `raw=${stats.raw_count}` : "",
      stats.clip_count != null ? `clip=${stats.clip_count}` : "",
      data?.error_type ? `tipo=${data.error_type}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    body.innerHTML = `
      <div class="mb-1">${statusBadge(data?.status)} <span class="text-danger text-break">${esc(data?.message || "(sin detalle)")}</span></div>
      ${
        diag.last_download_path
          ? `<div class="text-muted text-break small">Recordado: ${esc(diag.last_download_path)} · existe=${esc(String(diag.last_download_path_exists))}</div>`
          : ""
      }
      ${statsBits ? `<div class="text-muted small mt-1 text-break">${esc(statsBits)}</div>` : ""}
      <div class="text-muted small mt-1">Root: <code>${esc(diag.staging_root || stats.staging_schema || "")}</code></div>`;
    return;
  }
  if (data?.status === "package_already_present") {
    const pid = data.package_id || data.package?.package_id || "";
    body.innerHTML = `
      <div class="mb-1">${statusBadge(data.status)} ${esc(data.message || "")}</div>
      <div class="text-muted text-break">${esc(data.package_dir || "")}</div>
      <button type="button" class="btn btn-sm btn-warning mt-2" id="inegiWatcherPackageForceBtn">
        Regenerar paquete (force)
      </button>
      ${packageXlsxActionsHtml(pid)}
      <div class="text-muted small mt-2">No borra el ZIP estatal; solo regenera packages/…</div>`;
    document.getElementById("inegiWatcherPackageForceBtn")?.addEventListener("click", () => {
      void runPackage({ force: true });
    });
    bindPackageXlsxButtons(body);
    return;
  }
  const pkg = data.package || {};
  const layers = Array.isArray(pkg.layers) ? pkg.layers : [];
  const list = layers
    .map(
      (x) =>
        `<li><code>${esc(x.amigo_key)}</code> · ${esc(formatBytesUi(x.bytes))} · <span class="text-muted">${esc(x.file)}</span></li>`
    )
    .join("");
  const pid = pkg.package_id || data.package_id || "";
  const moldsBits = [
    pkg.mold_path || data.mold_path
      ? `<li>Municipal: <code>${esc(
          String(pkg.mold_path || data.mold_path).split(/[\\/]/).pop()
        )}</code>${
          pkg.rows != null || data.rows != null
            ? ` · ${esc(String(pkg.rows ?? data.rows))} filas`
            : ""
        }</li>`
      : "",
    pkg.mold_path_nacional || data.mold_path_nacional
      ? `<li>Nacional: <code>${esc(
          String(pkg.mold_path_nacional || data.mold_path_nacional)
            .split(/[\\/]/)
            .pop()
        )}</code>${
          pkg.rows_nacional != null || data.rows_nacional != null
            ? ` · ${esc(String(pkg.rows_nacional ?? data.rows_nacional))} ents`
            : ""
        }</li>`
      : "",
  ]
    .filter(Boolean)
    .join("");
  body.innerHTML = `
    <div class="alert alert-success py-2 px-3 mb-2" role="status">
      ${statusBadge(data.status)} ${esc(data.message || "Paquete listo.")}
    </div>
    <div>package_id: <strong>${esc(pid || "—")}</strong></div>
    <div class="text-muted text-break small">${esc(pkg.package_dir || data.package_dir || "")}</div>
    ${list ? `<ul class="mb-0 ps-3 mt-2">${list}</ul>` : ""}
    ${moldsBits ? `<ul class="mb-0 ps-3 mt-2 small">${moldsBits}</ul>` : ""}
    ${warningsBannerHtml(data.warnings || pkg.warnings)}
    ${packageXlsxActionsHtml(pid)}
    <div class="mt-2">
      <button type="button" class="btn btn-sm btn-success" id="inegiWatcherDeliverFromPkgBtn">
        ${
          isInvManzanas()
            ? "Aplicar geo.c_inv"
            : isIterLocalidad()
            ? "Aplicar geo.iter"
            : isExploradorInicioKpi()
              ? "Aplicar a municipio_resumen"
            : isIndicadorMolde()
              ? "Aplicar indicador (Data Refresh)"
              : "Aplicar a AMIGO (completo)"
        }
      </button>
      <div class="text-muted small mt-1">${
        isIndicadorNacimientos()
          ? "Data Refresh dual: molde municipal + molde nacional (ent/naci)."
          : isIndicadorDefunciones()
            ? "Data Refresh dual: molde municipal + molde nacional (ent/defu)."
            : isIndicadorEscolaridad()
              ? "Data Refresh dual: molde municipal + molde nacional (graproes)."
              : isIndicadorAnalfabetismo()
                ? "Data Refresh dual: molde municipal + molde nacional (tasas analfabetismo)."
                : isIndicadorPoblacionOcupada()
                  ? "Data Refresh dual: molde municipal (ocupada×escolaridad) + nacional (pea_ocup)."
                : isIndicadorCaracteristicasEconomicas()
                  ? "Data Refresh: molde municipal + filas Nacional/Estatal (ue / pers_ocup / prod_brut)."
                : isIndicadorUnidadesEconomicas()
                  ? "Data Refresh: molde municipal + Estatal (ue_den); Nacional vacío."
                : isIndicadorSuperficieAgricultura()
                  ? "Data Refresh: molde municipal + Nacional/Estatal (cielo abierto / sembrada)."
                : isIndicadorInversionPublica()
                  ? "Data Refresh: molde municipal + Estatal (inversión por finalidad; Nacional vacío)."
                : isIndicadorInstitucionesAdmin()
                  ? "Data Refresh: molde municipal + Nacional (00000) + Estatal (CVE_MUN 000)."
                : isIndicadorHabitantesPorPolicia()
                  ? "Data Refresh: molde municipal (pob_tot, pol_prev, habxpol). Sin policías, habxpol = población."
                : isExploradorPobreza()
                  ? "Escribe pob_pobre (panel Inicio)."
                : isExploradorRezago()
                  ? "Escribe solo grado_rezago_social en municipio_resumen."
                : isExploradorMarginacion()
                  ? "Escribe solo grado_marginacion en municipio_resumen."
                : isInvManzanas()
                  ? "Reemplaza geo.c_inv y regenera las vistas del visor INV. Rollback en Data Refresh."
                : isIterLocalidad()
                  ? "Reemplaza las localidades de la entidad en geo.iter. Rollback en Data Refresh."
                : isIndicadorMolde()
                  ? "Data Refresh indicadores: prepare + apply del molde."
                  : "Prepare → apply por capa → bootstrap Martin (vistas/índices)."
      }</div>
    </div>`;
  document.getElementById("inegiWatcherDeliverFromPkgBtn")?.addEventListener("click", () => {
    void runDeliver({ packageId: pid });
  });
  bindPackageXlsxButtons(body);
}

async function pollDeliverOnce() {
  const res = await iwFetch("/api/admin/inegi-watcher/deliver");
  if (!fetchOk(res)) return { ok: false, progress: null };
  const data = res.data || {};
  const progress = data.progress || null;
  renderDeliverProgress(progress, {
    status: progress?.status,
    message: progress?.label,
    deliver: data.last_deliver,
    progress,
  });
  if (data.last_deliver) lastDeliverSummary = data.last_deliver;
  return {
    ok: true,
    progress,
    inProgress: Boolean(data.deliver_in_progress) || isDeliverActive(progress),
    terminal: isDeliverTerminal(progress),
    lastDeliver: data.last_deliver,
  };
}

function startDeliverPoll() {
  stopDeliverPoll();
  // Primer tick inmediato
  void (async () => {
    const first = await pollDeliverOnce();
    if (first?.terminal) {
      stopDeliverPoll();
      return;
    }
  })();
  deliverPollTimer = setInterval(() => {
    void (async () => {
      const tick = await pollDeliverOnce();
      if (!tick || tick.ok === false) {
        // Fallo de red: reintentar; no cortar el poll
        return;
      }
      if (tick.terminal || (!tick.inProgress && !isDeliverActive(tick.progress))) {
        stopDeliverPoll();
        // Dejar el panel de entrega (éxito/error); no pisar con renderDownload
      }
    })();
  }, 2000);
}

let pipelinePollTimer = null;

function stopPipelinePoll() {
  if (pipelinePollTimer) {
    clearInterval(pipelinePollTimer);
    pipelinePollTimer = null;
  }
}

function isPipelineActive(progress) {
  const st = String(progress?.status || "");
  return [
    "queued",
    "dry_run",
    "accept",
    "download",
    "inventory",
    "package",
    "deliver",
    "cleanup",
    "pipeline_in_progress",
    "pipeline_started",
  ].includes(st);
}

function renderPipelineProgress(progress, actionResult) {
  const body = document.getElementById("inegiWatcherDownloadBody");
  if (!body) return;
  const p = progress || actionResult?.progress || {};
  const st = String(p.status || actionResult?.status || "");
  if (st === "pipeline_done" || st === "up_to_date") {
    const result = actionResult?.result || p.result || lastDeliverSummary;
    if (result?.deliver || result?.layers_applied) {
      lastDeliverSummary = result.deliver || result;
      renderDeliverProgress(
        { status: "delivered", progress: 100, result: lastDeliverSummary, label: p.label },
        { deliver: lastDeliverSummary, status: "delivered" }
      );
      return;
    }
    // Indicadores (molde): sin capas SHP; mostrar éxito del pipe.
    const steps = Array.isArray(result?.steps) ? result.steps : [];
    const stepLine = steps
      .map((s) => `${s?.step || "?"}:${s?.ok === false ? "fail" : s?.status || "ok"}`)
      .join(" · ");
    const pipeWarnings = warningsBannerHtml(
      result?.warnings || result?.deliver?.warnings || p.warnings
    );
    body.innerHTML = `
      <div class="alert alert-success py-2 px-3 mb-2" role="status">
        ${statusBadge(st)} ${esc(p.label || result?.message || "Pipe completo OK")}
      </div>
      <div class="progress mb-2" style="height:0.85rem">
        <div class="progress-bar bg-success" style="width:100%"></div>
      </div>
      <div class="small text-muted">${
        isInvManzanas()
          ? "INV: dry-run → SHP de manzanas de la entidad → c_inv.zip → geo.c_inv (con versión para rollback)."
          : isIterLocalidad()
          ? "ITER: dry-run → XLSX de la entidad → localidades → geo.iter (con copia para rollback)."
          : isIndicadorMolde()
            ? "Indicador: dry-run → CPV → molde → Data Refresh (sin capas SHP / Martin)."
            : "Dry-run → download → package → apply → cleanup."
      }</div>
      ${stepLine ? `<div class="small text-muted mt-1 text-break">${esc(stepLine)}</div>` : ""}
      ${pipeWarnings}`;
    return;
  }
  const pct = p.progress != null ? Math.max(0, Math.min(100, Number(p.progress))) : 8;
  const err = st === "error";
  body.innerHTML = `
    <div class="alert ${err ? "alert-danger" : "alert-info"} py-2 px-3 mb-2" role="status">
      ${statusBadge(st || "—")} ${esc(p.label || actionResult?.message || "Pipe en curso…")}
    </div>
    <div class="progress mb-2" style="height:0.85rem">
      <div class="progress-bar ${
        err ? "bg-danger" : "bg-warning progress-bar-striped progress-bar-animated"
      }" style="width:${pct}%"></div>
    </div>
    <p class="small text-muted mb-0">Dry-run → download → package → apply → cleanup. No cambie de módulo.</p>`;
}

async function pollPipelineOnce() {
  const res = await iwFetch("/api/admin/inegi-watcher/pipeline");
  if (!fetchOk(res)) return { ok: false };
  const data = res.data || {};
  renderPipelineProgress(data.progress, {
    status: data.progress?.status,
    message: data.progress?.label,
    result: data.last_pipeline || data.progress?.result,
    progress: data.progress,
  });
  return {
    ok: true,
    progress: data.progress,
    inProgress: Boolean(data.pipeline_in_progress) || isPipelineActive(data.progress),
    terminal: ["pipeline_done", "up_to_date", "error"].includes(
      String(data.progress?.status || "")
    ),
  };
}

function startPipelinePoll() {
  stopPipelinePoll();
  void pollPipelineOnce();
  pipelinePollTimer = setInterval(() => {
    void (async () => {
      const tick = await pollPipelineOnce();
      if (!tick?.ok) return;
      if (tick.terminal || !tick.inProgress) stopPipelinePoll();
    })();
  }, 2000);
}

async function runFullPipelineUi() {
  stopDownloadPoll();
  stopDeliverPoll();
  stopPipelinePoll();
  const ok = window.confirm(
    isInvManzanas()
      ? "¿Correr TODO el pipe de manzanas INV?\n\n" +
          "dry-run Descarga masiva → SHP de manzanas de la entidad activa → c_inv.zip → geo.c_inv.\n" +
          "Deja una versión de la tabla para rollback. No baja frentes ni SCINCE."
      : isIterLocalidad()
      ? "¿Correr TODO el pipe de ITER por localidad?\n\n" +
          "dry-run CPV → XLSX de la entidad activa → quitar totales → reemplazar geo.iter.\n" +
          "Deja una copia de la tabla para rollback."
      : isIndicadorEscolaridad()
      ? "¿Correr TODO el pipe de Escolaridad?\n\n" +
          "dry-run CPV → Educación EUM + ITER entidad → moldes socio_escolaridad (+ nacional) → Data Refresh dual.\n" +
          "Escribe en indicadores (AMIGO)."
      : isIndicadorAnalfabetismo()
        ? "¿Correr TODO el pipe de Analfabetismo?\n\n" +
            "dry-run CPV → Educación entidad+EUM (04) + prev alfabetismo → moldes socio_analfabetismo (+ nacional) → Data Refresh dual.\n" +
            "Escribe en indicadores (AMIGO)."
        : isIndicadorPoblacionOcupada()
          ? "¿Correr TODO el pipe de Población ocupada?\n\n" +
              "dry-run CPV → Características económicas entidad+EUM (hoja 04) → moldes eco_poblacion_ocupada (+ nacional) → Data Refresh dual.\n" +
              "Escribe en indicadores (AMIGO)."
        : isIndicadorCaracteristicasEconomicas()
          ? "¿Correr TODO el pipe de Características económicas?\n\n" +
              "dry-run CE → ZIP datos abiertos entidad+nacional → molde eco_caracteristicas_economicas → Data Refresh.\n" +
              "Escribe en indicadores (AMIGO)."
        : isIndicadorUnidadesEconomicas()
          ? "¿Correr TODO el pipe de Unidades económicas?\n\n" +
              "dry-run DENUE → reusar/descargar ZIP estatal (o contar geo.c_denue) → molde eco_unidades_economicas (ue_den) → Data Refresh.\n" +
              "Escribe en indicadores (AMIGO). No actualiza la capa c_denue."
        : isIndicadorSuperficieAgricultura()
          ? "¿Correr TODO el pipe de Superficie con agricultura?\n\n" +
              "dry-run AMCA → descargar cuadro 07 → molde eco_superficie_agricultura (entidad activa) → Data Refresh.\n" +
              "Escribe en indicadores (AMIGO)."
        : isIndicadorInversionPublica()
          ? "¿Correr TODO el pipe de Inversión pública?\n\n" +
              "dry-run México en Cifras → cuadro 24.10 de la entidad activa → molde gov_inversion_publica (cve por nombre CORE + Estatal) → Data Refresh.\n" +
              "Escribe en indicadores (AMIGO)."
        : isIndicadorInstitucionesAdmin()
          ? "¿Correr TODO el pipe de Instituciones administración pública?\n\n" +
              "dry-run CNGMD (todos los años) → tabulado Estructura organizacional y recursos → molde gov_instituciones_admin_publica → Data Refresh.\n" +
              "Escribe en indicadores (AMIGO)."
        : isIndicadorHabitantesPorPolicia()
          ? "¿Correr TODO el pipe de Habitantes por policía?\n\n" +
              "dry-run CNGMD (todos los años) → Recursos humanos de Seguridad pública → población del censo latest → molde gov_habitantes_por_policia → Data Refresh.\n" +
              "Escribe en indicadores (AMIGO)."
        : isIndicadorEdadMediana()
          ? "¿Correr TODO el pipe de Edad mediana?\n\n" +
              "dry-run CPV → descargar latest → armar molde_socio_edad_mediana (hoja 04) → Data Refresh.\n" +
              "Escribe en indicadores (AMIGO)."
          : isIndicadorCrecimiento()
            ? "¿Correr TODO el pipe de Crecimiento?\n\n" +
                "dry-run CPV → descargar latest+prev+prev_prev → armar molde_socio_crecimiento → Data Refresh.\n" +
                "Escribe en indicadores (AMIGO)."
          : isIndicadorParticipacionVivh()
            ? "¿Correr TODO el pipe de Participación vivh?\n\n" +
                "dry-run CPV vivienda → descargar latest+prev+prev_prev → armar molde_viv_participacion_vivh → Data Refresh.\n" +
                "Escribe en indicadores (AMIGO)."
          : isIndicadorServiciosVivh()
            ? "¿Correr TODO el pipe de Servicios vivh?\n\n" +
                "dry-run CPV → descargar ITER entidad+00 → armar molde_viv_servicios_vivh → Data Refresh.\n" +
                "Escribe en indicadores (AMIGO)."
          : isIndicadorPoblacion()
            ? "¿Correr TODO el pipe de Población?\n\n" +
                "dry-run CPV → descargar tabulados latest+prev → armar molde_socio_poblacion → Data Refresh.\n" +
                "Escribe en indicadores (AMIGO)."
            : isIndicadorNacimientos()
              ? "¿Correr TODO el pipe de Nacimientos?\n\n" +
                  "dry-run ENR → ZIP DBF → moldes socio_nacimientos (+ nacional) → Data Refresh dual.\n" +
                  "Escribe en indicadores (AMIGO)."
              : isIndicadorDefunciones()
                ? "¿Correr TODO el pipe de Defunciones?\n\n" +
                    "dry-run EDR → ZIP DBF → moldes socio_defunciones (+ nacional) → Data Refresh dual.\n" +
                    "Escribe en indicadores (AMIGO)."
                : isIndicadorUnidadesMedicas()
                  ? "¿Correr TODO el pipe de Unidades médicas?\n\n" +
                      "dry-run CLUES → XLSX → molde socio_unidades_medicas → Data Refresh.\n" +
                      "Escribe en indicadores (AMIGO)."
                  : isIndicadorViviendasParticulares()
                    ? "¿Correr TODO el pipe de Viviendas particulares?\n\n" +
                        "dry-run CPV → ITER de la entidad activa → totales municipales (VIVPAR_HAB y TVIVPAR) → molde home_kpi_viviendas → Data Refresh.\n" +
                        "Escribe en el panel Inicio."
                    : isExploradorPobreza()
                    ? "¿Correr TODO el pipe de Población en pobreza?\n\n" +
                        "CSV completo de datos.gob.mx → año más reciente → pobreza_poblacion de la entidad activa → molde home_kpi_pobreza → Data Refresh.\n" +
                        "Escribe en el panel Inicio."
                    : isExploradorRezago()
                    ? "¿Correr TODO el pipe de Rezago social?\n\n" +
                        "CSV IRS municipal 2020 de datos.gob.mx → grs de la entidad activa → grado_rezago_social en municipio_resumen.\n" +
                        "No pisa superficie, región ni marginación."
                    : isExploradorMarginacion()
                    ? "¿Correr TODO el pipe de Marginación?\n\n" +
                        "Base municipal CONAPO (IMM) más reciente → GM_YYYY de la entidad activa → grado_marginacion en municipio_resumen.\n" +
                        "No pisa superficie, región ni rezago social."
                    : "¿Correr TODO el pipe?\n\n" +
                      "dry-run → descargar ZIP → inventariar → empaquetar → apply+bootstrap → limpieza staging.\n" +
                      "Escribe en AMIGO operativo."
  );
  if (!ok) return;
  const body = document.getElementById("inegiWatcherDownloadBody");
  if (body) body.innerHTML = `<p class="text-muted mb-0">Iniciando pipe completo…</p>`;
  const res = await iwFetch("/api/admin/inegi-watcher/pipeline", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      confirm: true,
      background: true,
      deliver: true,
      accept_latest: true,
      force_package: true,
    }),
  });
  if (!fetchOk(res)) {
    if (body) {
      body.innerHTML = `<p class="text-danger mb-0">${esc(
        fetchErrMsg(res, "Error al iniciar pipe")
      )}</p>`;
    }
    return;
  }
  renderPipelineProgress(res.data?.progress, res.data);
  startPipelinePoll();
}

async function runScheduleTick() {
  const hint = document.getElementById("inegiWatcherProfileHint");
  if (hint) hint.textContent = "Ejecutando tick schedule…";
  const res = await iwFetch("/api/admin/inegi-watcher/schedule/tick", { method: "POST" });
  if (hint) {
    hint.textContent = fetchOk(res)
      ? res.data?.last_tick?.message ||
        (res.data?.is_new ? "Novedad → pipe" : "Tick OK (sin novedad)")
      : fetchErrMsg(res, "Error en tick");
    hint.className = fetchOk(res)
      ? "text-success align-self-center"
      : "text-danger align-self-center";
  }
  if (fetchOk(res) && res.data?.pipeline_started) startPipelinePoll();
  await refreshPanel();
}

async function runDeliver({ packageId } = {}) {
  stopDownloadPoll();
  stopDeliverPoll();
  stopPipelinePoll();
  const ok = window.confirm(
    isInvManzanas()
      ? "¿Reemplazar geo.c_inv con las manzanas del paquete?\n\n" +
          "Es el shape de la entidad activa. El visor INV y el análisis espacial leen esa tabla.\n" +
          "Antes se guarda una versión. El rollback está en Data Refresh."
      : isIterLocalidad()
      ? "¿Reemplazar las localidades de la entidad activa en geo.iter?\n\n" +
          "Se borran solo las filas de esa entidad y se cargan las del paquete.\n" +
          "Antes se guarda una copia. El rollback está en las versiones de Data Refresh."
      : isExploradorMarginacion()
        ? "¿Aplicar grado_marginacion a municipio_resumen?\n\n" +
            "Solo escribe esa columna. No toca superficie, región ni rezago.\n" +
            "Si ya se aplicó esta edición, se vuelve a escribir igual."
      : isExploradorRezago()
        ? "¿Aplicar grado_rezago_social a municipio_resumen?\n\n" +
            "Solo escribe esa columna. No toca superficie, región ni marginación.\n" +
            "Si ya se aplicó esta edición, se vuelve a escribir igual."
      : isExploradorPobreza()
        ? "¿Aplicar pob_pobre al panel de Inicio?\n\n" +
            "Data Refresh del molde home_kpi_pobreza de la entidad activa."
      : "¿Aplicar el paquete local a AMIGO operativo?\n\n" +
          "Por cada capa: prepare (comparar) → apply (swap+índices) → al final bootstrap Martin (vistas).\n" +
          "Esto escribe en PostGIS. No se puede deshacer desde aquí."
  );
  if (!ok) return;
  const body = document.getElementById("inegiWatcherDownloadBody");
  if (body) {
    body.innerHTML = `<p class="text-muted mb-0">Iniciando entrega completa…</p>`;
  }
  const res = await iwFetch("/api/admin/inegi-watcher/deliver", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      confirm: true,
      background: true,
      reconcile: true,
      package_id: packageId || undefined,
    }),
  });
  if (!fetchOk(res)) {
    if (body) {
      body.innerHTML = `<p class="text-danger mb-0">${esc(
        fetchErrMsg(res, "Error al iniciar entrega")
      )}</p>`;
    }
    return;
  }
  const data = res.data || {};
  renderDeliverProgress(data.progress, data);
  startDeliverPoll();
}

async function pollPackageOnce() {
  const res = await iwFetch("/api/admin/inegi-watcher/package");
  if (!fetchOk(res)) return null;
  const data = res.data || {};
  const progress = data.progress || null;
  const body = document.getElementById("inegiWatcherDownloadBody");
  if (body && progress) {
    const st = String(progress.status || "");
    if (isPackageActive(progress)) {
      body.innerHTML = `
        <div class="mb-1">${statusBadge(st || "packaging")} ${esc(progress.message || progress.label || "Empaquetando…")}</div>
        ${progressBarHtml(progress)}`;
    } else if (st === "packaged" || st === "already_packaged") {
      renderPackageResult({
        ok: true,
        status: st,
        message: progress.message || data.last_package?.package_id || "Paquete listo",
        package_id: progress.package_id || data.last_package?.package_id,
        package_dir: data.last_package?.package_dir,
        package: data.last_package
          ? {
              package_id: data.last_package.package_id,
              package_dir: data.last_package.package_dir,
              layers: (data.last_package.amigo_keys || []).map((k) => ({
                amigo_key: k,
                file: `${k}.zip`,
              })),
            }
          : undefined,
        progress,
      });
    } else if (st === "error" || String(st).includes("fail")) {
      renderPackageResult({
        ok: false,
        status: st || "package_failed",
        message: progress.message || "Error al empaquetar",
        error_type: progress.error_type,
        progress,
      });
    }
  }
  return progress;
}

function startPackagePoll() {
  stopPackagePoll();
  packagePollTimer = setInterval(() => {
    void (async () => {
      const progress = await pollPackageOnce();
      if (!isPackageActive(progress)) {
        stopPackagePoll();
        try {
          await refreshPanel();
        } catch (_) {
          /* ignore */
        }
      }
    })();
  }, 1000);
}

async function runPackage({ force = true } = {}) {
  stopDownloadPoll();
  stopDeliverPoll();
  stopPackagePoll();
  const el = document.getElementById("inegiWatcherDownloadBody");
  if (el) {
    el.innerHTML = `<p class="text-muted mb-0">Iniciando empaquetado…</p>`;
  }
  const upc = lastDownloadArtifact?.upc || null;
  const res = await iwFetch("/api/admin/inegi-watcher/package", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ force: true, upc, background: true }),
  });
  if (!fetchOk(res)) {
    if (el) {
      el.innerHTML = `<p class="text-danger mb-0">${esc(fetchErrMsg(res, "Error al empaquetar"))}</p>`;
    }
    return;
  }
  const data = res.data || {};
  if (data.status === "package_busy") {
    if (el) {
      el.innerHTML = `
        <div class="mb-1">${statusBadge("packaging")} ${esc(data.message || "Empaquetado en curso…")}</div>
        ${progressBarHtml(data.progress || { status: "packaging", percent: data.progress?.percent || 1 })}`;
    }
    startPackagePoll();
    return;
  }
  if (
    data.status === "package_started" ||
    isPackageActive(data.progress)
  ) {
    if (el) {
      el.innerHTML = `
        <div class="mb-1">${statusBadge(data.status || "packaging")} ${esc(data.message || "Empaquetando…")}</div>
        ${progressBarHtml(data.progress || { status: "packaging", percent: 1, message: data.message })}`;
    }
    startPackagePoll();
    return;
  }
  if (data.status === "package_already_present" || data.status === "already_packaged") {
    const retry = await iwFetch("/api/admin/inegi-watcher/package", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force: true, upc, background: true }),
    });
    const rd = retry.data || data;
    if (rd.status === "package_started" || isPackageActive(rd.progress)) {
      startPackagePoll();
      return;
    }
    renderPackageResult(rd);
    return;
  }
  renderPackageResult(data);
}

async function runDeleteStaging() {
  stopDownloadPoll();
  stopDeliverPoll();
  stopPackagePoll();
  stopPipelinePoll();
  const ageeml = isAgeeml();
  const includePkgs = window.confirm(
    ageeml
      ? "¿Borrar también los paquetes locales ageeml-…/c_loc_punto.zip?\n" +
          "Aceptar = CSV/DBF staging + packages\n" +
          "Cancelar = solo tabular en staging (si confirma el siguiente diálogo)"
      : "¿Borrar también los paquetes bandeja locales de este UPC?\n" +
          "Aceptar = ZIP staging + packages\n" +
          "Cancelar = solo ZIP/meta de staging (si confirma el siguiente diálogo)"
  );
  if (
    !window.confirm(
      ageeml
        ? "¿Borrar el staging AGEEML actual?\nTambién limpia el resumen de última entrega del panel.\nEsta acción no se puede deshacer."
        : "¿Borrar el staging del UPC actual?\nTambién limpia el resumen de última entrega del panel.\nEsta acción no se puede deshacer."
    )
  ) {
    return;
  }
  const body = document.getElementById("inegiWatcherDownloadBody");
  if (body) {
    body.innerHTML = `<p class="text-muted mb-0">Borrando staging…</p>`;
  }
  const res = await iwFetch("/api/admin/inegi-watcher/staging/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ include_packages: Boolean(includePkgs) }),
  });
  if (!fetchOk(res)) {
    if (body) {
      body.innerHTML = `<p class="text-danger mb-0">${esc(fetchErrMsg(res, "Error al borrar"))}</p>`;
    }
    return;
  }
  const data = res.data || {};
  lastDownloadArtifact = null;
  lastDeliverSummary = null;
  lastProbeOk = false;
  deliverModalShownFor = null;
  setDeliverReportButtonVisible(false);
  if (body) {
    body.innerHTML = `
      <div class="mb-1">${statusBadge(data.status)} ${esc(data.message || "")}</div>
      ${(data.deleted || [])
        .map((p) => `<div class="text-muted text-break small">${esc(p)}</div>`)
        .join("")}
      ${(data.packages_deleted || [])
        .map((p) => `<div class="text-muted text-break small">pkg: ${esc(p)}</div>`)
        .join("")}`;
  }
  await refreshPanel();
}

function stepsLineHtml(steps) {
  const rows = Array.isArray(steps) ? steps : [];
  if (!rows.length) return "";
  return rows
    .map((s) => {
      const st = s.status != null ? String(s.status) : s.ok === false ? "error" : "ok";
      return `<code>${esc(s.step || "?")}</code>:${esc(st)}`;
    })
    .join(" · ");
}

function renderRunsList(payload) {
  const body = document.getElementById("inegiWatcherRunsBody");
  if (!body) return;
  const runs = Array.isArray(payload?.runs) ? payload.runs : [];
  if (!runs.length) {
    body.innerHTML = `<p class="text-muted mb-0">Sin corridas registradas aún. Aparecen al terminar «Correr todo» (o un pipe con error).</p>`;
    return;
  }
  const trs = runs
    .map((r) => {
      const st = String(r.status || (r.ok === false ? "error" : "—"));
      const when = formatCdmx(r.finished_at);
      const upc = r.upc != null ? String(r.upc) : "—";
      return `<tr>
        <td class="text-nowrap">${esc(when)}</td>
        <td>${statusBadge(st)}</td>
        <td><code>${esc(upc)}</code></td>
        <td class="text-muted">${esc(r.trigger || "—")}</td>
        <td class="text-break">${esc(r.message || "")}</td>
        <td>
          <button type="button" class="btn btn-sm btn-outline-primary py-0" data-iw-run-id="${esc(
            r.run_id || ""
          )}">Ver</button>
        </td>
      </tr>`;
    })
    .join("");
  body.innerHTML = `
    <div class="table-responsive">
      <table class="table table-sm align-middle mb-0">
        <thead>
          <tr>
            <th>Cuándo</th>
            <th>Estado</th>
            <th>Edición</th>
            <th>Origen</th>
            <th>Mensaje</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${trs}</tbody>
      </table>
    </div>
    <div class="text-muted small mt-1">${esc(String(payload.total ?? runs.length))} en historial (máx. recientes).</div>`;
  body.querySelectorAll("[data-iw-run-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      void openRunDetail(btn.getAttribute("data-iw-run-id") || "");
    });
  });
}

function openRunDetailDialog(run) {
  const dlg = document.getElementById("inegiWatcherRunDialog");
  const body = document.getElementById("inegiWatcherRunDialogBody");
  if (!dlg || !body || !run) return;
  const steps = Array.isArray(run.steps) ? run.steps : [];
  const stepsRows = steps
    .map(
      (s) => `<tr>
        <td><code>${esc(s.step || "—")}</code></td>
        <td>${statusBadge(s.status != null ? s.status : s.ok === false ? "error" : "ok")}</td>
        <td class="text-muted text-break">${esc(
          s.message || (s.ok === false ? "falló" : "")
        )}</td>
      </tr>`
    )
    .join("");
  body.innerHTML = `
    <div class="mb-2">
      ${statusBadge(run.status || "—")}
      <code>${esc(run.run_id || "—")}</code>
      · ${esc(formatCdmx(run.finished_at))}
      ${run.trigger ? ` · ${esc(run.trigger)}` : ""}
      ${run.pipeline_kind ? ` · <code>${esc(run.pipeline_kind)}</code>` : ""}
    </div>
    <p class="mb-2">${esc(run.message || "")}</p>
    ${
      run.error
        ? `<div class="alert alert-danger py-1 px-2 small">${esc(run.error)}</div>`
        : ""
    }
    ${
      steps.length
        ? `<div class="table-responsive mb-2">
            <table class="table table-sm mb-0">
              <thead><tr><th>Paso</th><th>Estado</th><th>Nota</th></tr></thead>
              <tbody>${stepsRows}</tbody>
            </table>
          </div>
          <div class="small text-muted mb-2">${stepsLineHtml(steps)}</div>`
        : ""
    }
    ${
      run.deliver_totals
        ? `<div class="small">Entrega: ${esc(
            JSON.stringify(run.deliver_totals)
          )}${
            run.deliver_package_id
              ? ` · pkg <code>${esc(run.deliver_package_id)}</code>`
              : ""
          }</div>`
        : ""
    }
    ${
      run.data_year != null
        ? `<div class="small text-muted">data_year <code>${esc(
            String(run.data_year)
          )}</code></div>`
        : ""
    }`;
  if (typeof dlg.showModal === "function") dlg.showModal();
  else dlg.setAttribute("open", "open");
}

function closeRunDetailDialog() {
  const dlg = document.getElementById("inegiWatcherRunDialog");
  if (!dlg) return;
  if (typeof dlg.close === "function") dlg.close();
  else dlg.removeAttribute("open");
}

async function openRunDetail(runId) {
  if (!runId) return;
  const res = await iwFetch(`/api/admin/inegi-watcher/runs/${encodeURIComponent(runId)}`);
  if (!fetchOk(res)) {
    window.alert(fetchErrMsg(res, "No se pudo cargar la corrida."));
    return;
  }
  openRunDetailDialog(res.data?.run || res.data);
}

async function refreshRuns() {
  const body = document.getElementById("inegiWatcherRunsBody");
  if (body) body.innerHTML = `<p class="text-muted mb-0">Cargando historial…</p>`;
  const res = await iwFetch("/api/admin/inegi-watcher/runs?limit=20");
  if (!fetchOk(res)) {
    if (body) {
      body.innerHTML = `<p class="text-danger mb-0">${esc(
        fetchErrMsg(res, "No se pudo cargar el historial")
      )}</p>`;
    }
    return;
  }
  renderRunsList(res.data || {});
}

async function refreshPanel() {
  const seq = ++panelSeq;
  const sid = currentSourceId;
  const statusBody = document.getElementById("inegiWatcherStatusBody");
  if (statusBody) statusBody.innerHTML = `<p class="text-muted mb-0">Cargando…</p>`;
  const itemsBody = document.getElementById("inegiWatcherItemsBody");
  if (itemsBody) {
    itemsBody.innerHTML = `<tr><td colspan="4" class="text-muted px-3">Cargando…</td></tr>`;
  }
  void refreshRuns();
  const res = await iwFetch("/api/admin/inegi-watcher/status");
  if (seq !== panelSeq || currentSourceId !== sid) return;
  if (res.networkError) {
    if (statusBody) {
      statusBody.innerHTML = `<p class="text-danger mb-0">No se pudo contactar al API.</p>`;
    }
    return;
  }
  const httpSt = fetchStatus(res);
  if (httpSt === 401 || httpSt === 403) {
    if (statusBody) {
      statusBody.innerHTML = `<p class="text-danger mb-0">Sesión admin requerida.</p>`;
    }
    return;
  }
  const data = res.data || {};
  // Defensa extra: el API devuelve source_id; no pintar otra fuente.
  if (data.source_id && data.source_id !== sid) return;
  if (data.last_deliver) lastDeliverSummary = data.last_deliver;
  renderStatus(data);
  renderCompare(data);
  if (data.last_download?.upc) {
    lastDownloadArtifact = {
      ...(lastDownloadArtifact || {}),
      ...data.last_download,
    };
  }
  if (data.pipeline_in_progress || isPipelineActive(data.pipeline_progress)) {
    renderPipelineProgress(data.pipeline_progress, {
      status: data.pipeline_progress?.status,
      message: data.pipeline_progress?.label,
      result: data.last_pipeline,
      progress: data.pipeline_progress,
    });
    startPipelinePoll();
    fillProfileForm(data.profile || {});
    return;
  }
  const stagingAlive =
    Boolean(data.last_download?.file_exists) ||
    Boolean(data.last_download?.path && data.last_download?.file_exists !== false) ||
    Boolean(data.last_package?.package_dir);
  const deliverInFlight =
    data.deliver_in_progress || isDeliverActive(data.deliver_progress);
  // SHP: no rehidratar solo por last_deliver tras borrar staging (F5).
  // Indicadores: el resumen vive en deliver_reports aunque el paquete se limpie.
  const lastDel = data.last_deliver;
  const isIndicatorDeliver =
    lastDel?.kind === "indicator_mold" ||
    Boolean(lastDel?.scopes?.length) ||
    Boolean(lastDel?.template_id && lastDel?.data_year != null);
  const showDeliverPanel =
    deliverInFlight ||
    (Boolean(lastDel?.layers_applied?.length) && stagingAlive) ||
    (isIndicatorDeliver && Boolean(lastDel));
  if (showDeliverPanel) {
    const prev = deliverModalShownFor;
    if (data.last_deliver?.finished_at) {
      deliverModalShownFor = `${data.last_deliver.package_id || ""}:${data.last_deliver.finished_at}`;
    }
    renderDeliverProgress(
      data.deliver_progress || {
        status: data.last_deliver?.status || "delivered",
        progress: 100,
        result: data.last_deliver,
      },
      {
        status: data.deliver_progress?.status || data.last_deliver?.status,
        message: data.deliver_progress?.label,
        deliver: data.last_deliver,
        progress: data.deliver_progress,
      }
    );
    deliverModalShownFor = prev || deliverModalShownFor;
    setDeliverReportButtonVisible(true);
    if (deliverInFlight) startDeliverPoll();
  } else {
    lastDeliverSummary = data.last_deliver || null;
    setDeliverReportButtonVisible(Boolean(data.last_deliver));
    renderDownload(data);
    if (isProgressActive(data.download_progress)) {
      startDownloadPoll();
    }
    // Al volver al Studio: retomar barra si el empaquetado sigue vivo
    if (isPackageActive(data.package_progress)) {
      const body = document.getElementById("inegiWatcherDownloadBody");
      if (body) {
        const p = data.package_progress;
        body.innerHTML = `
          <div class="mb-1">${statusBadge(p.status || "packaging")} ${esc(p.message || p.label || "Empaquetando…")}</div>
          ${progressBarHtml(p)}`;
      }
      startPackagePoll();
    } else if (
      data.last_package?.package_id &&
      (data.package_progress?.status === "packaged" ||
        data.package_progress?.status === "already_packaged" ||
        (!data.package_progress && data.last_package?.status === "packaged"))
    ) {
      void pollPackageOnce();
    }
  }
  fillProfileForm(data.profile || {});
  const preview = data.last_run?.items_preview;
  renderItems(
    Array.isArray(preview) && preview.length
      ? preview
      : data.last_run?.latest
        ? [data.last_run.latest]
        : []
  );
}

async function runDryRun(acceptLatest) {
  const sid = currentSourceId;
  const seqAtStart = panelSeq;
  const statusBody = document.getElementById("inegiWatcherStatusBody");
  if (statusBody) statusBody.innerHTML = `<p class="text-muted mb-0">Ejecutando dry-run…</p>`;
  const res = await iwFetch("/api/admin/inegi-watcher/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ force: true, accept_latest: Boolean(acceptLatest) }),
  });
  // Si el usuario cambió de pestaña, no pintar resultados de la fuente anterior.
  if (currentSourceId !== sid) {
    void refreshPanel();
    return;
  }
  if (!fetchOk(res)) {
    if (statusBody) {
      statusBody.innerHTML = `<p class="text-danger mb-0">${esc(fetchErrMsg(res, "Error en dry-run"))}</p>`;
    }
    return;
  }
  const data = res.data || {};
  if (data.source_id && data.source_id !== sid) {
    void refreshPanel();
    return;
  }
  await refreshPanel();
  if (currentSourceId !== sid || panelSeq < seqAtStart) return;
  renderItems(data.items || []);
  renderCompare({ last_known: data.last_known, last_run: data }, data);
  if (statusBody && data.message) {
    statusBody.insertAdjacentHTML(
      "beforeend",
      `<div class="alert alert-secondary py-1 px-2 mt-2 mb-0">${esc(data.message)} ${statusBadge(data.status)}</div>`
    );
  }
}

async function saveProfile(ev) {
  ev?.preventDefault?.();
  const hint = document.getElementById("inegiWatcherProfileHint");
  const body = {
    catalog_url: document.getElementById("iwCatalogUrl")?.value?.trim(),
    catalog_fetch_url: document.getElementById("iwCatalogFetchUrl")?.value?.trim(),
    scrape_mode: (() => {
      const v = document.getElementById("iwScrapeMode")?.value?.trim();
      if (isIndicadorNacimientos()) return v || "enr_microdatos";
      if (isIndicadorDefunciones()) return v || "edr_microdatos";
      if (isIndicadorEscolaridad()) return v || "cpv_escolaridad";
      if (isIndicadorAnalfabetismo()) return v || "cpv_analfabetismo";
      if (isIndicadorPoblacionOcupada()) return v || "cpv_poblacion_ocupada";
      if (isIndicadorCaracteristicasEconomicas()) return v || "ce_datos_abiertos";
      if (isIndicadorUnidadesEconomicas()) return v || "denue_ue_indicator";
      if (isIndicadorSuperficieAgricultura()) return v || "amca_tabulado";
      if (isIndicadorInversionPublica()) return v || "mec_integracion_24_10";
      if (isIndicadorInstitucionesAdmin()) return v || "cngmd_est_org_rec";
      if (isIndicadorHabitantesPorPolicia()) return v || "cngmd_rec_huma_sp";
      if (isIndicadorViviendasParticulares()) return v || "cpv_iter_viviendas";
      if (isExploradorPobreza()) return v || "coneval_pobreza_municipal";
      if (isExploradorRezago()) return v || "coneval_rezago_municipal";
      if (isExploradorMarginacion()) return v || "conapo_marginacion_municipal";
      if (isIterLocalidad()) return v || "cpv_iter_localidades";
      if (isInvManzanas()) return v || "inv_manzanas";
      if (isIndicadorEdadMediana()) return v || "cpv_years_latest";
      if (isIndicadorCrecimiento() || isIndicadorParticipacionVivh())
        return v || "cpv_years_triple";
      if (isIndicadorServiciosVivh()) return v || "cpv_iter_servicios";
      if (isIndicadorPoblacion()) return v || "cpv_years";
      return v || "api";
    })(),
    api_resultados_url: document.getElementById("iwApiUrl")?.value?.trim(),
    api_tema: document.getElementById("iwApiTema")?.value?.trim(),
    api_titg: document.getElementById("iwApiTitg")?.value?.trim(),
    api_enti: document.getElementById("iwApiEnti")?.value?.trim(),
    api_page_size: Number(document.getElementById("iwApiPageSize")?.value || 50),
    ficha_url_template: document.getElementById("iwFichaTpl")?.value?.trim(),
    state_zip_url_template: document.getElementById("iwZipTpl")?.value?.trim(),
    cve_ent: document.getElementById("iwCveEnt")?.value?.trim(),
    slug: document.getElementById("iwSlug")?.value?.trim(),
    period_years_prev_prev_to_prev: Number(
      document.getElementById("iwCreciYearsOlder")?.value || 10.3233
    ),
    period_years_prev_to_latest: Number(
      document.getElementById("iwCreciYearsNewer")?.value || 9.7589
    ),
    timeout_seconds: Number(document.getElementById("iwTimeout")?.value || 25),
    source_key: document.getElementById("iwSourceKey")?.value?.trim(),
    title_include_regex: document.getElementById("iwTitleRe")?.value?.trim(),
    upc_regex: document.getElementById("iwUpcRe")?.value?.trim(),
    denue_edition_hint: document.getElementById("iwDenueHint")?.value?.trim() || null,
    enabled: Boolean(document.getElementById("iwEnabled")?.checked),
    schedule_enabled: Boolean(document.getElementById("iwSchedule")?.checked),
    schedule_mode: document.getElementById("iwScheduleMode")?.value || "calendar",
    schedule_recurrence:
      document.getElementById("iwSchedRecurrence")?.value || "anual",
    schedule_anchor_year: (() => {
      const raw = document.getElementById("iwSchedAnchorYear")?.value?.trim();
      if (!raw) return null;
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    })(),
    schedule_month: Number(document.getElementById("iwSchedMonth")?.value || 12),
    schedule_day: Number(document.getElementById("iwSchedDay")?.value || 1),
    schedule_window_days: Number(document.getElementById("iwSchedWindow")?.value || 21),
    schedule_hour_local: Number(document.getElementById("iwSchedHour")?.value || 6),
    schedule_interval_minutes: Number(document.getElementById("iwScheduleMins")?.value || 360),
    schedule_poll_minutes_in_window: Number(
      document.getElementById("iwScheduleMins")?.value || 360
    ),
    auto_pipeline_on_new: Boolean(document.getElementById("iwAutoPipe")?.checked),
    cleanup_after_deliver: Boolean(document.getElementById("iwCleanup")?.checked),
    cleanup_include_packages: Boolean(document.getElementById("iwCleanupPkgs")?.checked),
  };
  const res = await iwFetch("/api/admin/inegi-watcher/profile", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (hint) {
    hint.textContent = fetchOk(res) ? "Perfil guardado." : fetchErrMsg(res, "Error al guardar");
    hint.className = fetchOk(res)
      ? "text-success align-self-center"
      : "text-danger align-self-center";
  }
  if (fetchOk(res)) fillProfileForm(res.data?.profile || body);
}

/**
 * @param {HTMLElement} mountEl
 * @param {number} [mountToken]
 */
export async function mountInegiWatcherStudioV2(mountEl, mountToken) {
  if (!mountEl) return;
  mountEl.innerHTML = renderShell();
  staleCheck(mountToken);
  function onSourcePicked(sid) {
    navigateWatcherSource(sid || "marco_geoestadistico");
  }

  function bindSourceTabs() {
    const sel = document.getElementById("inegiWatcherSourceSelect");
    if (!sel) return;
    sel.onchange = () => onSourcePicked(sel.value);
  }

  function renderSourceTabsOnly() {
    const host = document.getElementById("inegiWatcherSourceTabs");
    if (!host) return;
    const familySources = sourcesForFamily(currentFamilyId);
    if (!familySources.some((t) => t.id === currentSourceId)) {
      currentSourceId = familySources[0]?.id || currentSourceId;
    }
    const wrap = document.createElement("div");
    wrap.innerHTML = sourceSelectHtml(familySources, currentSourceId).trim();
    const next = wrap.firstElementChild;
    if (next) host.replaceWith(next);
    bindSourceTabs();
    const lab = document.getElementById("inegiWatcherSourceLabel");
    if (lab) {
      lab.textContent =
        SOURCE_TABS.find((t) => t.id === currentSourceId)?.label || currentSourceId;
    }
  }

  document.querySelectorAll("#inegiWatcherFamilyTabs [data-family-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fid = btn.getAttribute("data-family-id") || "visor";
      if (fid === currentFamilyId) return;
      currentFamilyId = fid;
      panelSeq += 1;
      document.querySelectorAll("#inegiWatcherFamilyTabs .nav-link").forEach((el) => {
        el.classList.toggle("active", el.getAttribute("data-family-id") === fid);
      });
      renderSourceTabsOnly();
      syncSourceChrome();
      stopDownloadPoll();
      stopDeliverPoll();
      stopPackagePoll();
      stopPipelinePoll();
      lastDownloadArtifact = null;
      lastDeliverSummary = null;
      deliverModalShownFor = null;
      void refreshPanel();
      void pollRunAll();
    });
  });
  bindSourceTabs();
  syncSourceChrome();
  document.getElementById("inegiWatcherRefreshBtn")?.addEventListener("click", () => {
    void refreshPanel();
  });
  document.getElementById("inegiWatcherRunAllBtn")?.addEventListener("click", () => {
    void runAllInstance();
  });
  void pollRunAll();
  document.getElementById("inegiWatcherRunBtn")?.addEventListener("click", () => {
    void runDryRun(false);
  });
  document.getElementById("inegiWatcherAcceptBtn")?.addEventListener("click", () => {
    if (
      !window.confirm(
        "¿Marcar el latest canónico detectado como last_known?\nAsí la próxima corrida no lo reportará como novedad."
      )
    ) {
      return;
    }
    void runDryRun(true);
  });
  document.getElementById("inegiWatcherProbeBtn")?.addEventListener("click", () => {
    // CPV/ENR/EDR/UM: dry-run de fuente (no HEAD de ZIP Marco).
    // CLUES espacial: también dry-run scrape DGIS (no validar ZIP estatal).
    if (isIndicadorMolde() || isClues() || isIterLocalidad() || isInvManzanas()) {
      void runDryRun(false);
      return;
    }
    void runDownload({ dryRun: true, force: false });
  });
  document.getElementById("inegiWatcherDownloadBtn")?.addEventListener("click", () => {
    void (async () => {
      if (isIndicadorEscolaridad()) {
        if (
          !window.confirm(
            "¿Descargar Educación EUM + ITER de la entidad activa a staging?\n" +
              "Origen: portal INEGI CPV (tabulados Educación + datos abiertos ITER).\n" +
              "Luego arme moldes socio_escolaridad (+ nacional) y aplique en Data Refresh."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorAnalfabetismo()) {
        if (
          !window.confirm(
            "¿Descargar Educación entidad+EUM (hoja 04) + prev alfabetismo a staging?\n" +
              "Origen: portal INEGI CPV (tabulados Educación / alfabetismo).\n" +
              "Luego arme moldes socio_analfabetismo (+ nacional) y aplique en Data Refresh."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorPoblacionOcupada()) {
        if (
          !window.confirm(
            "¿Descargar Características económicas entidad+EUM (hoja 04) a staging?\n" +
              "Origen: portal INEGI CPV (tabulados Características económicas).\n" +
              "Luego arme moldes eco_poblacion_ocupada (+ nacional) y aplique en Data Refresh."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorCaracteristicasEconomicas()) {
        if (
          !window.confirm(
            "¿Descargar ZIPs CE datos abiertos (entidad activa + nacional) a staging?\n" +
              "Origen: portal INEGI Censos Económicos / datos abiertos.\n" +
              "Luego arme el molde eco_caracteristicas_economicas y aplique en Data Refresh."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorUnidadesEconomicas()) {
        if (
          !window.confirm(
            "¿Reusar/descargar ZIP DENUE estatal a staging del indicador?\n" +
              "Origen: mismos CDN/edición que el watcher espacial DENUE (no actualiza c_denue).\n" +
              "Si geo.c_denue ya está aplicada, el empaquetado puede contar desde la capa.\n" +
              "Luego arme molde eco_unidades_economicas (ue_den) y aplique en Data Refresh."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorSuperficieAgricultura()) {
        if (
          !window.confirm(
            "¿Descargar AMCA cuadro 07 (XLSX nacional) a staging?\n" +
              "Origen: INEGI AMCA tabulados (amca_{edición}_07.xlsx).\n" +
              "El molde filtrará la entidad activa del perfil/territorio.\n" +
              "Luego arme eco_superficie_agricultura y aplique en Data Refresh."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorInversionPublica()) {
        if (
          !window.confirm(
            "¿Descargar el cuadro 24.10 de la entidad activa a staging?\n" +
              "Origen: México en Cifras, Tabulados de integración, año más reciente.\n" +
              "El molde cruza el nombre del municipio con la clave de AMIGO-00-CORE.\n" +
              "Luego arme gov_inversion_publica y aplique en Data Refresh."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorInstitucionesAdmin()) {
        if (
          !window.confirm(
            "¿Descargar el tabulado más nuevo de Estructura organizacional y recursos?\n" +
              "Origen: CNGMD, el menú enlista todos los años y se baja el latest.\n" +
              "El molde filtra la entidad activa (hoja 1 instituciones, hoja 4 personal).\n" +
              "Luego arme gov_instituciones_admin_publica y aplique en Data Refresh."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorViviendasParticulares()) {
        if (
          !window.confirm(
            "¿Descargar el ITER de la entidad activa?\n" +
              "Origen: microdatos CPV, Principales resultados por localidad.\n" +
              "El molde se queda con el total municipal: vivpar_hab y tvivpar."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isExploradorPobreza()) {
        if (
          !window.confirm(
            "¿Traer la base completa de pobreza municipal por la API de datos.gob.mx?\n" +
              "El archivo CSV directo responde 403. La API entrega el mismo recurso, sin token.\n" +
              "Al armar se deja el año más reciente y pobreza_poblacion de la entidad activa."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isExploradorRezago()) {
        if (
          !window.confirm(
            "¿Traer el índice de rezago social municipal 2020 por la API de datos.gob.mx?\n" +
              "El archivo CSV directo responde 403. La API entrega el mismo recurso, sin token.\n" +
              "Al armar se deja grs (grado) de la entidad activa en municipio_resumen."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isExploradorMarginacion()) {
        if (
          !window.confirm(
            "¿Descargar la base municipal de marginación más reciente (CONAPO)?\n" +
              "Origen: ficha de índices de marginación. Archivo IMM_YYYY.xls nacional.\n" +
              "Al armar se deja GM_YYYY (grado) de la entidad activa en municipio_resumen."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorHabitantesPorPolicia()) {
        if (
          !window.confirm(
            "¿Descargar Recursos humanos de Seguridad pública y la población del censo latest?\n" +
              "Origen: CNGMD datos abiertos. El menú enlista todos los años y se baja el latest.\n" +
              "pol_prev es la suma de sexostt. habxpol = población / policías, sin decimales.\n" +
              "Si no hay policías, habxpol es la población. Luego arme el molde y aplique."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorEdadMediana()) {
        if (
          !window.confirm(
            "¿Descargar tabulado CPV latest a staging?\n" +
              "Origen: portal INEGI (XLSX población con {abbr} estatal).\n" +
              "Luego arme el molde socio_edad_mediana (hoja 04) y aplique en Data Refresh."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorCrecimiento()) {
        if (
          !window.confirm(
            "¿Descargar tabulados CPV latest+prev+prev_prev a staging?\n" +
              "Origen: portal INEGI (XLSX 2020 + XLS 2010 + XLSX 2000 estatal).\n" +
              "Luego arme el molde socio_crecimiento y aplique en Data Refresh."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorParticipacionVivh()) {
        if (
          !window.confirm(
            "¿Descargar tabulados CPV vivienda latest+prev+prev_prev a staging?\n" +
              "Origen: portal INEGI (XLSX/XLS vivienda 2020/2010/2000).\n" +
              "Luego arme el molde viv_participacion_vivh y aplique en Data Refresh."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorServiciosVivh()) {
        if (
          !window.confirm(
            "¿Descargar ITER entidad activa + ITER nacional (00) a staging?\n" +
              "Origen: datos abiertos CPV (VPH_C_ELEC / VPH_AGUADV / VPH_DRENAJ ÷ VIVPARH_CV).\n" +
              "Luego arme el molde viv_servicios_vivh y aplique en Data Refresh.\n" +
              "Nota: el ZIP nacional pesa ~36 MB (se cachea en staging)."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorPoblacion()) {
        if (
          !window.confirm(
            "¿Descargar tabulados CPV latest+prev a staging?\n" +
              "Origen: portal INEGI (XLSX 2020 + XLS 2010 municipal).\n" +
              "Luego arme el molde socio_poblacion y aplique en Data Refresh."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorNacimientos()) {
        if (
          !window.confirm(
            "¿Descargar microdatos ENR latest (ZIP DBF nacional) a staging?\n" +
              "Origen: programas/natalidad microdatos (tipodocto=4).\n" +
              "Luego arme moldes socio_nacimientos (+ nacional) y aplique en Data Refresh."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIndicadorDefunciones()) {
        if (
          !window.confirm(
            "¿Descargar microdatos EDR latest (ZIP DBF nacional) a staging?\n" +
              "Origen: programas/edr microdatos (tipodocto=4, idBiinegi=3358).\n" +
              "Luego arme moldes socio_defunciones (+ nacional) y aplique en Data Refresh."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isInvManzanas()) {
        if (
          !window.confirm(
            "¿Descargar el shape de manzanas INV de la entidad activa?\n" +
              "Origen: Descarga masiva, pestaña INV, fila Manzanas.\n" +
              "Luego empaquete c_inv y aplique a geo.c_inv."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isIterLocalidad()) {
        if (
          !window.confirm(
            "¿Descargar el ITER por localidad (XLSX) de la entidad activa?\n" +
              "Origen: microdatos CPV, Principales resultados por localidad.\n" +
              "Luego arme las localidades y aplique a geo.iter."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        await refreshPanel();
        return;
      }
      if (isAgeeml()) {
        if (
          !window.confirm(
            "¿Descargar localidades del estado vía GAIA (CSV UTF-8) a staging?\n" +
              "Luego empaquete c_loc_punto y aplique a AMIGO."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        return;
      }
      if (isDenue()) {
        if (
          !window.confirm(
            "¿Descargar DENUE estatal (SHP, todas las actividades) a staging?\n" +
              "URL: contenidos/masiva/denue/denue_{cve_ent}_shp.zip\n" +
              "Luego empaquete c_denue y aplique (reconcile + municipio_conteos)."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        return;
      }
      if (isAps()) {
        if (
          !window.confirm(
            "¿Descargar APS nacional (SHP, ~5 capas) a staging?\n" +
              "URL: …/servicio_aguas_saneamiento/{upc}_s.zip\n" +
              "Luego empaquete c_agua_sanea (merge + tipo + filtro entidad) y aplique."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        return;
      }
      if (isRsu()) {
        if (
          !window.confirm(
            "¿Descargar RSU nacional (SHP, ~4 capas) a staging?\n" +
              "URL: …/residuos_solidos_urbanos/{upc}_s.zip\n" +
              "Luego empaquete c_residuo_solido (merge + tipo + filtro entidad) y aplique."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        return;
      }
      if (isClues() || isIndicadorUnidadesMedicas()) {
        if (
          !window.confirm(
            isIndicadorUnidadesMedicas()
              ? "¿Descargar XLSX CLUES nacional (~26 MB) a staging?\n" +
                  "Origen: gobi.salud.gob.mx …/ESTABLECIMIENTO_SALUD_{YYYYMM}.xlsx\n" +
                  "Luego arme molde socio_unidades_medicas (INS ADM) y aplique en Data Refresh."
              : "¿Descargar XLSX CLUES nacional (~26 MB) a staging?\n" +
                  "Origen: gobi.salud.gob.mx …/ESTABLECIMIENTO_SALUD_{YYYYMM}.xlsx\n" +
                  "Luego empaquete c_clues (filtro entidad + sin BAJA) y aplique."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        return;
      }
      if (isRnc()) {
        if (
          !window.confirm(
            "¿Descargar RNC nacional (GPKG/ZIP, archivo grande) a staging?\n" +
              "Capa: red_vial → clip con geo.c_mun (municipios) al empaquetar.\n" +
              "Si la URL falla, suba el GPKG/ZIP manualmente."
          )
        ) {
          return;
        }
        await runDownload({ dryRun: false, force: false });
        return;
      }
      const probe = await runDownload({ dryRun: true, force: false });
      const size =
        probe?.artifact?.bytes ??
        lastDownloadArtifact?.bytes ??
        lastDownloadArtifact?.probe?.content_length ??
        null;
      const human =
        probe?.artifact?.bytes_human ||
        lastDownloadArtifact?.bytes_human ||
        (size != null ? formatBytesUi(size) : null);
      const url = probe?.artifact?.url || lastDownloadArtifact?.url || "";
      if (!probe?.ok || !size || !url) {
        window.alert(
          "No se pudo validar el ZIP estatal (sin tamaño/URL).\n" +
            "Revise la red hacia INEGI o pulse «Validar URL ZIP» y reintente.\n" +
            (probe?.message || "")
        );
        return;
      }
      if (size >= 500 * 1024 * 1024) {
        if (
          !window.confirm(
            `AVISO: el archivo pesa ${human}. ¿Seguro que no es el ZIP nacional?\n${url}`
          )
        ) {
          return;
        }
      }
      if (
        !window.confirm(
          `¿Descargar el ZIP estatal a staging?\n` +
            `Tamaño: ${human} (${size} bytes)\n${url}\n` +
            `Verá el progreso en el panel. No se descomprime ni se aplica al visor.`
        )
      ) {
        return;
      }
      await runDownload({ dryRun: false, force: false });
    })();
  });
  document.getElementById("inegiWatcherUploadInput")?.addEventListener("change", (ev) => {
    void (async () => {
      const input = ev.target;
      const file = input?.files?.[0];
      if (!file) return;
      const fd = new FormData();
      fd.append("file", file, file.name);
      let endpoint = isDenue()
        ? "/api/admin/inegi-watcher/denue/upload"
        : isAps()
          ? "/api/admin/inegi-watcher/aps/upload"
          : isRsu()
            ? "/api/admin/inegi-watcher/rsu/upload"
            : isClues()
              ? "/api/admin/inegi-watcher/clues/upload"
              : isRnc()
                ? "/api/admin/inegi-watcher/rnc/upload"
                : "/api/admin/inegi-watcher/ageeml/upload";
      if (isIndicadorServiciosVivh()) {
        const svc = String(
          window.prompt(
            "¿Qué servicio es este archivo?\nenergia | agua | drenaje",
            "energia",
          ) || "",
        )
          .trim()
          .toLowerCase();
        if (!["energia", "agua", "drenaje"].includes(svc)) {
          input.value = "";
          window.alert("Servicio inválido. Use energia, agua o drenaje.");
          return;
        }
        endpoint = `/api/admin/inegi-watcher/servicios-vivh/upload?service=${encodeURIComponent(svc)}`;
      }
      const res = await iwFetch(endpoint, {
        method: "POST",
        body: fd,
      });
      input.value = "";
      if (!fetchOk(res)) {
        window.alert(
          fetchErrMsg(
            res,
            isIndicadorServiciosVivh()
              ? "No se pudo subir el CSV de servicios vivh"
              : isDenue()
              ? "No se pudo subir el ZIP DENUE"
              : isAps()
                ? "No se pudo subir el ZIP APS"
                : isRsu()
                  ? "No se pudo subir el ZIP RSU"
                  : isClues()
                    ? "No se pudo subir el XLSX CLUES"
                    : isRnc()
                      ? "No se pudo subir el GPKG/ZIP RNC"
                      : "No se pudo subir el CSV/DBF"
          )
        );
        return;
      }
      window.alert(
        res.data?.message ||
          (isDenue()
            ? "ZIP DENUE subido a staging."
            : isAps()
              ? "ZIP APS subido a staging."
              : isRsu()
                ? "ZIP RSU subido a staging."
                : isClues()
                  ? "XLSX CLUES subido a staging."
                  : isRnc()
                    ? "RNC (GPKG/ZIP) subido a staging."
                    : "Archivo subido a staging AGEEML.")
      );
      void refreshPanel();
    })();
  });
  document.getElementById("inegiWatcherInventoryBtn")?.addEventListener("click", () => {
    void runInventory();
  });
  document.getElementById("inegiWatcherPackageBtn")?.addEventListener("click", () => {
    void runPackage();
  });
  document.getElementById("inegiWatcherPackageXlsxBtn")?.addEventListener("click", () => {
    void downloadPackageXlsx({ force: false, mold: "municipal" });
  });
  document.getElementById("inegiWatcherPackageXlsxNacionalBtn")?.addEventListener("click", () => {
    void downloadPackageXlsx({ force: false, mold: "nacional" });
  });
  document.getElementById("inegiWatcherDeliverBtn")?.addEventListener("click", () => {
    deliverModalShownFor = null;
    void runDeliver({});
  });
  document.getElementById("inegiWatcherPipelineBtn")?.addEventListener("click", () => {
    deliverModalShownFor = null;
    void runFullPipelineUi();
  });
  document.getElementById("inegiWatcherScheduleTickBtn")?.addEventListener("click", () => {
    void runScheduleTick();
  });
  document.getElementById("inegiWatcherDeliverReportBtn")?.addEventListener("click", () => {
    void (async () => {
      const res = await iwFetch("/api/admin/inegi-watcher/deliver/report");
      if (!fetchOk(res)) {
        window.alert(fetchErrMsg(res, "No hay resumen de entrega guardado aún."));
        return;
      }
      const report = res.data?.report || lastDeliverSummary;
      if (report) {
        lastDeliverSummary = report;
        openDeliverSummaryModal(report);
      }
    })();
  });
  document.getElementById("inegiWatcherDeliverDialogClose")?.addEventListener("click", () => {
    closeDeliverSummaryModal();
  });
  document.getElementById("inegiWatcherRunDialogClose")?.addEventListener("click", () => {
    closeRunDetailDialog();
  });
  document.getElementById("inegiWatcherRunsRefreshBtn")?.addEventListener("click", () => {
    void refreshRuns();
  });
  document.getElementById("inegiWatcherDeleteBtn")?.addEventListener("click", () => {
    void runDeleteStaging();
  });
  document.getElementById("inegiWatcherProfileForm")?.addEventListener("submit", (ev) => {
    void saveProfile(ev);
  });
  await refreshPanel();
  staleCheck(mountToken);
}

export function teardownInegiWatcherStudioV2() {
  stopDownloadPoll();
  stopDeliverPoll();
  stopPackagePoll();
  stopPipelinePoll();
}
