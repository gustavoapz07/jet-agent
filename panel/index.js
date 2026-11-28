// Panel de automatizaciones del agente de Instagram.
// Va detrás de Cloudflare Access: además, cada pedido se verifica con el JWT que pone Access.

import { filaARegla, normalizar } from "../src/compartido.js";
import HTML from "./ui.html";

const ESTADOS = ["pendiente", "activa", "pausada"];
const TIPOS = ["reel", "carrusel", "otro"];

export default {
  async fetch(request, env) {
    const usuario = await autenticar(request, env);
    if (!usuario) {
      return new Response(
        "Acceso denegado. Este panel solo abre a través de Cloudflare Access.",
        { status: 403, headers: { "content-type": "text/plain; charset=utf-8" } }
      );
    }

    const url = new URL(request.url);
    try {
      if (url.pathname === "/" || url.pathname === "/index.html") {
        return new Response(HTML, {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "x-frame-options": "DENY",
            "referrer-policy": "no-referrer",
          },
        });
      }
      if (url.pathname.startsWith("/api/")) {
        // Los cambios exigen un encabezado propio: un sitio ajeno no puede mandarlo sin permiso (CORS)
        if (request.method !== "GET" && request.headers.get("x-panel") !== "1") {
          return error(403, "Pedido no permitido");
        }
        return await api(request, url, env, usuario);
      }
      return new Response("No encontrado", { status: 404 });
    } catch (e) {
      console.error(e);
      return error(500, "Algo falló en el panel: " + (e.message || e));
    }
  },
};

// ---------- API ----------

async function api(request, url, env, usuario) {
  const partes = url.pathname.split("/").filter(Boolean); // ["api", "reglas", "3", "estado"]
  const [, recurso, id, accion] = partes;
  const m = request.method;

  if (recurso === "yo" && m === "GET") return Response.json({ email: usuario });

  // ---------- Configuración (todo pasa por el agente, que es el único que maneja las claves) ----------
  if (recurso === "config") {
    if (!id && m === "GET") {
      const estado = await env.AGENTE.estadoConfig();
      // Si el agente todavía no sabe su dirección, se adivina desde la del panel (jet-agent-panel.x → jet-agent.x)
      if (!estado.urlAgente && url.hostname.startsWith("jet-agent-panel.")) {
        estado.urlAgenteSugerida = `https://jet-agent.${url.hostname.slice("jet-agent-panel.".length)}`;
      }
      return Response.json(estado);
    }
    if (!id && m === "PUT") return Response.json(await env.AGENTE.guardarConfig(await request.json()), { status: 200 });
    if (id === "probar" && m === "POST") return Response.json(await env.AGENTE.probarConexion());
    if (id === "verify-token" && m === "POST") return Response.json(await env.AGENTE.generarVerifyToken());
    if (id === "webhook" && m === "POST") return Response.json(await env.AGENTE.conectarWebhook());
  }

  // La zona horaria también vive en la configuración
  env = { ...env, UTC_OFFSET_HORAS: await zonaHoraria(env) };

  if (recurso === "reglas") {
    if (!id && m === "GET") return Response.json(await listarReglas(env));
    if (!id && m === "POST") return guardarRegla(env, null, await request.json());
    if (id && !accion && m === "PUT") return guardarRegla(env, Number(id), await request.json());
    if (id && !accion && m === "DELETE") {
      await env.DB.prepare("DELETE FROM reglas WHERE id = ?").bind(Number(id)).run();
      return Response.json({ ok: true });
    }
    if (id && accion === "estado" && m === "POST") {
      const { estado } = await request.json();
      if (!ESTADOS.includes(estado)) return error(400, "Estado no válido");
      await env.DB.prepare("UPDATE reglas SET estado = ?, actualizado = datetime('now') WHERE id = ?")
        .bind(estado, Number(id))
        .run();
      return Response.json({ ok: true });
    }
  }

  // Respuestas por día de los últimos 14 días (en tu zona horaria) para el gráfico del encabezado
  if (recurso === "resumen" && m === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT date(fecha, ?) AS dia, COUNT(*) AS total, SUM(resultado = 'error') AS errores " +
        "FROM actividad WHERE fecha >= datetime('now', '-15 days') GROUP BY dia"
    )
      .bind(desfase(env))
      .all();
    const porDia = Object.fromEntries(results.map((r) => [r.dia, r]));
    const dias = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() + horas(env) * 3600 * 1000 - i * 86400 * 1000).toISOString().slice(0, 10);
      dias.push({ dia: d, total: porDia[d]?.total || 0, errores: porDia[d]?.errores || 0 });
    }
    return Response.json({ dias });
  }

  if (recurso === "posts" && m === "GET") {
    return Response.json(await env.AGENTE.posts(Number(url.searchParams.get("limite")) || 24));
  }

  if (recurso === "actividad" && m === "GET") {
    const limite = Math.min(Number(url.searchParams.get("limite")) || 50, 200);
    const reglaId = url.searchParams.get("regla");
    const sql =
      "SELECT a.*, r.pieza, r.palabras FROM actividad a LEFT JOIN reglas r ON r.id = a.regla_id " +
      (reglaId ? "WHERE a.regla_id = ? " : "") +
      "ORDER BY a.fecha DESC, a.id DESC LIMIT ?";
    const stmt = reglaId ? env.DB.prepare(sql).bind(Number(reglaId), limite) : env.DB.prepare(sql).bind(limite);
    const { results } = await stmt.all();
    return Response.json(results);
  }

  return error(404, "Ruta no encontrada");
}

