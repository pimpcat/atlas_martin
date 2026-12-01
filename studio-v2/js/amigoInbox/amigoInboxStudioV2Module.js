/**
 * Actualización automática AMIGO — Studio v2.
 * Drop ZIP → prepare/compare → apply (+ reconcile) vía Data Refresh.
 */
import { staleCheck } from "../shell/mountGuard.js";
import { adminFetch } from "../../../js/visorAdminAuth.js";
import { offerMartinReconcile } from "../../../js/martinReconcileOffer.js";

export const VIEW_ID = "amigo-inbox";

export const VIEW_META = {
  id: VIEW_ID,
  title: "Actualización automática",
  subtitle: "Marco vía Vigilancia INEGI; bandeja Supabase opcional (deprecada)",
  navActiveId: "amigo-inbox",
};

/** @type {ReturnType<typeof setInterval> | null} */
let pollTimer = null;
/** @type {string | null} */
let activePackageId = null;
/** @type {string | null} */
let activeJobId = null;

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function statusBadge(status) {
  const st = String(status || "").toLowerCase();
  let cls = "text-bg-secondary";
  if (st === "validated") cls = "text-bg-success";
  else if (st === "received") cls = "text-bg-info";
  else if (st === "pending_apply") cls = "text-bg-warning";
  else if (st === "applied") cls = "text-bg-primary";
  else if (st === "error" || st === "rejected") cls = "text-bg-danger";
  return `<span class="badge ${cls}">${esc(status || "—")}</span>`;
}

function stopPoll() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function renderShell() {
  return `
  <div class="gs2-studio-module gs2-studio-amigo-inbox gs2-scroll p-3 pb-5" id="amigoInboxRoot">
    <div class="alert alert-secondary py-2 px-3 small mb-3" role="status">
      Flujo principal Marco: <strong>Vigilancia INEGI</strong> → Empaquetar →
      Aplicar a AMIGO (completo). La bandeja Supabase queda opcional
      (<code>AMIGO_INBOX_SUPABASE_ACTIVE=true</code>) y ya no se consulta al abrir este panel.
    </div>
    <div class="row g-3">
      <div class="col-lg-4">
        <div class="card shadow-sm mb-3">
          <div class="card-header fw-semibold d-flex justify-content-between align-items-center">
            <span>Conexión</span>
            <button type="button" class="btn btn-sm btn-outline-secondary" id="amigoInboxRefreshBtn">Actualizar</button>
          </div>
          <div class="card-body small" id="amigoInboxStatusBody">
            <p class="text-muted mb-0">Cargando…</p>
          </div>
        </div>
        <div class="card shadow-sm">
          <div class="card-header fw-semibold">Automatización</div>
          <div class="card-body small" id="amigoInboxAutoBody">
            <p class="text-muted mb-0">Cargando…</p>
          </div>
        </div>
      </div>
      <div class="col-lg-8">
        <div class="card shadow-sm">
          <div class="card-header fw-semibold">Paquetes en la bandeja</div>
          <div class="card-body p-0">
            <div class="table-responsive" style="max-height:22rem">
              <table class="table table-sm table-hover mb-0 small align-middle">
                <thead>
                  <tr>
                    <th>package_id</th>
                    <th>Estado</th>
                    <th>amigo_keys</th>
                    <th>Job</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody id="amigoInboxPackagesBody">
                  <tr><td colspan="5" class="text-muted px-3">Cargando…</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <div class="card shadow-sm mt-3" id="amigoInboxJobCard" hidden>
          <div class="card-header fw-semibold d-flex justify-content-between align-items-center">
            <span>Comparación / job</span>
            <span class="small text-muted" id="amigoInboxJobMeta"></span>
          </div>
          <div class="card-body small" id="amigoInboxJobBody">
            <p class="text-muted mb-0">Sin job activo.</p>
          </div>
          <div class="card-footer d-flex gap-2 flex-wrap" id="amigoInboxJobActions"></div>
        </div>
      </div>
    </div>
    <div class="card shadow-sm mt-3">
      <div class="card-header fw-semibold d-flex justify-content-between align-items-center">
        <span>Capas auto-actualizables</span>
        <span class="small text-muted">ZIP = amigo_key.zip · solo lista blanca</span>
      </div>
      <div class="card-body small p-0" id="amigoInboxTargetsBody">
        <p class="text-muted mb-0 p-3">Cargando…</p>
      </div>
    </div>
    <p class="small text-muted mt-3 mb-0" id="amigoInboxFooterHint"></p>
  </div>`;
}

