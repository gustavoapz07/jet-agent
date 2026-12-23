// Lo que hace el agente con cada aviso de Meta: comentarios y mensajes directos.

import { buscarRegla, graph, normalizar, reglasActivas } from "./compartido";
import type { Canal, EnvConConfig, Regla } from "./tipos";

/** En DMs solo cuentan los mensajes cortos, para no saltar en medio de una conversación. */
export const MAX_PALABRAS_DM = 6;

// Lo mínimo que se usa del cuerpo que manda Meta
interface Comentario {
  id?: string;
  text?: string;
  from?: { id?: string; username?: string };
  media?: { id?: string };
}
interface EventoMensaje {
  sender?: { id?: string };
  recipient?: { id?: string };
  message?: { mid?: string; text?: string; is_echo?: boolean };
  [otro: string]: unknown;
}
export interface CuerpoWebhook {
  object?: string;
  entry?: {
    id: string | number;
    changes?: { field: string; value: Comentario }[];
    messaging?: EventoMensaje[];
  }[];
}

export async function procesar(body: CuerpoWebhook, env: EnvConConfig) {
  console.log("Evento:", resumenEvento(body));
  if (body.object !== "instagram") return;

  let reglas: Regla[] | null = null; // se cargan solo si hace falta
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

async function alComentario(c: Comentario, miId: string, env: EnvConConfig, obtenerReglas: () => Promise<Regla[]>) {
  if (!c?.id || !c.text) return;
  const autorId = String(c.from?.id ?? "");
  if (autorId === miId) return; // nuestras propias respuestas también llegan como comentario

  const regla = buscarRegla(await obtenerReglas(), c.text, "comentario", c.media?.id);
  if (!regla) return;

  // Meta a veces repite el aviso: si este comentario ya se procesó, no se responde otra vez
  if (!(await primeraVez(env, `c:${c.id}`))) return;

  const usuario = c.from?.username ? `@${c.from.username}` : autorId;
  // Una sola vez por persona y pieza: si ya le llegó, lo sigues tú
  if (await yaRespondido(env, regla.id, autorId, [usuario])) {
    console.log(`Comentario de ${usuario} con [${regla.palabras[0]}] ignorado: ya se le respondió antes`);
    return;
  }

  console.log(`Comentario de ${usuario} activó [${regla.palabras[0]}] (${regla.pieza}, mediaId ${c.media?.id ?? "?"}): "${c.text}"`);
  const errores: string[] = [];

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

  // Respuesta pública en el hilo del comentario (va rotando para que no se vea como robot)
  if (regla.respuestasPublicas.length) {
    const texto = regla.respuestasPublicas[Math.floor(Math.random() * regla.respuestasPublicas.length)];
    const r = await graph(env, "POST", `${c.id}/replies`, { message: texto });
    if (!r.ok) errores.push(`Respuesta pública: ${r.error}`);
  }

  await registrar(env, regla.id, "comentario", usuario, autorId, c.text, errores);
}

// ---------- Mensajes directos ----------

async function alMensaje(e: EventoMensaje, miId: string, env: EnvConConfig, obtenerReglas: () => Promise<Regla[]>) {
  const m = e.message;
  if (!m?.text || m.is_echo) return; // ignorar adjuntos sin texto y los mensajes que mandamos nosotros
  const autorId = String(e.sender?.id ?? "");
  if (!autorId || autorId === miId) return;

  // «IDEA» o «hola, idea» sí; «buena idea, hagámoslo» no.
  if (normalizar(m.text).trim().split(" ").length > MAX_PALABRAS_DM) return;

  const regla = buscarRegla(await obtenerReglas(), m.text, "dm");
  if (!regla || !regla.mensajes.length) return; // sin palabra clave → lo respondes tú a mano

  if (m.mid && !(await primeraVez(env, `m:${m.mid}`))) return;

  // Primero se revisa con el id, que no cuesta nada. Al @usuario solo se le pregunta a Meta si de verdad se va a responder.
  if (await yaRespondido(env, regla.id, autorId)) {
    console.log(`DM de ${autorId} con [${regla.palabras[0]}] ignorado: ya se le respondió antes`);
    return;
  }
  let usuario = autorId;
  const perfil = await graph<{ username?: string }>(env, "GET", `${autorId}?fields=username`);
  if (perfil.ok && perfil.data?.username) usuario = `@${perfil.data.username}`;
  // Los registros viejos (de antes de guardar el id) solo tienen el @usuario
  if (usuario !== autorId && (await yaRespondido(env, regla.id, null, [usuario]))) {
    console.log(`DM de ${usuario} con [${regla.palabras[0]}] ignorado: ya se le respondió antes`);
    return;
  }

  console.log(`DM de ${usuario} activó [${regla.palabras[0]}] (${regla.pieza}): "${m.text}"`);
  const errores: string[] = [];
  for (const texto of regla.mensajes.filter(Boolean)) {
    const r = await graph(env, "POST", `${miId}/messages`, { recipient: { id: autorId }, message: { text: texto } });
    if (!r.ok) errores.push(`DM: ${r.error}`);
  }

  await registrar(env, regla.id, "dm", usuario, autorId, m.text, errores);
}

// ---------- Base de datos ----------

/** true si el evento es nuevo (y lo deja marcado). Si la tabla no existe todavía, deja pasar. */
async function primeraVez(env: EnvConConfig, id: string) {
  try {
    const r = await env.DB.prepare("INSERT OR IGNORE INTO eventos (id) VALUES (?)").bind(id).run();
    if (!r.meta.changes) {
      console.log(`Evento ${id} repetido: Meta lo mandó otra vez, no se responde de nuevo`);
      return false;
    }
  } catch (e) {
    console.error("No se pudo marcar el evento:", e);
  }
  return true;
}

/** ¿Ya le llegó la respuesta de esta pieza a esta persona, por comentario o por DM? (lo del modo prueba no cuenta) */
async function yaRespondido(env: EnvConConfig, reglaId: number, usuarioId: string | null, nombres: string[] = []) {
  const condiciones: string[] = [];
  const valores: (string | number)[] = [reglaId];
  if (usuarioId) {
    condiciones.push("usuario_id = ?", "usuario = ?");
    valores.push(usuarioId, usuarioId);
  }
  for (const n of nombres.filter(Boolean)) {
    condiciones.push("usuario = ?");
    valores.push(n);
  }
  if (!condiciones.length) return false;
  try {
    const f = await env.DB.prepare(
      `SELECT 1 FROM actividad WHERE regla_id = ? AND resultado = 'ok' AND (${condiciones.join(" OR ")}) LIMIT 1`
    )
      .bind(...valores)
      .first();
    return !!f;
  } catch {
    return false;
  }
}

async function registrar(
  env: EnvConConfig,
  reglaId: number,
  canal: Canal,
  usuario: string,
  usuarioId: string,
  texto: string,
  errores: string[]
) {
  try {
    await env.DB.prepare(
      "INSERT INTO actividad (regla_id, canal, usuario, usuario_id, texto, resultado, detalle) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
      // En modo prueba queda como "prueba": así, al apagarlo, a esa persona sí se le responde
      .bind(reglaId, canal, usuario, usuarioId || null, texto.slice(0, 200), errores.length ? "error" : env.DRY_RUN === "true" ? "prueba" : "ok", errores.join(" · ") || null)
      .run();
  } catch (e) {
    console.error("No se pudo registrar la actividad:", e);
  }
}

/** Borra lo viejo: eventos de más de 30 días y la actividad más vieja que RETENCION_DIAS. */
export async function limpiar(env: EnvConConfig) {
  const dias = Number(env.RETENCION_DIAS);
  const sentencias = [
    env.DB.prepare("DELETE FROM eventos WHERE fecha < datetime('now', '-30 days')"),
    env.DB.prepare("DELETE FROM intentos WHERE vence < unixepoch()"),
  ];
  if (Number.isFinite(dias) && dias > 0) {
    sentencias.push(env.DB.prepare("DELETE FROM actividad WHERE fecha < datetime('now', ?)").bind(`-${Math.floor(dias)} days`));
  }
  const res = await env.DB.batch(sentencias);
  const borrados = { eventos: res[0].meta.changes, actividad: res[2]?.meta.changes ?? 0 };
  console.log(`Limpieza: ${borrados.eventos} eventos y ${borrados.actividad} registros de actividad borrados`);
  return borrados;
}

/** Firma HMAC que Meta pone en cada aviso, comparada en tiempo constante. */
export async function firmaValida(raw: string, header: string | null, secreto: string | undefined) {
  if (!header || !secreto || !header.startsWith("sha256=")) return false;
  const esperado = await hmacHex(secreto, raw);
  const recibido = header.slice(7);
  if (recibido.length !== esperado.length) return false;
  let diff = 0;
  for (let i = 0; i < esperado.length; i++) diff |= esperado.charCodeAt(i) ^ recibido.charCodeAt(i);
  return diff === 0;
}

export async function hmacHex(secreto: string, texto: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secreto), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const firma = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(texto));
  return [...new Uint8Array(firma)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Resumen corto del evento para los registros. */
function resumenEvento(body: CuerpoWebhook) {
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
