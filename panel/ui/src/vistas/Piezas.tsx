// Vista principal: el resumen de 14 días, las piezas por activar y la grilla de piezas.

import type { RefObject } from "preact";
import { useRef, useState } from "preact/hooks";
import { api, type ReglaConStats } from "../api";
import { Icono, Interruptor, Miniatura, Vacio } from "../componentes/base";
import { abrirActivar, abrirEditor, avisar, config, configurando, errorReglas, reglas, resumen } from "../estado";
import { diaCorto, haceCuanto, normalizar, plural, vibrar } from "../util";

type Filtro = "todas" | "activa" | "pausada";

export function Piezas() {
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [busqueda, setBusqueda] = useState("");
  const pendientesRef = useRef<HTMLDivElement>(null);
  const lista = reglas.value;
  const c = config.value;
  const faltaConfig = c && !(c.token.cargado && c.cuenta && c.secretoApp.cargado && c.verifyToken.valor);

  return (
    <section>
      {faltaConfig && (
        <button class="falta-config" onClick={() => (configurando.value = true)}>
          <Icono id="i-alerta" />
          <div>
            <b>Falta conectar tu cuenta de Instagram</b>
            <span>Pega el token, elige la cuenta y conecta el webhook. Son cuatro pasos.</span>
          </div>
        </button>
      )}

      <Heroe
        alFiltrar={(f) => {
          if (f === "pendiente") pendientesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
          else setFiltro(f);
        }}
      />

      <Pendientes refSeccion={pendientesRef} />

      <div class="seccion">
        <div class="seccion-cabeza">
          <h2 class="t">
            Piezas <span class="contador">{lista ? lista.filter((r) => r.estado !== "pendiente").length : ""}</span>
          </h2>
        </div>
        <div class="filtros">
          {(
            [
              ["todas", "Todas"],
              ["activa", "Activas"],
              ["pausada", "Pausadas"],
            ] as [Filtro, string][]
          ).map(([f, texto]) => (
            <button class="chip-filtro" aria-pressed={filtro === f} onClick={() => setFiltro(f)}>
              {texto}
            </button>
          ))}
          <label class="buscar">
            <Icono id="i-buscar" />
            <span class="sr">Buscar</span>
            <input type="search" placeholder="Buscar pieza o palabra" value={busqueda} onInput={(e) => setBusqueda(e.currentTarget.value)} />
          </label>
        </div>
        <Grilla filtro={filtro} busqueda={busqueda} />
      </div>
    </section>
  );
}

function Heroe({ alFiltrar }: { alFiltrar: (f: "activa" | "pendiente") => void }) {
  const dias = resumen.value;
  const lista = reglas.value ?? [];
  const activas = lista.filter((r) => r.estado === "activa").length;
  const pendientes = lista.filter((r) => r.estado === "pendiente").length;

  let total: number | string = "–";
  let tendencia: string | null = null;
  let max = 1;
  if (dias) {
    total = dias.reduce((n, d) => n + d.total, 0);
    max = Math.max(1, ...dias.map((d) => d.total));
    const ult7 = dias.slice(7).reduce((n, d) => n + d.total, 0);
    const prev7 = dias.slice(0, 7).reduce((n, d) => n + d.total, 0);
    if (ult7 || prev7) {
      tendencia = prev7
        ? `${ult7 >= prev7 ? "↑" : "↓"} ${Math.abs(Math.round(((ult7 - prev7) / prev7) * 100))}% vs semana pasada`
        : `${ult7} esta semana`;
    }
  }

  return (
    <div class="heroe">
      <div class="arriba">
        <div>
          <div class="t numero">{total}</div>
          <div class="rotulo">respuestas en 14 días</div>
        </div>
        {tendencia && <div class="tendencia">{tendencia}</div>}
      </div>
      <div class="barras" aria-hidden="true">
        {dias?.map((d, i) => (
          <div
            key={d.dia}
            class={`b ${i === dias.length - 1 ? "hoy" : ""} ${d.total ? "" : "vacia"}`}
            style={{ height: `${d.total ? Math.max(8, (d.total / max) * 100) : 6}%`, animationDelay: `${i * 30}ms` }}
            data-tip={`${d.total} · ${diaCorto(d.dia)}`}
          />
        ))}
      </div>
      <div class="ejes">
        <span>{dias ? diaCorto(dias[0].dia) : ""}</span>
        <span>hoy</span>
      </div>
      <div class="pildoras">
        <button class="pildora" onClick={() => alFiltrar("activa")}>
          <span class="punto" />
          <span>{reglas.value ? plural(activas, "activa") : "– activas"}</span>
        </button>
        {pendientes > 0 && (
          <button class="pildora naranja" onClick={() => alFiltrar("pendiente")}>
            <span class="punto" />
            <span>{pendientes} por activar</span>
          </button>
        )}
      </div>
    </div>
  );
}

