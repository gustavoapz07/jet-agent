// Lo que el panel le pide al agente para conectar la cuenta: probar el token y conectar el webhook.
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { guardarConfig } from "../src/config";
import { AgenteRPC } from "../src/rpc";
import { simularMeta } from "./ayudas";

const agente = () => new AgenteRPC(createExecutionContext(), env as any);
const IG = "17841480000000001";

describe("probar la conexión", () => {
  it("sin página de Facebook encuentra la cuenta con los permisos del token y no pide permisos de páginas", async () => {
    await guardarConfig(env, { IG_ACCESS_TOKEN: "token-unificado", META_APP_ID: "123456" });
    const pedidos = simularMeta((p) => {
      if (p.ruta.startsWith("me/accounts")) return { body: { data: [] } };
      if (p.ruta.startsWith("debug_token")) {
        return {
          body: {
            data: {
              is_valid: true,
              scopes: ["instagram_basic", "instagram_manage_comments", "instagram_manage_messages"],
              granular_scopes: [
                { scope: "instagram_basic", target_ids: [IG] },
                { scope: "instagram_manage_messages", target_ids: [IG] },
              ],
            },
          },
        };
      }
      if (p.ruta.startsWith(IG)) return { body: { id: IG, username: "mi.negocio" } };
    });

    const r: any = await agente().probarConexion();
    expect(r.cuentas).toEqual([{ id: IG, username: "mi.negocio", foto: null, pageId: null, pagina: null }]);
    expect(r.permisosFaltantes).toEqual([]);
    expect(r.avisos).toEqual([]);
    // El token del usuario no va como clave de la app: debug_token se pide con id|secreto
    expect(pedidos.find((p) => p.ruta.startsWith("debug_token"))!.ruta).toContain("access_token=123456%7Csecreto-de-prueba");
  });

  it("encuentra la cuenta asignada al token unificado y avisa cuándo vence", async () => {
    await guardarConfig(env, { IG_ACCESS_TOKEN: "token-unificado", META_APP_ID: "123456" });
    simularMeta((p) => {
      // Sin permisos de páginas, Meta puede rechazar me/accounts aunque el token sirva
      if (p.ruta.startsWith("me/accounts")) return { status: 400, body: { error: { message: "Missing permission" } } };
      if (p.ruta.startsWith("me/assigned_instagram_accounts")) return { body: { data: [{ id: IG, username: "mi.negocio" }] } };
      if (p.ruta.startsWith("debug_token")) {
        return { body: { data: { is_valid: true, expires_at: 1798761600, scopes: ["instagram_basic", "instagram_manage_comments", "instagram_manage_messages"] } } };
      }
    });
    const r: any = await agente().probarConexion();
    expect(r.host).toBe("graph.facebook.com");
    expect(r.cuentas).toEqual([{ id: IG, username: "mi.negocio", foto: null, pageId: null, pagina: null }]);
    expect(r.permisosFaltantes).toEqual([]);
    expect(r.avisos.join(" ")).toContain("vence el 2027-01-01");
  });

  it("si Meta no dice de qué cuenta es el token, pide el ID sin hablar de páginas", async () => {
    await guardarConfig(env, { IG_ACCESS_TOKEN: "token-sin-cuenta", META_APP_ID: "123456" });
    simularMeta((p) => {
      if (p.ruta.startsWith("me/accounts")) return { body: { data: [] } };
      if (p.ruta.startsWith("debug_token")) return { body: { data: { is_valid: true, scopes: ["instagram_basic"], granular_scopes: [] } } };
    });
    const r: any = await agente().probarConexion();
    expect(r.cuentas).toEqual([]);
    expect(r.permisosFaltantes).toEqual(["instagram_manage_comments", "instagram_manage_messages"]);
    expect(r.avisos.join(" ")).toContain("Pega abajo el ID de tu cuenta");
  });
});

describe("usar una cuenta por su ID", () => {
  it("la confirma con Meta y la guarda", async () => {
    await guardarConfig(env, { IG_ACCESS_TOKEN: "token" });
    const pedidos = simularMeta(() => ({ body: { id: IG, username: "mi.negocio" } }));
    const r: any = await agente().usarCuenta(` ${IG} `);
    expect(r.cuenta).toEqual({ id: IG, username: "mi.negocio", pageId: null });
    expect(pedidos.map((p) => p.ruta)).toEqual([`${IG}?fields=id,username`]);
  });

  it("si Meta no la deja usar, no guarda nada", async () => {
    await guardarConfig(env, { IG_ACCESS_TOKEN: "token" });
    simularMeta(() => ({ status: 400, body: { error: { message: "Unsupported get request" } } }));
    const r: any = await agente().usarCuenta(IG);
    expect(r).toMatchObject({ ok: false });
    expect(r.error).toContain("Unsupported get request");
    expect(((await agente().estadoConfig()) as any).cuenta).toBeNull();
  });

  it("no acepta algo que no sea un ID", async () => {
    expect(await agente().usarCuenta("@mi.negocio")).toMatchObject({ ok: false, error: "El ID de la cuenta son solo números" });
  });
});

describe("conectar el webhook", () => {
  it("sin página suscribe la cuenta de Instagram y devuelve cada paso", async () => {
    await guardarConfig(env, { IG_ACCESS_TOKEN: "token", META_APP_ID: "123456", IG_USER_ID: IG, URL_AGENTE: "https://jet-agent.ejemplo.workers.dev" });
    const pedidos = simularMeta(() => ({ body: { success: true } }));
    const r: any = await agente().conectarWebhook();
    expect(r).toMatchObject({ ok: true, completo: true });
    expect(pedidos.map((p) => `${p.metodo} ${p.ruta}`)).toEqual(["POST 123456/subscriptions", `POST ${IG}/subscribed_apps`]);
  });

  it("con un token del inicio de sesión con Instagram suscribe la cuenta en graph.instagram.com", async () => {
    await guardarConfig(env, {
      IG_ACCESS_TOKEN: "token",
      META_APP_ID: "123456",
      IG_USER_ID: IG,
      GRAPH_HOST: "graph.instagram.com",
      URL_AGENTE: "https://jet-agent.ejemplo.workers.dev",
    });
    simularMeta(() => ({ body: { success: true } }));
    await agente().conectarWebhook();
    const urls = vi.mocked(fetch).mock.calls.map(([u]) => new URL(String(u)));
    expect(urls.map((u) => u.host)).toEqual(["graph.facebook.com", "graph.instagram.com"]);
  });

  it("si un paso falla, igual devuelve ok con el detalle de cada paso (el panel los muestra)", async () => {
    await guardarConfig(env, { IG_ACCESS_TOKEN: "token", META_APP_ID: "123456", IG_USER_ID: IG, URL_AGENTE: "https://jet-agent.ejemplo.workers.dev" });
    simularMeta((p) => (p.ruta.includes("subscribed_apps") ? { status: 400, body: { error: { message: "No permitido" } } } : { body: { success: true } }));
    const r: any = await agente().conectarWebhook();
    expect(r.ok).toBe(true);
    expect(r.completo).toBe(false);
    expect(r.pasos[0]).toMatchObject({ ok: true });
    expect(r.pasos[1]).toMatchObject({ paso: "Suscribir tu cuenta", ok: false });
    expect(r.pasos[1].detalle).toContain("No permitido");
  });
});
