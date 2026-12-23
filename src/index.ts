// JET Agent: respuestas por palabra clave en Instagram, una regla por pieza.
// Recibe los webhooks de Meta (comentarios y DMs) y contesta según las reglas activas de la base D1,
// que se manejan desde el panel (carpeta panel/), que vive en este mismo Worker.

import panel from "../panel/worker/index";
import type { EnvPanel } from "../panel/worker/tipos";
import { conConfig } from "./config";
import { type CuerpoWebhook, firmaValida, limpiar, procesar } from "./webhook";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname !== "/webhook") return panel.fetch(request, env, ctx);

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

    const cfg = await conConfig(env);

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
} satisfies ExportedHandler<EnvPanel>;

// Lo usa el panel separado de las versiones anteriores (jet-agent-panel) por service binding. No es accesible desde internet.
export { AgenteRPC } from "./rpc";
