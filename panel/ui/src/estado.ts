// Estado compartido de la interfaz (signals): lo leen varias vistas y hojas a la vez.

import { signal } from "@preact/signals";
import { api, type DiaResumen, type EstadoConfig, type Post, type ReglaConStats } from "./api";

export type Vista = "piezas" | "actividad";

/** null mientras se pregunta. */
export const sesion = signal<"dentro" | "fuera" | null>(null);
export const errorSesion = signal<string | null>(null);
export const problemaClave = signal<"falta" | "corta" | null>(null);

export const reglas = signal<ReglaConStats[] | null>(null);
export const errorReglas = signal<string | null>(null);
export const resumen = signal<DiaResumen[] | null>(null);
export const posts = signal<Post[] | null>(null);
export const config = signal<EstadoConfig | null>(null);
export const vista = signal<Vista>(location.hash === "#actividad" ? "actividad" : "piezas");

// Qué hoja está abierta (y con qué pieza)
export const editando = signal<{ abierta: boolean; regla: ReglaConStats | null; n: number }>({ abierta: false, regla: null, n: 0 });
export const activando = signal<{ abierta: boolean; regla: ReglaConStats | null; n: number }>({ abierta: false, regla: null, n: 0 });
export const probando = signal(false);
export const configurando = signal(false);

export function abrirEditor(regla: ReglaConStats | null = null) {
  editando.value = { abierta: true, regla, n: editando.value.n + 1 };
}
export function abrirActivar(regla: ReglaConStats) {
  activando.value = { abierta: true, regla, n: activando.value.n + 1 };
}

// ---------- Aviso (toast) ----------

export interface Aviso {
  texto: string;
  tipo?: "error";
  accion?: string;
  alAccion?: () => void;
  n: number;
}
export const aviso = signal<Aviso | null>(null);
let timerAviso: ReturnType<typeof setTimeout> | undefined;

export function avisar(texto: string, opciones: Omit<Aviso, "texto" | "n"> & { ms?: number } = {}) {
  const { ms, ...resto } = opciones;
  aviso.value = { texto, ...resto, n: (aviso.value?.n ?? 0) + 1 };
  clearTimeout(timerAviso);
  timerAviso = setTimeout(() => (aviso.value = null), ms || (resto.accion || resto.tipo === "error" ? 5000 : 2200));
}
export const avisarError = (e: unknown) => avisar(e instanceof Error ? e.message : String(e), { tipo: "error" });

// ---------- Cargas ----------

export async function cargarReglas() {
  try {
    reglas.value = await api.reglas();
    errorReglas.value = null;
  } catch (e) {
    errorReglas.value = e instanceof Error ? e.message : String(e);
  }
}

export async function cargarResumen() {
  try {
    resumen.value = (await api.resumen()).dias;
  } catch {}
}

let promesaPosts: Promise<Post[]> | null = null;
/** Los posts se piden una vez y se reusan (las miniaturas, el selector del editor y el de «Ya la subí»). */
export function cargarPosts(): Promise<Post[]> {
  promesaPosts ??= api
    .posts(30)
    .then((r) => (posts.value = r.posts))
    .catch((e) => {
      promesaPosts = null;
      posts.value ??= [];
      throw e;
    });
  return promesaPosts;
}
export function olvidarPosts() {
  promesaPosts = null;
  posts.value = null;
}

export async function cargarConfig() {
  config.value = await api.config();
  return config.value;
}

export const postPorId = (id: string | null) => (id ? posts.value?.find((p) => p.id === id) : undefined);
