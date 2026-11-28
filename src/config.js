// Configuración del agente: se guarda en la tabla `config` y se maneja desde el panel.
//
// Orden de prioridad:
//   - Secretos (token, clave de la app, token de verificación): manda lo que esté en los Secrets
//     de Cloudflare; si no hay nada ahí, se usa lo que guardaste en el panel.
//   - Lo demás (cuenta, modo prueba, zona horaria...): manda el panel; si está vacío, las variables
//     de wrangler.jsonc; si tampoco, el valor por defecto.
//
// Los secretos que vienen del panel se guardan cifrados (AES-GCM) con CLAVE_CONFIG.

export const CAMPOS = {
  // nombre en el código     clave en la base     secreto?  por defecto
  IG_ACCESS_TOKEN: { clave: "ig_access_token", secreto: true },
  IG_APP_SECRET: { clave: "ig_app_secret", secreto: true },
  VERIFY_TOKEN: { clave: "verify_token", secreto: true },
  META_APP_ID: { clave: "meta_app_id" },
  IG_USER_ID: { clave: "ig_user_id" },
  IG_USERNAME: { clave: "ig_username" },
  PAGE_ID: { clave: "page_id" },
  GRAPH_HOST: { clave: "graph_host", defecto: "graph.facebook.com" },
  GRAPH_VERSION: { clave: "graph_version", defecto: "v23.0" },
  DRY_RUN: { clave: "dry_run", defecto: "true" },
  UTC_OFFSET_HORAS: { clave: "utc_offset", defecto: "-5" },
  URL_AGENTE: { clave: "url_agente" },
};

const TTL_MS = 5000;
let cache = null; // { vence, valores }

export function olvidarConfig() {
  cache = null;
}

// Devuelve el env con la configuración encima, para usarlo igual que antes (env.IG_ACCESS_TOKEN, etc.)
export async function conConfig(env, { fresca = false } = {}) {
  const { valores } = await leerConfig(env, { fresca });
  return { ...env, ...valores };
}

// valores: lo que usa el código. origen: de dónde salió cada uno ("cloudflare" | "panel" | "defecto" | null)
export async function leerConfig(env, { fresca = false } = {}) {
  if (!fresca && cache && cache.vence > Date.now()) return cache.datos;

  const filas = await leerFilas(env);
  const valores = {};
  const origen = {};
  for (const [nombre, c] of Object.entries(CAMPOS)) {
    const deEnv = env[nombre] !== undefined && env[nombre] !== null && String(env[nombre]).trim() !== "" ? String(env[nombre]) : null;
    let deBase = filas[c.clave] ?? null;
    if (deBase !== null && c.secreto) deBase = await descifrar(env, deBase);
    if (deBase === "") deBase = null;

    if (c.secreto && deEnv !== null) [valores[nombre], origen[nombre]] = [deEnv, "cloudflare"];
    else if (deBase !== null) [valores[nombre], origen[nombre]] = [deBase, "panel"];
    else if (deEnv !== null) [valores[nombre], origen[nombre]] = [deEnv, "cloudflare"];
    else if (c.defecto !== undefined) [valores[nombre], origen[nombre]] = [c.defecto, "defecto"];
    else [valores[nombre], origen[nombre]] = [undefined, null];
  }
  const datos = { valores, origen };
  cache = { vence: Date.now() + TTL_MS, datos };
  return datos;
}

async function leerFilas(env) {
  try {
    const { results } = await env.DB.prepare("SELECT clave, valor FROM config").all();
    return Object.fromEntries(results.map((f) => [f.clave, f.valor]));
  } catch {
    return {}; // la tabla todavía no existe (falta la migración 0002)
  }
}

// cambios: { NOMBRE: "valor" | null }  (null = borrar lo guardado en el panel)
export async function guardarConfig(env, cambios) {
  const sentencias = [];
  for (const [nombre, valor] of Object.entries(cambios)) {
    const c = CAMPOS[nombre];
    if (!c) throw new Error(`Campo desconocido: ${nombre}`);
    if (valor === null) {
      sentencias.push(env.DB.prepare("DELETE FROM config WHERE clave = ?").bind(c.clave));
      continue;
    }
    let v = String(valor).trim();
    if (c.secreto) {
      if (!env.CLAVE_CONFIG) throw new Error("Falta CLAVE_CONFIG en los Secrets de Cloudflare, sin ella no se pueden guardar claves desde el panel.");
      v = await cifrar(env, v);
    }
    sentencias.push(
      env.DB.prepare(
        "INSERT INTO config (clave, valor, actualizado) VALUES (?, ?, datetime('now')) " +
          "ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado = excluded.actualizado"
      ).bind(c.clave, v)
    );
  }
  if (sentencias.length) await env.DB.batch(sentencias);
  olvidarConfig();
}

// ---------- Cifrado ----------

async function llave(env) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(env.CLAVE_CONFIG));
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function cifrar(env, texto) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const datos = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await llave(env), new TextEncoder().encode(texto));
  return `v1:${b64(iv)}:${b64(new Uint8Array(datos))}`;
}

async function descifrar(env, guardado) {
  if (!env.CLAVE_CONFIG || !String(guardado).startsWith("v1:")) return null;
  try {
    const [, iv, datos] = guardado.split(":");
    const plano = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64(iv) }, await llave(env), deB64(datos));
    return new TextDecoder().decode(plano);
  } catch {
    console.error("No se pudo descifrar un valor de la configuración: ¿cambió CLAVE_CONFIG?");
    return null;
  }
}

const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function aleatorio(bytes = 24) {
  return b64(crypto.getRandomValues(new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
