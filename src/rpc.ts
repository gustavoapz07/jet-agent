// Lo que el panel le pide al agente por service binding (no es accesible desde internet).
// Todo lo que toca el token o las claves pasa por aquí, así el panel nunca las ve completas.

import { WorkerEntrypoint } from "cloudflare:workers";
import { graph } from "./compartido";
import { aleatorio, conConfig, guardarConfig, leerConfig, type NombreCampo } from "./config";
import { type DatosConfig, esquemaConfig, primerError } from "./esquemas";
import type { CuentaInstagram, EnvAgente, EstadoConfig, Fallo, Post, ResultadoPrueba, ResultadoWebhook } from "./tipos";
import { hmacHex } from "./webhook";

const PERMISOS = [
  "instagram_basic",
  "instagram_manage_comments",
  "instagram_manage_messages",
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_metadata",
];

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class AgenteRPC extends WorkerEntrypoint<EnvAgente> {
  /** Últimos posts de la cuenta, para elegir el de cada pieza. */
  async posts(limite = 24): Promise<{ ok: true; posts: Post[] } | Fallo> {
    const env = await conConfig(this.env);
    if (!env.IG_USER_ID || !env.IG_ACCESS_TOKEN) return { ok: false, error: "Primero conecta tu cuenta en Configuración" };
    const campos = "id,caption,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp";
    const r = await graph(env, "GET", `${env.IG_USER_ID}/media?fields=${campos}&limit=${Math.min(Number(limite) || 24, 50)}`);
    if (!r.ok) return { ok: false, error: r.error || "No se pudieron leer los posts" };
    return {
      ok: true,
      posts: (r.data.data ?? []).map((p: any) => ({
        id: p.id,
        caption: (p.caption ?? "").slice(0, 140),
        tipo: p.media_product_type === "REELS" ? "reel" : p.media_type === "CAROUSEL_ALBUM" ? "carrusel" : "post",
        miniatura: p.thumbnail_url || p.media_url || null,
        permalink: p.permalink,
        fecha: p.timestamp,
      })),
    };
  }

  /** Lo que el panel puede ver de la configuración. El token de verificación sí sale entero, hay que poder copiarlo. */
  async estadoConfig(): Promise<EstadoConfig> {
    const { valores: v, origen } = await leerConfig(this.env, { fresca: true });
    const final = (t?: string) => (t ? `…${String(t).slice(-4)}` : null);
    return {
      ok: true,
      puedeGuardarSecretos: Boolean(this.env.CLAVE_CONFIG),
      token: { cargado: Boolean(v.IG_ACCESS_TOKEN), final: final(v.IG_ACCESS_TOKEN), origen: origen.IG_ACCESS_TOKEN },
      secretoApp: { cargado: Boolean(v.IG_APP_SECRET), final: final(v.IG_APP_SECRET), origen: origen.IG_APP_SECRET },
      verifyToken: { valor: v.VERIFY_TOKEN || null, origen: origen.VERIFY_TOKEN },
      appId: v.META_APP_ID || "",
      cuenta: v.IG_USER_ID ? { id: v.IG_USER_ID, username: v.IG_USERNAME || null, pageId: v.PAGE_ID || null } : null,
      graphHost: v.GRAPH_HOST || "graph.facebook.com",
      dryRun: v.DRY_RUN === "true",
      utcOffset: Number(v.UTC_OFFSET_HORAS),
      urlAgente: v.URL_AGENTE || null,
      retencionDias: Number(v.RETENCION_DIAS),
    };
  }

  /** Un texto vacío deja el valor como estaba; null lo borra. */
  async guardarConfig(datos: DatosConfig = {}): Promise<EstadoConfig | Fallo> {
    const r = esquemaConfig.safeParse(datos);
    if (!r.success) return { ok: false, error: primerError(r.error) };
    const d = r.data;
    const cambios: Partial<Record<NombreCampo, string | null>> = {};

    // Los secretos no se borran desde el panel, solo se reemplazan
    if (d.token) cambios.IG_ACCESS_TOKEN = d.token;
    if (d.secretoApp) cambios.IG_APP_SECRET = d.secretoApp;
    if (d.appId) cambios.META_APP_ID = d.appId;
    if (d.urlAgente) cambios.URL_AGENTE = d.urlAgente;
    if (d.cuenta !== undefined) {
      const c = d.cuenta;
      cambios.IG_USER_ID = c ? c.id : null;
      cambios.IG_USERNAME = c?.username ? c.username.slice(0, 60) : null;
      cambios.PAGE_ID = c?.pageId && /^\d+$/.test(String(c.pageId)) ? String(c.pageId) : null;
    }
    if (d.graphHost !== undefined) cambios.GRAPH_HOST = d.graphHost;
    if (d.dryRun !== undefined) cambios.DRY_RUN = d.dryRun ? "true" : "false";
    if (d.utcOffset !== undefined) cambios.UTC_OFFSET_HORAS = String(d.utcOffset);
    if (d.retencionDias !== undefined) cambios.RETENCION_DIAS = String(d.retencionDias);

    try {
      await guardarConfig(this.env, cambios);
    } catch (e) {
      return { ok: false, error: mensaje(e) };
    }
    return this.estadoConfig();
  }

  async generarVerifyToken(): Promise<EstadoConfig | Fallo> {
    try {
      await guardarConfig(this.env, { VERIFY_TOKEN: aleatorio(24) });
    } catch (e) {
      return { ok: false, error: mensaje(e) };
    }
    return this.estadoConfig();
  }

  /** Prueba el token y la clave de la app, y busca las cuentas de Instagram a las que tiene acceso. */
  async probarConexion(): Promise<ResultadoPrueba | Fallo> {
    const env = await conConfig(this.env, { fresca: true });
    if (!env.IG_ACCESS_TOKEN) return { ok: false, error: "Primero pega el token" };
    const v = env.GRAPH_VERSION || "v23.0";
    const pedir = async (u: string): Promise<{ ok: boolean; datos: any }> => {
      try {
        const r = await fetch(u, { headers: { Authorization: `Bearer ${env.IG_ACCESS_TOKEN}` } });
        return { ok: r.ok, datos: await r.json().catch(() => ({})) };
      } catch (e) {
        return { ok: false, datos: { error: { message: String(e) } } };
      }
    };

    const resultado: ResultadoPrueba = { ok: true, host: null, cuentas: [], secretoApp: null, permisosFaltantes: [], avisos: [] };

    const fb = await pedir(
      `https://graph.facebook.com/${v}/me/accounts?fields=id,name,instagram_business_account{id,username,profile_picture_url}&limit=50`
    );
    if (fb.ok) {
      resultado.host = "graph.facebook.com";
      for (const p of fb.datos.data ?? []) {
        const ig = p.instagram_business_account;
        if (ig) resultado.cuentas.push({ id: ig.id, username: ig.username || null, foto: ig.profile_picture_url || null, pageId: p.id, pagina: p.name });
      }
      if (!resultado.cuentas.length) {
        resultado.avisos.push(
          "El token funciona, pero no ve ninguna página con una cuenta de Instagram conectada. Revisa que el usuario del sistema tenga asignadas tu página y tu cuenta."
        );
      }
      const permisos = await pedir(`https://graph.facebook.com/${v}/me/permissions`);
      if (permisos.ok) {
        const dados = new Set((permisos.datos.data ?? []).filter((x: any) => x.status === "granted").map((x: any) => x.permission));
        if (dados.size) resultado.permisosFaltantes = PERMISOS.filter((p) => !dados.has(p));
      }
    } else {
      const ig = await pedir(`https://graph.instagram.com/${v}/me?fields=user_id,username,profile_picture_url`);
      if (!ig.ok) {
        return { ok: false, error: "Meta no aceptó el token: " + (fb.datos?.error?.message || ig.datos?.error?.message || "sin detalle") };
      }
      resultado.host = "graph.instagram.com";
      const d = ig.datos;
      const cuenta: CuentaInstagram = { id: String(d.user_id || d.id), username: d.username || null, foto: d.profile_picture_url || null, pageId: null, pagina: null };
      resultado.cuentas.push(cuenta);
    }

    // La clave de la app se comprueba con appsecret_proof: si no corresponde, Meta rechaza el pedido
    if (env.IG_APP_SECRET && resultado.host === "graph.facebook.com") {
      const prueba = await hmacHex(env.IG_APP_SECRET, env.IG_ACCESS_TOKEN);
      const r = await pedir(`https://graph.facebook.com/${v}/me?fields=id&appsecret_proof=${prueba}`);
      resultado.secretoApp = r.ok ? "ok" : "mal";
      if (!r.ok) resultado.avisos.push("La clave secreta de la app no corresponde a este token. Cópiala otra vez desde Configuración → Básica en tu app de Meta.");
    }
    return resultado;
  }

  /**
   * Conecta el webhook sin entrar al panel de desarrolladores de Meta:
   *   1) suscribe la app al objeto "instagram" (comments y messages) con tu dirección y tu token de verificación
   *   2) suscribe tu página a la app, para que lleguen los avisos de tu cuenta
   */
  async conectarWebhook(): Promise<ResultadoWebhook | Fallo> {
    const env = await conConfig(this.env, { fresca: true });
    const faltan: string[] = [];
    if (!env.IG_ACCESS_TOKEN) faltan.push("el token");
    if (!env.META_APP_ID) faltan.push("el identificador de la app");
    if (!env.IG_APP_SECRET) faltan.push("la clave secreta de la app");
    if (!env.VERIFY_TOKEN) faltan.push("el token de verificación");
    if (!env.URL_AGENTE) faltan.push("la dirección del agente");
    if (faltan.length) return { ok: false, error: "Falta " + faltan.join(", ") };

    const v = env.GRAPH_VERSION || "v23.0";
    const pasos: ResultadoWebhook["pasos"] = [];
    const pedir = async (u: string, init?: RequestInit) => {
      try {
        const r = await fetch(u, init);
        return { ok: r.ok, datos: (await r.json().catch(() => ({}))) as any };
      } catch (e) {
        return { ok: false, datos: { error: { message: String(e) } } as any };
      }
    };

    const r1 = await pedir(`https://graph.facebook.com/${v}/${env.META_APP_ID}/subscriptions`, {
      method: "POST",
      body: new URLSearchParams({
        object: "instagram",
        callback_url: `${env.URL_AGENTE}/webhook`,
        fields: "comments,messages",
        include_values: "true",
        verify_token: env.VERIFY_TOKEN!,
        access_token: `${env.META_APP_ID}|${env.IG_APP_SECRET}`,
      }),
    });
    pasos.push({ paso: "Webhook de la app (comments y messages)", ok: r1.ok && r1.datos.success !== false, detalle: r1.datos.error?.message || null });

    if (env.PAGE_ID) {
      // Para suscribir la página hace falta el token de la página, que se pide con el token del usuario del sistema
      const rp = await pedir(`https://graph.facebook.com/${v}/${env.PAGE_ID}?fields=access_token`, {
        headers: { Authorization: `Bearer ${env.IG_ACCESS_TOKEN}` },
      });
      if (!rp.datos.access_token) {
        pasos.push({ paso: "Suscribir tu página", ok: false, detalle: rp.datos.error?.message || "No se pudo obtener el token de la página" });
      } else {
        let ok = false;
        let detalle: string | null = null;
        for (const campos of ["feed", "messages"]) {
          const r2 = await pedir(`https://graph.facebook.com/${v}/${env.PAGE_ID}/subscribed_apps`, {
            method: "POST",
            body: new URLSearchParams({ subscribed_fields: campos, access_token: rp.datos.access_token }),
          });
          if (r2.ok && r2.datos.success !== false) {
            ok = true;
            detalle = null;
            break;
          }
          detalle = r2.datos.error?.message || "Meta no respondió";
        }
        pasos.push({ paso: "Suscribir tu página", ok, detalle });
      }
    } else {
      pasos.push({
        paso: "Suscribir tu cuenta",
        ok: false,
        detalle: "No hay página guardada. Con un token de inicio de sesión de Instagram, esta parte se hace en el panel de Meta.",
      });
    }
    return { ok: pasos.every((p) => p.ok), pasos };
  }
}
