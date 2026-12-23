// Lo que el panel le pide al agente (no es accesible desde internet).
// Todo lo que toca el token o las claves pasa por aquí, así el panel nunca las ve completas.

import { WorkerEntrypoint } from "cloudflare:workers";
import { graph } from "./compartido";
import { aleatorio, claveCifrado, conConfig, guardarConfig, leerConfig, type NombreCampo } from "./config";
import { type DatosConfig, esquemaConfig, primerError } from "./esquemas";
import type { CuentaInstagram, EnvAgente, EstadoConfig, Fallo, Post, ResultadoPrueba, ResultadoWebhook } from "./tipos";
import { hmacHex } from "./webhook";

// Los de Instagram siempre hacen falta. Los de páginas solo si la cuenta se conecta a través de una página de Facebook.
const PERMISOS_INSTAGRAM = ["instagram_basic", "instagram_manage_comments", "instagram_manage_messages"];
const PERMISOS_PAGINA = ["pages_show_list", "pages_read_engagement", "pages_manage_metadata"];

const A_MANO_CUENTA =
  "También lo puedes hacer en tu app de Meta: Casos de uso → API de Instagram → Genera identificadores de acceso, y enciende «Suscripción a webhook» en tu cuenta.";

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
      puedeGuardarSecretos: Boolean(claveCifrado(this.env)),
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
    const pedir = async (u: string, conToken = true): Promise<{ ok: boolean; datos: any }> => {
      try {
        const r = await fetch(u, conToken ? { headers: { Authorization: `Bearer ${env.IG_ACCESS_TOKEN}` } } : undefined);
        return { ok: r.ok, datos: await r.json().catch(() => ({})) };
      } catch (e) {
        return { ok: false, datos: { error: { message: String(e) } } };
      }
    };

    const resultado: ResultadoPrueba = { ok: true, host: null, cuentas: [], secretoApp: null, permisosFaltantes: [], avisos: [] };

    const fb = await pedir(
      `https://graph.facebook.com/${v}/me/accounts?fields=id,name,instagram_business_account{id,username,profile_picture_url}&limit=50`
    );
    // Con el inicio de sesión unificado, las cuentas salen de aquí aunque no haya página de Facebook
    const conPagina = fb.ok && (fb.datos.data ?? []).some((p: any) => p.instagram_business_account);
    const asignadas = conPagina
      ? null
      : await pedir(`https://graph.facebook.com/${v}/me/assigned_instagram_accounts?fields=id,username,profile_picture_url&limit=50`);
    if (fb.ok || asignadas?.ok) {
      resultado.host = "graph.facebook.com";
      for (const p of fb.datos.data ?? []) {
        const ig = p.instagram_business_account;
        if (ig) resultado.cuentas.push({ id: ig.id, username: ig.username || null, foto: ig.profile_picture_url || null, pageId: p.id, pagina: p.name });
      }
      if (asignadas?.ok) {
        for (const c of asignadas.datos.data ?? []) {
          resultado.cuentas.push({ id: String(c.id), username: c.username || null, foto: c.profile_picture_url || null, pageId: null, pagina: null });
        }
      }

      // Lo que Meta dice del token: sus permisos y, en cada permiso, a qué cuentas aplica.
      // Así se encuentra la cuenta aunque no haya página de Facebook (inicio de sesión unificado o usuario del sistema sin página).
      let permisosDados: Set<string> | null = null;
      if (env.META_APP_ID && env.IG_APP_SECRET) {
        const d = await pedir(
          `https://graph.facebook.com/${v}/debug_token?input_token=${encodeURIComponent(env.IG_ACCESS_TOKEN)}` +
            `&access_token=${encodeURIComponent(`${env.META_APP_ID}|${env.IG_APP_SECRET}`)}`,
          false
        );
        const info = d.ok ? d.datos?.data : null;
        if (info?.is_valid) {
          permisosDados = new Set<string>(info.scopes ?? []);
          if (Number(info.expires_at) > 0) {
            const dia = new Date(Number(info.expires_at) * 1000).toISOString().slice(0, 10);
            resultado.avisos.push(`Este token vence el ${dia}. Ese día el agente deja de responder: genera uno nuevo antes y pégalo aquí.`);
          }
          if (!resultado.cuentas.length) {
            const ids = new Set<string>();
            for (const g of info.granular_scopes ?? []) {
              if (String(g.scope).startsWith("instagram_")) for (const id of g.target_ids ?? []) ids.add(String(id));
            }
            for (const id of [...ids].slice(0, 20)) {
              const c = await pedir(`https://graph.facebook.com/${v}/${id}?fields=id,username,profile_picture_url`);
              if (c.ok && c.datos?.id) {
                resultado.cuentas.push({ id: String(c.datos.id), username: c.datos.username || null, foto: c.datos.profile_picture_url || null, pageId: null, pagina: null });
              }
            }
          }
        }
      }
      if (!permisosDados) {
        const permisos = await pedir(`https://graph.facebook.com/${v}/me/permissions`);
        if (permisos.ok) {
          const dados = (permisos.datos.data ?? []).filter((x: any) => x.status === "granted").map((x: any) => String(x.permission));
          if (dados.length) permisosDados = new Set(dados);
        }
      }
      if (permisosDados) {
        const necesarios = resultado.cuentas.some((c) => c.pageId) ? [...PERMISOS_INSTAGRAM, ...PERMISOS_PAGINA] : PERMISOS_INSTAGRAM;
        resultado.permisosFaltantes = necesarios.filter((p) => !permisosDados.has(p));
      }

      if (!resultado.cuentas.length) {
        // Pasa con el token que genera la app sin página de Facebook: Meta no dice de qué cuenta es, así que se pega el ID
        resultado.avisos.push(
          "El token funciona, pero Meta no dice de qué cuenta es (pasa cuando no hay página de Facebook). Pega abajo el ID de tu cuenta: sale debajo de su nombre en tu app de Meta, en Casos de uso → API de Instagram → Genera identificadores de acceso."
        );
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
      resultado.avisos.push(
        "Este token es del inicio de sesión con Instagram: dura 60 días y el agente no lo renueva. Te recomendamos generarlo desde «API setup with Unified login»."
      );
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

  /** Usa la cuenta con este ID (el que muestra Meta), después de confirmar con Meta que el token la puede manejar. */
  async usarCuenta(id: string): Promise<EstadoConfig | Fallo> {
    if (!/^\d{5,25}$/.test(String(id ?? "").trim())) return { ok: false, error: "El ID de la cuenta son solo números" };
    const env = await conConfig(this.env, { fresca: true });
    if (!env.IG_ACCESS_TOKEN) return { ok: false, error: "Primero pega el token" };
    const r = await graph<{ id?: string; username?: string }>(
      { ...env, GRAPH_HOST: "graph.facebook.com" },
      "GET",
      `${String(id).trim()}?fields=id,username`
    );
    if (!r.ok || !r.data?.id) {
      return { ok: false, error: "Meta no deja usar esa cuenta con este token: " + (r.error || "revisa el ID") };
    }
    await guardarConfig(this.env, {
      IG_USER_ID: String(r.data.id),
      IG_USERNAME: r.data.username ? r.data.username.slice(0, 60) : null,
      PAGE_ID: null,
      GRAPH_HOST: "graph.facebook.com",
    });
    return this.estadoConfig();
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
    } else if (env.IG_USER_ID) {
      // Sin página (inicio de sesión unificado): la suscripción se pide directo sobre la cuenta de Instagram
      // (un token del inicio de sesión con Instagram solo sirve en graph.instagram.com)
      const r3 = await pedir(`https://${env.GRAPH_HOST || "graph.facebook.com"}/${v}/${env.IG_USER_ID}/subscribed_apps`, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.IG_ACCESS_TOKEN}` },
        body: new URLSearchParams({ subscribed_fields: "comments,messages" }),
      });
      const ok = r3.ok && r3.datos.success !== false;
      pasos.push({
        paso: "Suscribir tu cuenta",
        ok,
        detalle: ok ? null : `${r3.datos.error?.message || "Meta no respondió"}. ${A_MANO_CUENTA}`,
      });
    } else {
      pasos.push({ paso: "Suscribir tu cuenta", ok: false, detalle: `Primero elige tu cuenta en el paso 3. ${A_MANO_CUENTA}` });
    }
    // ok: true siempre que se haya podido intentar, para que el panel muestre qué pasó en cada paso
    return { ok: true, completo: pasos.every((p) => p.ok), pasos };
  }
}
