// Quién escribió qué y si se le respondió. Se actualiza sola cada 30 segundos mientras está a la vista.

import { useEffect, useRef, useState } from "preact/hooks";
import { api, type FilaActividad } from "../api";
import { Icono, Vacio } from "../componentes/base";
import { cargarReglas, cargarResumen, reglas } from "../estado";
import { colorDe, etiquetaDia, horaLocal, iniciales, vibrar } from "../util";

export function Actividad() {
  const [regla, setRegla] = useState("");
  const [filas, setFilas] = useState<FilaActividad[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ultimoVisto = useRef(0); // para resaltar lo que llegó desde la última vez
  const [resaltarDesde, setResaltarDesde] = useState(0);

  useEffect(() => {
    let vivo = true;
    ultimoVisto.current = 0;
    setFilas(null);
    const cargar = async (enSilencio: boolean) => {
      try {
        const nuevas = await api.actividad(regla);
        if (!vivo) return;
        const maxId = Math.max(0, ...nuevas.map((a) => a.id));
        if (enSilencio && ultimoVisto.current && maxId > ultimoVisto.current) {
          setResaltarDesde(ultimoVisto.current);
          vibrar(10);
          cargarReglas();
          cargarResumen();
        }
        ultimoVisto.current = maxId;
        setFilas(nuevas);
        setError(null);
      } catch (e) {
        if (vivo) setError(e instanceof Error ? e.message : String(e));
      }
    };
    cargar(false);
    const t = setInterval(() => document.visibilityState === "visible" && cargar(true), 30000);
    const alVolver = () => document.visibilityState === "visible" && cargar(true);
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      vivo = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [regla]);

  return (
    <section>
      <div class="filtro-actividad">
        <select aria-label="Filtrar por pieza" value={regla} onChange={(e) => setRegla(e.currentTarget.value)}>
          <option value="">Todas las piezas</option>
          {(reglas.value ?? []).map((r) => (
            <option value={String(r.id)}>
              {r.pieza} · {r.palabras[0]?.toUpperCase()}
            </option>
          ))}
        </select>
        <span class="en-vivo">
          <i />
          Se actualiza sola
        </span>
      </div>
      <Lista filas={filas} error={error} resaltarDesde={resaltarDesde} />
    </section>
  );
}

function Lista({ filas, error, resaltarDesde }: { filas: FilaActividad[] | null; error: string | null; resaltarDesde: number }) {
  if (error && !filas) {
    return (
      <Vacio estilo="margin-top:20px">
        <p>No se pudo cargar la actividad: {error}</p>
      </Vacio>
    );
  }
  if (!filas) {
    return (
      <>
        <div class="esqueleto" style={{ height: "84px", marginTop: "20px" }} />
        <div class="esqueleto" style={{ height: "84px", marginTop: "8px" }} />
      </>
    );
  }
  if (!filas.length) {
    return (
      <Vacio titulo="Sin movimiento" estilo="margin-top:20px">
        <p>Aquí aparece cada vez que alguien comenta o escribe una palabra clave.</p>
      </Vacio>
    );
  }

  let dia = "";
  return (
    <div>
      {filas.map((a) => {
        const d = etiquetaDia(a.fecha);
        const cabeza = d !== dia ? <div class="dia-cabeza">{d}</div> : null;
        dia = d;
        let palabras: string[] = [];
        try {
          palabras = JSON.parse(a.palabras || "[]");
        } catch {}
        return (
          <div key={a.id}>
            {cabeza}
            <div class={`evento ${resaltarDesde && a.id > resaltarDesde ? "nuevo" : ""}`}>
              <div class="av" style={{ background: colorDe(a.usuario) }}>
                {iniciales(a.usuario)}
              </div>
              <div>
                <span class="hora">{horaLocal(a.fecha)}</span>
                <div class="linea">
                  <b>{a.usuario || "alguien"}</b> {a.canal === "dm" ? "escribió por DM" : "comentó"}{" "}
                  {palabras[0] && <span class="palabra-chip">{palabras[0]}</span>}{" "}
                  {a.pieza && (
                    <>
                      en <b>{a.pieza}</b>
                    </>
                  )}
                </div>
                <div class="cita">{a.texto}</div>
                {a.resultado === "ok" ? (
                  <div class="estado ok">
                    <Icono id="i-check" />
                    Respondido
                  </div>
                ) : a.resultado === "prueba" ? (
                  <div class="estado prueba">Modo prueba: no se le mandó nada</div>
                ) : (
                  <div class="estado error">
                    <Icono id="i-alerta" />
                    {a.detalle || "No se pudo responder"}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
