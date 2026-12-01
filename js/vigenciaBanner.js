/**
 * Banner global SVTI — aviso cerrable de revisión de temporalidad.
 * Detalle expandible (no modal): no bloquea el portal.
 * Cabecera de tabla fija fuera del scroll (sin texto “fantasma”).
 * Resuelve la instancia vía territory fetch (cve_ent / X-GroSIG-Cve-Ent).
 * Caché por entidad: al volver a un estado ya visto se muestra al instante
 * y se refresca en segundo plano.
 */
import { apiUrl, getApiCveEnt } from "./atlasConfig.js";

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function statusLabel(st) {
  const map = {
    REVIEW_REQUIRED: "Revisión vencida",
    NEW_EDITION_RECORDED: "Edición posterior registrada",
    TEMPORALITY_MISSING: "Temporalidad no registrada",
    UPCOMING_REVIEW: "Próxima revisión",
    CURRENT: "Vigente",
  };
  return map[st] || st || "—";
}

function ensureDom() {
  let root = document.getElementById("vigenciaBanner");
  if (root) return root;
  root = document.createElement("div");
  root.id = "vigenciaBanner";
  root.className = "vigencia-banner";
  root.hidden = true;
  root.setAttribute("role", "region");
  root.setAttribute("aria-label", "Aviso de vigencia de insumos");
  root.innerHTML = `
    <div class="vigencia-banner__inner">
      <div class="vigencia-banner__text">
        <strong class="vigencia-banner__title"></strong>
        <span class="vigencia-banner__body"></span>
      </div>
      <div class="vigencia-banner__actions">
        <button type="button" class="btn btn-sm btn-primary vigencia-banner__detail" id="vigenciaBannerDetail">
          Ver detalle
        </button>
        <button type="button" class="btn btn-sm btn-outline-secondary vigencia-banner__close" id="vigenciaBannerClose" aria-label="Cerrar aviso">
          Cerrar aviso
        </button>
      </div>
    </div>
    <div class="vigencia-banner__panel" id="vigenciaBannerPanel" hidden></div>
  `;
  const header = document.querySelector("header.app-header");
  if (header && header.parentNode) {
    header.insertAdjacentElement("afterend", root);
  } else {
    document.body.prepend(root);
  }
  return root;
}

const DEFAULT_DETAIL_HINT =
  "Cerrar este aviso solo lo oculta en esta visita; no actualiza los insumos. "
  + "Si considera que corresponde una revisión o una edición más reciente, "
  + "contacte al administrador del sitio para solicitar la actualización "
  + "del o de los insumos señalados.";

function formatHintHtml(raw) {
  const text = String(raw || DEFAULT_DETAIL_HINT).trim() || DEFAULT_DETAIL_HINT;
  return escapeHtml(text).replace(/\n/g, "<br>");
}

function renderPanelHtml(visible, detailHint) {
  const rows = visible
    .map((a) => {
      const edBits = [
        a.edition_label,
        a.reference_period_label,
        a.publication_date,
      ].filter(Boolean);
      const edTxt = edBits.length ? edBits.join(" · ") : "—";
      return `<div class="vigencia-banner__row" role="row">
        <div class="vigencia-banner__row-name" role="cell">${escapeHtml(a.source_name || a.source_key)}</div>
        <div role="cell"><span class="badge text-bg-warning">${escapeHtml(statusLabel(a.status))}</span></div>
        <div class="small" role="cell">${escapeHtml(edTxt)}</div>
      </div>`;
    })
    .join("");
  return `
    <p class="small text-muted mb-2 vigencia-banner__hint">${formatHintHtml(detailHint)}</p>
    <div class="vigencia-banner__grid" role="table" aria-label="Fuentes con aviso">
      <div class="vigencia-banner__grid-head" role="row">
        <div role="columnheader">Fuente</div>
        <div role="columnheader">Estado</div>
        <div role="columnheader">Edición / periodo</div>
      </div>
      <div class="vigencia-banner__grid-body" role="rowgroup">${rows}</div>
    </div>`;
}

let _bound = false;
let _loadSeq = 0;
/** @type {object[]} */
let _lastAlerts = [];
/** @type {string} */
let _lastDetailHint = DEFAULT_DETAIL_HINT;
/** @type {Map<string, {payload: object, at: number}>} */
const _cacheByEnt = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;
/** @type {AbortController|null} */
let _inflight = null;

function hideBanner(root) {
  if (!root) return;
  root.hidden = true;
  root.classList.remove("vigencia-banner--loading");
  _lastAlerts = [];
  _lastDetailHint = DEFAULT_DETAIL_HINT;
  const panel = document.getElementById("vigenciaBannerPanel");
  if (panel) {
    panel.hidden = true;
    panel.innerHTML = "";
  }
  const detailBtn = document.getElementById("vigenciaBannerDetail");
  if (detailBtn) detailBtn.textContent = "Ver detalle";
}