function renderStatus(statusData) {
  const body = document.getElementById("amigoInboxStatusBody");
  if (!body) return;
  const cfg = statusData?.config || {};
  const health = statusData?.health || {};
  const enabled = !!cfg.enabled;
  const configured = !!cfg.configured;
  const remote = !!cfg.supabase_active;
  const mode = cfg.mode || (remote ? "supabase" : "local");
  const applyOk = !!statusData?.apply_available;
  const lines = [
    `<div class="mb-2"><span class="fw-semibold">Modo:</span> <code>${esc(mode)}</code>
      ${remote ? "" : ' <span class="badge text-bg-info">sin Supabase</span>'}</div>`,
    `<div class="mb-2"><span class="fw-semibold">Health bandeja:</span> ${
      remote && enabled
        ? health.ok
          ? '<span class="text-success">OK</span>'
          : '<span class="text-danger">Error</span>'
        : '<span class="text-muted">en reposo / local</span>'
    }</div>`,
    `<div><span class="text-muted">Apply disponible</span>: <code>${esc(String(applyOk))}</code></div>`,
    `<div><span class="text-muted">Supabase activo</span>: <code>${esc(String(remote))}</code></div>`,
    `<div><span class="text-muted">Configurado (URL+clave)</span>: <code>${esc(String(configured))}</code></div>`,
    `<div><span class="text-muted">Host</span>: <code>${esc(cfg.supabase_host || "—")}</code></div>`,
    `<div><span class="text-muted">Bucket</span>: <code>${esc(cfg.bucket || "amigo-inbox")}</code></div>`,
    `<div><span class="text-muted">Worker (.env)</span>: <code>${esc(
      String(!!cfg.worker_enabled)
    )}</code></div>`,
  ];
  if (health.by_status && typeof health.by_status === "object") {
    const parts = Object.entries(health.by_status)
      .map(([k, v]) => `${esc(k)}=${esc(v)}`)
      .join(" · ");
    lines.push(`<div class="mt-2"><span class="text-muted">Por estado</span>: ${parts || "—"}</div>`);
  }
  if (health.error) {
    lines.push(
      `<div class="alert alert-warning py-2 px-2 mt-2 mb-0">${esc(health.error)}${
        health.detail ? `: ${esc(health.detail)}` : ""
      }${health.hint ? `<div class="mt-1">${esc(health.hint)}</div>` : ""}</div>`
    );
  } else if (statusData?.hint) {
    lines.push(`<p class="text-muted mt-2 mb-0">${esc(statusData.hint)}</p>`);
  }
  body.innerHTML = lines.join("");
  renderAutoPanel(statusData);
}

