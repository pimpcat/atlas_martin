/**
 * Cliente GroSIG INV Engine (opcional).
 * Solo muestra geo_inv_viv si GET /api/inv/health responde OK y hay geo.c_inv
 * en la instancia resuelta (cve_ent / middleware).
 */
import { apiUrl } from "./atlasConfig.js";

let _enabled = false;
let _probed = false;
let _health = null;

export function isInvEngineEnabled() {
  return _enabled;
}

export function getInvHealth() {
  return _health;
}

/**
 * @param {{ force?: boolean }} [opts]
 */
export async function probeInvEngine(opts = {}) {
  const force = Boolean(opts.force);
  if (_probed && !force) return _enabled;
  _probed = true;
  try {
    const res = await fetch(apiUrl("/api/inv/health"), {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: force ? "no-store" : "default",
    });
    if (!res.ok) {
      _enabled = false;
      _health = null;
      return false;
    }
    const data = await res.json();
    _health = data;
    // Sin capa espacial en la instancia → no ofrecer el módulo.
    _enabled =
      Boolean(data?.enabled) &&
      data?.engine === "grosig-inv" &&
      data?.c_inv_ok !== false;
    return _enabled;
  } catch {
    _enabled = false;
    _health = null;
    return false;
  }
}

export function resetInvEngineProbe() {
  _probed = false;
  _enabled = false;
  _health = null;
}
