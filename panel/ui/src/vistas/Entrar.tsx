// Lo primero que se ve: la contraseña del panel (o cómo ponerla, si todavía no hay).

import { useRef, useState } from "preact/hooks";
import { api } from "../api";
import { Icono } from "../componentes/base";
import { problemaClave, sesion } from "../estado";

export function Entrar() {
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [visible, setVisible] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const problema = problemaClave.value;

  async function enviar(e: Event) {
    e.preventDefault();
    if (ocupado || !campo.current) return;
    setOcupado(true);
    setError(null);
    try {
      await api.entrar(campo.current.value);
      sesion.value = "dentro";
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setOcupado(false);
      campo.current?.select();
    }
  }

  return (
    <main class="entrar">
      <div class="marca">
        <div class="logo">
          <Icono id="i-check" />
        </div>
        <b>JET AGENT</b>
      </div>
      {problema ? (
        <div class="entrar-caja">
          <h1 class="t">{problema === "falta" ? "Falta tu contraseña" : "Tu contraseña es muy corta"}</h1>
          <p>
            El panel se abre con una contraseña de <b>12 caracteres o más</b> que pones en Cloudflare:
          </p>
          <ol>
            <li>
              Entra a <a href="https://dash.cloudflare.com/?to=/:account/workers-and-pages" target="_blank" rel="noopener">Workers & Pages</a> y abre este Worker.
            </li>
            <li>
              En Settings → Variables and Secrets agrega un <b>Secret</b> llamado <code>CLAVE_PANEL</code> con tu contraseña.
            </li>
            <li>Dale a Deploy y recarga esta página.</li>
          </ol>
          <button type="button" class="boton azul" onClick={() => location.reload()}>
            Ya la puse
          </button>
        </div>
      ) : (
        <form class="entrar-caja" onSubmit={enviar}>
          <h1 class="t">Entra a tu panel</h1>
          {/* Para que el gestor de contraseñas sepa con qué nombre guardarla */}
          <input type="text" name="username" autocomplete="username" value="jet-agent" readOnly hidden />
          <label class="cfg-etiqueta" for="current-password">Contraseña</label>
          <div class="cfg-fila">
            <input
              ref={campo}
              class="campo-texto"
              id="current-password"
              name="password"
              type={(visible ? "text" : "password") as "password"}
              autocomplete="current-password"
              autocapitalize="none"
              spellcheck={false}
              enterkeyhint="done"
              required
              aria-invalid={!!error}
              aria-describedby="entrar-error"
            />
            <button type="button" class="boton chico" aria-pressed={visible} aria-label="Mostrar contraseña" onClick={() => setVisible(!visible)}>
              {visible ? "Ocultar" : "Mostrar"}
            </button>
          </div>
          <p class="entrar-error" id="entrar-error" role="alert">
            {error}
          </p>
          <button type="submit" class="boton azul" disabled={ocupado}>
            {ocupado ? "Entrando…" : "Entrar"}
          </button>
          <details class="guia">
            <summary>Olvidé mi contraseña</summary>
            <p>
              Pon una nueva en Cloudflare: <a href="https://dash.cloudflare.com/?to=/:account/workers-and-pages" target="_blank" rel="noopener">Workers & Pages</a> → este Worker → Settings →
              Variables and Secrets → <code>CLAVE_PANEL</code>. Si lo instalaste con el botón, después tienes que volver a pegar el token y la clave secreta de Meta, porque se cifran con ella.
            </p>
          </details>
        </form>
      )}
    </main>
  );
}
