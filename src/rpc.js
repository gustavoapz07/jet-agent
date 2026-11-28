// Lo que el panel le pide al agente por service binding (no es accesible desde internet).
// Todo lo que toca el token o las claves pasa por aquí, así el panel nunca las ve completas.

import { WorkerEntrypoint } from "cloudflare:workers";
import { graph } from "./compartido.js";
import { conConfig, leerConfig, guardarConfig, aleatorio } from "./config.js";

const PERMISOS = [
  "instagram_basic",
  "instagram_manage_comments",
  "instagram_manage_messages",
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_metadata",
];

export class AgenteRPC extends WorkerEntrypoint {
  // Últimos posts de la cuenta, para elegir el de cada pieza
  async posts(limite = 24) {
    const env = await conConfig(this.env);
    if (!env.IG_USER_ID || !env.IG_ACCESS_TOKEN) return { ok: false, error: "Primero conecta tu cuenta en Configuración" };
    const campos = "id,caption,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp";
    const r = await graph(env, "GET", `${env.IG_USER_ID}/media?fields=${campos}&limit=${Math.min(Number(limite) || 24, 50)}`);
    if (!r.ok) return { ok: false, error: r.error || "No se pudieron leer los posts" };
    return {
      ok: true,
      posts: (r.data.data ?? []).map((p) => ({
        id: p.id,
        caption: (p.caption ?? "").slice(0, 140),
        tipo: p.media_product_type === "REELS" ? "reel" : p.media_type === "CAROUSEL_ALBUM" ? "carrusel" : "post",
        miniatura: p.thumbnail_url || p.media_url || null,
        permalink: p.permalink,
        fecha: p.timestamp,
      })),
    };
  }

  // Lo que el panel puede ver de la configuración. Los secretos nunca salen completos,
  // salvo el token de verificación, que hay que poder copiar.
  async estadoConfig() {
    const { valores: v, origen } = await leerConfig(this.env, { fresca: true });
    const final = (t) => (t ? `…${String(t).slice(-4)}` : null);
    return {
      ok: true,
      puedeGuardarSecretos: Boolean(this.env.CLAVE_CONFIG),
      token: { cargado: Boolean(v.IG_ACCESS_TOKEN), final: final(v.IG_ACCESS_TOKEN), origen: origen.IG_ACCESS_TOKEN },
      secretoApp: { cargado: Boolean(v.IG_APP_SECRET), final: final(v.IG_APP_SECRET), origen: origen.IG_APP_SECRET },
      verifyToken: { valor: v.VERIFY_TOKEN || null, origen: origen.VERIFY_TOKEN },
      appId: v.META_APP_ID || "",
      cuenta: v.IG_USER_ID ? { id: v.IG_USER_ID, username: v.IG_USERNAME || null, pageId: v.PAGE_ID || null } : null,
      graphHost: v.GRAPH_HOST,
      dryRun: v.DRY_RUN === "true",
      utcOffset: Number(v.UTC_OFFSET_HORAS),
      urlAgente: v.URL_AGENTE || null,
    };
  }

  // Un texto vacío deja el valor como estaba; null lo borra.
  async guardarConfig(datos = {}) {
    const cambios = {};
    const texto = (v) => (v === null ? null : String(v).trim());

    if (datos.token !== undefined && texto(datos.token) !== "") cambios.IG_ACCESS_TOKEN = texto(datos.token);
    if (datos.secretoApp !== undefined && texto(datos.secretoApp) !== "") cambios.IG_APP_SECRET = texto(datos.secretoApp);

    if (datos.appId !== undefined && texto(datos.appId) !== "") {
      const v = texto(datos.appId);
      if (v !== null && !/^\d{5,25}$/.test(v)) return { ok: false, error: "El identificador de la app son solo números" };
      cambios.META_APP_ID = v;
    }
    if (datos.urlAgente !== undefined && texto(datos.urlAgente) !== "") {
      const v = texto(datos.urlAgente)?.replace(/\/+$/, "") ?? null;
      if (v !== null && !/^https:\/\/[^/\s]+$/.test(v)) return { ok: false, error: "La dirección del agente tiene que ser https://algo, sin nada después" };
      cambios.URL_AGENTE = v;
    }
    if (datos.cuenta !== undefined) {
      const c = datos.cuenta;
      if (c && !/^\d+$/.test(String(c.id))) return { ok: false, error: "Cuenta no válida" };
      cambios.IG_USER_ID = c ? String(c.id) : null;
      cambios.IG_USERNAME = c?.username ? String(c.username).slice(0, 60) : null;
      cambios.PAGE_ID = c?.pageId && /^\d+$/.test(String(c.pageId)) ? String(c.pageId) : null;
    }
    if (datos.graphHost !== undefined) {
      if (!["graph.facebook.com", "graph.instagram.com"].includes(datos.graphHost)) return { ok: false, error: "Servidor no válido" };
      cambios.GRAPH_HOST = datos.graphHost;
    }
    if (datos.dryRun !== undefined) cambios.DRY_RUN = datos.dryRun ? "true" : "false";
    if (datos.utcOffset !== undefined) {
      const h = Number(datos.utcOffset);
      if (!Number.isFinite(h) || Math.abs(h) > 14) return { ok: false, error: "Zona horaria no válida" };
      cambios.UTC_OFFSET_HORAS = String(h);
    }

    try {
      await guardarConfig(this.env, cambios);
    } catch (e) {
      return { ok: false, error: e.message };
    }
    return this.estadoConfig();
  }

