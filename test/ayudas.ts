// Lo que repiten varias pruebas: crear piezas, simular a Meta y firmar eventos.
import { env } from "cloudflare:workers";
import { vi } from "vitest";
import { hmacHex } from "../src/webhook";
import type { EnvConConfig } from "../src/tipos";

export const MI_ID = "17841400000000000";

/** El env que usa el agente ya con la configuración resuelta. DRY_RUN apagado para ver los pedidos a Meta. */
export function envAgente(extra: Partial<EnvConConfig> = {}): EnvConConfig {
  return { ...env, IG_ACCESS_TOKEN: "token", GRAPH_HOST: "graph.facebook.com", GRAPH_VERSION: "v23.0", DRY_RUN: "false", ...extra };
}

export async function crearRegla(datos: Partial<Record<string, unknown>> = {}) {
  const d = {
    pieza: "Carrusel de webs",
    tipo: "carrusel",
    estado: "activa",
    palabras: ["webs"],
    media_id: null,
    en_comentarios: 1,
    en_dms: 1,
    respuestas_publicas: ["Te lo mandé por DM"],
    mensajes: ["Hola, aquí tienes la lista", "cuéntame qué estás construyendo"],
    ...datos,
  };
  const r = await env.DB.prepare(
    "INSERT INTO reglas (pieza, tipo, estado, palabras, media_id, en_comentarios, en_dms, respuestas_publicas, mensajes) VALUES (?,?,?,?,?,?,?,?,?)"
  )
    .bind(d.pieza, d.tipo, d.estado, JSON.stringify(d.palabras), d.media_id, d.en_comentarios, d.en_dms, JSON.stringify(d.respuestas_publicas), JSON.stringify(d.mensajes))
    .run();
  return Number(r.meta.last_row_id);
}

export interface Pedido {
  metodo: string;
  ruta: string;
  cuerpo: any;
}

/** Reemplaza fetch: anota cada pedido a Meta y responde lo que diga `responder` (por defecto 200 {}). */
export function simularMeta(responder: (p: Pedido) => { status?: number; body?: unknown } | undefined = () => undefined) {
  const pedidos: Pedido[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (entrada, init) => {
    const url = new URL(entrada instanceof Request ? entrada.url : String(entrada));
    const texto = typeof init?.body === "string" ? init.body : null;
    const p: Pedido = { metodo: init?.method ?? "GET", ruta: url.pathname.replace(/^\/v[\d.]+\//, "") + url.search, cuerpo: texto ? JSON.parse(texto) : null };
    pedidos.push(p);
    const r = responder(p) ?? {};
    return Response.json(r.body ?? {}, { status: r.status ?? 200 });
  });
  return pedidos;
}

export const comentario = (id: string, texto: string, de = { id: "111", username: "fan" }, media = "MEDIA_1") => ({
  object: "instagram",
  entry: [{ id: MI_ID, changes: [{ field: "comments", value: { id, text: texto, from: de, media: { id: media } } }] }],
});

export const dm = (mid: string, texto: string, de = "333", eco = false) => ({
  object: "instagram",
  entry: [{ id: MI_ID, messaging: [{ sender: { id: de }, recipient: { id: MI_ID }, message: { mid, text: texto, is_echo: eco } }] }],
});

export async function firmar(cuerpo: string, secreto = "secreto-de-prueba") {
  return "sha256=" + (await hmacHex(secreto, cuerpo));
}

export async function actividad() {
  const { results } = await env.DB.prepare("SELECT * FROM actividad ORDER BY id").all<any>();
  return results;
}