function renderAutoPanel(statusData) {
  const body = document.getElementById("amigoInboxAutoBody");
  if (!body) return;
  const settings = statusData?.settings || {};
  const worker = statusData?.worker || {};
  const remote = !!statusData?.config?.supabase_active;
  const mode = String(settings.auto_mode || "off");
  const poll = Number(settings.poll_seconds || 60);
  const drop = String(settings.drop_prefix || "inbox/drop");
  const tick = worker.last_tick || {};
  if (!remote) {
    body.innerHTML = `
      <p class="mb-2">Automatización remota <strong>desactivada</strong> (modo local).</p>
      <p class="mb-2 text-muted">Use <em>Vigilancia INEGI</em> para empaquetar y aplicar el Marco
        con prepare → apply → bootstrap.</p>
      <p class="small text-muted mb-0">Para reactivar drop Supabase:
        <code>AMIGO_INBOX_SUPABASE_ACTIVE=true</code> en el .env del API.</p>`;
    renderTargetsPanel(statusData?.spatial_targets || []);
    return;
  }
  const modeOpts = [
    ["off", "Apagado (solo manual)"],
    ["prepare", "Solo preparar (comparar)"],
    ["apply", "Preparar y aplicar"],
  ]
    .map(
      ([v, label]) =>
        `<option value="${v}" ${mode === v ? "selected" : ""}>${esc(label)}</option>`
    )
    .join("");
  body.innerHTML = `
    <p class="mb-2">Suba <code>${esc(drop)}/&lt;amigo_key&gt;.zip</code> (lista blanca abajo). El sistema arma el manifest.</p>
    <div class="mb-2">
      <label class="form-label mb-0" for="amigoInboxAutoMode">Modo</label>
      <select class="form-select form-select-sm" id="amigoInboxAutoMode">${modeOpts}</select>
    </div>
    <div class="mb-2">
      <label class="form-label mb-0" for="amigoInboxPollSec">Poll (segundos)</label>
      <input type="number" class="form-control form-control-sm" id="amigoInboxPollSec"
        min="15" max="3600" value="${esc(poll)}" />
    </div>
    <div class="mb-2">
      <label class="form-label mb-0" for="amigoInboxDropPrefix">Drop prefix</label>
      <input type="text" class="form-control form-control-sm" id="amigoInboxDropPrefix"
        value="${esc(drop)}" />
    </div>
    <div class="d-flex flex-wrap gap-2 mb-2">
      <button type="button" class="btn btn-sm btn-primary" id="amigoInboxSaveAutoBtn">Guardar</button>
      <button type="button" class="btn btn-sm btn-outline-secondary" id="amigoInboxTickBtn">Procesar ahora</button>
    </div>
    <div class="text-muted">
      Worker arrancado: <code>${esc(String(!!worker.started))}</code>
      · CVE_ENT auto: <code>${esc(String(!!settings.auto_cve_ent_configured))}</code>
    </div>
    <div class="mt-1 ${tick.ok === false ? "text-danger" : "text-muted"}">
      Último tick: ${esc(tick.message || "—")}
      ${tick.at ? ` <span class="text-nowrap">(${esc(String(tick.at).replace("T", " ").slice(0, 19))})</span>` : ""}
    </div>
    <p class="small text-muted mt-2 mb-0" id="amigoInboxAutoMsg"></p>`;
  document.getElementById("amigoInboxSaveAutoBtn")?.addEventListener("click", () => {
    void saveAutoSettings();
  });
  document.getElementById("amigoInboxTickBtn")?.addEventListener("click", () => {
    void runWorkerTick();
  });
  renderTargetsPanel(statusData?.spatial_targets || []);
}

function renderTargetsPanel(targets) {
  const body = document.getElementById("amigoInboxTargetsBody");
  if (!body) return;
  const rows = Array.isArray(targets) ? targets : [];
  if (!rows.length) {
    body.innerHTML = `<p class="text-muted mb-0 p-3">Sin lista blanca cargada. Recreate API si acaba de ampliar targets.</p>`;
    return;
  }
  const trs = rows
    .map(
      (t) =>
        `<tr>
          <td class="text-muted">${esc(t.group || "—")}</td>
          <td>${esc(t.label || t.amigo_key)}</td>
          <td class="font-monospace text-nowrap"><code>${esc(
            t.file || `${t.amigo_key}.zip`
          )}</code></td>
        </tr>`
    )
    .join("");
  body.innerHTML = `
    <div class="table-responsive">
      <table class="table table-sm table-striped table-hover mb-0 small align-middle">
        <thead>
          <tr>
            <th>Grupo</th>
            <th>Capa</th>
            <th>ZIP en drop/</th>
          </tr>
        </thead>
        <tbody>${trs}</tbody>
      </table>
    </div>
    <p class="small text-muted mb-0 px-3 py-2">${rows.length} capa(s) ·
      ruta: <code>inbox/drop/&lt;amigo_key&gt;.zip</code></p>`;
}

