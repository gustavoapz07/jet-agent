// Código compartido entre el agente (src/) y el panel (panel/worker/).

import { tienePalabra } from "./normalizar";
import type { Canal, EnvConConfig, FilaRegla, Regla } from "./tipos";

export { normalizar } from "./normalizar";

// ---------- Reglas ----------

export function filaARegla(f: FilaRegla): Regla {
  return {
    id: f.id,
    pieza: f.pieza,
    tipo: f.tipo,
    carpeta: f.carpeta,
    estado: f.estado,
    palabras: lista(f.palabras),
    mediaId: f.media_id || null,
    mediaPermalink: f.media_permalink || null,
    enComentarios: !!f.en_comentarios,
    enDMs: !!f.en_dms,
    respuestasPublicas: lista(f.respuestas_publicas),
    mensajes: lista(f.mensajes),
    notas: f.notas || "",
    creado: f.creado,
    actualizado: f.actualizado,
  };
}

function lista(t: string | null): string[] {
  try {
    const v: unknown = JSON.parse(t ?? "");
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

export async function reglasActivas(db: D1Database): Promise<Regla[]> {
  const { results } = await db.prepare("SELECT * FROM reglas WHERE estado = 'activa'").all<FilaRegla>();
  return results.map(filaARegla);
}

export function buscarRegla(reglas: Regla[], texto: string, canal: Canal, mediaId?: string | null): Regla | undefined {
  return reglas.find(
    (r) =>
      (canal === "comentario" ? r.enComentarios : r.enDMs) &&
      (!r.mediaId || canal !== "comentario" || String(r.mediaId) === String(mediaId)) &&
      tienePalabra(texto, r.palabras)
  );
}

// ---------- Graph API ----------

export interface RespuestaGraph<T = any> {
  ok: boolean;
  data: T;
  error?: string;
}

export async function graph<T = any>(
  env: Pick<EnvConConfig, "GRAPH_HOST" | "GRAPH_VERSION" | "DRY_RUN" | "IG_ACCESS_TOKEN">,
  method: "GET" | "POST",
  path: string,
  payload?: unknown
): Promise<RespuestaGraph<T>> {
  const url = `https://${env.GRAPH_HOST || "graph.facebook.com"}/${env.GRAPH_VERSION || "v23.0"}/${path}`;

  if (env.DRY_RUN === "true" && method !== "GET") {
    console.log(`[DRY_RUN] ${method} ${url}`, JSON.stringify(payload));
    return { ok: true, data: {} as T };
  }

  try {
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${env.IG_ACCESS_TOKEN}`,
        ...(payload ? { "Content-Type": "application/json" } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) console.error(`Graph API ${res.status} en ${path.split("?")[0]}:`, JSON.stringify(data));
    return { ok: res.ok, data, error: data?.error?.message };
  } catch (e) {
    // Sin red o Meta caído: se registra como error en vez de tumbar todo el evento
    console.error(`Graph API sin respuesta en ${path.split("?")[0]}:`, e);
    return { ok: false, data: {} as T, error: `Meta no respondió (${e instanceof Error ? e.message : e})` };
  }
}
