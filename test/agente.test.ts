import { createExecutionContext, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { buscarRegla, normalizar } from "../src/compartido";
import { guardarConfig, leerConfig } from "../src/config";
import agente from "../src/index";
import { limpiar, procesar } from "../src/webhook";
import { actividad, comentario, crearRegla, dm, envAgente, firmar, simularMeta } from "./ayudas";

describe("palabras clave", () => {
  const regla = (palabras: string[], extra = {}) =>
    ({ id: 1, palabras, enComentarios: true, enDMs: true, mediaId: null, ...extra }) as any;

  it("no le importan tildes, mayúsculas ni signos", () => {
    expect(normalizar("¡Hola, WÉBS!")).toBe(" hola webs ");
    expect(buscarRegla([regla(["webs"])], "Hola! WÉBS", "dm")).toBeTruthy();
  });

  it("tiene que ir como palabra suelta", () => {
    expect(buscarRegla([regla(["web"])], "mis websites", "comentario")).toBeUndefined();
  });

  it("si la pieza tiene post, solo responde comentarios de ese post (los DMs sí)", () => {
    const r = regla(["webs"], { mediaId: "M1" });
    expect(buscarRegla([r], "webs", "comentario", "M2")).toBeUndefined();
    expect(buscarRegla([r], "webs", "comentario", "M1")).toBeTruthy();
    expect(buscarRegla([r], "webs", "dm")).toBeTruthy();
  });
});

describe("comentarios", () => {
  it("manda un solo DM con todos los mensajes y responde en público", async () => {
    await crearRegla();
    const pedidos = simularMeta();
    await procesar(comentario("C1", "WEBS porfa"), envAgente());

    expect(pedidos).toHaveLength(2);
    expect(pedidos[0]).toMatchObject({
      metodo: "POST",
      cuerpo: { recipient: { comment_id: "C1" }, message: { text: "Hola, aquí tienes la lista\n\ncuéntame qué estás construyendo" } },
    });
    expect(pedidos[1]).toMatchObject({ metodo: "POST", ruta: "C1/replies", cuerpo: { message: "Te lo mandé por DM" } });
    expect(await actividad()).toMatchObject([{ canal: "comentario", usuario: "@fan", usuario_id: "111", resultado: "ok" }]);
  });

  it("si Meta manda el mismo aviso dos veces, responde una sola", async () => {
    await crearRegla();
    const pedidos = simularMeta();
    await procesar(comentario("C1", "webs"), envAgente());
    await procesar(comentario("C1", "webs"), envAgente());
    expect(pedidos).toHaveLength(2);
    expect(await actividad()).toHaveLength(1);
  });

  it("a la misma persona le responde una sola vez por pieza", async () => {
    await crearRegla();
    const pedidos = simularMeta();
    await procesar(comentario("C1", "webs"), envAgente());
    await procesar(comentario("C2", "webs otra vez"), envAgente());
    expect(pedidos).toHaveLength(2);
  });

  it("si ya le llegó por DM, no le vuelve a responder por comentario", async () => {
    await crearRegla();
    const pedidos = simularMeta((p) => (p.metodo === "GET" ? { body: { username: "fan" } } : undefined));
    await procesar(dm("m1", "webs", "111"), envAgente());
    const antes = pedidos.length;
    await procesar(comentario("C1", "webs"), envAgente());
    expect(pedidos.length).toBe(antes);
  });

  it("ignora sus propias respuestas y los comentarios sin palabra", async () => {
    await crearRegla();
    const pedidos = simularMeta();
    await procesar(comentario("C1", "te mandé las webs", { id: "17841400000000000", username: "yo" }), envAgente());
    await procesar(comentario("C2", "qué buen carrusel"), envAgente());
    expect(pedidos).toHaveLength(0);
  });

  it("si Meta falla, queda registrado como error con el detalle", async () => {
    await crearRegla();
    simularMeta((p) => (p.ruta.endsWith("/messages") ? { status: 400, body: { error: { message: "fuera de la ventana" } } } : undefined));
    await procesar(comentario("C1", "webs"), envAgente());
    expect(await actividad()).toMatchObject([{ resultado: "error", detalle: "DM: fuera de la ventana" }]);
  });

  it("si la pieza no tiene respuesta pública, solo manda el DM", async () => {
    await crearRegla({ respuestas_publicas: [] });
    const pedidos = simularMeta();
    await procesar(comentario("C1", "webs"), envAgente());
    expect(pedidos.map((p) => p.ruta)).toEqual(["17841400000000000/messages"]);
  });

  it("en modo prueba no le manda nada a Meta, pero lo registra", async () => {
    await crearRegla();
    const pedidos = simularMeta();
    await procesar(comentario("C1", "webs"), envAgente({ DRY_RUN: "true" }));
    expect(pedidos).toHaveLength(0);
    expect(await actividad()).toMatchObject([{ resultado: "prueba" }]);
  });

  it("lo del modo prueba no cuenta como respondido: al apagarlo, a esa persona sí le responde", async () => {
    await crearRegla();
    const pedidos = simularMeta();
    await procesar(comentario("C1", "webs"), envAgente({ DRY_RUN: "true" }));
    await procesar(comentario("C2", "webs"), envAgente());
    expect(pedidos.map((p) => p.ruta)).toEqual(["17841400000000000/messages", "C2/replies"]);
  });
});

describe("mensajes directos", () => {
  it("manda los mensajes uno por uno", async () => {
    await crearRegla();
    const pedidos = simularMeta((p) => (p.metodo === "GET" ? { body: { username: "ana" } } : undefined));
    await procesar(dm("m1", "Hola! WÉBS"), envAgente());
    expect(pedidos.map((p) => p.metodo)).toEqual(["GET", "POST", "POST"]);
    expect(pedidos[1].cuerpo).toEqual({ recipient: { id: "333" }, message: { text: "Hola, aquí tienes la lista" } });
    expect(await actividad()).toMatchObject([{ canal: "dm", usuario: "@ana", usuario_id: "333", resultado: "ok" }]);
  });

  it("si ya le respondió, no le pregunta nada a Meta", async () => {
    await crearRegla();
    const pedidos = simularMeta();
    await procesar(dm("m1", "webs"), envAgente());
    const antes = pedidos.length;
    await procesar(dm("m2", "webs!"), envAgente());
    expect(pedidos.length).toBe(antes);
  });

  it("reconoce a quien ya respondió antes de guardar el id (registros viejos con @usuario)", async () => {
    const id = await crearRegla();
    await env.DB.prepare("INSERT INTO actividad (regla_id, canal, usuario, resultado) VALUES (?, 'dm', '@ana', 'ok')").bind(id).run();
    const pedidos = simularMeta((p) => (p.metodo === "GET" ? { body: { username: "ana" } } : undefined));
    await procesar(dm("m1", "webs"), envAgente());
    expect(pedidos.map((p) => p.metodo)).toEqual(["GET"]);
  });

  it("ignora mensajes largos, ecos y mensajes sin palabra", async () => {
    await crearRegla();
    const pedidos = simularMeta();
    await procesar(dm("m1", "oye y esas webs que mostraste sirven para tiendas?"), envAgente());
    await procesar(dm("m2", "webs", "17841400000000000", true), envAgente());
    await procesar(dm("m3", "cuánto cobras?"), envAgente());
    expect(pedidos).toHaveLength(0);
  });

  it("si la pieza está pausada, no responde", async () => {
    await crearRegla({ estado: "pausada" });
    const pedidos = simularMeta();
    await procesar(dm("m1", "webs"), envAgente());
    expect(pedidos).toHaveLength(0);
  });
});

describe("el Worker", () => {
  async function pedir(request: Request) {
    const ctx = createExecutionContext();
    const res = await agente.fetch(request as any, env, ctx);
    await waitOnExecutionContext(ctx);
    return res;
  }

  it("Meta puede verificar el webhook con el token correcto", async () => {
    const ok = await pedir(new Request("http://agente/webhook?hub.mode=subscribe&hub.verify_token=token-de-verificacion&hub.challenge=123"));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("123");
    const mal = await pedir(new Request("http://agente/webhook?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=123"));
    expect(mal.status).toBe(403);
  });

  it("todo lo demás es el panel, y sin contraseña no muestra datos", async () => {
    const pedidos = simularMeta();
    for (const ruta of ["config", "reglas", "actividad", "resumen", "posts", "otra"]) {
      const res = await pedir(new Request(`http://agente/api/${ruta}?clave=token-de-verificacion`));
      expect(res.status, ruta).toBe(401);
    }
    expect(pedidos).toHaveLength(0);
  });

  it("rechaza eventos sin la firma de Meta", async () => {
    const res = await pedir(new Request("http://agente/webhook", { method: "POST", headers: { "x-hub-signature-256": "sha256=abc" }, body: "{}" }));
    expect(res.status).toBe(401);
  });

  it("procesa un evento firmado (en modo prueba, que viene por defecto)", async () => {
    await crearRegla();
    const pedidos = simularMeta();
    const cuerpo = JSON.stringify(comentario("C1", "webs"));
    const res = await pedir(new Request("http://agente/webhook", { method: "POST", headers: { "x-hub-signature-256": await firmar(cuerpo) }, body: cuerpo }));
    expect(res.status).toBe(200);
    expect(pedidos.filter((p) => p.metodo === "POST")).toHaveLength(0);
    expect(await actividad()).toHaveLength(1);
  });

  it("la limpieza diaria borra lo viejo y deja lo reciente", async () => {
    const id = await crearRegla();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO actividad (regla_id, canal, resultado, fecha) VALUES (?, 'dm', 'ok', datetime('now', '-200 days'))").bind(id),
      env.DB.prepare("INSERT INTO actividad (regla_id, canal, resultado) VALUES (?, 'dm', 'ok')").bind(id),
      env.DB.prepare("INSERT INTO eventos (id, fecha) VALUES ('c:viejo', datetime('now', '-40 days')), ('c:nuevo', datetime('now'))"),
    ]);
    const ctx = createExecutionContext();
    await agente.scheduled(createScheduledController({ cron: "0 8 * * *" }), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(await actividad()).toHaveLength(1);
    const { results } = await env.DB.prepare("SELECT id FROM eventos").all();
    expect(results).toEqual([{ id: "c:nuevo" }]);
  });

  it("con retención 0 la actividad se guarda para siempre", async () => {
    const id = await crearRegla();
    await env.DB.prepare("INSERT INTO actividad (regla_id, canal, resultado, fecha) VALUES (?, 'dm', 'ok', datetime('now', '-900 days'))").bind(id).run();
    await limpiar(envAgente({ RETENCION_DIAS: "0" }));
    expect(await actividad()).toHaveLength(1);
  });
});

