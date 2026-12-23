// La entrada al panel: una sola contraseña (el secreto CLAVE_PANEL) y una cookie firmada.
//
// La firma de la cookie sale de la contraseña: si la cambias en Cloudflare, se cierran todas las sesiones.

import { hmacHex } from "../../src/webhook";
import type { EnvPanel } from "./tipos";

export const LARGO_MINIMO = 12;
export const DIAS_SESION = 30;
const MAX_INTENTOS = 5;
const ESPERA_SEG = 15 * 60;

const ahora = () => Math.floor(Date.now() / 1000);

/** Por qué no se puede entrar todavía, o null si la contraseña está bien puesta. */
export function problemaClave(env: EnvPanel): "falta" | "corta" | null {
  if (!env.CLAVE_PANEL) return "falta";
  return env.CLAVE_PANEL.length < LARGO_MINIMO ? "corta" : null;
}

/** Compara en tiempo constante (sobre un hash, así tampoco se nota el largo). */
async function iguales(a: string, b: string) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  return crypto.subtle.timingSafeEqual(x, y);
}

export const claveCorrecta = (env: EnvPanel, clave: string) =>
  problemaClave(env) ? Promise.resolve(false) : iguales(clave, env.CLAVE_PANEL!);

const firmar = (env: EnvPanel, vence: string) => hmacHex(env.CLAVE_PANEL!, `sesion:v1:${vence}`);

export async function crearSesion(env: EnvPanel) {
  const vence = String(ahora() + DIAS_SESION * 86400);
  return `${vence}.${await firmar(env, vence)}`;
}

export async function sesionValida(env: EnvPanel, cookie: string | undefined) {
  if (!cookie || problemaClave(env)) return false;
  const [vence, firma, ...resto] = cookie.split(".");
  if (!firma || resto.length || !/^\d{1,12}$/.test(vence) || Number(vence) < ahora()) return false;
  return iguales(firma, await firmar(env, vence));
}

// ---------- Límite de intentos ----------

/** Quien tiene IPv6 suele tener una red /64 entera, así que se cuenta por red y no por dirección. */
export function redDe(ip: string) {
  if (!ip.includes(":")) return ip;
  const [inicio, fin] = ip.split("::");
  const a = inicio ? inicio.split(":") : [];
  const b = fin ? fin.split(":") : [];
  const grupos = fin === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return grupos.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "").toLowerCase()).join(":");
}

export const huellaDe = (env: EnvPanel, ip: string) => hmacHex(env.CLAVE_PANEL!, `ip:${redDe(ip)}`);

/**
 * Anota el intento ANTES de revisar la contraseña (en una sola sentencia, así muchos pedidos a la vez
 * no se cuelan) y dice cuántos segundos hay que esperar. 0 = puede intentar.
 */
export async function anotarIntento(db: D1Database, huella: string) {
  const t = ahora();
  const f = await db
    .prepare(
      "INSERT INTO intentos (huella, cantidad, vence) VALUES (?1, 1, ?2) ON CONFLICT(huella) DO UPDATE SET " +
        "cantidad = CASE WHEN vence <= ?3 THEN 1 ELSE cantidad + 1 END, " +
        "vence = CASE WHEN vence <= ?3 THEN ?2 ELSE vence END RETURNING cantidad, vence"
    )
    .bind(huella, t + ESPERA_SEG, t)
    .first<{ cantidad: number; vence: number }>();
  if (!f) throw new Error("No se pudo revisar el límite de intentos");
  return f.cantidad > MAX_INTENTOS ? Math.max(1, f.vence - t) : 0;
}

export const olvidarIntentos = (db: D1Database, huella: string) => db.prepare("DELETE FROM intentos WHERE huella = ?").bind(huella).run();
