/**
 * GroSIG Studio v2 es la única interfaz administrativa.
 * Los hubs legacy (grosig-studio.html, nodo-studio.html) solo redirigen al shell v2
 * para no romper marcadores ni enlaces antiguos.
 */
import { apiUrl } from "./atlasConfig.js";

const V2 = {
  grosig: "./grosig-studio-v2.html",
  nodo: "./grosig-studio-v2.html?view=nodo",
};

function isV2Path(kind) {
  const path = window.location.pathname || "";
  if (kind === "grosig") return path.includes("grosig-studio-v2");
  if (path.includes("nodo-studio-v2")) return true;
  if (path.includes("grosig-studio-v2")) {
    return (new URLSearchParams(window.location.search).get("view") || "") === "nodo";
  }
  return false;
}

/** Parámetros de la URL original sin el antiguo escape ?ui=legacy|v2. */
function forwardedSearch(target) {
  const params = new URLSearchParams(window.location.search);
  params.delete("ui");
  const targetParams = new URL(target, window.location.href).searchParams;
  for (const key of targetParams.keys()) params.delete(key);
  const rest = params.toString();
  if (!rest) return "";
  return (target.includes("?") ? "&" : "?") + rest;
}

export async function fetchStudioUiConfig() {
  try {
    const res = await fetch(apiUrl("/api/grosig/studio-ui-config"), {
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.ok ? data : null;
  } catch {
    return null;
  }
}

/**
 * @param {"grosig"|"nodo"} kind
 */
export async function applyStudioUiGate(kind) {
  if (!isV2Path(kind)) {
    window.location.replace(V2[kind] + forwardedSearch(V2[kind]));
    return null;
  }
  return { mode: "v2", kind };
}
