// Pedidos a la API del panel (panel/worker). Los tipos son los mismos que usa el Worker.

import type {
  DiaResumen,
  EstadoConfig,
  FilaActividad,
  Post,
  ReglaConStats,
  ResultadoPrueba,
  ResultadoWebhook,
} from "../../../src/tipos";
import { sesion } from "./estado";

export type { DiaResumen, EstadoConfig, FilaActividad, Post, ReglaConStats, ResultadoPrueba, ResultadoWebhook };

/** Lo que manda el editor al guardar una pieza. */
export type DatosPieza = Pick<
  ReglaConStats,
  "pieza" | "tipo" | "estado" | "palabras" | "mediaId" | "mediaPermalink" | "enComentarios" | "enDMs" | "mensajes" | "respuestasPublicas" | "notas" | "carpeta"
>;

export interface DatosConfigForm {
  appId?: string;
  secretoApp?: string;
  token?: string;
  urlAgente?: string;
  dryRun?: boolean;
  utcOffset?: number;
  retencionDias?: number;
  cuenta?: { id: string; username: string | null; pageId: string | null } | null;
  graphHost?: string;
}

async function pedir<T>(ruta: string, opciones: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch("/api/" + ruta, {
    method: opciones.method,
    headers: { "content-type": "application/json", "x-panel": "1" },
    body: opciones.body !== undefined ? JSON.stringify(opciones.body) : undefined,
  });
  const datos = await r.json().catch(() => ({}));
  // La sesión se venció o cambió la contraseña: vuelve a la entrada
  if (r.status === 401 && ruta !== "sesion") sesion.value = "fuera";
  if (!r.ok || datos?.ok === false) throw new Error(datos?.error || `Algo falló (${r.status})`);
  return datos as T;
}

export const api = {
  sesion: () => pedir<{ dentro: boolean; problema: "falta" | "corta" | null }>("sesion"),
  entrar: (clave: string) => pedir<{ ok: true }>("sesion", { method: "POST", body: { clave } }),
  salir: () => pedir<{ ok: true }>("sesion", { method: "DELETE" }),
  resumen: () => pedir<{ dias: DiaResumen[] }>("resumen"),
  reglas: () => pedir<ReglaConStats[]>("reglas"),
  crear: (d: DatosPieza) => pedir<{ ok: true; id: number }>("reglas", { method: "POST", body: d }),
  editar: (id: number, d: DatosPieza) => pedir<{ ok: true; id: number }>(`reglas/${id}`, { method: "PUT", body: d }),
  borrar: (id: number) => pedir<{ ok: true }>(`reglas/${id}`, { method: "DELETE" }),
  estado: (id: number, estado: ReglaConStats["estado"]) => pedir<{ ok: true }>(`reglas/${id}/estado`, { method: "POST", body: { estado } }),
  posts: (limite = 30) => pedir<{ ok: true; posts: Post[] }>(`posts?limite=${limite}`),
  actividad: (regla?: string) => pedir<FilaActividad[]>(`actividad?limite=100${regla ? "&regla=" + regla : ""}`),
  config: () => pedir<EstadoConfig>("config"),
  guardarConfig: (d: DatosConfigForm) => pedir<EstadoConfig>("config", { method: "PUT", body: d }),
  probarConexion: () => pedir<ResultadoPrueba>("config/probar", { method: "POST" }),
  generarVerifyToken: () => pedir<EstadoConfig>("config/verify-token", { method: "POST" }),
  conectarWebhook: () => pedir<ResultadoWebhook>("config/webhook", { method: "POST" }),
  usarCuenta: (id: string) => pedir<EstadoConfig>("config/cuenta", { method: "POST", body: { id } }),
};