describe("configuración", () => {
  it("los secretos del panel se guardan cifrados y se leen en claro", async () => {
    const sinSecrets = { ...env, IG_ACCESS_TOKEN: undefined, IG_APP_SECRET: undefined, VERIFY_TOKEN: undefined };
    await guardarConfig(sinSecrets, { IG_ACCESS_TOKEN: "EAAG-mi-token", DRY_RUN: "false" });
    const fila = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'ig_access_token'").first<{ valor: string }>();
    expect(fila?.valor).toMatch(/^v1:/);
    expect(fila?.valor).not.toContain("mi-token");
    const { valores, origen } = await leerConfig(sinSecrets, { fresca: true });
    expect(valores.IG_ACCESS_TOKEN).toBe("EAAG-mi-token");
    expect(origen.IG_ACCESS_TOKEN).toBe("panel");
    expect(valores.DRY_RUN).toBe("false");
  });

  it("lo que está en los Secrets de Cloudflare manda sobre el panel", async () => {
    await guardarConfig(env, { IG_APP_SECRET: "del-panel" });
    const { valores, origen } = await leerConfig(env, { fresca: true });
    expect(valores.IG_APP_SECRET).toBe("secreto-de-prueba");
    expect(origen.IG_APP_SECRET).toBe("cloudflare");
  });

  it("por defecto arranca en modo prueba y guarda la actividad 180 días", async () => {
    const { valores } = await leerConfig(env, { fresca: true });
    expect(valores.DRY_RUN).toBe("true");
    expect(valores.RETENCION_DIAS).toBe("180");
  });
});
