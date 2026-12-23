// Panel de automatizaciones del agente de Instagram.
// Corre en el mismo Worker que el agente (src/index.ts le pasa todo lo que no es /webhook).
// La interfaz la puede abrir cualquiera, pero no trae datos: todo /api pide haber entrado con la contraseña.

import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { filaARegla, normalizar } from "../../src/compartido";
import { esquemaEstado, esquemaRegla, primerError } from "../../src/esquemas";
import { AgenteRPC } from "../../src/rpc";
import type { DiaResumen, FilaActividad, FilaRegla, ReglaConStats } from "../../src/tipos";
import { anotarIntento, claveCorrecta, crearSesion, DIAS_SESION, huellaDe, olvidarIntentos, problemaClave, sesionValida } from "./sesion";
import type { EnvPanel, Variables } from "./tipos";

type Contexto = { Bindings: EnvPanel; Variables: Variables };

const app = new Hono<Contexto>();

const SEGURIDAD: Record<string, string> = {
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  // Las miniaturas de los posts vienen de los servidores de Instagram, por eso img-src https:
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; " +
    "font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

// 1) Los cambios exigen un encabezado propio: un sitio ajeno no puede mandarlo sin permiso (CORS)
app.use("/api/*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.header("x-panel") !== "1") return error(c, 403, "Pedido no permitido");
  c.header("cache-control", "no-store");
  await next();
});

app.onError((e, c) => {
  console.error(e);
  return error(c, 500, "Algo falló en el panel: " + (e.message || e));
});

// ---------- API ----------

const api = app.basePath("/api");

// 2) Lo único que se puede pedir sin haber entrado
api.get("/sesion", async (c) => c.json({ dentro: await estaDentro(c), problema: problemaClave(c.env) }));

api.post("/sesion", async (c) => {
  if (problemaClave(c.env)) return error(c, 403, "Primero configura CLAVE_PANEL en Cloudflare");
  const clave = (await cuerpo(c))?.clave;
  if (typeof clave !== "string" || !clave || clave.length > 500) return error(c, 400, "Escribe la contraseña");
  const huella = await huellaDe(c.env, c.req.header("cf-connecting-ip") || "local");
  const espera = await anotarIntento(c.env.DB, huella);
  if (espera) {
    c.header("retry-after", String(espera));
    return error(c, 429, `Demasiados intentos. Prueba otra vez en ${Math.ceil(espera / 60)} min.`);
  }
  if (!(await claveCorrecta(c.env, clave))) return error(c, 401, "Esa no es la contraseña");
  await olvidarIntentos(c.env.DB, huella);
  const { nombre, opciones } = cookieDe(c);
  setCookie(c, nombre, await crearSesion(c.env), { ...opciones, httpOnly: true, sameSite: "Strict", maxAge: DIAS_SESION * 86400 });
  return c.json({ ok: true });
});

api.delete("/sesion", (c) => {
  const { nombre, opciones } = cookieDe(c);
  deleteCookie(c, nombre, opciones);
  return c.json({ ok: true });
});

// 3) De aquí para abajo, nadie pasa sin la contraseña
api.use("*", async (c, next) => {
  if (!(await estaDentro(c))) return error(c, 401, "Entra con tu contraseña");
  c.set("agente", new AgenteRPC(c.executionCtx as ExecutionContext, c.env));
  c.set("horas", await zonaHoraria(c.env));
  await next();
});

// Configuración: todo pasa por el agente, que es el único que maneja las claves
api.get("/config", async (c) => {
  const estado = await c.get("agente").estadoConfig();
  // El agente vive en la misma dirección que el panel
  const url = new URL(c.req.url);
  if (!estado.urlAgente && url.protocol === "https:") estado.urlAgenteSugerida = url.origin;
  return c.json(estado);
});
api.put("/config", async (c) => c.json(await c.get("agente").guardarConfig(await cuerpo(c))));
api.post("/config/probar", async (c) => c.json(await c.get("agente").probarConexion()));
api.post("/config/verify-token", async (c) => c.json(await c.get("agente").generarVerifyToken()));
api.post("/config/webhook", async (c) => c.json(await c.get("agente").conectarWebhook()));
api.post("/config/cuenta", async (c) => {
  const d = (await cuerpo(c)) as { id?: unknown } | null;
  return c.json(await c.get("agente").usarCuenta(String(d?.id ?? "")));
});

