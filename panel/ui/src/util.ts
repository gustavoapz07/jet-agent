// Utilidades de la interfaz.

export { bytes, MAX_BYTES_DM, normalizar, tienePalabra } from "../../../src/normalizar";

export const vibrar = (patron: number | number[] = 8) => {
  try {
    navigator.vibrate?.(patron);
  } catch {}
};

/** Las fechas de D1 vienen en UTC sin la Z: "2026-11-27 18:00:00". */
const fecha = (f: string) => new Date(f.replace(" ", "T") + "Z");

export function haceCuanto(fechaSql: string | null) {
  if (!fechaSql) return "";
  const s = Math.max(0, (Date.now() - fecha(fechaSql).getTime()) / 1000);
  if (s < 60) return "recién";
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  const d = Math.floor(s / 86400);
  return d === 1 ? "ayer" : `hace ${d} días`;
}

export const horaLocal = (f: string) => fecha(f).toLocaleTimeString("es", { hour: "numeric", minute: "2-digit" });

export function etiquetaDia(f: string) {
  const d = fecha(f);
  const hoy = new Date();
  const ayer = new Date(Date.now() - 86400000);
  if (d.toDateString() === hoy.toDateString()) return "Hoy";
  if (d.toDateString() === ayer.toDateString()) return "Ayer";
  return d.toLocaleDateString("es", { weekday: "long", day: "numeric", month: "short" });
}

/** "2026-11-27" → "27 nov" */
export const diaCorto = (dia: string) => new Date(dia + "T12:00:00").toLocaleDateString("es", { day: "numeric", month: "short" });

export const iniciales = (u: string | null) => (String(u || "?").replace(/^@/, "").match(/[a-z0-9]/i)?.[0] || "?").toUpperCase();

export function colorDe(u: string | null) {
  const c = ["#0066CC", "#24262E", "#1D4F8A", "#3A3D47"];
  let h = 0;
  for (const ch of String(u)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return c[h % c.length];
}

export const plural = (n: number, uno: string, varios = uno + "s") => `${n} ${n === 1 ? uno : varios}`;
