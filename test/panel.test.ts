import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import app from "../panel/worker/index";
import { crearSesion, redDe } from "../panel/worker/sesion";
import type { EnvPanel } from "../panel/worker/tipos";
import { leerConfig } from "../src/config";
import { hmacHex } from "../src/webhook";
import { crearRegla } from "./ayudas";

const envPanel = (extra: Partial<EnvPanel> = {}): EnvPanel => ({
  ...env,
  ASSETS: { fetch: async () => new Response("<!doctype html><title>JET Agent</title>", { headers: { "content-type": "text/html" } }) } as any,
  ...extra,
});

const CLAVE = "contraseña-de-prueba";

/** Un pedido tal cual, sin haber entrado. */
const pedirSin = (ruta: string, init: RequestInit & { json?: unknown } = {}, e = envPanel()) =>
  app.request(
    ruta,
    {
      ...init,
      headers: { "content-type": "application/json", "x-panel": "1", ...(init.headers as Record<string, string>) },
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    },
    e,
    createExecutionContext()
  );

/** Un pedido con la sesión abierta. */
const pedir = async (ruta: string, init: RequestInit & { json?: unknown } = {}) =>
  pedirSin(ruta, { ...init, headers: { cookie: `jet=${await crearSesion(envPanel())}`, ...(init.headers as Record<string, string>) } });

const entrar = (clave: unknown, ip = "1.2.3.4", e = envPanel()) =>
  pedirSin("/api/sesion", { method: "POST", json: { clave }, headers: { "cf-connecting-ip": ip } }, e);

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
  it("con la contraseña se abre la sesión y la cookie sirve", async () => {
    const res = await entrar(CLAVE);
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect((await pedirSin("/api/reglas", { headers: { cookie: cookie.split(";")[0] } })).status).toBe(200);
  });

  it("con https la cookie es segura y queda amarrada a la dirección", async () => {
    const res = await pedirSin("https://jet.example.com/api/sesion", { method: "POST", json: { clave: CLAVE } });
    expect(res.headers.get("set-cookie")).toMatch(/^__Host-jet=.*Secure/);
  });

  it("sin entrar, con otra contraseña o con una cookie inventada o vencida no se ve nada", async () => {
    expect((await pedirSin("/api/reglas")).status).toBe(401);
    const mal = await entrar("otra-contraseña");
    expect(mal.status).toBe(401);
    expect(mal.headers.get("set-cookie")).toBeNull();
    const [vence, firma] = (await crearSesion(envPanel())).split(".");
    const vieja = `1000.${await hmacHex(CLAVE, "sesion:v1:1000")}`;
    for (const c of ["", "a.b", vence, `${Number(vence) + 1}.${firma}`, `${vence}.${firma}.x`, vieja]) {
      expect((await pedirSin("/api/reglas", { headers: { cookie: `jet=${c}` } })).status, c).toBe(401);
    }
  });

  it("al cambiar la contraseña se cierran las sesiones", async () => {
    const cookie = `jet=${await crearSesion(envPanel())}`;
    const res = await pedirSin("/api/reglas", { headers: { cookie } }, envPanel({ CLAVE_PANEL: "otra-contraseña-larga" }));
    expect(res.status).toBe(401);
  });

  it("sin contraseña puesta, o con una corta, no entra nadie", async () => {
    for (const [clave, problema] of [[undefined, "falta"], ["", "falta"], ["corta", "corta"]] as const) {
      const e = envPanel({ CLAVE_PANEL: clave });
      expect((await entrar(clave ?? "", "1.2.3.4", e)).status).toBe(403);
      expect((await pedirSin("/api/reglas", {}, e)).status).toBe(401);
      expect(await (await pedirSin("/api/sesion", {}, e)).json()).toEqual({ dentro: false, problema });
    }
  });

  it("al sexto intento hay que esperar, aunque la contraseña sea la buena, y solo en esa red", async () => {
    // A la vez, para comprobar que no se cuelan
    const estados = (await Promise.all(Array.from({ length: 8 }, () => entrar("mala")))).map((r) => r.status);
    expect(estados.filter((s) => s === 401)).toHaveLength(5);
    expect(estados.filter((s) => s === 429)).toHaveLength(3);
    const bloqueado = await entrar(CLAVE);
    expect(bloqueado.status).toBe(429);
    expect(Number(bloqueado.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await entrar(CLAVE, "5.6.7.8")).status).toBe(200);
    await env.DB.prepare("UPDATE intentos SET vence = unixepoch() - 1").run();
    expect((await entrar(CLAVE)).status).toBe(200);
  });

  it("cuenta las direcciones IPv6 por red", () => {
    expect(redDe("2001:db8:1:2:aaaa::1")).toBe(redDe("2001:0db8:1:2:bbbb:cccc:dddd:2"));
    expect(redDe("2001:db8:1:2::1")).not.toBe(redDe("2001:db8:1:3::1"));
    expect(redDe("::1")).toBe("0:0:0:0");
  });

  it("los cambios piden el encabezado del panel (protección contra otros sitios)", async () => {
    const res = await pedir("/api/reglas", { method: "POST", json: pieza, headers: { "x-panel": "" } });
    expect(res.status).toBe(403);
  });

  it("la interfaz sale con los encabezados de seguridad", async () => {
    const res = await pedirSin("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("configuración desde el panel", () => {
  it("propone su propia dirección para el webhook", async () => {
    const cookie = `__Host-jet=${await crearSesion(envPanel())}`;
    const res = await pedirSin("https://jet.example.com/api/config", { headers: { cookie } });
    expect(await res.json()).toMatchObject({ urlAgente: null, urlAgenteSugerida: "https://jet.example.com", dryRun: true });
  });

  it("sin CLAVE_CONFIG (instalación con el botón) cifra con la contraseña", async () => {
    const e = envPanel({ CLAVE_CONFIG: undefined, IG_ACCESS_TOKEN: undefined });
    const cookie = `jet=${await crearSesion(e)}`;
    const res = await pedirSin("/api/config", { method: "PUT", json: { token: "EAAG-mi-token" }, headers: { cookie } }, e);
    expect(await res.json()).toMatchObject({ ok: true, token: { cargado: true, final: "…oken" } });
    const fila = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'ig_access_token'").first<{ valor: string }>();
    expect(fila?.valor).toMatch(/^v1:/);
    // Con otra contraseña ya no se puede leer: hay que volver a pegarlo
    expect((await leerConfig({ ...e, CLAVE_PANEL: "otra-contraseña-larga" }, { fresca: true })).valores.IG_ACCESS_TOKEN).toBeUndefined();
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
    [{ mensajes: ["ñ".repeat(501)] }, "Un mensaje es muy largo: Meta acepta hasta 1000 bytes por DM (las tildes y los emojis cuentan más de uno)"],
    [{ enComentarios: true, mensajes: ["a".repeat(600), "b".repeat(600)] }, "Los mensajes suman más de 1000 bytes. Desde un comentario van juntos en un solo DM y Meta no lo acepta: acórtalos"],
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