async function saveAutoSettings() {
  const msg = document.getElementById("amigoInboxAutoMsg");
  const mode = document.getElementById("amigoInboxAutoMode")?.value || "off";
  const poll = Number(document.getElementById("amigoInboxPollSec")?.value || 60);
  const drop = (document.getElementById("amigoInboxDropPrefix")?.value || "inbox/drop").trim();
  if (msg) msg.textContent = "Guardando…";
  const res = await adminFetch("/api/admin/amigo-inbox/settings", {
    method: "PATCH",
    body: JSON.stringify({
      auto_mode: mode,
      poll_seconds: poll,
      drop_prefix: drop,
    }),
  });
  if (res.networkError) {
    if (msg) msg.textContent = "Sin conexión al API.";
    return;
  }
  if (!res.res?.ok || !res.data?.ok) {
    const detail = res.data?.detail;
    if (msg) {
      msg.textContent =
        (detail && (detail.message || detail.error)) ||
        res.data?.error ||
        "No se pudo guardar";
    }
    return;
  }
  if (msg) msg.textContent = "Guardado.";
  await refreshAmigoInboxPanel();
}

async function runWorkerTick() {
  const msg = document.getElementById("amigoInboxAutoMsg");
  if (msg) msg.textContent = "Ejecutando ciclo del worker…";
  const res = await adminFetch("/api/admin/amigo-inbox/worker/tick", { method: "POST" });
  if (res.networkError) {
    if (msg) msg.textContent = "Sin conexión al API.";
    return;
  }
  const tick = res.data?.last_tick || {};
  if (msg) {
    msg.textContent =
      tick.message ||
      (res.data?.skipped ? `Omitido: ${res.data.skipped}` : res.data?.ok ? "OK" : "Error");
  }
  await refreshAmigoInboxPanel();
}

function canPrepare(p) {
  const st = String(p?.status || "").toLowerCase();
  return ["validated", "pending_apply", "error", "received"].includes(st);
}

function canApply(p, job) {
  const st = String(p?.status || "").toLowerCase();
  if (st === "applied" || st === "rejected") return false;
  return !!(job && job.status === "ready");
}

function packageActionsHtml(p, applyAvailable) {
  const pid = esc(p.package_id);
  const prepDisabled = !applyAvailable || !canPrepare(p) ? "disabled" : "";
  const jobId = p.last_job_id ? esc(p.last_job_id) : "";
  return `
    <div class="btn-group btn-group-sm">
      <button type="button" class="btn btn-outline-primary amigo-inbox-prepare"
        data-package-id="${pid}" ${prepDisabled}>Preparar</button>
      <button type="button" class="btn btn-outline-secondary amigo-inbox-poll"
        data-package-id="${pid}" data-job-id="${jobId}" ${jobId ? "" : "disabled"}>Ver job</button>
    </div>`;
}

function renderPackages(payload) {
  const tbody = document.getElementById("amigoInboxPackagesBody");
  const foot = document.getElementById("amigoInboxFooterHint");
  if (!tbody) return;
  if (!payload?.ok) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-danger px-3">${esc(
      payload?.hint || payload?.detail || payload?.error || "No se pudieron listar paquetes"
    )}</td></tr>`;
    if (foot) foot.textContent = "";
    return;
  }
  const applyAvailable = !!payload.apply_available;
  const rows = payload.packages || [];
  if (payload.mode === "local" || payload.config?.mode === "local") {
    tbody.innerHTML = `<tr><td colspan="5" class="text-muted px-3">${esc(
      payload.hint ||
        "Modo local: sin listado Supabase. Vaya a Vigilancia INEGI → Empaquetar → Aplicar a AMIGO."
    )}</td></tr>`;
    if (foot) {
      foot.textContent =
        "Lista blanca abajo solo referencia. Apply del Marco: módulo Vigilancia INEGI.";
    }
    return;
  }
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-muted px-3">Sin paquetes registrados.</td></tr>`;
  } else {
    tbody.innerHTML = rows
      .map((p) => {
        const keys = Array.isArray(p.amigo_keys) ? p.amigo_keys.join(", ") : p.amigo_keys || "—";
        const jobShort = p.last_job_id
          ? `<code class="small">${esc(String(p.last_job_id).slice(0, 12))}…</code>`
          : "—";
        return `<tr data-package-id="${esc(p.package_id)}">
          <td class="font-monospace">${esc(p.package_id)}</td>
          <td>${statusBadge(p.status)}</td>
          <td>${esc(keys)}</td>
          <td>${jobShort}</td>
          <td>${packageActionsHtml(p, applyAvailable)}</td>
        </tr>`;
      })
      .join("");
  }
  if (foot) {
    foot.textContent = applyAvailable
      ? "Flujo: Preparar (comparar) → cuando el job esté ready → Aplicar a AMIGO."
      : "Apply no disponible en este API.";
  }
  bindPackageButtons();
}

