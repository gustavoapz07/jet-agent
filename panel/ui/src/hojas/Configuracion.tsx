// Configuración en cuatro pasos (app de Meta, token, cuenta, webhook) y el funcionamiento del agente.

import { useEffect, useState } from "preact/hooks";
import { api, type DatosConfigForm, type EstadoConfig, type ResultadoPrueba, type ResultadoWebhook } from "../api";
import { Icono, Opcion } from "../componentes/base";
import { Hoja } from "../componentes/Hoja";
import { avisar, avisarError, cargarConfig, config, configurando, olvidarPosts } from "../estado";

const ZONAS: [number, string][] = [
  [-8, "Los Ángeles, Tijuana"],
  [-7, "Phoenix"],
  [-6, "México, Centroamérica"],
  [-5, "Colombia, Perú, Ecuador, Panamá"],
  [-4, "Venezuela, Bolivia, Chile, Rep. Dominicana"],
  [-3, "Argentina, Uruguay, Brasil"],
  [0, "UTC"],
  [1, "España en invierno"],
  [2, "España en verano"],
];
const RETENCION: [number, string][] = [
  [90, "3 meses"],
  [180, "6 meses"],
  [365, "1 año"],
  [0, "Para siempre"],
];
const utc = (h: number) => `UTC${h >= 0 ? "+" : ""}${h}`;

type Campo = EstadoConfig["token"];
function origenNota(campo: Campo, nombre: string, o: "a" | "o" = "a") {
  if (!campo.cargado) return "";
  if (campo.origen === "cloudflare") {
    return `Está en los Secrets de Cloudflare (termina en ${campo.final}). Para cambiarl${o} desde aquí, bórral${o} allá con: npx wrangler secret delete ${nombre}`;
  }
  return `Guardad${o}, termina en ${campo.final}. Si pegas otr${o}, reemplaza ${o === "o" ? "el" : "la"} anterior.`;
}

const Estado = ({ ok, si, no }: { ok: unknown; si: string; no: string }) => <span class={`cfg-estado ${ok ? "ok" : "falta"}`}>{ok ? si : no}</span>;

