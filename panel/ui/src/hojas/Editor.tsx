// Crear o editar una pieza: nombre, palabra clave, post, dónde responde, mensajes y vista previa.

import { useRef, useState } from "preact/hooks";
import { api, type DatosPieza, type ReglaConStats } from "../api";
import { Icono, Opcion, Segmento, TextoAuto } from "../componentes/base";
import { Hoja } from "../componentes/Hoja";
import { SelectorPosts } from "../componentes/SelectorPosts";
import { avisar, avisarError, cargarReglas, editando, postPorId, reglas } from "../estado";
import { bytes, MAX_BYTES_DM, normalizar, vibrar } from "../util";

type Item = { id: number; texto: string };
let siguiente = 1;
const items = (textos: string[]): Item[] => textos.map((texto) => ({ id: siguiente++, texto }));

const NUEVA: Omit<ReglaConStats, "id" | "stats" | "creado" | "actualizado"> = {
  pieza: "",
  tipo: "reel",
  estado: "pendiente",
  palabras: [],
  mediaId: null,
  mediaPermalink: null,
  enComentarios: true,
  enDMs: true,
  mensajes: ["Hola, aquí tienes el enlace: ", "cuéntame, "],
  respuestasPublicas: ["Te lo mandé por DM", "Listo, revisa tus mensajes", "Ya te llegó al DM"],
  notas: "",
  carpeta: "",
};

export function HojaEditor() {
  const { abierta, regla, n } = editando.value;
  const cerrar = () => (editando.value = { ...editando.value, abierta: false });
  // key: cada vez que se abre, el formulario arranca de cero con la pieza elegida
  return <Formulario key={n} abierta={abierta} regla={regla} alCerrar={cerrar} />;
}