function bindPackageButtons() {
  document.querySelectorAll(".amigo-inbox-prepare").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pid = btn.getAttribute("data-package-id");
      if (pid) void onPrepare(pid);
    });
  });
  document.querySelectorAll(".amigo-inbox-poll").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pid = btn.getAttribute("data-package-id");
      const jid = btn.getAttribute("data-job-id") || "";
      if (pid) void refreshJobPanel(pid, jid || null, true);
    });
  });
}

function jobSummaryHtml(job) {
  if (!job) return `<p class="text-muted mb-0">Sin job.</p>`;
  const report = job.report || {};
  const lines = [
    `<div><span class="text-muted">status</span>: ${statusBadge(job.status)}</div>`,
    `<div><span class="text-muted">target</span>: <code>${esc(job.target_table || "—")}</code></div>`,
    `<div><span class="text-muted">fase</span>: ${esc(report.label || report.phase || "—")}</div>`,
  ];
  if (job.error_message) {
    lines.push(`<div class="text-danger mt-1">${esc(job.error_message)}</div>`);
  }
  const counts = [];
  if (report.production_count != null) counts.push(`prod=${report.production_count}`);
  if (report.staging_count != null) counts.push(`staging=${report.staging_count}`);
  if (report.delta_count != null) counts.push(`Δ=${report.delta_count}`);
  const keyStats = report.key_diff || {};
  if (keyStats.added != null) counts.push(`added=${keyStats.added}`);
  if (keyStats.removed != null) counts.push(`removed=${keyStats.removed}`);
  if (keyStats.note) lines.push(`<div class="mt-1 text-muted">${esc(keyStats.note)}</div>`);
  if (counts.length) {
    lines.push(`<div class="mt-2"><span class="text-muted">Resumen</span>: ${esc(counts.join(" · "))}</div>`);
  }
  if (Array.isArray(report.warnings) && report.warnings.length) {
    lines.push(
      `<div class="mt-2 text-warning">${report.warnings
        .slice(0, 3)
        .map((w) => esc(w))
        .join("<br>")}</div>`
    );
  }
  if (report.validation?.level) {
    lines.push(
      `<div class="mt-1"><span class="text-muted">Validación</span>: ${esc(report.validation.level)}${
        report.validation.message ? ` — ${esc(report.validation.message)}` : ""
      }</div>`
    );
  }
  const summary = report.apply_summary;
  if (summary && Array.isArray(summary.checks) && summary.checks.length) {
    const items = summary.checks
      .map(
        (c) =>
          `<li class="${c.ok ? "text-success" : "text-warning"}">${c.ok ? "✔" : "△"} ${esc(
            c.label || ""
          )}</li>`
      )
      .join("");
    lines.push(`<ul class="mb-0 mt-2 ps-3">${items}</ul>`);
    if (summary.indexes_note) {
      lines.push(
        `<div class="mt-1 text-muted"><span class="text-muted">Índices</span>: ${esc(
          summary.indexes_note
        )}</div>`
      );
    }
  }
  return lines.join("");
}

