// Instala todo en tu cuenta de Cloudflare con un solo comando:  npm run instalar
//
// Crea la base de datos, sube el agente y el panel, crea la clave con la que se cifra la configuración
// y te pide los datos de Cloudflare Access. Lo puedes correr las veces que quieras: lo que ya está hecho se lo salta.

import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG_AGENTE = join(raiz, "wrangler.jsonc");
const CONFIG_PANEL = join(raiz, "panel", "wrangler.jsonc");
const BASE = "jet-agent-db";
const WRANGLER = join(raiz, "node_modules", "wrangler", "bin", "wrangler.js");

const leer = (f) => readFileSync(f, "utf8");
const titulo = (t) => console.log(`\n— ${t}`);

// Corre wrangler sin shell (así los argumentos con espacios no se parten en Windows)
function wrangler(args, { entrada, mostrar = false } = {}) {
  const r = spawnSync(process.execPath, [WRANGLER, ...args], {
    cwd: raiz,
    encoding: "utf8",
    input: entrada,
    stdio: mostrar ? "inherit" : [entrada === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
  return { ok: r.status === 0, salida: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

function fallar(mensaje, detalle) {
  console.error(`\nNo se pudo seguir: ${mensaje}`);
  if (detalle) console.error(detalle.trim().split("\n").slice(-15).join("\n"));
  // Cuenta nueva de Cloudflare: Wrangler no puede preguntar desde el instalador, así que hay que crear el subdominio a mano
  if (detalle && /workers\.dev subdomain|workers\/onboarding/i.test(detalle)) {
    console.error(`
Tu cuenta de Cloudflare todavía no tiene un subdominio workers.dev (pasa con las cuentas nuevas).
Créalo una vez en el dashboard de Cloudflare: Workers & Pages → elige tu subdominio (el link de arriba
también te lleva). Después vuelve a correr npm run instalar.`);
  }
  console.error("\nArregla eso y vuelve a correr npm run instalar. Lo que ya quedó hecho no se repite.");
  process.exit(1);
}

const json = (texto) => {
  const i = texto.search(/[[{]/);
  return JSON.parse(texto.slice(i));
};

// ---------- 1. Sesión de Cloudflare ----------
titulo("Revisando tu sesión de Cloudflare");
let quien = wrangler(["whoami"]);
if (!quien.ok || /not authenticated|You are not authenticated/i.test(quien.salida)) {
  console.log("Se va a abrir el navegador para que entres a tu cuenta de Cloudflare.");
  if (!wrangler(["login"], { mostrar: true }).ok) fallar("no se pudo iniciar sesión en Cloudflare");
  quien = wrangler(["whoami"]);
}
console.log("Sesión lista.");

// ---------- 2. Base de datos ----------
titulo("Base de datos");
let idBase = null;
const lista = wrangler(["d1", "list", "--json"]);
if (!lista.ok) fallar("no se pudo leer la lista de bases de datos", lista.salida);
idBase = json(lista.salida).find((b) => b.name === BASE)?.uuid ?? null;
if (idBase) {
  console.log(`Ya existe ${BASE}, se usa esa.`);
} else {
  const creada = wrangler(["d1", "create", BASE]);
  if (!creada.ok) fallar("no se pudo crear la base de datos", creada.salida);
  const otra = wrangler(["d1", "list", "--json"]);
  idBase = json(otra.salida).find((b) => b.name === BASE)?.uuid ?? creada.salida.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)?.[0];
  if (!idBase) fallar("se creó la base pero no encontré su id", creada.salida);
  console.log(`Creada ${BASE}.`);
}
for (const archivo of [CONFIG_AGENTE, CONFIG_PANEL]) {
  const antes = leer(archivo);
  const despues = antes.replace(/("database_id":\s*")[^"]*(")/, `$1${idBase}$2`);
  if (despues !== antes) writeFileSync(archivo, despues);
}

const migrar = wrangler(["d1", "migrations", "apply", BASE, "--remote"], { entrada: "y\n" });
if (!migrar.ok) fallar("no se pudieron crear las tablas", migrar.salida);
console.log("Tablas listas.");

// ---------- 3. Agente ----------
titulo("Subiendo el agente");
const subida = wrangler(["deploy"]);
if (!subida.ok) fallar("no se pudo subir el agente", subida.salida);
const urlAgente = subida.salida.match(/https:\/\/[^\s]+\.workers\.dev/)?.[0] ?? null;
console.log(urlAgente ? `Agente en ${urlAgente}` : "Agente subido.");

// La clave con la que se cifra lo que guardas en el panel. Se crea una sola vez.
const secretos = wrangler(["secret", "list", "--format", "json"]);
const tieneClave = secretos.ok && /"CLAVE_CONFIG"/.test(secretos.salida);
if (tieneClave) {
  console.log("La clave de la configuración ya existe, no se toca.");
} else {
  const clave = randomBytes(32).toString("base64");
  const puesta = wrangler(["secret", "put", "CLAVE_CONFIG"], { entrada: clave });
  if (!puesta.ok) fallar("no se pudo guardar la clave de la configuración", puesta.salida);
  console.log("Clave de la configuración creada.");
}

// Abrir el agente una vez para que guarde su dirección y el panel la muestre
if (urlAgente) await fetch(urlAgente).catch(() => {});

// ---------- 4. Panel ----------
// Se sube antes de Access: sin Access no deja entrar a nadie, y Access se activa sobre el Worker ya creado.
const subirPanel = () => {
  // La interfaz se compila primero (Vite + Preact → panel/dist), el Worker del panel la sirve detrás de Access
  const vite = spawnSync(process.execPath, [join(raiz, "node_modules", "vite", "bin", "vite.js"), "build", "panel/ui"], { cwd: raiz, encoding: "utf8" });
  if (vite.status !== 0) fallar("no se pudo compilar la interfaz del panel", `${vite.stdout ?? ""}${vite.stderr ?? ""}`);
  const r = wrangler(["deploy", "-c", "panel/wrangler.jsonc"]);
  if (!r.ok) fallar("no se pudo subir el panel", r.salida);
  return r.salida.match(/https:\/\/[^\s]+\.workers\.dev/)?.[0] ?? null;
};
titulo("Subiendo el panel");
const urlPanel = subirPanel() ?? (urlAgente ? urlAgente.replace("://jet-agent.", "://jet-agent-panel.") : null);
console.log(urlPanel ? `Panel en ${urlPanel}` : "Panel subido.");

// ---------- 5. Cloudflare Access ----------
let panel = leer(CONFIG_PANEL);
const falta = (campo) => new RegExp(`"${campo}":\\s*"(PON_AQUI[^"]*|)"`).test(panel);

if (falta("ACCESS_TEAM_DOMAIN") || falta("ACCESS_AUD")) {
  titulo("Cloudflare Access (para que el panel solo lo abras tú)");
  console.log(`En el dashboard de Cloudflare entra a Workers & Pages → jet-agent-panel → pestaña Access:
  1. Toca "Protect this Worker behind Access".
  2. En Scope elige "All traffic" y en la política elige "Cloudflare account" (solo entras tú).
  3. Toca "Apply Access".
Ahí mismo, en "Application values", copia el AUD tag. El dominio de tu equipo es el comienzo
de la dirección JWKS que sale debajo (https://algo.cloudflareaccess.com).
Si todavía no lo tienes, deja vacío y corre npm run instalar otra vez cuando lo tengas.`);
  // Se leen las líneas con un iterador para que no se pierdan si llegan antes de la pregunta (entrada pegada o por tubería)
  const rl = createInterface({ input: process.stdin, terminal: false });
  const lineas = rl[Symbol.asyncIterator]();
  const preguntar = async (texto) => {
    process.stdout.write(texto);
    const { value, done } = await lineas.next();
    if (!process.stdin.isTTY) process.stdout.write("\n");
    return done ? "" : String(value).trim();
  };
  let dominio = await preguntar("\nDominio de tu equipo (https://algo.cloudflareaccess.com): ");
  const aud = await preguntar("AUD tag: ");
  rl.close();
  // Si pegan la dirección JWKS completa, se queda solo con el dominio
  dominio = dominio.replace(/\/cdn-cgi\/.*$/, "");
  if (dominio && !dominio.startsWith("http")) dominio = `https://${dominio}`;
  dominio = dominio.replace(/\/+$/, "");
  if (dominio && aud) {
    panel = panel
      .replace(/("ACCESS_TEAM_DOMAIN":\s*")[^"]*(")/, `$1${dominio}$2`)
      .replace(/("ACCESS_AUD":\s*")[^"]*(")/, `$1${aud}$2`);
    writeFileSync(CONFIG_PANEL, panel);
    titulo("Actualizando el panel con Access");
    subirPanel();
  } else {
    console.log("\nEl panel quedó subido, pero no deja entrar a nadie hasta que corras npm run instalar otra vez con esos datos.");
  }
}

titulo("Listo");
console.log(`Abre el panel: ${urlPanel ?? "(mira la dirección en el dashboard de Cloudflare)"}
Ahí, en Configuración, pegas lo de tu app de Meta, eliges tu cuenta y conectas el webhook.
El agente arranca en modo prueba: no le responde a nadie hasta que lo apagues en Configuración.`);
