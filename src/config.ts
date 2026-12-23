// Configuración del agente: se guarda en la tabla `config` y se maneja desde el panel.
//
// Orden de prioridad:
//   - Secretos (token, clave de la app, token de verificación): manda lo que esté en los Secrets
//     de Cloudflare; si no hay nada ahí, se usa lo que guardaste en el panel.
//   - Lo demás (cuenta, modo prueba, zona horaria...): manda el panel; si está vacío, las variables
//     de wrangler.jsonc; si tampoco, el valor por defecto.
//
// Los secretos que vienen del panel se guardan cifrados (AES-GCM) con CLAVE_CONFIG o,
// si no existe (instalación con el botón), con la contraseña del panel.

import type { EnvAgente, EnvConConfig, Origen, Valores } from "./tipos";

type Campo = { clave: string; secreto?: boolean; defecto?: string };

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
  // 0 = guardar la actividad para siempre
  RETENCION_DIAS: { clave: "retencion_dias", defecto: "180" },
} satisfies Record<keyof Valores, Campo>;

export type NombreCampo = keyof typeof CAMPOS;
type Datos = { valores: Valores; origen: Record<NombreCampo, Origen> };

const TTL_MS = 5000;
let cache: { vence: number; datos: Datos } | null = null;

export function olvidarConfig() {
  cache = null;
}

/** Devuelve el env con la configuración encima (env.IG_ACCESS_TOKEN, etc.). */
export async function conConfig<E extends EnvAgente>(env: E, { fresca = false } = {}): Promise<E & EnvConConfig> {
  const { valores } = await leerConfig(env, { fresca });
  return { ...env, ...valores };
}

/** valores: lo que usa el código. origen: de dónde salió cada uno. */
export async function leerConfig(env: EnvAgente, { fresca = false } = {}): Promise<Datos> {
  if (!fresca && cache && cache.vence > Date.now()) return cache.datos;

  const filas = await leerFilas(env);
  const valores: Valores = {};
  const origen = {} as Record<NombreCampo, Origen>;
  const deEntorno = env as unknown as Record<string, unknown>;
  for (const [nombre, c] of Object.entries(CAMPOS) as [NombreCampo, Campo][]) {
    const crudo = deEntorno[nombre];
    const deEnv = crudo !== undefined && crudo !== null && String(crudo).trim() !== "" ? String(crudo) : null;
    let deBase: string | null = filas[c.clave] ?? null;
    if (deBase !== null && c.secreto) deBase = await descifrar(env, deBase);
    if (deBase === "") deBase = null;

    let v: string | undefined;
    let o: Origen;
    if (c.secreto && deEnv !== null) [v, o] = [deEnv, "cloudflare"];
    else if (deBase !== null) [v, o] = [deBase, "panel"];
    else if (deEnv !== null) [v, o] = [deEnv, "cloudflare"];
    else if (c.defecto !== undefined) [v, o] = [c.defecto, "defecto"];
    else [v, o] = [undefined, null];
    valores[nombre] = v;
    origen[nombre] = o;
  }
  const datos = { valores, origen };
  cache = { vence: Date.now() + TTL_MS, datos };
  return datos;
}

async function leerFilas(env: EnvAgente): Promise<Record<string, string | null>> {
  try {
    const { results } = await env.DB.prepare("SELECT clave, valor FROM config").all<{ clave: string; valor: string | null }>();
    return Object.fromEntries(results.map((f) => [f.clave, f.valor]));
  } catch {
    return {}; // la tabla todavía no existe (falta la migración 0002)
  }
}

/** cambios: { NOMBRE: "valor" | null }  (null = borrar lo guardado en el panel) */
export async function guardarConfig(env: EnvAgente, cambios: Partial<Record<NombreCampo, string | null>>) {
  const sentencias: D1PreparedStatement[] = [];
  for (const [nombre, valor] of Object.entries(cambios)) {
    const c: Campo | undefined = CAMPOS[nombre as NombreCampo];
    if (!c) throw new Error(`Campo desconocido: ${nombre}`);
    if (valor === null || valor === undefined) {
      sentencias.push(env.DB.prepare("DELETE FROM config WHERE clave = ?").bind(c.clave));
      continue;
    }
    let v = String(valor).trim();
    if (c.secreto) {
      const clave = claveCifrado(env);
      if (!clave) throw new Error("Falta CLAVE_PANEL en los Secrets de Cloudflare, sin ella no se pueden guardar claves desde el panel.");
      v = await cifrar(clave, v);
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

export const claveCifrado = (env: EnvAgente) => env.CLAVE_CONFIG || (env.CLAVE_PANEL ? `config:${env.CLAVE_PANEL}` : null);

async function llave(clave: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(clave));
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function cifrar(clave: string, texto: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const datos = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await llave(clave), new TextEncoder().encode(texto));
  return `v1:${b64(iv)}:${b64(new Uint8Array(datos))}`;
}

async function descifrar(env: EnvAgente, guardado: string) {
  const clave = claveCifrado(env);
  if (!clave || !String(guardado).startsWith("v1:")) return null;
  try {
    const [, iv, datos] = guardado.split(":");
    const plano = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64(iv) }, await llave(clave), deB64(datos));
    return new TextDecoder().decode(plano);
  } catch {
    console.error("No se pudo descifrar un valor de la configuración: ¿cambió CLAVE_CONFIG o CLAVE_PANEL?");
    return null;
  }
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const deB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function aleatorio(bytes = 24) {
  return b64(crypto.getRandomValues(new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
