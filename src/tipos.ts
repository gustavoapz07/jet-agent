// Tipos que comparten el agente y el panel.

/** Lo que Cloudflare le pasa al agente (wrangler.jsonc + Secrets). */
export interface EnvAgente {
  DB: D1Database;
  /** La contraseña del panel. */
  CLAVE_PANEL?: string;
  /** Con esta clave se cifra lo que se guarda desde el panel. Si no está, se usa CLAVE_PANEL. */
  CLAVE_CONFIG?: string;
  // Opcionales: si están en los Secrets, mandan sobre lo que se guardó en el panel
  IG_ACCESS_TOKEN?: string;
  IG_APP_SECRET?: string;
  VERIFY_TOKEN?: string;
}

/** La configuración ya resuelta (Secrets → panel → variables → valor por defecto). */
export interface Valores {
  IG_ACCESS_TOKEN?: string;
  IG_APP_SECRET?: string;
  VERIFY_TOKEN?: string;
  META_APP_ID?: string;
  IG_USER_ID?: string;
  IG_USERNAME?: string;
  PAGE_ID?: string;
  GRAPH_HOST?: string;
  GRAPH_VERSION?: string;
  DRY_RUN?: string;
  UTC_OFFSET_HORAS?: string;
  URL_AGENTE?: string;
  RETENCION_DIAS?: string;
}

/** El env de Cloudflare con la configuración encima: es lo que usa casi todo el código. */
export type EnvConConfig = Omit<EnvAgente, keyof Valores> & Valores;

export type Estado = "pendiente" | "activa" | "pausada";
export type Tipo = "reel" | "carrusel" | "otro";
export type Canal = "comentario" | "dm";

/** Una fila de la tabla `reglas`, tal cual sale de D1. */
export interface FilaRegla {
  id: number;
  pieza: string;
  tipo: Tipo;
  carpeta: string | null;
  estado: Estado;
  palabras: string;
  media_id: string | null;
  media_permalink: string | null;
  en_comentarios: number;
  en_dms: number;
  respuestas_publicas: string;
  mensajes: string;
  notas: string | null;
  creado: string;
  actualizado: string;
}

/** Una pieza con su automatización, ya lista para usar. */
export interface Regla {
  id: number;
  pieza: string;
  tipo: Tipo;
  carpeta: string | null;
  estado: Estado;
  palabras: string[];
  mediaId: string | null;
  mediaPermalink: string | null;
  enComentarios: boolean;
  enDMs: boolean;
  respuestasPublicas: string[];
  mensajes: string[];
  notas: string;
  creado: string;
  actualizado: string;
}

export interface Post {
  id: string;
  caption: string;
  tipo: "reel" | "carrusel" | "post";
  miniatura: string | null;
  permalink: string;
  fecha: string;
}

export interface CuentaInstagram {
  id: string;
  username: string | null;
  foto: string | null;
  pageId: string | null;
  pagina: string | null;
}

export type Origen = "cloudflare" | "panel" | "defecto" | null;

/** Lo que el panel puede ver de la configuración (los secretos nunca salen completos). */
export interface EstadoConfig {
  ok: true;
  puedeGuardarSecretos: boolean;
  token: { cargado: boolean; final: string | null; origen: Origen };
  secretoApp: { cargado: boolean; final: string | null; origen: Origen };
  verifyToken: { valor: string | null; origen: Origen };
  appId: string;
  cuenta: { id: string; username: string | null; pageId: string | null } | null;
  graphHost: string;
  dryRun: boolean;
  utcOffset: number;
  urlAgente: string | null;
  retencionDias: number;
  /** Solo la pone el panel, cuando todavía no se ha guardado la dirección. */
  urlAgenteSugerida?: string;
}

export interface ResultadoPrueba {
  ok: true;
  host: string | null;
  cuentas: CuentaInstagram[];
  secretoApp: "ok" | "mal" | null;
  permisosFaltantes: string[];
  avisos: string[];
}

export interface ResultadoWebhook {
  ok: true;
  /** true si salieron todos los pasos */
  completo: boolean;
  pasos: { paso: string; ok: boolean; detalle: string | null }[];
}

export type Fallo = { ok: false; error: string };

// ---------- Lo que devuelve la API del panel ----------

export interface Estadisticas {
  total: number;
  comentarios: number;
  dms: number;
  errores: number;
  semana: number;
  ultima: string | null;
  /** Respuestas por día de los últimos 7 días, del más viejo a hoy. */
  serie7: number[];
}
export type ReglaConStats = Regla & { stats: Estadisticas };

export interface DiaResumen {
  dia: string;
  total: number;
  errores: number;
}

export interface FilaActividad {
  id: number;
  fecha: string;
  regla_id: number | null;
  canal: Canal;
  usuario: string | null;
  usuario_id: string | null;
  texto: string | null;
  /** "prueba": en modo prueba, no se le mandó nada a Meta */
  resultado: "ok" | "error" | "prueba";
  detalle: string | null;
  pieza: string | null;
  palabras: string | null;
}