function renderJobPanel(payload) {
  const card = document.getElementById("amigoInboxJobCard");
  const body = document.getElementById("amigoInboxJobBody");
  const meta = document.getElementById("amigoInboxJobMeta");
  const actions = document.getElementById("amigoInboxJobActions");
  if (!card || !body || !actions) return;
  card.hidden = false;
  const pkg = payload?.package || {};
  const job = payload?.job || null;
  activePackageId = payload?.package_id || pkg.package_id || activePackageId;
  activeJobId = payload?.job_id || (job && job.id) || activeJobId;
  if (meta) {
    meta.textContent = activeJobId
      ? `${activePackageId || ""} · ${activeJobId}`
      : activePackageId || "";
  }
  body.innerHTML = jobSummaryHtml(job);
  const ready = canApply(pkg, job);
  const applied =
    String(job?.status || "").toLowerCase() === "applied" ||
    String(pkg?.status || "").toLowerCase() === "applied";
  const tgt = job?.target_table || (Array.isArray(pkg.amigo_keys) ? pkg.amigo_keys[0] : "");
  actions.innerHTML = `
    <button type="button" class="btn btn-sm btn-outline-secondary" id="amigoInboxJobRefresh">Actualizar job</button>
    <button type="button" class="btn btn-sm btn-success" id="amigoInboxApplyBtn" ${
      ready ? "" : "disabled"
    }>Aplicar a AMIGO</button>
    <button type="button" class="btn btn-sm btn-outline-primary" id="amigoInboxReconcileBtn" ${
      applied ? "" : "disabled"
    }>Reconcile Martin</button>
    <span class="small text-muted align-self-center" id="amigoInboxApplyHint">${
      ready
        ? "Escribirá en AMIGO operativo (swap). Confirme solo si el resumen es correcto."
        : applied
          ? "Apply listo. Reconcile regenera tiles.* compartidas y filtradas (p. ej. DENUE)."
          : job
            ? `Espere status ready (ahora: ${esc(job.status)}).`
            : "Ejecute Preparar primero."
    }</span>`;
  document.getElementById("amigoInboxJobRefresh")?.addEventListener("click", () => {
    if (activePackageId) void refreshJobPanel(activePackageId, activeJobId, true);
  });
  document.getElementById("amigoInboxApplyBtn")?.addEventListener("click", () => {
    if (activePackageId) void onApply(activePackageId, activeJobId);
  });
  document.getElementById("amigoInboxReconcileBtn")?.addEventListener("click", () => {
    void runInboxMartinReconcile(tgt || "c_denue");
  });

  const st = String(job?.status || "");
  if (st && !["ready", "applied", "failed", "cancelled"].includes(st)) {
    startPoll(activePackageId, activeJobId);
  } else {
    stopPoll();
  }
}

function startPoll(packageId, jobId) {
  stopPoll();
  pollTimer = setInterval(() => {
    void refreshJobPanel(packageId, jobId, false);
  }, 2500);
}

async function refreshJobPanel(packageId, jobId, showLoading) {
  const body = document.getElementById("amigoInboxJobBody");
  const card = document.getElementById("amigoInboxJobCard");
  if (card) card.hidden = false;
  if (showLoading && body) body.innerHTML = `<p class="text-muted mb-0">Consultando job…</p>`;
  const qs = jobId ? `?job_id=${encodeURIComponent(jobId)}` : "";
  const res = await adminFetch(
    `/api/admin/amigo-inbox/packages/${encodeURIComponent(packageId)}/job${qs}`
  );
  if (res.networkError) {
    if (body) body.innerHTML = `<p class="text-danger mb-0">Sin conexión al API.</p>`;
    return;
  }
  renderJobPanel(res.data || {});
}

async function onPrepare(packageId) {
  const ok = window.confirm(
    `¿Preparar el paquete «${packageId}»?\n\nSe descargará el ZIP desde Supabase y se comparará con AMIGO (sin escribir aún).`
  );
  if (!ok) return;
  const body = document.getElementById("amigoInboxJobBody");
  const card = document.getElementById("amigoInboxJobCard");
  if (card) card.hidden = false;
  if (body) body.innerHTML = `<p class="text-muted mb-0">Descargando y encolando comparación…</p>`;
  const res = await adminFetch(
    `/api/admin/amigo-inbox/packages/${encodeURIComponent(packageId)}/prepare`,
    { method: "POST", body: JSON.stringify({}) }
  );
  if (res.networkError) {
    if (body) body.innerHTML = `<p class="text-danger mb-0">Sin conexión al API.</p>`;
    return;
  }
  if (!res.res?.ok || !res.data?.ok) {
    const detail = res.data?.detail;
    const msg =
      (detail && (detail.message || detail.error)) ||
      res.data?.message ||
      res.data?.error ||
      (typeof detail === "string" ? detail : null) ||
      "Prepare falló";
    if (body) body.innerHTML = `<p class="text-danger mb-0">${esc(msg)}</p>`;
    await refreshAmigoInboxPanel();
    return;
  }
  activePackageId = packageId;
  activeJobId = res.data.job_id || null;
  renderJobPanel({
    package_id: packageId,
    package: res.data.package,
    job_id: res.data.job_id,
    job: res.data.job,
  });
  startPoll(packageId, activeJobId);
  await refreshAmigoInboxPanel();
}

