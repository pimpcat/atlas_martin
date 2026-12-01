/**
 * Visor geográfico — acceso al mapa, catálogo de capas y análisis espacial.
 */
import { staleCheck } from "../shell/mountGuard.js";
import {
  VISOR_CATALOG_ACTIONS_HTML,
  bindVisorCatalogStudioActions,
  initVisorCatalogStudioShell,
  teardownVisorCatalogStudioShell,
} from "./visorCatalogStudioShell.js";
import { mountVisorAnalysisStudio, teardownVisorAnalysisStudio } from "./visorAnalysisStudio.js";
import { mountVisorBasemapsStudio, teardownVisorBasemapsStudio } from "./visorBasemapsStudio.js";

export const VIEW_ID = "visor";

export const VIEW_META = {
  id: VIEW_ID,
  title: "Visor geográfico",
  subtitle: "Mapa interactivo, shapefiles, publicación de capas y análisis espacial",
  navActiveId: "visor",
};

const PANEL_HTML = `
<div class="gs2-studio-module gs2-studio-visor">
  <div class="gs2-studio-module__actions d-flex flex-wrap gap-2 align-items-center">
    <a class="gs2-btn gs2-btn--primary gs2-btn--sm" href="./index.html?visor=1" target="_blank" rel="noopener noreferrer">Abrir visor en el mapa</a>
    <span class="flex-grow-1"></span>
    <button type="button" class="gs2-btn gs2-btn--primary gs2-btn--sm" data-visor-tab="catalog">Catálogo de capas</button>
    <button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm" data-visor-tab="analysis">Análisis espacial</button>
    <button type="button" class="gs2-btn gs2-btn--secondary gs2-btn--sm" data-visor-tab="basemaps">Mapas base</button>
  </div>
  <div data-visor-pane="catalog">
    ${VISOR_CATALOG_ACTIONS_HTML}
    <p class="gs2-card__sub gs2-studio-visor-map-note mb-0">
      Desde el mapa del Atlas también puede publicar capas y subir shapefiles (panel de capas, iconos de administrador).
      Los cambios del catálogo aplican en ambos lugares.
    </p>
  </div>
  <div data-visor-pane="analysis" class="d-none" style="max-height: calc(100vh - 150px); overflow-y: auto; padding-right: 0.25rem;"></div>
  <div data-visor-pane="basemaps" class="d-none" style="max-height: calc(100vh - 150px); overflow-y: auto; padding-right: 0.25rem;"></div>
</div>
`;

/**
 * @param {HTMLElement} mountEl
 * @param {number} [mountToken]
 */
export async function mountVisorStudioV2(mountEl, mountToken) {
  if (!mountEl) return;
  staleCheck(mountToken);
  mountEl.innerHTML = PANEL_HTML;
  staleCheck(mountToken);
  initVisorCatalogStudioShell();
  bindVisorCatalogStudioActions(mountEl);

  let analysisMounted = false;
  let basemapsMounted = false;
  const showTab = (tab) => {
    mountEl.querySelectorAll("[data-visor-tab]").forEach((b) => {
      const active = b.dataset.visorTab === tab;
      b.classList.toggle("gs2-btn--primary", active);
      b.classList.toggle("gs2-btn--secondary", !active);
    });
    mountEl.querySelectorAll("[data-visor-pane]").forEach((p) => {
      p.classList.toggle("d-none", p.dataset.visorPane !== tab);
    });
    if (tab === "analysis" && !analysisMounted) {
      analysisMounted = true;
      void mountVisorAnalysisStudio(mountEl.querySelector('[data-visor-pane="analysis"]'));
    }
    if (tab === "basemaps" && !basemapsMounted) {
      basemapsMounted = true;
      void mountVisorBasemapsStudio(mountEl.querySelector('[data-visor-pane="basemaps"]'));
    }
  };
  mountEl.querySelectorAll("[data-visor-tab]").forEach((b) => {
    b.addEventListener("click", () => showTab(b.dataset.visorTab));
  });
  const initialTab = new URLSearchParams(window.location.search).get("tab");
  if (initialTab === "analysis" || initialTab === "basemaps") showTab(initialTab);
  staleCheck(mountToken);
}

export function teardownVisorStudioV2() {
  teardownVisorCatalogStudioShell();
  teardownVisorAnalysisStudio();
  teardownVisorBasemapsStudio();
}