  async generarVerifyToken() {
    try {
      await guardarConfig(this.env, { VERIFY_TOKEN: aleatorio(24) });
    } catch (e) {
      return { ok: false, error: e.message };
    }
    return this.estadoConfig();
  }

  // Prueba el token y la clave de la app, y busca las cuentas de Instagram a las que tiene acceso
  async probarConexion() {
    const env = await conConfig(this.env, { fresca: true });
    if (!env.IG_ACCESS_TOKEN) return { ok: false, error: "Primero pega el token" };
    const v = env.GRAPH_VERSION || "v23.0";
    const pedir = async (u) => {
      try {
        const r = await fetch(u, { headers: { Authorization: `Bearer ${env.IG_ACCESS_TOKEN}` } });
        return { ok: r.ok, datos: await r.json().catch(() => ({})) };
      } catch (e) {
        return { ok: false, datos: { error: { message: String(e) } } };
      }
    };

    const resultado = { ok: true, host: null, cuentas: [], secretoApp: null, permisosFaltantes: [], avisos: [] };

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
        const dados = new Set((permisos.datos.data ?? []).filter((x) => x.status === "granted").map((x) => x.permission));
        if (dados.size) resultado.permisosFaltantes = PERMISOS.filter((p) => !dados.has(p));
      }
    } else {
      const ig = await pedir(`https://graph.instagram.com/${v}/me?fields=user_id,username,profile_picture_url`);
      if (!ig.ok) {
        return { ok: false, error: "Meta no aceptó el token: " + (fb.datos?.error?.message || ig.datos?.error?.message || "sin detalle") };
      }
      resultado.host = "graph.instagram.com";
      const d = ig.datos;
      resultado.cuentas.push({ id: String(d.user_id || d.id), username: d.username || null, foto: d.profile_picture_url || null, pageId: null, pagina: null });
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

  // Conecta el webhook sin entrar al panel de desarrolladores de Meta:
  //   1) suscribe la app al objeto "instagram" (comments y messages) con tu dirección y tu token de verificación
  //   2) suscribe tu página a la app, para que lleguen los avisos de tu cuenta
  async conectarWebhook() {
    const env = await conConfig(this.env, { fresca: true });
    const faltan = [];
    if (!env.IG_ACCESS_TOKEN) faltan.push("el token");
    if (!env.META_APP_ID) faltan.push("el identificador de la app");
    if (!env.IG_APP_SECRET) faltan.push("la clave secreta de la app");
    if (!env.VERIFY_TOKEN) faltan.push("el token de verificación");
    if (!env.URL_AGENTE) faltan.push("la dirección del agente");
    if (faltan.length) return { ok: false, error: "Falta " + faltan.join(", ") };

    const v = env.GRAPH_VERSION || "v23.0";
    const pasos = [];

    const r1 = await fetch(`https://graph.facebook.com/${v}/${env.META_APP_ID}/subscriptions`, {
      method: "POST",
      body: new URLSearchParams({
        object: "instagram",
        callback_url: `${env.URL_AGENTE}/webhook`,
        fields: "comments,messages",
        include_values: "true",
        verify_token: env.VERIFY_TOKEN,
        access_token: `${env.META_APP_ID}|${env.IG_APP_SECRET}`,
      }),
    }).catch((e) => ({ ok: false, json: async () => ({ error: { message: String(e) } }) }));
    const d1 = await r1.json().catch(() => ({}));
    pasos.push({ paso: "Webhook de la app (comments y messages)", ok: r1.ok && d1.success !== false, detalle: d1.error?.message || null });

    if (env.PAGE_ID) {
      // Para suscribir la página hace falta el token de la página, que se pide con el token del usuario del sistema
      const rp = await fetch(`https://graph.facebook.com/${v}/${env.PAGE_ID}?fields=access_token`, {
        headers: { Authorization: `Bearer ${env.IG_ACCESS_TOKEN}` },
      }).catch(() => null);
      const dp = rp ? await rp.json().catch(() => ({})) : {};
      if (!dp.access_token) {
        pasos.push({ paso: "Suscribir tu página", ok: false, detalle: dp.error?.message || "No se pudo obtener el token de la página" });
      } else {
        let ok = false;
        let detalle = null;
        for (const campos of ["feed", "messages"]) {
          const r2 = await fetch(`https://graph.facebook.com/${v}/${env.PAGE_ID}/subscribed_apps`, {
            method: "POST",
            body: new URLSearchParams({ subscribed_fields: campos, access_token: dp.access_token }),
          }).catch(() => null);
          const d2 = r2 ? await r2.json().catch(() => ({})) : {};
          if (r2?.ok && d2.success !== false) {
            ok = true;
            detalle = null;
            break;
          }
          detalle = d2.error?.message || "Meta no respondió";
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

async function hmacHex(secreto, texto) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secreto), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const firma = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(texto));
  return [...new Uint8Array(firma)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