async function runInboxMartinReconcile(targetTable) {
  const hintEl = document.getElementById("amigoInboxApplyHint");
  const tgt = String(targetTable || "").trim() || "capa";
  await offerMartinReconcile({
    reason: "amigo_inbox",
    hint: `Tabla actualizada: ${tgt}. Regenera vistas tiles.* compartidas y filtradas (p. ej. DENUE por codigo_act) sobre la geometría nueva.`,
    onStatus: (msg, ok) => {
      if (!hintEl) return;
      hintEl.textContent = msg;
      hintEl.classList.toggle("text-danger", ok === false);
      hintEl.classList.toggle("text-success", ok !== false);
    },
  });
}

async function onApply(packageId, jobId) {
  const ok = window.confirm(
    `¿APLICAR «${packageId}» a AMIGO operativo?\n\nEsto reemplaza la tabla en PostGIS (Data Refresh swap). No se puede deshacer desde la bandeja.`
  );
  if (!ok) return;
  const hint = document.getElementById("amigoInboxApplyHint");
  if (hint) hint.textContent = "Aplicando…";
  const res = await adminFetch(
    `/api/admin/amigo-inbox/packages/${encodeURIComponent(packageId)}/apply`,
    {
      method: "POST",
      body: JSON.stringify({ confirm: true, job_id: jobId || undefined }),
    }
  );
  if (res.networkError) {
    if (hint) hint.textContent = "Sin conexión al API.";
    return;
  }
  if (!res.res?.ok || !res.data?.ok) {
    const detail = res.data?.detail;
    const msg =
      (detail && (detail.message || detail.error)) ||
      res.data?.message ||
      res.data?.error ||
      (typeof detail === "string" ? detail : null) ||
      "Apply falló";
    window.alert(msg);
    await refreshJobPanel(packageId, jobId, true);
    await refreshAmigoInboxPanel();
    return;
  }
  stopPoll();
  renderJobPanel({
    package_id: packageId,
    package: res.data.package,
    job_id: res.data.job_id,
    job: res.data.job,
  });
  const body = document.getElementById("amigoInboxJobBody");
  if (body) {
    body.insertAdjacentHTML(
      "afterbegin",
      `<div class="alert alert-success py-2 px-2 mb-2">Aplicado en AMIGO. Paquete marcado <code>applied</code>.</div>`
    );
  }
  await refreshAmigoInboxPanel();
  const tgt =
    res.data?.job?.target_table ||
    (Array.isArray(res.data?.package?.amigo_keys) ? res.data.package.amigo_keys[0] : "c_denue");
  await runInboxMartinReconcile(tgt);
}

async function refreshAmigoInboxPanel() {
  const statusBody = document.getElementById("amigoInboxStatusBody");
  const tbody = document.getElementById("amigoInboxPackagesBody");
  if (statusBody) statusBody.innerHTML = `<p class="text-muted mb-0">Cargando…</p>`;
  if (tbody) tbody.innerHTML = `<tr><td colspan="5" class="text-muted px-3">Cargando…</td></tr>`;

  const [st, pk] = await Promise.all([
    adminFetch("/api/admin/amigo-inbox/status"),
    adminFetch("/api/admin/amigo-inbox/packages?limit=50"),
  ]);
  if (st.networkError || pk.networkError) {
    if (statusBody) {
      statusBody.innerHTML = `<p class="text-danger mb-0">No se pudo contactar al API.</p>`;
    }
    return;
  }
  renderStatus(st.data || {});
  renderPackages(pk.data || {});
}

/**
 * @param {HTMLElement} mountEl
 * @param {number} [mountToken]
 */
export async function mountAmigoInboxStudioV2(mountEl, mountToken) {
  if (!mountEl) return;
  stopPoll();
  activePackageId = null;
  activeJobId = null;
  mountEl.innerHTML = renderShell();
  staleCheck(mountToken);
  document.getElementById("amigoInboxRefreshBtn")?.addEventListener("click", () => {
    void refreshAmigoInboxPanel();
  });
  await refreshAmigoInboxPanel();
  staleCheck(mountToken);
}

export function teardownAmigoInboxStudioV2() {
  stopPoll();
  activePackageId = null;
  activeJobId = null;
}