function applyPayload(root, payload, ent) {
  if (!payload?.has_alerts || !Array.isArray(payload.alerts) || !payload.alerts.length) {
    hideBanner(root);
    return false;
  }
  const visible = payload.alerts.filter((a) => a && a.alert_key);
  if (!visible.length) {
    hideBanner(root);
    return false;
  }

  _lastAlerts = visible;
  const banner = payload.banner || {};
  _lastDetailHint = banner.detail_hint || DEFAULT_DETAIL_HINT;
  root.querySelector(".vigencia-banner__title").textContent =
    banner.title || "Revisión de actualización de información";
  root.querySelector(".vigencia-banner__body").textContent =
    " " +
    (banner.text ||
      "Uno o más insumos alcanzaron su fecha de revisión. La información sigue disponible.");
  root.hidden = false;
  root.classList.remove("vigencia-banner--loading");
  root.dataset.cveEnt = String(payload.cve_ent || ent || "");

  const panel = document.getElementById("vigenciaBannerPanel");
  const detailBtn = document.getElementById("vigenciaBannerDetail");
  if (panel && !panel.hidden) {
    panel.innerHTML = renderPanelHtml(_lastAlerts, _lastDetailHint);
    if (detailBtn) detailBtn.textContent = "Ocultar detalle";
  }
  return true;
}

function cacheGet(ent) {
  const hit = _cacheByEnt.get(ent);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    _cacheByEnt.delete(ent);
    return null;
  }
  return hit.payload;
}

function cacheSet(ent, payload) {
  if (!ent || !payload) return;
  _cacheByEnt.set(ent, { payload, at: Date.now() });
}

function bindOnce(root) {
  if (_bound) return;
  _bound = true;
  const closeBtn = document.getElementById("vigenciaBannerClose");
  const detailBtn = document.getElementById("vigenciaBannerDetail");
  const panel = document.getElementById("vigenciaBannerPanel");

  closeBtn?.addEventListener("click", () => {
    hideBanner(root);
  });

  detailBtn?.addEventListener("click", () => {
    if (!panel) return;
    const open = panel.hidden;
    if (open) {
      panel.innerHTML = renderPanelHtml(_lastAlerts, _lastDetailHint);
      panel.hidden = false;
      detailBtn.textContent = "Ocultar detalle";
    } else {
      panel.hidden = true;
      detailBtn.textContent = "Ver detalle";
    }
  });
}

/**
 * @param {{ skipIfNoEnt?: boolean, forceHide?: boolean }} [opts]
 */
export async function initVigenciaBanner(opts = {}) {
  const root = ensureDom();
  bindOnce(root);
  if (opts.forceHide) {
    if (_inflight) {
      try {
        _inflight.abort();
      } catch {
        /* ignore */
      }
      _inflight = null;
    }
    hideBanner(root);
    return;
  }
  const skipIfNoEnt = opts.skipIfNoEnt !== false;
  const ent = (getApiCveEnt() || "").trim();
  if (skipIfNoEnt && !ent) {
    hideBanner(root);
    return;
  }

  const cacheKey = ent || "_default";
  const cached = cacheGet(cacheKey);
  const prevEnt = root.dataset.cveEnt || "";
  if (cached) {
    applyPayload(root, cached, ent);
  } else {
    // No dejar el aviso de otra entidad mientras carga la nueva.
    if (prevEnt && prevEnt !== String(ent || "")) {
      hideBanner(root);
    }
    root.classList.add("vigencia-banner--loading");
  }

  if (_inflight) {
    try {
      _inflight.abort();
    } catch {
      /* ignore */
    }
  }
  const ac = new AbortController();
  _inflight = ac;
  const seq = ++_loadSeq;

  let payload = null;
  try {
    const res = await fetch(apiUrl("/api/vigencia/summary"), {
      credentials: "same-origin",
      signal: ac.signal,
      headers: ent ? { "X-GroSIG-Cve-Ent": ent } : undefined,
    });
    if (!res.ok) {
      if (seq === _loadSeq && !cached) hideBanner(root);
      return;
    }
    payload = await res.json();
  } catch (err) {
    if (err?.name === "AbortError") return;
    if (seq === _loadSeq && !cached) hideBanner(root);
    return;
  } finally {
    if (_inflight === ac) _inflight = null;
  }
  if (seq !== _loadSeq) return;

  cacheSet(cacheKey, payload);
  applyPayload(root, payload, ent);
}

export function refreshVigenciaBanner(opts) {
  return initVigenciaBanner(opts);
}

/** Precarga el módulo/DOM; útil al arrancar el portal en modo nacional. */
export function warmVigenciaBanner() {
  ensureDom();
}