async function listarReglas(env) {
  const [{ results: filas }, { results: stats }, { results: serie }] = await env.DB.batch([
    env.DB.prepare("SELECT * FROM reglas ORDER BY CASE estado WHEN 'pendiente' THEN 0 WHEN 'activa' THEN 1 ELSE 2 END, id DESC"),
    env.DB.prepare(
      "SELECT regla_id, COUNT(*) AS total, SUM(canal = 'comentario') AS comentarios, SUM(canal = 'dm') AS dms, " +
        "SUM(resultado = 'error') AS errores, MAX(fecha) AS ultima, " +
        "SUM(fecha >= datetime('now', '-7 days')) AS semana FROM actividad GROUP BY regla_id"
    ),
    env.DB.prepare(
      "SELECT regla_id, date(fecha, ?) AS dia, COUNT(*) AS total FROM actividad " +
        "WHERE fecha >= datetime('now', '-8 days') GROUP BY regla_id, dia"
    ).bind(desfase(env)),
  ]);
  const porRegla = Object.fromEntries(stats.map((s) => [s.regla_id, s]));
  const ultimos7 = [];
  for (let i = 6; i >= 0; i--) ultimos7.push(new Date(Date.now() + horas(env) * 3600 * 1000 - i * 86400 * 1000).toISOString().slice(0, 10));
  const seriePor = {};
  for (const s of serie) (seriePor[s.regla_id] ??= {})[s.dia] = s.total;
  return filas.map((f) => {
    const s = porRegla[f.id] || {};
    const serie7 = ultimos7.map((d) => seriePor[f.id]?.[d] || 0);
    return {
      ...filaARegla(f),
      stats: {
        total: s.total || 0,
        comentarios: s.comentarios || 0,
        dms: s.dms || 0,
        errores: s.errores || 0,
        semana: s.semana || 0,
        ultima: s.ultima || null,
        serie7,
      },
    };
  });
}

