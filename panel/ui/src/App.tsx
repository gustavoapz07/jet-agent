// El panel: barra de arriba, vista de Piezas o Actividad, navegación y las hojas.

import { useEffect } from "preact/hooks";
import { api } from "./api";
import { Aviso, Icono, Vacio } from "./componentes/base";
import { abrirEditor, avisarError, cargarConfig, cargarPosts, cargarReglas, cargarResumen, configurando, errorSesion, probando, problemaClave, sesion, vista, type Vista } from "./estado";
import { HojaActivar } from "./hojas/Activar";
import { HojaConfiguracion } from "./hojas/Configuracion";
import { HojaEditor } from "./hojas/Editor";
import { HojaProbar } from "./hojas/Probar";
import { vibrar } from "./util";
import { Actividad } from "./vistas/Actividad";
import { Entrar } from "./vistas/Entrar";
import { Piezas } from "./vistas/Piezas";

function irA(v: Vista) {
  if (v === vista.value) return;
  vibrar(5);
  vista.value = v;
  scrollTo({ top: 0, behavior: "smooth" });
  history.replaceState(null, "", v === "actividad" ? "#actividad" : "#");
}

async function revisarSesion() {
  errorSesion.value = null;
  try {
    const s = await api.sesion();
    problemaClave.value = s.problema;
    sesion.value = s.dentro ? "dentro" : "fuera";
  } catch (e) {
    errorSesion.value = e instanceof Error ? e.message : String(e);
  }
}

async function salir() {
  try {
    await api.salir();
    // Se recarga para que no quede nada en memoria
    location.reload();
  } catch (e) {
    avisarError(e);
  }
}

export function App() {
  useEffect(() => void revisarSesion(), []);
  if (sesion.value === "dentro") return <Panel />;
  if (sesion.value === "fuera") return <Entrar />;
  if (!errorSesion.value) return null;
  return (
    <main class="entrar">
      <Vacio titulo="No se pudo abrir el panel">
        <p>{errorSesion.value}</p>
        <button class="boton" onClick={revisarSesion}>
          Intentar otra vez
        </button>
      </Vacio>
    </main>
  );
}

function Panel() {
  useEffect(() => {
    cargarResumen();
    cargarReglas();
    cargarPosts().catch(() => {});
    // Recién instalado: directo a Configuración
    cargarConfig()
      .then((c) => {
        if (!c.token.cargado && !c.cuenta) configurando.value = true;
      })
      .catch(() => {});
    const alVolver = () => {
      if (document.visibilityState !== "visible") return;
      cargarReglas();
      cargarResumen();
    };
    document.addEventListener("visibilitychange", alVolver);
    return () => document.removeEventListener("visibilitychange", alVolver);
  }, []);

  const v = vista.value;
  const tab = (destino: Vista, texto: string) => (
    <button aria-current={v === destino} onClick={() => irA(destino)}>
      {texto}
    </button>
  );

  return (
    <>
      <header class="barra">
        <div class="envoltura">
          <div class="marca">
            <div class="logo">
              <Icono id="i-check" />
            </div>
            <b>JET AGENT</b>
            <span>/ instagram</span>
          </div>
          <nav class="tabs-escritorio" aria-label="Secciones">
            {tab("piezas", "Piezas")}
            {tab("actividad", "Actividad")}
          </nav>
          <div class="acciones">
            <button class="probar-btn" title="Configuración" onClick={() => (configurando.value = true)}>
              <Icono id="i-ajustes" />
              <span>Configuración</span>
            </button>
            <button class="probar-btn" title="Probar una palabra" onClick={() => (probando.value = true)}>
              <Icono id="i-matraz" />
              <span>Probar</span>
            </button>
            <button class="probar-btn" onClick={salir}>
              Salir
            </button>
          </div>
        </div>
      </header>

      <main class="envoltura">{v === "actividad" ? <Actividad /> : <Piezas />}</main>

      <nav class="nav" aria-label="Navegación">
        <button aria-current={v === "piezas"} onClick={() => irA("piezas")}>
          <Icono id="i-grid" />
          Piezas
        </button>
        <button class="mas" aria-label="Nueva pieza" onClick={() => abrirEditor()}>
          <Icono id="i-mas" />
          <span hidden>Nueva pieza</span>
        </button>
        <button aria-current={v === "actividad"} onClick={() => irA("actividad")}>
          <Icono id="i-pulso" />
          Actividad
        </button>
      </nav>

      <HojaEditor />
      <HojaActivar />
      <HojaProbar />
      <HojaConfiguracion />
      <Aviso />
    </>
  );
}
