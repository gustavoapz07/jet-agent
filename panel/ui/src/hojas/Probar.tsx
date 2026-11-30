// Probar: escribir como si fueras un seguidor y ver qué respondería el agente. No se manda nada.

import { useEffect, useRef, useState } from "preact/hooks";
import { Icono, Segmento } from "../componentes/base";
import { Hoja } from "../componentes/Hoja";
import { probando, reglas } from "../estado";
import { tienePalabra } from "../util";

export function HojaProbar() {
  const [texto, setTexto] = useState("");
  const [canal, setCanal] = useState<"comentario" | "dm">("comentario");
  const input = useRef<HTMLInputElement>(null);
  const abierta = probando.value;

  useEffect(() => {
    if (abierta) setTimeout(() => input.current?.focus(), 350);
  }, [abierta]);

  return (
    <Hoja id="hoja-probar" abierta={abierta} alCerrar={() => (probando.value = false)} titulo="Probar">
      <div class="bloque">
        <p class="ayuda">Escribe como si fueras un seguidor y mira qué respondería el agente. No se manda nada.</p>
        <Segmento etiqueta="Canal" valor={canal} alCambiar={setCanal} opciones={[["comentario", "Comentario"], ["dm", "DM"]]} />
        <input ref={input} class="campo-texto" placeholder="Ej.: Webs porfa" autocomplete="off" value={texto} onInput={(e) => setTexto(e.currentTarget.value)} />
      </div>
      <div class="resultado-prueba">
        <Resultado texto={texto} canal={canal} />
      </div>
    </Hoja>
  );
}

function Resultado({ texto, canal }: { texto: string; canal: "comentario" | "dm" }) {
  const todas = reglas.value ?? [];
  if (!texto.trim()) {
    const activas = todas.filter((r) => r.estado === "activa").flatMap((r) => r.palabras);
    return (
      <p class="ayuda">
        Las piezas activas:{" "}
        {activas.length
          ? activas.map((p) => (
              <>
                <span class="palabra-chip">{p}</span>{" "}
              </>
            ))
          : "ninguna"}
      </p>
    );
  }

  const r = todas.find((r) => r.estado === "activa" && (canal === "comentario" ? r.enComentarios : r.enDMs) && tienePalabra(texto, r.palabras));
  if (!r) {
    const otra = todas.find((r) => r.estado !== "activa" && tienePalabra(texto, r.palabras));
    return (
      <div class="coincide no">
        <div class="ico">
          <Icono id="i-chat" />
        </div>
        <div>
          <b>Nadie responde</b>
          <div class="ayuda">
            {otra ? `«${otra.pieza}» tiene esa palabra, pero está ${otra.estado === "pendiente" ? "por activar" : "pausada"}.` : "Este lo contestas tú."}
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div class="coincide">
        <div class="ico">
          <Icono id="i-check" />
        </div>
        <div>
          <b>Responde «{r.pieza}»</b>
          <div class="ayuda">{r.mediaId && canal === "comentario" ? "Solo si comentan en su post." : canal === "comentario" ? "En cualquier post." : "Por DM."}</div>
        </div>
      </div>
      <div class="vista">
        <div class="vista-cuerpo" style={{ paddingTop: "16px" }}>
          {canal === "comentario" && r.respuestasPublicas.length > 0 && (
            <div class="com">
              <div class="av yo">T</div>
              <div>
                <b>tu_cuenta</b>
                {r.respuestasPublicas[0]}
                <div class="sub">respuesta pública</div>
              </div>
            </div>
          )}
          <div class="chat">
            <div class="burbuja ellos">{texto}</div>
            {canal === "comentario" ? <div class="burbuja">{r.mensajes.join("\n\n")}</div> : r.mensajes.map((m) => <div class="burbuja">{m}</div>)}
          </div>
        </div>
      </div>
    </>
  );
}
