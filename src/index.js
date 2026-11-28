// JET Agent: respuestas por palabra clave en Instagram, una regla por pieza.
// Recibe los webhooks de Meta (comentarios y DMs) y contesta según las reglas activas de la base D1,
// que se manejan desde el panel (carpeta panel/).

import { reglasActivas, buscarRegla, graph, normalizar } from "./compartido.js";
import { conConfig, guardarConfig } from "./config.js";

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

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return new Response("JSON inválido", { status: 400 });
    }

    // 3) Contestar 200 al tiro y procesar en segundo plano (si tardamos, Meta reintenta y duplica)
    ctx.waitUntil(procesar(body, cfgUsada).catch((e) => console.error("Error procesando evento:", e)));
    return new Response("EVENT_RECEIVED", { status: 200 });
  },
};

export async function procesar(body, env) {
  console.log("Evento:", resumenEvento(body));
  if (body.object !== "instagram") return;

  let reglas = null; // se cargan solo si hace falta
  const obtenerReglas = async () => (reglas ??= await reglasActivas(env.DB));

  for (const entry of body.entry ?? []) {
    const miId = String(entry.id); // id de tu cuenta de Instagram

    for (const change of entry.changes ?? []) {
      if (change.field === "comments") await alComentario(change.value, miId, env, obtenerReglas);
    }
    for (const evento of entry.messaging ?? []) {
      await alMensaje(evento, miId, env, obtenerReglas);
    }
  }
}

// ---------- Comentarios ----------

async function alComentario(c, miId, env, obtenerReglas) {
  if (!c?.id || !c.text) return;
  if (String(c.from?.id) === miId) return; // nuestras propias respuestas también llegan como comentario

  const regla = buscarRegla(await obtenerReglas(), c.text, "comentario", c.media?.id);
  if (!regla) return;

  const usuario = c.from?.username ? `@${c.from.username}` : c.from?.id;
  console.log(`Comentario de ${usuario} activó [${regla.palabras[0]}] (${regla.pieza}, mediaId ${c.media?.id ?? "?"}): "${c.text}"`);
  const errores = [];

  // Desde un comentario, Meta deja mandar UNA sola respuesta privada a quien nunca te escribió
  // (el segundo mensaje sale "fuera de la ventana permitida"). Por eso aquí van todos juntos en un DM.
  const mensajes = regla.mensajes.filter(Boolean);
  if (mensajes.length) {
    const r = await graph(env, "POST", `${miId}/messages`, {
      recipient: { comment_id: c.id },
      message: { text: mensajes.join("\n\n") },
    });
    if (!r.ok) errores.push(`DM: ${r.error}`);
  }

  // Respuesta pública en el hilo del comentario
  if (regla.respuestasPublicas.length) {
    const texto = regla.respuestasPublicas[Math.floor(Math.random() * regla.respuestasPublicas.length)];
    const r = await graph(env, "POST", `${c.id}/replies`, { message: texto });
    if (!r.ok) errores.push(`Respuesta pública: ${r.error}`);
  }

  await registrar(env, regla.id, "comentario", usuario, c.text, errores);
}

// ---------- Mensajes directos ----------