function Formulario({ abierta, regla, alCerrar }: { abierta: boolean; regla: ReglaConStats | null; alCerrar: () => void }) {
  const r = regla ?? NUEVA;
  const [pieza, setPieza] = useState(r.pieza);
  const [tipo, setTipo] = useState(r.tipo);
  const [estado, setEstado] = useState(r.estado);
  const [palabras, setPalabras] = useState<string[]>(r.palabras);
  const [entrada, setEntrada] = useState("");
  const [media, setMedia] = useState<{ id: string; permalink: string | null } | null>(r.mediaId ? { id: r.mediaId, permalink: r.mediaPermalink } : null);
  const [verPosts, setVerPosts] = useState(false);
  const [enComentarios, setEnComentarios] = useState(r.enComentarios);
  const [enDMs, setEnDMs] = useState(r.enDMs);
  const [mensajes, setMensajes] = useState<Item[]>(() => items(r.mensajes.length ? r.mensajes : [""]));
  const [respuestas, setRespuestas] = useState<Item[]>(() => items(r.respuestasPublicas));
  const [notas, setNotas] = useState(r.notas || "");
  const [modoVista, setModoVista] = useState<"comentario" | "dm">("comentario");
  const [guardando, setGuardando] = useState(false);
  const [enfocar, setEnfocar] = useState<number | null>(null);
  const inputPalabra = useRef<HTMLInputElement>(null);

  const agregarPalabras = (texto = entrada) => {
    const nuevas = [...palabras];
    for (const v of texto.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean)) {
      if (!nuevas.includes(v) && nuevas.length < 10) nuevas.push(v);
    }
    setPalabras(nuevas);
    setEntrada("");
    return nuevas;
  };

  // ¿La palabra ya la usa otra pieza que no esté pausada?
  const todas = [...palabras, entrada.trim().toLowerCase()].filter(Boolean);
  const choque = (reglas.value ?? []).find(
    (x) => x.id !== regla?.id && x.estado !== "pausada" && x.palabras.some((p) => todas.some((t) => normalizar(t) === normalizar(p)))
  );

  const textos = (l: Item[]) => l.map((i) => i.texto.trim()).filter(Boolean);
  const msjs = textos(mensajes);
  const resp = textos(respuestas);
  // Desde un comentario van juntos en un solo DM; por DM va cada uno aparte
  const largoDM = enComentarios ? bytes(msjs.join("\n\n")) : Math.max(0, ...msjs.map(bytes));

  async function guardar() {
    const finales = entrada.trim() ? agregarPalabras() : palabras;
    const datos: DatosPieza = {
      pieza,
      tipo,
      estado,
      palabras: finales,
      mediaId: media?.id ?? null,
      mediaPermalink: media?.permalink ?? null,
      enComentarios,
      enDMs,
      mensajes: msjs,
      respuestasPublicas: resp,
      notas,
      carpeta: r.carpeta,
    };
    setGuardando(true);
    try {
      if (regla) await api.editar(regla.id, datos);
      else await api.crear(datos);
      vibrar(12);
      alCerrar();
      avisar(estado === "activa" ? `${(finales[0] || "").toUpperCase()} activa` : "Guardada");
      await cargarReglas();
    } catch (e) {
      avisarError(e);
    } finally {
      setGuardando(false);
    }
  }

  async function borrar() {
    if (!regla) return;
    const lista = regla.palabras.map((p) => p.toUpperCase()).join(", ");
    if (!confirm(`¿Borrar «${regla.pieza}»?\n\nEl agente dejará de responder a ${lista}. Si solo quieres detenerla, mejor páusala.`)) return;
    try {
      await api.borrar(regla.id);
      alCerrar();
      avisar("Pieza borrada");
      await cargarReglas();
    } catch (e) {
      avisarError(e);
    }
  }

  const post = media ? postPorId(media.id) : undefined;

  return (
    <Hoja
      id="hoja-editor"
      abierta={abierta}
      alCerrar={alCerrar}
      titulo={regla ? "Editar" : "Nueva pieza"}
      alEnviar={guardar}
      pie={
        <>
          <button type="button" class="boton peligro" style={{ visibility: regla ? "visible" : "hidden" }} onClick={borrar}>
            <Icono id="i-basura" />
            Borrar
          </button>
          <button type="submit" class="boton azul" disabled={guardando}>
            {guardando ? "Guardando…" : "Guardar"}
          </button>
        </>
      }
    >
      <div class="bloque">
        <input
          class="campo-texto nombre-pieza"
          placeholder="Nombre de la pieza"
          autocomplete="off"
          maxLength={120}
          value={pieza}
          onInput={(e) => setPieza(e.currentTarget.value)}
          ref={(el) => {
            if (el && !regla && abierta && !pieza) setTimeout(() => el.focus(), 350);
          }}
        />
        <Segmento etiqueta="Tipo" valor={tipo} alCambiar={setTipo} opciones={[["reel", "Reel"], ["carrusel", "Carrusel"], ["otro", "Otro"]]} />
      </div>

      <div class="bloque">
        <div class="titulo-bloque"><h3>Estado</h3></div>
        <Segmento etiqueta="Estado" valor={estado} alCambiar={setEstado} opciones={[["pendiente", "Por activar"], ["activa", "Activa"], ["pausada", "Pausada"]]} />
      </div>

      <div class="bloque">
        <div class="titulo-bloque">
          <h3>Palabra clave</h3>
          <span class="ayuda">Enter para agregar</span>
        </div>
        <div class="chips-input" onClick={() => inputPalabra.current?.focus()}>
          {palabras.map((p, i) => (
            <span class="palabra-chip" key={p}>
              {p}
              <button
                type="button"
                aria-label={`Quitar ${p}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setPalabras(palabras.filter((_, j) => j !== i));
                }}
              >
                ×
              </button>
            </span>
          ))}
          <input
            ref={inputPalabra}
            placeholder={palabras.length ? "Otra (opcional)" : "Escribe la palabra, ej. WEBS"}
            autocomplete="off"
            autocapitalize="characters"
            enterKeyHint="done"
            value={entrada}
            onInput={(e) => setEntrada(e.currentTarget.value)}
            onBlur={() => entrada.trim() && agregarPalabras()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                agregarPalabras();
              }
              if (e.key === "Backspace" && !entrada && palabras.length) setPalabras(palabras.slice(0, -1));
            }}
          />
        </div>
        <p class="ayuda" style={choque ? { color: "var(--coral)" } : undefined}>
          {choque ? `Esa palabra ya la usa «${choque.pieza}». Elige otra.` : "No importan las mayúsculas ni las tildes. Tiene que ir como palabra suelta."}
        </p>
      </div>

      <div class="bloque">
        <div class="titulo-bloque">
          <h3>Post</h3>
          <button type="button" class="agregar" onClick={() => setVerPosts(!verPosts)}>
            {verPosts ? "Listo" : "Cambiar"}
          </button>
        </div>
        <div class="post-elegido">
          {media ? (
            <>
              {post?.miniatura ? (
                <img class="mini" src={post.miniatura} alt="" referrerpolicy="no-referrer" />
              ) : (
                <div class="mini"><Icono id="i-reel" /></div>
              )}
              <div class="info">
                <b>Solo en este post</b>
                <span>{post?.caption || media.permalink || "Post " + media.id}</span>
              </div>
            </>
          ) : (
            <>
              <div class="mini"><Icono id="i-grid" /></div>
              <div class="info">
                <b>Cualquier post</b>
                <span>Responde la palabra en todos tus posts</span>
              </div>
            </>
          )}
        </div>
        {verPosts && (
          <SelectorPosts
            conCualquiera
            reglaId={regla?.id}
            elegido={media?.id ?? null}
            alElegir={(id) => {
              setMedia(id ? { id, permalink: postPorId(id)?.permalink ?? null } : null);
              if (id && estado === "pendiente") setEstado("activa");
            }}
          />
        )}
      </div>

      <div class="bloque">
        <div class="titulo-bloque"><h3>Dónde responde</h3></div>
        <div class="opciones">
          <Opcion titulo="Comentarios" ayuda="Responde el comentario y manda el DM" activo={enComentarios} alCambiar={setEnComentarios} />
          <Opcion titulo="Mensajes directos" ayuda="Si te escriben la palabra por DM" activo={enDMs} alCambiar={setEnDMs} />
        </div>
      </div>

      <ListaTextos
        titulo="Mensajes del DM"
        ayuda={largoDM > MAX_BYTES_DM * 0.8 ? `${largoDM} de ${MAX_BYTES_DM} bytes` : msjs.length > 1 ? `${msjs.length} mensajes` : ""}
        lista={mensajes}
        cambiar={setMensajes}
        max={1000}
        placeholder="Escribe el mensaje…"
        ordenable
        agregar="Otro mensaje"
        enfocar={enfocar}
        setEnfocar={setEnfocar}
      />

      <ListaTextos
        titulo="Respuesta en el comentario"
        ayuda="Una al azar"
        lista={respuestas}
        cambiar={setRespuestas}
        max={300}
        placeholder="Te lo mandé por DM"
        agregar="Otra respuesta"
        enfocar={enfocar}
        setEnfocar={setEnfocar}
      />

      <div class="bloque">
        <div class="titulo-bloque"><h3>Así le llega</h3></div>
        <div class="vista">
          <Segmento etiqueta="Vista previa" valor={modoVista} alCambiar={setModoVista} opciones={[["comentario", "Si comenta"], ["dm", "Si escribe por DM"]]} />
          <div class="vista-cuerpo">
            <VistaPrevia modo={modoVista} palabra={(palabras[0] || entrada || "palabra").toUpperCase()} mensajes={msjs} respuestas={resp} />
          </div>
        </div>
      </div>

      <div class="bloque">
        <div class="titulo-bloque"><h3>Notas</h3></div>
        <textarea
          class="campo-texto"
          rows={2}
          placeholder="Fecha de publicación, qué recurso manda…"
          value={notas}
          onInput={(e) => setNotas(e.currentTarget.value)}
        />
      </div>
    </Hoja>
  );
}

function ListaTextos(props: {
  titulo: string;
  ayuda: string;
  lista: Item[];
  cambiar: (l: Item[]) => void;
  max: number;
  placeholder: string;
  ordenable?: boolean;
  agregar: string;
  enfocar: number | null;
  setEnfocar: (id: number | null) => void;
}) {
  const { lista, cambiar } = props;
  const mover = (i: number, dir: number) => {
    const j = i + dir;
    if (j < 0 || j >= lista.length) return;
    const nueva = [...lista];
    [nueva[i], nueva[j]] = [nueva[j], nueva[i]];
    cambiar(nueva);
    vibrar(5);
  };
  return (
    <div class="bloque">
      <div class="titulo-bloque">
        <h3>{props.titulo}</h3>
        <span class="ayuda">{props.ayuda}</span>
      </div>
      <div class="lista-textos">
        {lista.map((item, i) => (
          <div class="item-texto" key={item.id}>
            <span class="num">{i + 1}</span>
            <TextoAuto
              valor={item.texto}
              max={props.max}
              placeholder={props.placeholder}
              autoFocus={props.enfocar === item.id}
              alCambiar={(t) => cambiar(lista.map((x) => (x.id === item.id ? { ...x, texto: t } : x)))}
            />
            <div class="ctrl">
              {props.ordenable && (
                <>
                  <button type="button" aria-label="Subir" onClick={() => mover(i, -1)}>
                    <Icono id="i-arriba" />
                  </button>
                  <button type="button" aria-label="Bajar" onClick={() => mover(i, 1)}>
                    <Icono id="i-abajo" />
                  </button>
                </>
              )}
              <button type="button" aria-label="Quitar" onClick={() => cambiar(lista.filter((x) => x.id !== item.id))}>
                <Icono id="i-x" />
              </button>
            </div>
          </div>
        ))}
      </div>
      <button
        type="button"
        class="agregar"
        onClick={() => {
          const [nuevo] = items([""]);
          props.setEnfocar(nuevo.id);
          cambiar([...lista, nuevo]);
        }}
      >
        <Icono id="i-mas" />
        {props.agregar}
      </button>
    </div>
  );
}

/** Cómo se vería en Instagram. Desde un comentario Meta deja mandar un solo DM, por eso van juntos. */
export function VistaPrevia({ modo, palabra, mensajes, respuestas }: { modo: "comentario" | "dm"; palabra: string; mensajes: string[]; respuestas: string[] }) {
  const sinMensaje = <p class="nota-vista">Escribe el mensaje del DM</p>;
  if (modo === "dm") {
    return (
      <div class="chat">
        <div class="burbuja ellos">{palabra}</div>
        {mensajes.length
          ? mensajes.map((m, i) => (
              <div class="burbuja" style={{ animationDelay: `${i * 80}ms` }}>
                {m}
              </div>
            ))
          : sinMensaje}
      </div>
    );
  }
  return (
    <>
      <div class="com">
        <div class="av">S</div>
        <div>
          <b>seguidor</b>
          {palabra}
          <div class="sub">ahora · Responder</div>
        </div>
      </div>
      {respuestas.length > 0 && (
        <div class="com respuesta">
          <div class="av yo">T</div>
          <div>
            <b>tu_cuenta</b>
            {respuestas[0]}
            <div class="sub">ahora{respuestas.length > 1 ? ` · rota entre ${respuestas.length} respuestas` : ""}</div>
          </div>
        </div>
      )}
      <div class="chat">
        <div class="de">Le llega por DM</div>
        {mensajes.length ? <div class="burbuja">{mensajes.join("\n\n")}</div> : sinMensaje}
      </div>
      {mensajes.length > 1 && <p class="nota-vista">Desde un comentario Meta deja mandar un solo mensaje, así que van juntos.</p>}
    </>
  );
}
