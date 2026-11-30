// JET Agent: respuestas por palabra clave en Instagram, una regla por pieza.
// Recibe los webhooks de Meta (comentarios y DMs) y contesta según las reglas activas de la base D1,
// que se manejan desde el panel (carpeta panel/).

import { reglasActivas } from "./compartido";
import { conConfig, guardarConfig } from "./config";
import type { EnvAgente, EnvConConfig } from "./tipos";
import { type CuerpoWebhook, firmaValida, limpiar, procesar } from "./webhook";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cfg = await conConfig(env);

    // La primera vez que alguien abre el agente en internet, guarda su dirección para mostrarla en el panel
    if (!cfg.URL_AGENTE && url.protocol === "https:" && !/^(localhost|127\.0\.0\.1)$/.test(url.hostname)) {
      ctx.waitUntil(guardarConfig(env, { URL_AGENTE: url.origin }).catch(() => {}));
    }

    if (url.pathname === "/diagnostico") return diagnostico(url, cfg);
    if (url.pathname !== "/webhook") return new Response("ok");

    // 1) Meta verifica el webhook con un GET al suscribirlo
    if (request.method === "GET") {
      const mode = url.searchParams.get("hub.mode");
      const token = url.searchParams.get("hub.verify_token");
      const challenge = url.searchParams.get("hub.challenge");
      // Sin caché: el token puede haberse generado en el panel hace un segundo
      const { VERIFY_TOKEN } = await conConfig(env, { fresca: true });
      if (mode === "subscribe" && token && VERIFY_TOKEN && token === VERIFY_TOKEN) {
        return new Response(challenge ?? "", { status: 200 });
      }
      return new Response("Forbidden", { status: 403 });
    }

    if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

    // 2) Validar que el evento viene de Meta (firma HMAC con el secreto de la app)
    const raw = await request.text();
    const firma = request.headers.get("x-hub-signature-256");
    let cfgUsada = cfg;
    let valida = await firmaValida(raw, firma, cfg.IG_APP_SECRET);
    if (!valida) {
      // Por si la clave se acaba de cambiar en el panel
      cfgUsada = await conConfig(env, { fresca: true });
      valida = await firmaValida(raw, firma, cfgUsada.IG_APP_SECRET);
    }
    if (!valida) {
      console.warn("Evento rechazado: firma inválida (¿IG_APP_SECRET equivocado?)");
      return new Response("Firma inválida", { status: 401 });
    }

    let body: CuerpoWebhook;
    try {
      body = JSON.parse(raw);
    } catch {
      return new Response("JSON inválido", { status: 400 });
    }

    // 3) Contestar 200 al tiro y procesar en segundo plano (si tardamos, Meta reintenta y duplica)
    ctx.waitUntil(procesar(body, cfgUsada).catch((e) => console.error("Error procesando evento:", e)));
    return new Response("EVENT_RECEIVED", { status: 200 });
  },

  // Una vez al día (ver "triggers" en wrangler.jsonc): borra lo viejo
  async scheduled(_controlador, env, ctx) {
    ctx.waitUntil(conConfig(env, { fresca: true }).then(limpiar));
  },
} satisfies ExportedHandler<EnvAgente>;

// Prueba qué variante de la API acepta el token (no muestra el token).
// Uso: /diagnostico?clave=<VERIFY_TOKEN>&ig=<id de la cuenta>
async function diagnostico(url: URL, env: EnvConConfig) {
  if (!env.VERIFY_TOKEN || url.searchParams.get("clave") !== env.VERIFY_TOKEN) {
    return new Response("Forbidden", { status: 403 });
  }
  const v = env.GRAPH_VERSION || "v23.0";
  const pruebas: Record<string, string> = {
    instagram_me: `https://graph.instagram.com/${v}/me?fields=user_id,username`,
    facebook_me: `https://graph.facebook.com/${v}/me?fields=id,name`,
    // Tus páginas con su cuenta de Instagram: de aquí sale el IG_USER_ID
    cuentas_instagram: `https://graph.facebook.com/${v}/me/accounts?fields=name,instagram_business_account{id,username}`,
  };
  const ig = url.searchParams.get("ig");
  if (ig && /^\d+$/.test(ig)) {
    pruebas.cuenta_ig = `https://graph.facebook.com/${v}/${ig}?fields=id,username,followers_count`;
    pruebas.conversaciones = `https://graph.facebook.com/${v}/${ig}/conversations?platform=instagram&limit=1`;
  }
  const resultado: Record<string, unknown> = {
    token_cargado: Boolean(env.IG_ACCESS_TOKEN),
    secreto_cargado: Boolean(env.IG_APP_SECRET),
    host_actual: env.GRAPH_HOST,
    dry_run: env.DRY_RUN,
    reglas_activas: (await reglasActivas(env.DB).catch(() => [])).map((r) => r.palabras.join("/")),
  };
  for (const [nombre, u] of Object.entries(pruebas)) {
    try {
      const r = await fetch(u, { headers: { Authorization: `Bearer ${env.IG_ACCESS_TOKEN}` } });
      resultado[nombre] = { status: r.status, respuesta: await r.json().catch(() => null) };
    } catch (e) {
      resultado[nombre] = { error: String(e) };
    }
  }
  return Response.json(resultado);
}

// ---------- Para el panel (por service binding, no es accesible desde internet) ----------
export { AgenteRPC } from "./rpc";
