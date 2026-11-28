// Código compartido entre el agente (src/index.js) y el panel (panel/index.js).

// ---------- Reglas ----------

export function filaARegla(f) {
  return {
    id: f.id,
    pieza: f.pieza,
    tipo: f.tipo,
    carpeta: f.carpeta,
    estado: f.estado,
    palabras: json(f.palabras, []),
    mediaId: f.media_id || null,
    mediaPermalink: f.media_permalink || null,
    enComentarios: !!f.en_comentarios,
    enDMs: !!f.en_dms,
    respuestasPublicas: json(f.respuestas_publicas, []),
    mensajes: json(f.mensajes, []),
    notas: f.notas || "",
    creado: f.creado,
    actualizado: f.actualizado,
  };
}

function json(t, defecto) {
  try {
    const v = JSON.parse(t);
    return Array.isArray(v) ? v : defecto;
  } catch {
    return defecto;
  }
}

export async function reglasActivas(db) {
  const { results } = await db.prepare("SELECT * FROM reglas WHERE estado = 'activa'").all();
  return results.map(filaARegla);
}

export function normalizar(texto) {
  return ` ${String(texto)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

// canal: "comentario" | "dm"
export function buscarRegla(reglas, texto, canal, mediaId) {
  const t = normalizar(texto);
  return reglas.find(
    (r) =>
      (canal === "comentario" ? r.enComentarios : r.enDMs) &&
      (!r.mediaId || canal !== "comentario" || String(r.mediaId) === String(mediaId)) &&
      r.palabras.some((p) => normalizar(p).trim() && t.includes(normalizar(p)))
  );
}

// ---------- Graph API ----------

export async function graph(env, method, path, payload) {
  const base = `https://${env.GRAPH_HOST || "graph.facebook.com"}/${env.GRAPH_VERSION || "v23.0"}/`;
  const url = base + path;

  if (env.DRY_RUN === "true" && method !== "GET") {
    console.log(`[DRY_RUN] ${method} ${url}`, JSON.stringify(payload));
    return { ok: true, data: {} };
  }

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${env.IG_ACCESS_TOKEN}`,
      ...(payload ? { "Content-Type": "application/json" } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) console.error(`Graph API ${res.status} en ${path.split("?")[0]}:`, JSON.stringify(data));
  return { ok: res.ok, data, error: data?.error?.message };
}