api.get("/reglas", async (c) => c.json(await listarReglas(c.env.DB, c.get("horas"))));
api.post("/reglas", async (c) => guardarRegla(c, null));
api.put("/reglas/:id{[0-9]+}", async (c) => guardarRegla(c, Number(c.req.param("id"))));
api.delete("/reglas/:id{[0-9]+}", async (c) => {
  await c.env.DB.prepare("DELETE FROM reglas WHERE id = ?").bind(Number(c.req.param("id"))).run();
  return c.json({ ok: true });
});
api.post("/reglas/:id{[0-9]+}/estado", async (c) => {
  const r = esquemaEstado.safeParse(await cuerpo(c));
  if (!r.success) return error(c, 400, primerError(r.error));
  await c.env.DB.prepare("UPDATE reglas SET estado = ?, actualizado = datetime('now') WHERE id = ?")
    .bind(r.data.estado, Number(c.req.param("id")))
    .run();
  return c.json({ ok: true });
});

// Respuestas por día de los últimos 14 días (en tu zona horaria) para el gráfico del encabezado
api.get("/resumen", async (c) => {
  const horas = c.get("horas");
  const { results } = await c.env.DB.prepare(
    "SELECT date(fecha, ?) AS dia, COUNT(*) AS total, SUM(resultado = 'error') AS errores " +
      "FROM actividad WHERE resultado != 'prueba' AND fecha >= datetime('now', '-15 days') GROUP BY dia"
  )
    .bind(desfase(horas))
    .all<DiaResumen>();
  const porDia = Object.fromEntries(results.map((r) => [r.dia, r]));
  const dias: DiaResumen[] = ultimosDias(14, horas).map((d) => ({ dia: d, total: porDia[d]?.total || 0, errores: porDia[d]?.errores || 0 }));
  return c.json({ dias });
});

api.get("/posts", async (c) => c.json(await c.get("agente").posts(Number(c.req.query("limite")) || 24)));

api.get("/actividad", async (c) => {
  const limite = Math.min(Number(c.req.query("limite")) || 50, 200);
  const reglaId = Number(c.req.query("regla")) || null;
  const sql =
    "SELECT a.*, r.pieza, r.palabras FROM actividad a LEFT JOIN reglas r ON r.id = a.regla_id " +
    (reglaId ? "WHERE a.regla_id = ? " : "") +
    "ORDER BY a.fecha DESC, a.id DESC LIMIT ?";
  const stmt = reglaId ? c.env.DB.prepare(sql).bind(reglaId, limite) : c.env.DB.prepare(sql).bind(limite);
  const { results } = await stmt.all<FilaActividad>();
  return c.json(results);
});

api.all("*", (c) => error(c, 404, "Ruta no encontrada"));

// ---------- Interfaz (panel/dist) ----------

app.get("*", async (c) => {
  const res = await c.env.ASSETS.fetch(c.req.raw);
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(SEGURIDAD)) r.headers.set(k, v);
  // El HTML siempre fresco; los archivos con hash en el nombre (assets/) se pueden guardar
  const ruta = new URL(c.req.url).pathname;
  r.headers.set("cache-control", ruta.startsWith("/assets/") ? "private, max-age=31536000, immutable" : "no-store");
  return r;
});

export default app;

// ---------- Reglas ----------

async function listarReglas(db: D1Database, horas: number): Promise<ReglaConStats[]> {
  type Stats = { regla_id: number; total: number; comentarios: number; dms: number; errores: number; ultima: string | null; semana: number };
  const [filas, stats, serie] = await db.batch<any>([
    db.prepare("SELECT * FROM reglas ORDER BY CASE estado WHEN 'pendiente' THEN 0 WHEN 'activa' THEN 1 ELSE 2 END, id DESC"),
    db.prepare(
      "SELECT regla_id, COUNT(*) AS total, SUM(canal = 'comentario') AS comentarios, SUM(canal = 'dm') AS dms, " +
        "SUM(resultado = 'error') AS errores, MAX(fecha) AS ultima, " +
        "SUM(fecha >= datetime('now', '-7 days')) AS semana FROM actividad WHERE resultado != 'prueba' GROUP BY regla_id"
    ),
    db
      .prepare("SELECT regla_id, date(fecha, ?) AS dia, COUNT(*) AS total FROM actividad WHERE resultado != 'prueba' AND fecha >= datetime('now', '-8 days') GROUP BY regla_id, dia")
      .bind(desfase(horas)),
  ]);
  const porRegla: Record<number, Stats> = Object.fromEntries((stats.results as Stats[]).map((s) => [s.regla_id, s]));
  const seriePor: Record<number, Record<string, number>> = {};
  for (const s of serie.results as { regla_id: number; dia: string; total: number }[]) (seriePor[s.regla_id] ??= {})[s.dia] = s.total;
  const ultimos7 = ultimosDias(7, horas);

  return (filas.results as FilaRegla[]).map((f) => {
    const s = porRegla[f.id];
    return {
      ...filaARegla(f),
      stats: {
        total: s?.total || 0,
        comentarios: s?.comentarios || 0,
        dms: s?.dms || 0,
        errores: s?.errores || 0,
        semana: s?.semana || 0,
        ultima: s?.ultima || null,
        serie7: ultimos7.map((d) => seriePor[f.id]?.[d] || 0),
      },
    };
  });
}

