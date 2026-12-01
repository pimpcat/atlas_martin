/**
 * Vigencia de insumos — módulo nativo en shell v2.
 */
import { staleCheck } from "../shell/mountGuard.js";
import { loadStudioAppModule } from "../shell/studioAppLoader.js";

export const VIEW_ID = "vigencia";

export const VIEW_META = {
  id: VIEW_ID,
  title: "Vigencia de insumos",
  subtitle: "Temporalidad de fuentes, revisiones y ediciones",
  navActiveId: "vigencia",
};

/** @type {string|null} */
let _htmlCache = null;
/** @type {Promise<string>|null} */
let _htmlPromise = null;
/** @type {Promise<object>|null} */
let _modPromise = null;
/** @type {object|null} */
let _mod = null;

const LOADING_HTML = `<div class="gs2-studio-module gs2-studio-vigencia p-3" aria-busy="true" aria-live="polite">
  <p class="gs2-card__sub mb-0">Cargando Vigencia de insumos…</p>
</div>`;

function fetchVigenciaHtml() {
  if (_htmlCache) return Promise.resolve(_htmlCache);
  if (_htmlPromise) return _htmlPromise;
  // Relativo a grosig-studio-v2.html (atlas_gro/), igual que indicators/backup/…
  // No usar import.meta.url: el módulo vive en studio-v2/js/vigencia/.
  _htmlPromise = fetch("./vigencia-studio.html", { cache: "no-store" })
    .then(async (res) => {
      if (!res.ok) throw new Error("No se pudo cargar el panel de Vigencia de insumos");
      const html = await res.text();
      _htmlCache = html;
      return html;
    })
    .catch((err) => {
      _htmlPromise = null;
      throw err;
    });
  return _htmlPromise;
}

function loadVigenciaApp() {
  if (!_modPromise) {
    _modPromise = loadStudioAppModule(
      "../../../js/vigenciaStudioApp.js",
      ["bindVigenciaStudioUi", "enterVigenciaStudioDashboard", "teardownVigenciaStudioUi"],
      import.meta,
    )
      .then((mod) => {
        _mod = mod;
        return mod;
      })
      .catch((err) => {
        _modPromise = null;
        _mod = null;
        throw err;
      });
  }
  return _modPromise;
}

/** Prefetch en idle para que el clic en el menú no espere red + parse. */
export function prefetchVigenciaStudioV2() {
  void fetchVigenciaHtml().catch(() => {});
  void loadVigenciaApp().catch(() => {});
}

/**
 * @param {HTMLElement} mountEl
 * @param {number} [mountToken]
 */
export async function mountVigenciaStudioV2(mountEl, mountToken) {
  if (!mountEl) return;

  // Feedback inmediato: el fetch+import+API puede tardar 1–3 s en frío.
  mountEl.innerHTML = LOADING_HTML;
  staleCheck(mountToken);

  const [html, mod] = await Promise.all([fetchVigenciaHtml(), loadVigenciaApp()]);
  staleCheck(mountToken);

  const doc = new DOMParser().parseFromString(html, "text/html");
  const dashboard = doc.querySelector("#vgDashboard");
  if (!dashboard) throw new Error("Estructura de Vigencia Studio no encontrada");

  mountEl.innerHTML = "";
  staleCheck(mountToken);
  const wrap = document.createElement("div");
  wrap.className =
    "gs2-studio-module gs2-studio-vigencia indicators-studio-page visor-studio-page";

  // En v2 la sesión ya está; omitimos login y la nav legacy del HTML.
  const skip = new Set(["vgStudioNav"]);
  for (const child of [...dashboard.children]) {
    if (child.id && skip.has(child.id)) continue;
    wrap.appendChild(document.importNode(child, true));
  }
  mountEl.appendChild(wrap);

  mod.bindVigenciaStudioUi();
  await mod.enterVigenciaStudioDashboard();
  staleCheck(mountToken);
}

export function teardownVigenciaStudioV2() {
  try {
    _mod?.teardownVigenciaStudioUi?.();
  } catch {
    /* ignore */
  }
}