function Pendientes({ refSeccion }: { refSeccion: RefObject<HTMLDivElement | null> }) {
  const pendientes = (reglas.value ?? []).filter((r) => r.estado === "pendiente");
  if (!pendientes.length) return <div ref={refSeccion} />;
  return (
    <div class="seccion" ref={refSeccion}>
      <div class="seccion-cabeza">
        <h2 class="t">
          <span class="dot-naranja" />
          Por activar <span class="contador">{pendientes.length}</span>
        </h2>
      </div>
      <div class="carril">
        {pendientes.map((r, i) => (
          <article key={r.id} class="pendiente" style={{ animationDelay: `${i * 50}ms` }}>
            <div class="tipo">{r.tipo}</div>
            <h3>{r.pieza}</h3>
            <div class="t palabra">{r.palabras.join(" · ")}</div>
            <div style={{ display: "flex", gap: "8px" }}>
              <button class="boton naranja" style={{ flex: 1, whiteSpace: "nowrap" }} onClick={() => abrirActivar(r)}>
                Ya la subí <Icono id="i-flecha" />
              </button>
              <button class="boton" style={{ flex: "none" }} aria-label={`Editar ${r.pieza}`} onClick={() => abrirEditor(r)}>
                Editar
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

function Grilla({ filtro, busqueda }: { filtro: Filtro; busqueda: string }) {
  const todas = reglas.value;
  if (errorReglas.value && !todas) {
    return (
      <div class="grilla">
        <Vacio estilo="grid-column:1/-1">
          <p>No se pudo cargar: {errorReglas.value}</p>
        </Vacio>
      </div>
    );
  }
  if (!todas) {
    return (
      <div class="grilla">
        <div class="esqueleto" />
        <div class="esqueleto" />
        <div class="esqueleto" />
      </div>
    );
  }
  if (!todas.length) {
    return (
      <div class="grilla">
        <Vacio titulo="Todavía nada" estilo="grid-column:1/-1">
          <p>Crea tu primera pieza con su palabra clave.</p>
          <button class="boton azul" onClick={() => abrirEditor()}>
            <Icono id="i-mas" />
            Nueva pieza
          </button>
        </Vacio>
      </div>
    );
  }

  const resto = todas.filter((r) => r.estado !== "pendiente");
  const q = normalizar(busqueda).trim();
  const lista = resto.filter((r) => (filtro === "todas" || r.estado === filtro) && (!q || normalizar(r.pieza + " " + r.palabras.join(" ")).includes(q)));
  if (!lista.length) {
    return (
      <div class="grilla">
        <Vacio estilo="grid-column:1/-1">
          <p>{resto.length ? "Ninguna pieza con ese filtro." : "Cuando actives una pieza, aparece aquí."}</p>
        </Vacio>
      </div>
    );
  }

  return (
    <div class="grilla">
      {lista.map((r, i) => (
        <Tarjeta key={r.id} regla={r} orden={i} />
      ))}
    </div>
  );
}

function Tarjeta({ regla: r, orden }: { regla: ReglaConStats; orden: number }) {
  const s = r.stats;
  const max = Math.max(1, ...s.serie7);
  const meta = s.total
    ? `${plural(s.total, "respuesta")} · ${s.comentarios} coment. · ${s.dms} DM${s.ultima ? ` · ${haceCuanto(s.ultima)}` : ""}`
    : r.estado === "activa"
      ? "Esperando la primera palabra"
      : "Pausada";
  const activa = r.estado === "activa";

  return (
    <article class={`pieza ${r.estado}`} style={{ animationDelay: `${Math.min(orden, 8) * 40}ms` }} onClick={() => abrirEditor(r)}>
      <div class="fila">
        <Miniatura regla={r} />
        <div style={{ minWidth: 0 }}>
          <h3>{r.pieza}</h3>
          <div class="palabras">
            {r.palabras.map((p) => (
              <span class="palabra-chip">{p}</span>
            ))}
          </div>
        </div>
        <span title={activa ? "Pausar" : "Activar"}>
          <Interruptor
            activo={activa}
            etiqueta={`${activa ? "Pausar" : "Activar"} ${r.pieza}`}
            alCambiar={(v) => {
              vibrar();
              cambiarEstado(r, v ? "activa" : "pausada", true);
            }}
          />
        </span>
      </div>
      <div class="abajo">
        <div class="meta">
          {meta}
          {s.errores > 0 && (
            <>
              {" · "}
              <span class="err">{s.errores} con error</span>
            </>
          )}
        </div>
        <div class="spark" title="Últimos 7 días">
          {s.serie7.map((v) => (
            <i class={v ? "" : "cero"} style={{ height: `${v ? Math.max(20, (v / max) * 100) : 12}%` }} />
          ))}
        </div>
      </div>
    </article>
  );
}

/** Cambia el estado al instante en pantalla y lo deshace si el servidor falla. */
export async function cambiarEstado(r: ReglaConStats, estado: ReglaConStats["estado"], conDeshacer = false) {
  const antes = r.estado;
  const poner = (e: ReglaConStats["estado"]) => {
    reglas.value = (reglas.value ?? []).map((x) => (x.id === r.id ? { ...x, estado: e } : x));
  };
  poner(estado);
  try {
    await api.estado(r.id, estado);
    const palabra = r.palabras[0]?.toUpperCase();
    avisar(
      estado === "activa" ? `${palabra} ya responde` : estado === "pausada" ? `${palabra} en pausa` : "Guardado",
      conDeshacer ? { accion: "Deshacer", alAccion: () => cambiarEstado({ ...r, estado }, antes) } : {}
    );
  } catch (e) {
    poner(antes);
    avisar(e instanceof Error ? e.message : String(e), { tipo: "error" });
  }
}