async function guardarRegla(c: Context<Contexto>, id: number | null) {
  const r = esquemaRegla.safeParse(await cuerpo(c));
  if (!r.success) return error(c, 400, primerError(r.error));
  const d = r.data;
  const db = c.env.DB;

  // La palabra no puede estar en otra pieza que no esté pausada
  if (d.estado !== "pausada") {
    const { results: otras } = await db
      .prepare("SELECT * FROM reglas WHERE estado != 'pausada' AND id != ?")
      .bind(id ?? -1)
      .all<FilaRegla>();
    for (const o of otras) {
      const usadas = filaARegla(o).palabras.map(normalizar);
      const repetida = d.palabras.find((p) => usadas.includes(normalizar(p)));
      if (repetida) return error(c, 409, `La palabra «${repetida.toUpperCase()}» ya la usa «${o.pieza}». Elige otra o pausa esa pieza.`);
    }
  }

  const valores = [
    d.pieza,
    d.tipo,
    d.carpeta,
    d.estado,
    JSON.stringify(d.palabras),
    d.mediaId,
    d.mediaPermalink,
    d.enComentarios ? 1 : 0,
    d.enDMs ? 1 : 0,
    JSON.stringify(d.respuestasPublicas),
    JSON.stringify(d.mensajes),
    d.notas,
  ];

  if (id) {
    const res = await db
      .prepare(
        "UPDATE reglas SET pieza=?, tipo=?, carpeta=?, estado=?, palabras=?, media_id=?, media_permalink=?, en_comentarios=?, en_dms=?, " +
          "respuestas_publicas=?, mensajes=?, notas=?, actualizado=datetime('now') WHERE id=?"
      )
      .bind(...valores, id)
      .run();
    if (!res.meta.changes) return error(c, 404, "Esa pieza ya no existe");
    return c.json({ ok: true, id });
  }
  const res = await db
    .prepare(
      "INSERT INTO reglas (pieza, tipo, carpeta, estado, palabras, media_id, media_permalink, en_comentarios, en_dms, respuestas_publicas, mensajes, notas) " +
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"
    )
    .bind(...valores)
    .run();
  return c.json({ ok: true, id: res.meta.last_row_id });
}

// ---------- Utilidades ----------

/** El prefijo __Host- amarra la cookie a esta dirección, pero solo sirve con https (en local no hay). */
function cookieDe(c: Context<Contexto>) {
  const segura = new URL(c.req.url).protocol === "https:";
  return { nombre: segura ? "__Host-jet" : "jet", opciones: { path: "/", secure: segura } };
}

const estaDentro = (c: Context<Contexto>) => sesionValida(c.env, getCookie(c, cookieDe(c).nombre));

async function cuerpo(c: Context<Contexto>): Promise<any> {
  return c.req.json().catch(() => ({}));
}

function error(c: Context<Contexto>, status: 400 | 401 | 403 | 404 | 409 | 429 | 500, mensaje: string) {
  return c.json({ ok: false as const, error: mensaje }, status);
}

/** Zona horaria de los gráficos (se elige en Configuración, por defecto -5). */
async function zonaHoraria(env: EnvPanel): Promise<number> {
  let v: unknown = env.UTC_OFFSET_HORAS;
  try {
    const f = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'utc_offset'").first<{ valor: string }>();
    if (f?.valor !== undefined && f.valor !== null) v = f.valor;
  } catch {}
  const h = Number(v ?? -5);
  return Number.isFinite(h) && Math.abs(h) <= 14 ? h : -5;
}

const desfase = (h: number) => `${h >= 0 ? "+" : ""}${h} hours`;

/** Fechas YYYY-MM-DD de los últimos n días en la zona horaria, del más viejo a hoy. */
function ultimosDias(n: number, horas: number) {
  const dias: string[] = [];
  for (let i = n - 1; i >= 0; i--) dias.push(new Date(Date.now() + horas * 3600 * 1000 - i * 86400 * 1000).toISOString().slice(0, 10));
  return dias;
}
