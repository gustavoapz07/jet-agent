import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import app from "../panel/worker/index";
import type { EnvPanel } from "../panel/worker/tipos";
import { crearRegla } from "./ayudas";

const envPanel = (extra: Partial<EnvPanel> = {}): EnvPanel =>
  ({
    DB: env.DB,
    DEV_SIN_ACCESS: "true",
    AGENTE: { estadoConfig: async () => ({ ok: true, urlAgente: null }) } as any,
    ASSETS: { fetch: async () => new Response("<!doctype html><title>JET Agent</title>", { headers: { "content-type": "text/html" } }) } as any,
    ...extra,
  }) as EnvPanel;

const pedir = (ruta: string, init: RequestInit & { json?: unknown } = {}, e = envPanel()) =>
  app.request(
    ruta,
    {
      ...init,
      headers: { "content-type": "application/json", "x-panel": "1", ...(init.headers as Record<string, string>) },
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    },
    e
  );

const pieza = {
  pieza: "Reel de herramientas",
  tipo: "reel",
  estado: "pendiente",
  palabras: ["Herramientas"],
  enComentarios: true,
  enDMs: true,
  mensajes: ["  Aquí va el enlace  ", ""],
  respuestasPublicas: ["Listo"],
};

describe("acceso", () => {
  it("sin Cloudflare Access configurado no entra nadie", async () => {
    const res = await pedir("/api/reglas", {}, envPanel({ DEV_SIN_ACCESS: undefined }));
    expect(res.status).toBe(403);
    const html = await pedir("/", {}, envPanel({ DEV_SIN_ACCESS: undefined }));
    expect(html.status).toBe(403);
  });

  it("con un JWT inventado tampoco", async () => {
    const e = envPanel({ DEV_SIN_ACCESS: undefined, ACCESS_TEAM_DOMAIN: "https://equipo.cloudflareaccess.com", ACCESS_AUD: "aud" });
    const res = await pedir("/api/reglas", { headers: { "cf-access-jwt-assertion": "a.b.c" } }, e);
    expect(res.status).toBe(403);
  });

  it("los cambios piden el encabezado del panel (protección contra otros sitios)", async () => {
    const res = await app.request("/api/reglas", { method: "POST", body: JSON.stringify(pieza) }, envPanel());
    expect(res.status).toBe(403);
  });

  it("la interfaz sale con los encabezados de seguridad", async () => {
    const res = await pedir("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("piezas", () => {
  it("crea una pieza limpiando lo que llega", async () => {
    const res = await pedir("/api/reglas", { method: "POST", json: pieza });
    expect(res.status).toBe(200);
    const lista = await (await pedir("/api/reglas")).json<any[]>();
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ palabras: ["herramientas"], mensajes: ["Aquí va el enlace"], estado: "pendiente", mediaId: null });
    expect(lista[0].stats).toMatchObject({ total: 0, serie7: [0, 0, 0, 0, 0, 0, 0] });
  });

  it.each([
    [{ pieza: " " }, "Ponle nombre a la pieza"],
    [{ palabras: [] }, "Falta la palabra clave"],
    [{ palabras: ["¿?"] }, "Falta la palabra clave"],
    [{ mensajes: [] }, "Escribe al menos un mensaje para el DM"],
    [{ enComentarios: false, enDMs: false }, "Elige si responde en comentarios, en DMs o en ambos"],
  ])("rechaza datos incompletos: %o", async (cambio, mensaje) => {
    const res = await pedir("/api/reglas", { method: "POST", json: { ...pieza, ...cambio } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: mensaje });
  });

  it("no deja repetir una palabra que ya usa otra pieza activa", async () => {
    await crearRegla({ pieza: "Carrusel de webs", palabras: ["webs"] });
    const res = await pedir("/api/reglas", { method: "POST", json: { ...pieza, palabras: ["WÉBS"] } });
    expect(res.status).toBe(409);
    expect((await res.json<any>()).error).toContain("Carrusel de webs");
    // Pausada sí se puede
    const pausada = await pedir("/api/reglas", { method: "POST", json: { ...pieza, palabras: ["webs"], estado: "pausada" } });
    expect(pausada.status).toBe(200);
  });

  it("activa, pausa y borra", async () => {
    const id = await crearRegla({ estado: "pendiente" });
    expect((await pedir(`/api/reglas/${id}/estado`, { method: "POST", json: { estado: "activa" } })).status).toBe(200);
    expect((await pedir(`/api/reglas/${id}/estado`, { method: "POST", json: { estado: "rara" } })).status).toBe(400);
    const fila = await env.DB.prepare("SELECT estado FROM reglas WHERE id = ?").bind(id).first<{ estado: string }>();
    expect(fila?.estado).toBe("activa");
    expect((await pedir(`/api/reglas/${id}`, { method: "DELETE" })).status).toBe(200);
    expect(await (await pedir("/api/reglas")).json()).toEqual([]);
  });

  it("editar una pieza que ya no existe avisa", async () => {
    const res = await pedir("/api/reglas/999", { method: "PUT", json: pieza });
    expect(res.status).toBe(404);
  });
});

describe("resumen y actividad", () => {
  it("cuenta las respuestas de los últimos 14 días", async () => {
    const id = await crearRegla();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO actividad (regla_id, canal, usuario, texto, resultado) VALUES (?, 'dm', '@ana', 'webs', 'ok')").bind(id),
      env.DB.prepare("INSERT INTO actividad (regla_id, canal, usuario, texto, resultado) VALUES (?, 'comentario', '@leo', 'webs', 'error')").bind(id),
    ]);
    const { dias } = await (await pedir("/api/resumen")).json<any>();
    expect(dias).toHaveLength(14);
    expect(dias.reduce((n: number, d: any) => n + d.total, 0)).toBe(2);

    const filas = await (await pedir(`/api/actividad?regla=${id}`)).json<any[]>();
    expect(filas).toHaveLength(2);
    expect(filas[0]).toMatchObject({ pieza: "Carrusel de webs" });

    const [r] = await (await pedir("/api/reglas")).json<any[]>();
    expect(r.stats).toMatchObject({ total: 2, comentarios: 1, dms: 1, errores: 1 });
  });
});