async function alMensaje(e, miId, env, obtenerReglas) {
  const m = e.message;
  if (!m?.text || m.is_echo) return; // ignorar adjuntos sin texto y los mensajes que mandamos nosotros
  if (String(e.sender?.id) === miId) return;

  // En DMs solo cuentan los mensajes cortos («IDEA», «hola, idea»): así una palabra común
  // dentro de una conversación normal («buena idea, hagámoslo») no dispara el automático.
  if (normalizar(m.text).trim().split(" ").length > MAX_PALABRAS_DM) return;

  const regla = buscarRegla(await obtenerReglas(), m.text, "dm");
  if (!regla || !regla.mensajes.length) return; // sin palabra clave → lo respondes tú a mano

  // Intentar mostrar el @usuario en la actividad
  let usuario = e.sender.id;
  const perfil = await graph(env, "GET", `${e.sender.id}?fields=username`);
  if (perfil.ok && perfil.data?.username) usuario = `@${perfil.data.username}`;

  // Una sola vez por persona y pieza: si ya le contestamos, lo sigues tú
  if (await yaRespondido(env, regla.id, [usuario, String(e.sender.id)])) {
    console.log(`DM de ${usuario} con [${regla.palabras[0]}] ignorado: ya se le respondió antes`);
    return;
  }

  console.log(`DM de ${e.sender.id} activó [${regla.palabras[0]}] (${regla.pieza}): "${m.text}"`);
  const errores = [];
  for (const texto of regla.mensajes.filter(Boolean)) {
    const r = await graph(env, "POST", `${miId}/messages`, { recipient: { id: e.sender.id }, message: { text: texto } });
    if (!r.ok) errores.push(`DM: ${r.error}`);
  }

  await registrar(env, regla.id, "dm", usuario, m.text, errores);
}

const MAX_PALABRAS_DM = 6;

async function yaRespondido(env, reglaId, usuarios) {
  try {
    const f = await env.DB.prepare(
      "SELECT 1 FROM actividad WHERE regla_id = ? AND canal = 'dm' AND resultado = 'ok' AND usuario IN (?, ?) LIMIT 1"
    )
      .bind(reglaId, usuarios[0], usuarios[1])
      .first();
    return !!f;
  } catch {
    return false;
  }
}

async function registrar(env, reglaId, canal, usuario, texto, errores) {
  try {
    await env.DB.prepare(
      "INSERT INTO actividad (regla_id, canal, usuario, texto, resultado, detalle) VALUES (?, ?, ?, ?, ?, ?)"
    )
      .bind(reglaId, canal, String(usuario ?? ""), String(texto).slice(0, 200), errores.length ? "error" : "ok", errores.join(" · ") || null)
      .run();
  } catch (e) {
    console.error("No se pudo registrar la actividad:", e);
  }
}

// Resumen corto del evento para los registros
function resumenEvento(body) {
  return JSON.stringify({
    object: body.object,
    entry: (body.entry ?? []).map((e) => ({
      id: e.id,
      changes: (e.changes ?? []).map((c) => ({
        field: c.field,
        de: c.value?.from?.username ?? c.value?.from?.id,
        texto: c.value?.text?.slice(0, 60),
        media: c.value?.media?.id,
      })),
      messaging: (e.messaging ?? []).map((m) => ({
        de: m.sender?.id,
        texto: m.message?.text?.slice(0, 60),
        eco: m.message?.is_echo,
        otro: m.message ? undefined : Object.keys(m).filter((k) => !["sender", "recipient", "timestamp"].includes(k)),
      })),
    })),
  });
}

// Prueba qué variante de la API acepta el token (no muestra el token).
// Uso: /diagnostico?clave=<VERIFY_TOKEN>&ig=<id de la cuenta>
async function diagnostico(url, env) {
  if (!env.VERIFY_TOKEN || url.searchParams.get("clave") !== env.VERIFY_TOKEN) {
    return new Response("Forbidden", { status: 403 });
  }
  const v = env.GRAPH_VERSION || "v23.0";
  const pruebas = {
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
  const resultado = {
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

async function firmaValida(raw, header, secreto) {
  if (!header || !secreto || !header.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secreto),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const firma = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
  const esperado = [...new Uint8Array(firma)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const recibido = header.slice(7);
  if (recibido.length !== esperado.length) return false;
  let diff = 0;
  for (let i = 0; i < esperado.length; i++) diff |= esperado.charCodeAt(i) ^ recibido.charCodeAt(i);
  return diff === 0;
}

// ---------- Para el panel (por service binding, no es accesible desde internet) ----------
export { AgenteRPC } from "./rpc.js";
