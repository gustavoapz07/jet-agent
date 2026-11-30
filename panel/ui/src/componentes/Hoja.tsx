// Hoja que sube desde abajo en el celular y aparece al centro en el computador (un <dialog> modal).
// Se cierra con la X, tocando afuera, con Escape o deslizando hacia abajo desde el agarre.

import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { Icono } from "./base";

interface Props {
  abierta: boolean;
  alCerrar: () => void;
  titulo: ComponentChildren;
  id: string;
  children: ComponentChildren;
  pie?: ComponentChildren;
  /** Si viene, el cuerpo es un <form> y el pie puede tener un botón submit. */
  alEnviar?: () => void;
  /** Para volver arriba cada vez que se abre con otro contenido. */
  clave?: unknown;
}

export function Hoja(props: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const contenido = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (props.abierta && !d.open) {
      d.classList.remove("cerrando");
      d.showModal();
      if (contenido.current) contenido.current.scrollTop = 0;
    } else if (!props.abierta && d.open) {
      d.classList.add("cerrando");
      const t = setTimeout(() => {
        d.close();
        d.classList.remove("cerrando");
      }, 230);
      return () => clearTimeout(t);
    }
  }, [props.abierta, props.clave]);

  // Deslizar hacia abajo desde el agarre o la cabecera para cerrar (celular)
  const y0 = useRef<number | null>(null);
  const tactil = {
    onTouchStart: (e: TouchEvent) => (y0.current = e.touches[0].clientY),
    onTouchMove: (e: TouchEvent) => {
      if (y0.current == null || !ref.current) return;
      ref.current.style.transform = `translateY(${Math.max(0, e.touches[0].clientY - y0.current)}px)`;
    },
    onTouchEnd: (e: TouchEvent) => {
      const dy = e.changedTouches[0].clientY - (y0.current ?? 0);
      if (ref.current) ref.current.style.transform = "";
      y0.current = null;
      if (dy > 90) props.alCerrar();
    },
  };

  const cuerpo = (
    <>
      <div class="agarre" {...tactil} />
      <div class="hoja-cabeza" {...tactil}>
        <button type="button" class="boton-icono" aria-label="Cerrar" onClick={props.alCerrar}>
          <Icono id="i-x" />
        </button>
        <h2 class="t" id={`${props.id}-titulo`}>
          {props.titulo}
        </h2>
      </div>
      <div class="hoja-contenido" ref={contenido}>
        {props.children}
      </div>
      {props.pie && <div class="hoja-pie">{props.pie}</div>}
    </>
  );

  return (
    <dialog
      class="hoja"
      id={props.id}
      ref={ref}
      aria-labelledby={`${props.id}-titulo`}
      onClick={(e) => e.target === e.currentTarget && props.alCerrar()}
      onCancel={(e) => {
        e.preventDefault();
        props.alCerrar();
      }}
    >
      {props.alEnviar ? (
        <form
          class="hoja-cuerpo"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            props.alEnviar!();
          }}
        >
          {cuerpo}
        </form>
      ) : (
        <div class="hoja-cuerpo">{cuerpo}</div>
      )}
    </dialog>
  );
}