async function guardarRegla(env, id, d) {
  const limpiarLista = (v, max) =>
    (Array.isArray(v) ? v : [])
      .map((x) => String(x ?? "").trim())
      .filter(Boolean)
      .slice(0, max);

  const pieza = String(d.pieza ?? "").trim().slice(0, 120);
  const palabras = [...new Set(limpiarLista(d.palabras, 10).map((p) => p.toLowerCase()))];
  const mensajes = limpiarLista(d.mensajes, 5).map((t) => t.slice(0, 1000));
  const respuestas = limpiarLista(d.respuestasPublicas, 10).map((t) => t.slice(0, 300));
  const estado = ESTADOS.includes(d.estado) ? d.estado : "pendiente";
  const tipo = TIPOS.includes(d.tipo) ? d.tipo : "reel";
  const mediaId = d.mediaId && /^\d+$/.test(String(d.mediaId)) ? String(d.mediaId) : null;

  if (!pieza) return error(400, "Ponle nombre a la pieza");
  if (!palabras.length || palabras.some((p) => !normalizar(p).trim())) return error(400, "Falta la palabra clave");
  if (!mensajes.length) return error(400, "Escribe al menos un mensaje para el DM");
  if (!d.enComentarios && !d.enDMs) return error(400, "Elige si responde en comentarios, en DMs o en ambos");

  // La palabra no puede estar en otra pieza que no esté pausada
  const { results: otras } = await env.DB.prepare("SELECT id, pieza, palabras FROM reglas WHERE estado != 'pausada' AND id != ?")
    .bind(id ?? -1)
    .all();
  for (const o of otras) {
    const usadas = filaARegla(o).palabras.map((p) => normalizar(p));
    const repetida = palabras.find((p) => usadas.includes(normalizar(p)));
    if (repetida && estado !== "pausada") {
      return error(409, `La palabra «${repetida.toUpperCase()}» ya la usa «${o.pieza}». Elige otra o pausa esa pieza.`);
    }
  }

  const valores = [
    pieza,
    tipo,
    String(d.carpeta ?? "").slice(0, 300) || null,
    estado,
    JSON.stringify(palabras),
    mediaId,
    mediaId ? String(d.mediaPermalink ?? "").slice(0, 300) || null : null,
    d.enComentarios ? 1 : 0,
    d.enDMs ? 1 : 0,
    JSON.stringify(respuestas),
    JSON.stringify(mensajes),
    String(d.notas ?? "").slice(0, 2000) || null,
  ];

  if (id) {
    const r = await env.DB.prepare(
      "UPDATE reglas SET pieza=?, tipo=?, carpeta=?, estado=?, palabras=?, media_id=?, media_permalink=?, en_comentarios=?, en_dms=?, " +
        "respuestas_publicas=?, mensajes=?, notas=?, actualizado=datetime('now') WHERE id=?"
    )
      .bind(...valores, id)
      .run();
    if (!r.meta.changes) return error(404, "Esa pieza ya no existe");
    return Response.json({ ok: true, id });
  }
  const r = await env.DB.prepare(
    "INSERT INTO reglas (pieza, tipo, carpeta, estado, palabras, media_id, media_permalink, en_comentarios, en_dms, respuestas_publicas, mensajes, notas) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"
  )
    .bind(...valores)
    .run();
  return Response.json({ ok: true, id: r.meta.last_row_id });
}

async function zonaHoraria(env) {
  try {
    const f = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'utc_offset'").first();
    return f?.valor ?? env.UTC_OFFSET_HORAS;
  } catch {
    return env.UTC_OFFSET_HORAS;
  }
}

// Zona horaria del panel (se elige en Configuración, por defecto -5)
function horas(env) {
  const h = Number(env.UTC_OFFSET_HORAS ?? -5);
  return Number.isFinite(h) && Math.abs(h) <= 14 ? h : -5;
}
function desfase(env) {
  const h = horas(env);
  return `${h >= 0 ? "+" : ""}${h} hours`;
}

function error(status, mensaje) {
  return Response.json({ ok: false, error: mensaje }, { status });
}

// ---------- Cloudflare Access ----------

let llavesCache = null;

async function autenticar(request, env) {
  if (env.DEV_SIN_ACCESS === "true") return "dev@local"; // solo en local (.dev.vars del panel)
  const equipo = (env.ACCESS_TEAM_DOMAIN || "").replace(/\/$/, "");
  if (!equipo || !env.ACCESS_AUD) return null; // sin configurar → nadie entra

  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) return null;
  try {
    const [h, p, s] = token.split(".");
    const header = JSON.parse(b64urlTexto(h));
    const payload = JSON.parse(b64urlTexto(p));

    const ahora = Math.floor(Date.now() / 1000);
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.includes(env.ACCESS_AUD)) return null;
    if (payload.iss !== equipo) return null;
    if (!payload.exp || payload.exp < ahora) return null;

    const llave = await llavePublica(equipo, header.kid);
    if (!llave) return null;
    const ok = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      llave,
      b64urlBytes(s),
      new TextEncoder().encode(`${h}.${p}`)
    );
    return ok ? payload.email || "usuario" : null;
  } catch (e) {
    console.warn("JWT de Access inválido:", e.message);
    return null;
  }
}

async function llavePublica(equipo, kid) {
  if (!llavesCache || llavesCache.vence < Date.now() || !llavesCache.llaves[kid]) {
    const r = await fetch(`${equipo}/cdn-cgi/access/certs`);
    const { keys } = await r.json();
    const llaves = {};
    for (const k of keys ?? []) {
      llaves[k.kid] = await crypto.subtle.importKey("jwk", k, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    }
    llavesCache = { llaves, vence: Date.now() + 60 * 60 * 1000 };
  }
  return llavesCache.llaves[kid] || null;
}

function b64urlBytes(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
function b64urlTexto(s) {
  return new TextDecoder().decode(b64urlBytes(s));
}