export function HojaConfiguracion() {
  const abierta = configurando.value;
  const c = config.value;

  // Lo que se escribe en el formulario (los secretos arrancan vacíos: vacío = dejar el que está)
  const [form, setForm] = useState({ appId: "", secretoApp: "", token: "", urlAgente: "", dryRun: true, utcOffset: -5, retencionDias: 180 });
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [prueba, setPrueba] = useState<ResultadoPrueba | null>(null);
  const [idCuenta, setIdCuenta] = useState("");
  const [webhook, setWebhook] = useState<ResultadoWebhook | { error: string } | null>(null);

  // La configuración con la que se llenó el formulario: al guardar solo se manda lo que cambió desde ahí,
  // así un formulario abierto hace rato no pisa lo que se cambió en otro lado (por ejemplo, el modo prueba)
  const [base, setBase] = useState<EstadoConfig | null>(null);

  const llenar = (e: EstadoConfig) => {
    setBase(e);
    setForm({
      appId: e.appId || "",
      secretoApp: "",
      token: "",
      urlAgente: e.urlAgente || e.urlAgenteSugerida || "",
      dryRun: e.dryRun,
      utcOffset: Number.isFinite(e.utcOffset) ? e.utcOffset : -5,
      retencionDias: Number.isFinite(e.retencionDias) ? e.retencionDias : 180,
    });
  };

  useEffect(() => {
    if (!abierta) return;
    cargarConfig().then(llenar).catch(avisarError);
  }, [abierta]);

  const poner = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  /** Guarda el formulario y deja la configuración nueva en pantalla. */
  async function guardar(extra: DatosConfigForm = {}) {
    const b = base;
    const cambios: DatosConfigForm = {};
    if (form.token) cambios.token = form.token;
    if (form.secretoApp) cambios.secretoApp = form.secretoApp;
    if (!b || form.appId !== (b.appId || "")) cambios.appId = form.appId;
    if (!b || form.urlAgente !== (b.urlAgente || "")) cambios.urlAgente = form.urlAgente;
    if (!b || form.dryRun !== b.dryRun) cambios.dryRun = form.dryRun;
    if (!b || form.utcOffset !== b.utcOffset) cambios.utcOffset = form.utcOffset;
    if (!b || form.retencionDias !== b.retencionDias) cambios.retencionDias = form.retencionDias;
    const nueva = await api.guardarConfig({ ...cambios, ...extra });
    config.value = nueva;
    llenar(nueva);
    return nueva;
  }

  async function conBoton(nombre: string, fn: () => Promise<void>) {
    setOcupado(nombre);
    try {
      await fn();
    } catch (e) {
      avisarError(e);
    } finally {
      setOcupado(null);
    }
  }

  async function elegirCuenta(id: string) {
    const x = prueba?.cuentas.find((cu) => cu.id === id);
    if (!x) return;
    const body: DatosConfigForm = { cuenta: { id: x.id, username: x.username, pageId: x.pageId } };
    if (prueba?.host) body.graphHost = prueba.host;
    config.value = await api.guardarConfig(body);
    olvidarPosts();
    avisar(`Listo, el agente usa @${x.username || x.id}`);
  }

  const probar = () =>
    conBoton("probar", async () => {
      const antes = await guardar();
      const r = await api.probarConexion();
      setPrueba(r);
      if (r.cuentas.length === 1 && !antes.cuenta) {
        // Si solo hay una cuenta y todavía no hay ninguna elegida, se elige sola
        const x = r.cuentas[0];
        config.value = await api.guardarConfig({ cuenta: { id: x.id, username: x.username, pageId: x.pageId }, graphHost: r.host ?? undefined });
        olvidarPosts();
        avisar(`Listo, el agente usa @${x.username || x.id}`);
      } else avisar("El token funciona");
    });

  const usarId = () =>
    conBoton("cuenta", async () => {
      const nueva = await api.usarCuenta(idCuenta);
      config.value = nueva;
      olvidarPosts();
      setPrueba(null);
      avisar(`Listo, el agente usa @${nueva.cuenta?.username || nueva.cuenta?.id}`);
    });

  const generar = () =>
    conBoton("generar", async () => {
      if (c?.verifyToken.valor && !confirm("Si ya conectaste el webhook con el token actual, vas a tener que conectarlo otra vez. ¿Lo cambio?")) return;
      config.value = await api.generarVerifyToken();
    });

  const copiar = async () => {
    const v = c?.verifyToken.valor;
    if (!v) return avisar("Primero genera el token", { tipo: "error" });
    try {
      await navigator.clipboard.writeText(v);
      avisar("Copiado");
    } catch {
      avisar("No se pudo copiar, selecciónalo a mano", { tipo: "error" });
    }
  };

  const conectar = () =>
    conBoton("webhook", async () => {
      setWebhook(null);
      const actual = await guardar();
      if (!actual.verifyToken.valor) config.value = await api.generarVerifyToken();
      try {
        const r = await api.conectarWebhook();
        setWebhook(r);
        avisar(r.completo ? "Webhook conectado" : "Una parte no se pudo conectar, revisa abajo", r.completo ? {} : { tipo: "error" });
      } catch (e) {
        setWebhook({ error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    });

  const enviar = () =>
    conBoton("guardar", async () => {
      await guardar();
      olvidarPosts();
      avisar("Configuración guardada");
    });

  const avisos = [...(prueba?.avisos ?? [])];
  if (prueba?.permisosFaltantes.length) avisos.push("Al token le faltan estos permisos: " + prueba.permisosFaltantes.join(", ") + ".");
  const cuentas = prueba?.cuentas.length ? prueba.cuentas : c?.cuenta ? [{ id: c.cuenta.id, username: c.cuenta.username, foto: null, pageId: c.cuenta.pageId, pagina: null }] : [];
  const notaCuenta = prueba
    ? prueba.cuentas.length > 1
      ? "Elige la cuenta que va a manejar el agente."
      : prueba.cuentas.length
        ? "Toca la cuenta para usarla."
        : ""
    : c?.cuenta
      ? "Esta es la cuenta que usa el agente. Para cambiarla, prueba la conexión otra vez."
      : "Prueba la conexión y aquí te salen las cuentas que ve el token.";

  const zonas = ZONAS.some(([h]) => h === form.utcOffset) ? ZONAS : [...ZONAS, [form.utcOffset, ""] as [number, string]];

  return (
    <Hoja
      id="hoja-config"
      abierta={abierta}
      alCerrar={() => (configurando.value = false)}
      titulo="Configuración"
      alEnviar={enviar}
      pie={
        <>
          <span class="ayuda" />
          <button type="submit" class="boton azul" disabled={ocupado === "guardar"}>
            {ocupado === "guardar" ? "Guardando…" : "Guardar"}
          </button>
        </>
      }
    >
      {!c ? (
        <div class="esqueleto" style={{ height: "160px" }} />
      ) : (
        <>
          {!c.puedeGuardarSecretos && (
            <div class="cfg-alerta">
              Falta <code>CLAVE_CONFIG</code> en los Secrets del agente, así que desde aquí no se pueden guardar claves. Corre <code>npm run instalar</code> otra vez y la crea.
            </div>
          )}

          <section class="cfg-paso">
            <div class="cfg-cabeza">
              <h3>1. Tu app de Meta</h3>
              <Estado ok={c.appId && c.secretoApp.cargado} si="Lista" no="Falta" />
            </div>
            <label class="cfg-etiqueta" for="cf-app-id">Identificador de la app</label>
            <input class="campo-texto" id="cf-app-id" inputMode="numeric" autocomplete="off" placeholder="Sale arriba en el panel de tu app" value={form.appId} onInput={(e) => poner("appId", e.currentTarget.value)} />
            <label class="cfg-etiqueta" for="cf-secreto">Clave secreta de la app</label>
            <input
              class="campo-texto"
              id="cf-secreto"
              type="password"
              autocomplete="off"
              disabled={c.secretoApp.origen === "cloudflare"}
              placeholder={c.secretoApp.cargado ? `Guardada (${c.secretoApp.final})` : "Configuración → Básica → Clave secreta"}
              value={form.secretoApp}
              onInput={(e) => poner("secretoApp", e.currentTarget.value)}
            />
            <p class="cfg-nota">{origenNota(c.secretoApp, "IG_APP_SECRET")}</p>
          </section>

          <section class="cfg-paso">
            <div class="cfg-cabeza">
              <h3>2. Token de acceso</h3>
              <Estado ok={c.token.cargado} si="Guardado" no="Falta" />
            </div>
            <input
              class="campo-texto"
              type="password"
              autocomplete="off"
              aria-label="Token de acceso"
              disabled={c.token.origen === "cloudflare"}
              placeholder={c.token.cargado ? `Guardado (${c.token.final})` : "Pega el token del usuario del sistema"}
              value={form.token}
              onInput={(e) => poner("token", e.currentTarget.value)}
            />
            <p class="cfg-nota">{origenNota(c.token, "IG_ACCESS_TOKEN", "o")}</p>
            <button type="button" class="boton chico" disabled={!!ocupado} onClick={probar}>
              {ocupado === "probar" ? "Probando…" : "Guardar y probar conexión"}
            </button>
          </section>

          <section class="cfg-paso">
            <div class="cfg-cabeza">
              <h3>3. Tu cuenta de Instagram</h3>
              <Estado ok={c.cuenta} si={c.cuenta ? "@" + (c.cuenta.username || c.cuenta.id) : ""} no="Falta" />
            </div>
            <p class="cfg-nota">{notaCuenta}</p>
            {cuentas.length > 0 && (
              <div class="cuentas">
                {cuentas.map((x) => (
                  <button
                    type="button"
                    class="cuenta"
                    aria-pressed={c.cuenta?.id === x.id}
                    onClick={() => prueba?.cuentas.length && elegirCuenta(x.id).catch(avisarError)}
                  >
                    {x.foto ? <img src={x.foto} alt="" referrerpolicy="no-referrer" /> : <div class="sin-foto" />}
                    <div>
                      <b>@{x.username || x.id}</b>
                      <span>{x.pagina ? "Página: " + x.pagina : "ID " + x.id}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
            {avisos.length > 0 && <div class="cfg-alerta">{avisos.join(" ")}</div>}
            {prueba && !prueba.cuentas.length && (
              <>
                <label class="cfg-etiqueta" for="cf-cuenta-id">ID de tu cuenta de Instagram</label>
                <div class="cfg-fila">
                  <input
                    class="campo-texto"
                    id="cf-cuenta-id"
                    inputMode="numeric"
                    autocomplete="off"
                    placeholder="Ej.: 17841400000000000"
                    value={idCuenta}
                    onInput={(e) => setIdCuenta(e.currentTarget.value.trim())}
                  />
                  <button type="button" class="boton chico" disabled={!!ocupado || !idCuenta} onClick={usarId}>
                    {ocupado === "cuenta" ? "Revisando…" : "Usar esta cuenta"}
                  </button>
                </div>
              </>
            )}
          </section>

          <section class="cfg-paso">
            <div class="cfg-cabeza">
              <h3>4. Webhook</h3>
              {webhook ? (
                "error" in webhook ? <Estado ok={false} si="" no="No conectado" /> : <Estado ok={webhook.completo} si="Conectado" no="Revisa abajo" />
              ) : (
                <Estado ok={c.verifyToken.valor && form.urlAgente} si="Listo para conectar" no="Falta" />
              )}
            </div>
            <label class="cfg-etiqueta" for="cf-url">Dirección del agente</label>
            <input class="campo-texto" id="cf-url" autocomplete="off" placeholder="https://jet-agent.tu-usuario.workers.dev" value={form.urlAgente} onInput={(e) => poner("urlAgente", e.currentTarget.value)} />
            <span class="cfg-etiqueta">Token de verificación</span>
            <div class="cfg-fila">
              <input
                class="campo-texto cfg-copiable"
                readOnly
                placeholder="Todavía no hay"
                aria-label="Token de verificación"
                value={c.verifyToken.valor || ""}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button type="button" class="boton chico" onClick={copiar}>
                Copiar
              </button>
              <button type="button" class="boton chico" disabled={!!ocupado || c.verifyToken.origen === "cloudflare"} onClick={generar}>
                {ocupado === "generar" ? "…" : c.verifyToken.valor ? "Cambiar" : "Generar"}
              </button>
            </div>
            <p class="cfg-nota">
              Este botón le dice a Meta a dónde mandar los comentarios y los DMs. Si prefieres hacerlo a mano en tu app de Meta, usa la dirección de arriba con <code>/webhook</code> al final y este token.
            </p>
            <button type="button" class="boton chico" disabled={!!ocupado} onClick={conectar}>
              {ocupado === "webhook" ? "Conectando…" : "Conectar el webhook en Meta"}
            </button>
            {webhook && (
              <ul class="pasos-resultado">
                {"error" in webhook ? (
                  <li class="mal">
                    <Icono id="i-alerta" />
                    <div>{webhook.error}</div>
                  </li>
                ) : (
                  webhook.pasos.map((p) => (
                    <li class={p.ok ? "bien" : "mal"}>
                      <Icono id={p.ok ? "i-check" : "i-alerta"} />
                      <div>
                        {p.paso}
                        {p.detalle && <small>{p.detalle}</small>}
                      </div>
                    </li>
                  ))
                )}
              </ul>
            )}
          </section>

          <section class="bloque">
            <div class="titulo-bloque">
              <h3>Funcionamiento</h3>
            </div>
            <div class="opciones">
              <Opcion
                titulo="Modo prueba"
                ayuda="Recibe todo pero no le responde a nadie. Lo que haría queda en los registros."
                activo={form.dryRun}
                alCambiar={(v) => poner("dryRun", v)}
              />
            </div>
            <label class="cfg-etiqueta" for="cf-zona">Zona horaria de los gráficos</label>
            <select class="campo-texto" id="cf-zona" value={String(form.utcOffset)} onChange={(e) => poner("utcOffset", Number(e.currentTarget.value))}>
              {zonas.map(([h, n]) => (
                <option value={String(h)}>{n ? `${utc(h)} · ${n}` : utc(h)}</option>
              ))}
            </select>
            <label class="cfg-etiqueta" for="cf-retencion">Guardar la actividad</label>
            <select class="campo-texto" id="cf-retencion" value={String(form.retencionDias)} onChange={(e) => poner("retencionDias", Number(e.currentTarget.value))}>
              {(RETENCION.some(([d]) => d === form.retencionDias) ? RETENCION : [...RETENCION, [form.retencionDias, `${form.retencionDias} días`] as [number, string]]).map(([d, n]) => (
                <option value={String(d)}>{n}</option>
              ))}
            </select>
            <p class="cfg-nota">Lo más viejo se borra solo cada día. A quien ya se le respondió y se borra su registro, el agente le puede volver a responder.</p>
          </section>
        </>
      )}
    </Hoja>
  );
}
