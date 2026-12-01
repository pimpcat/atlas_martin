/**
 * Backup Studio — ZIP con dumps AMIGO/Cartografía + config + plantillas (+ MBTiles opcional).
 */
import {
  adminDownloadBlob,
  adminFetch,
} from "./visorAdminAuth.js";
import { createStudioShell } from "./studioShell.js";

const $ = (id) => document.getElementById(id);

let _pollTimer = null;
let _activeId = null;
let _keepBackups = 5;

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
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

function setMsg(el, msg, ok = true) {
  if (!el) return;
  el.textContent = msg || "";
  el.className = `small ${ok ? "text-success" : "text-danger"}`;
}

function fmtBytes(n) {
  const x = Number(n);
  if (!Number.isFinite(x) || x < 0) return "—";
  if (x < 1024) return `${x} B`;
  if (x < 1024 * 1024) return `${(x / 1024).toFixed(1)} KB`;
  if (x < 1024 * 1024 * 1024) return `${(x / (1024 * 1024)).toFixed(1)} MB`;
  return `${(x / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatWhen(iso) {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString("es-MX");
  } catch {
    return String(iso);
  }
}

const COMPONENT_SHORT = {
  core: "core",
  impl: "instancia",
  cartography: "cartografía",
  legacy_atlas: "atlas legacy",
  config: "config",
  cartography_files: "plantillas",
  mbtiles: "mbtiles",
};
const LEGACY_OPTION_COMPONENT = {
  include_atlas: "impl",
  include_cartography: "cartography",
  include_config: "config",
  include_mbtiles: "mbtiles",
};

function renderComponent(c) {
  const id = `bkComp_${c.id}`;
  const size = c.size_bytes != null ? ` <span class="text-muted">(${escapeHtml(fmtBytes(c.size_bytes))})</span>` : "";
  const na = c.available ? "" : ` <span class="text-muted">— no disponible</span>`;
  return `<div class="form-check mb-1">
    <input class="form-check-input" type="checkbox" id="${id}" data-bk-component="${escapeHtml(c.id)}"
      ${c.default && c.available ? "checked" : ""} ${c.available ? "" : "disabled"} />
    <label class="form-check-label small" for="${id}">${escapeHtml(c.label)}${size}${na}</label>
  </div>`;
}

async function loadMeta() {
  const { res, data } = await adminFetch("/api/admin/backups/meta");
  const hint = $("bkMetaHint");
  if (!res?.ok) {
    if (hint) hint.textContent = "No se pudo cargar meta.";
    return;
  }
  const comps = Array.isArray(data.components) ? data.components : [];
  const dbHost = $("bkDbComponents");
  const fileHost = $("bkFileComponents");
  const dbs = comps.filter((c) => c.group === "databases");
  if (dbHost) {
    dbHost.innerHTML = dbs.length
      ? dbs.map(renderComponent).join("")
      : `<p class="small text-danger mb-0">Ninguna base configurada en el servidor.</p>`;
  }
  if (fileHost) {
    fileHost.innerHTML = comps.filter((c) => c.group === "files").map(renderComponent).join("");
  }
  if (hint) {
    _keepBackups = Number(data.keep) || 5;
    const parts = [
      data.pg_dump_available
        ? data.pg_dump_version || "pg_dump OK"
        : "⚠ pg_dump no disponible en API",
      `retención ${_keepBackups} (se borran los más viejos al crear)`,
      data.disk_free_bytes != null ? `libre en disco ${fmtBytes(data.disk_free_bytes)}` : null,
    ].filter(Boolean);
    hint.textContent = parts.join(" · ");
  }
}

function backupComponents(b) {
  if (Array.isArray(b.components)) return b.components;
  const opts = b.options || {};
  if (Array.isArray(opts.components)) return opts.components;
  return Object.entries(LEGACY_OPTION_COMPONENT)
    .filter(([key]) => opts[key])
    .map(([, comp]) => comp);
}

async function loadList() {
  const host = $("bkList");
  if (!host) return;
  const { res, data } = await adminFetch("/api/admin/backups/?limit=20");
  if (!res?.ok) {
    host.innerHTML = `<p class="small text-danger mb-0">Error al listar</p>`;
    return;
  }
  const items = data.backups || [];
  if (!items.length) {
    host.innerHTML = `<p class="small text-muted mb-0">Sin respaldos aún.</p>`;
    return;
  }
  host.innerHTML = items
    .map((b) => {
      const bits = backupComponents(b)
        .map((c) => COMPONENT_SHORT[c] || c)
        .join(", ");
      const dbNames = Array.isArray(b.databases)
        ? b.databases.map((d) => d.name).filter(Boolean).join(", ")
        : "";
      const warnings = Array.isArray(b.warnings) ? b.warnings : [];
      const ready = b.status === "ready";
      const failed = b.status === "failed";
      return `<div class="border rounded p-2 mb-2 small">
        <div class="d-flex justify-content-between gap-2">
          <div>
            <div><code>${escapeHtml(b.id)}</code> · <strong>${escapeHtml(
        b.status || ""
      )}</strong></div>
            <div class="text-muted">${escapeHtml(formatWhen(b.created_at))} · ${escapeHtml(
        bits || "—"
      )} · ${escapeHtml(fmtBytes(b.size_bytes))}</div>
            ${dbNames ? `<div class="text-muted">Bases: ${escapeHtml(dbNames)}</div>` : ""}
            <div>${escapeHtml(b.label || "")}</div>
            ${warnings
              .map((w) => `<div class="text-warning">⚠ ${escapeHtml(w)}</div>`)
              .join("")}
            ${
              failed && b.error
                ? `<div class="text-danger">${escapeHtml(b.error)}</div>`
                : ""
            }
            ${
              b.progress != null && !ready && !failed
                ? `<div class="progress mt-1" style="height:6px"><div class="progress-bar" style="width:${Math.min(
                    100,
                    Number(b.progress) || 0
                  )}%"></div></div>`
                : ""
            }
          </div>
          <div class="flex-shrink-0 d-flex flex-column gap-1">
            ${
              ready
                ? `<button type="button" class="btn btn-success btn-sm" data-dl="${escapeHtml(
                    b.id
                  )}">Descargar</button>`
                : ""
            }
            ${
              ready || failed
                ? `<button type="button" class="btn btn-outline-danger btn-sm" data-del="${escapeHtml(
                    b.id
                  )}">Eliminar</button>`
                : ""
            }
          </div>
        </div>
      </div>`;
    })
    .join("");
  host.querySelectorAll("[data-dl]").forEach((btn) => {
    btn.addEventListener("click", () => void downloadBackup(btn.getAttribute("data-dl")));
  });
  host.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", () => void deleteBackup(btn.getAttribute("data-del")));
  });
}

async function deleteBackup(id) {
  if (!id) return;
  const ok = window.confirm(
    `¿Eliminar el respaldo ${id} del servidor?\n\nSe borra el ZIP del disco. Al crear nuevos, se conservan solo los ${_keepBackups} más recientes.`
  );
  if (!ok) return;
  setMsg($("bkCreateMsg"), "Eliminando…", true);
  const { res, data } = await adminFetch(`/api/admin/backups/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res?.ok) {
    setMsg(
      $("bkCreateMsg"),
      data?.detail?.message || "No se pudo eliminar",
      false
    );
    return;
  }
  if (_activeId === id) stopPoll();
  setMsg($("bkCreateMsg"), `Respaldo ${id} eliminado.`, true);
  await loadList();
}

