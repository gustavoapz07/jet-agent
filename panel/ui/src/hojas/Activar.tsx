// «Ya la subí»: elegir el post de una pieza por activar y prenderla.

import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { Icono } from "../componentes/base";
import { Hoja } from "../componentes/Hoja";
import { SelectorPosts } from "../componentes/SelectorPosts";
import { activando, avisarError, cargarReglas, postPorId } from "../estado";
import { vibrar } from "../util";

export function HojaActivar() {
  const { abierta, regla, n } = activando.value;
  const [elegido, setElegido] = useState<string | null>(null);
  const [listo, setListo] = useState<null | { conPost: boolean }>(null);

  // Cada vez que se abre, arranca sin post elegido
  useEffect(() => {
    setElegido(null);
    setListo(null);
  }, [n]);

  const cerrar = () => (activando.value = { ...activando.value, abierta: false });
  if (!regla) return <Hoja id="hoja-activar" abierta={false} alCerrar={cerrar} titulo="">{null}</Hoja>;
  const palabra = regla.palabras[0]?.toUpperCase();

  async function confirmar(conPost: boolean) {
    if (!regla) return;
    try {
      await api.editar(regla.id, {
        ...regla,
        estado: "activa",
        mediaId: conPost ? elegido : null,
        mediaPermalink: conPost && elegido ? (postPorId(elegido)?.permalink ?? null) : null,
      });
      vibrar([10, 40, 20]);
      setListo({ conPost });
      await cargarReglas();
      setTimeout(cerrar, 1600);
    } catch (e) {
      avisarError(e);
    }
  }

  return (
    <Hoja
      id="hoja-activar"
      abierta={abierta}
      alCerrar={cerrar}
      clave={n}
      titulo={listo ? "Listo" : "¿Cuál es el post?"}
      pie={
        !listo && (
          <>
            <button type="button" class="boton fantasma" onClick={() => confirmar(false)}>
              Sin post fijo
            </button>
            <button type="button" class="boton naranja" disabled={!elegido} onClick={() => confirmar(true)}>
              {elegido ? (
                <>
                  Activar {palabra} <Icono id="i-flecha" />
                </>
              ) : (
                "Elige el post"
              )}
            </button>
          </>
        )
      }
    >
      {listo ? (
        <div class="exito">
          <div class="circulo">
            <svg class="i" viewBox="0 0 24 24">
              <path d="M5 12l5 5 9-10" />
            </svg>
          </div>
          <div class="t">{palabra} ya responde</div>
          <p>{listo.conPost ? "Solo en el post que elegiste." : "En cualquiera de tus posts."}</p>
        </div>
      ) : (
        <>
          <p class="ayuda">
            Toca el post de <b>{regla.pieza}</b>. Desde ese momento, quien comente <b>{palabra}</b> recibe el mensaje.
          </p>
          <SelectorPosts reglaId={regla.id} elegido={elegido} alElegir={setElegido} />
        </>
      )}
    </Hoja>
  );
}
