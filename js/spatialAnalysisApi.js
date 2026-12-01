/**
 * Cliente HTTP — Análisis espacial dinámico (FastAPI / PostGIS).
 *
 * Endpoints:
 *   GET  /api/analisis/capas
 *   POST /api/analisis/capas-intersectantes
 *   GET  /api/capas/{tabla}/columnas
 *   POST /api/analisis/dinamico
 */
import { apiUrl } from "./atlasConfig.js";

const API_CAPAS_URL = apiUrl("/api/analisis/capas");
const API_CAPAS_INTERSECT_URL = apiUrl("/api/analisis/capas-intersectantes");
const API_COLUMNAS_URL = (tabla) => apiUrl(`/api/capas/${encodeURIComponent(tabla)}/columnas`);
const API_ANALISIS_URL = apiUrl("/api/analisis/dinamico");
const API_EXPORT_URL = apiUrl("/api/analisis/export");

async function parseJsonResponse(res) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.detail ?? data;
    let msg =
      (typeof detail === "object" && detail !== null && detail.message) ||
      (typeof detail === "object" && detail !== null && detail.error) ||
      data.message ||
      res.statusText;
    if (typeof detail === "string" && detail) msg = detail;
    if (res.status === 404) {
      msg =
        "El API de análisis espacial no responde (404). Reinicie el contenedor FastAPI: docker compose restart api_backend";
    }
    throw new Error(String(msg));
  }
  return data;
}

/** Capas habilitadas para el menú desplegable (paso 1). Sin PostGIS: solo catálogo. */
export async function fetchCapasAnalisis() {
  const res = await fetch(API_CAPAS_URL, { headers: { Accept: "application/json" } });
  const data = await parseJsonResponse(res);
  if (!data.ok) throw new Error(data.message || "No se pudieron cargar las capas.");
  return data.capas || [];
}

/**
 * Capas INV/ITER con registros dentro del polígono.
 * @param {{ geojson: object, cve_mun?: string|null }} payload
 */
export async function fetchCapasIntersectantes(payload) {
  const res = await fetch(API_CAPAS_INTERSECT_URL, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonResponse(res);
  if (!data.ok) throw new Error(data.message || "No se pudo comprobar la intersección.");
  return data.capas || [];
}

/** Columnas numéricas descubiertas vía information_schema (paso 2). */
export async function fetchColumnasCapa(tabla) {
  const res = await fetch(API_COLUMNAS_URL(tabla), { headers: { Accept: "application/json" } });
  const data = await parseJsonResponse(res);
  if (!data.ok) throw new Error(data.message || "No se pudieron cargar las columnas.");
  return data.columnas || [];
}

/**
 * Ejecuta agregación espacial (paso 4).
 * @param {{ tabla: string, campos_elegidos: string[], geojson: object, cve_mun?: string|null }} payload
 */
export async function ejecutarAnalisisDinamico(payload) {
  const res = await fetch(API_ANALISIS_URL, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

/**
 * Descarga Excel generado en backend (openpyxl) a partir del resultado del modal.
 * @param {object} resultado
 */
export async function downloadAnalisisExcel(resultado) {
  const res = await fetch(API_EXPORT_URL, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ resultado }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const detail = data.detail ?? data;
    const msg =
      (typeof detail === "object" && detail?.message) ||
      data.message ||
      res.statusText ||
      "No se pudo exportar.";
    throw new Error(String(msg));
  }
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") || "";
  const m = /filename="?([^"]+)"?/i.exec(cd);
  const filename = m?.[1] || `analisis_espacial_${new Date().toISOString().slice(0, 10)}.xlsx`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