async function downloadBackup(id) {
  if (!id) return;
  setMsg($("bkCreateMsg"), "Descargando…", true);
  const result = await adminDownloadBlob(
    `/api/admin/backups/${encodeURIComponent(id)}/download`
  );
  if (!result.ok) {
    setMsg(
      $("bkCreateMsg"),
      result.message || (result.networkError ? "Sin red" : "Error"),
      false
    );
    return;
  }
  setMsg($("bkCreateMsg"), "Descarga iniciada.", true);
}

function stopPoll() {
  if (_pollTimer) {
    clearInterval(_pollTimer);
    _pollTimer = null;
  }
  _activeId = null;
}

function startPoll(id) {
  stopPoll();
  _activeId = id;
  _pollTimer = setInterval(() => void pollActive(), 2500);
  void pollActive();
}

async function pollActive() {
  if (!_activeId) return;
  const { res, data } = await adminFetch(
    `/api/admin/backups/${encodeURIComponent(_activeId)}`
  );
  if (!res?.ok) return;
  const b = data.backup || {};
  setMsg(
    $("bkCreateMsg"),
    `${b.label || b.status || "…"} (${b.progress ?? 0}%)`,
    b.status !== "failed"
  );
  await loadList();
  if (b.status === "ready" || b.status === "failed") {
    stopPoll();
  }
}

async function createBackup() {
  const components = Array.from(
    document.querySelectorAll("[data-bk-component]:checked:not(:disabled)")
  ).map((el) => el.getAttribute("data-bk-component"));
  const body = { components };
  if (!components.length) {
    setMsg($("bkCreateMsg"), "Seleccione al menos un componente.", false);
    return;
  }
  setMsg($("bkCreateMsg"), "Encolando…", true);
  const { res, data } = await adminFetch("/api/admin/backups/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res?.ok) {
    setMsg(
      $("bkCreateMsg"),
      data?.detail?.message || "No se pudo crear el respaldo",
      false
    );
    return;
  }
  const id = data.backup?.id;
  setMsg($("bkCreateMsg"), `Job ${id} en curso…`, true);
  if (id) startPoll(id);
  await loadList();
}

async function enterApp() {
  try {
    await loadMeta();
  } catch (err) {
    console.warn(err);
  }
  try {
    await loadList();
  } catch (err) {
    const host = $("bkList");
    if (host) {
      host.innerHTML = `<p class="small text-danger mb-0">${escapeHtml(
        err?.message || "Error"
      )}</p>`;
    }
  }
}

function wireBackupStudioUi() {
  $("bkCreateBtn")?.addEventListener("click", () => void createBackup());
  $("bkRefreshBtn")?.addEventListener("click", () => void loadList());
}

/** Shell v2 — enlazar UI tras montar panel en #gs2StudioMount */
export function bindBackupStudioUi() {
  wireBackupStudioUi();
}

/** Shell v2 — meta + listado de respaldos */
export function enterBackupStudioDashboard() {
  return enterApp();
}

/** Shell v2 — detener polling al cambiar de vista */
export function stopBackupStudioPolling() {
  stopPoll();
}

async function init() {
  wireBackupStudioUi();

  const shell = createStudioShell(
    {
      loginView: "bkLoginView",
      dashboard: "bkDashboard",
      loginForm: "bkLoginForm",
      entidad: "bkEntidad",
      user: "bkUser",
      pass: "bkPass",
      loginError: "bkLoginError",
      loginFooter: "bkLoginFooter",
      logoutBtn: "bkLogoutBtn",
      nav: "bkStudioNav",
    },
    {
      activeNav: "backup",
      onEnterDashboard: () => enterApp(),
      onLogout: () => stopPoll(),
    }
  );
  await shell.boot();
}

if (document.getElementById("bkLoginForm")) {
  void init();
}
