// Piezas chicas que usan varias pantallas.

import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { aviso, postPorId } from "../estado";
import type { ReglaConStats } from "../api";
import { vibrar } from "../util";

export type NombreIcono =
  | "i-check" | "i-mas" | "i-grid" | "i-pulso" | "i-matraz" | "i-x" | "i-buscar" | "i-arriba" | "i-abajo"
  | "i-basura" | "i-reel" | "i-carrusel" | "i-chat" | "i-flecha" | "i-ajustes" | "i-alerta";

export const Icono = ({ id }: { id: NombreIcono }) => (
  <svg class="i" aria-hidden="true">
    <use href={`#${id}`} />
  </svg>
);

/** Botones de una sola opción (tipo, estado, canal...). */
export function Segmento<T extends string>(props: { valor: T; opciones: [T, string][]; alCambiar: (v: T) => void; etiqueta: string }) {
  return (
    <div class="segmento" role="group" aria-label={props.etiqueta}>
      {props.opciones.map(([v, texto]) => (
        <button
          type="button"
          data-v={v}
          aria-pressed={props.valor === v}
          onClick={() => {
            vibrar(5);
            props.alCambiar(v);
          }}
        >
          {texto}
        </button>
      ))}
    </div>
  );
}

export function Interruptor(props: { activo: boolean; alCambiar: (v: boolean) => void; etiqueta?: string; id?: string }) {
  return (
    <span class="sw" onClick={(e) => e.stopPropagation()}>
      <input type="checkbox" id={props.id} checked={props.activo} aria-label={props.etiqueta} onChange={(e) => props.alCambiar(e.currentTarget.checked)} />
      <span class="pista" />
    </span>
  );
}

/** Opción con título, ayuda e interruptor. */
export function Opcion(props: { titulo: string; ayuda: string; activo: boolean; alCambiar: (v: boolean) => void }) {
  return (
    <label class="opcion">
      <span class="txt">
        <b>{props.titulo}</b>
        <span>{props.ayuda}</span>
      </span>
      <Interruptor activo={props.activo} alCambiar={props.alCambiar} />
    </label>
  );
}

/** Textarea que crece con lo que se escribe. */
export function TextoAuto(props: { valor: string; alCambiar: (v: string) => void; max: number; placeholder: string; autoFocus?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const ta = ref.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = ta.scrollHeight + 2 + "px";
  }, [props.valor]);
  useLayoutEffect(() => {
    if (props.autoFocus) ref.current?.focus();
  }, []);
  return (
    <textarea
      ref={ref}
      class="campo-texto"
      rows={1}
      maxLength={props.max}
      placeholder={props.placeholder}
      value={props.valor}
      onInput={(e) => props.alCambiar(e.currentTarget.value)}
    />
  );
}

export function Miniatura({ regla, clase = "mini" }: { regla: Pick<ReglaConStats, "mediaId" | "tipo">; clase?: string }) {
  const p = postPorId(regla.mediaId);
  if (p?.miniatura) return <img class={clase} src={p.miniatura} alt="" referrerpolicy="no-referrer" loading="lazy" />;
  return (
    <div class={clase}>
      <Icono id={regla.tipo === "carrusel" ? "i-carrusel" : "i-reel"} />
    </div>
  );
}

export const Vacio = ({ titulo, children, estilo }: { titulo?: string; children?: ComponentChildren; estilo?: string }) => (
  <div class="vacio" style={estilo}>
    {titulo && <div class="t">{titulo}</div>}
    {children}
  </div>
);

/** El aviso de abajo (guardado, error, deshacer...). */
export function Aviso() {
  const a = aviso.value;
  return (
    <div class={`aviso ${a ? "ver" : ""} ${a?.tipo === "error" ? "error" : ""}`} role="status" aria-live="polite">
      <span>{a?.texto}</span>
      {a?.accion && (
        <button
          onClick={() => {
            aviso.value = null;
            a.alAccion?.();
          }}
        >
          {a.accion}
        </button>
      )}
    </div>
  );
}
