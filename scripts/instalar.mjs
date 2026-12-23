// Instala todo en tu cuenta de Cloudflare con un solo comando:  npm run instalar
//
// Crea la base de datos, sube el agente con su panel y guarda la contraseña con la que entras. Lo puedes correr las veces que quieras: lo que ya está hecho se lo salta.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG = join(raiz, "wrangler.jsonc");
const BASE = "jet-agent-db";
const WRANGLER = join(raiz, "node_modules", "wrangler", "bin", "wrangler.js");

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
  // Los avisos de Wrangler salen por stderr: el JSON se lee solo de stdout
  return { ok: r.status === 0, stdout: r.stdout ?? "", salida: `${r.stdout ?? ""}${r.stderr ?? ""}` };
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

// Preguntas en la terminal. Se abre una sola vez, después del login (que también usa la terminal)
let lineas = null;
let rl = null;
async function preguntar(texto) {
  rl ??= createInterface({ input: process.stdin, terminal: false });
  lineas ??= rl[Symbol.asyncIterator]();
  process.stdout.write(texto);
  const { value, done } = await lineas.next();
  return done ? null : String(value).trim();
}

// ---------- 0. Lo que hace falta en este computador ----------
const [mayor, menor] = process.versions.node.split(".").map(Number);
if (mayor < 22 || (mayor === 22 && menor < 12)) fallar(`tienes Node.js ${process.versions.node} y hace falta 22.12 o más nuevo (https://nodejs.org)`);
if (!existsSync(WRANGLER)) fallar("faltan las dependencias, corre primero npm install");

// ---------- 1. Sesión de Cloudflare ----------
titulo("Revisando tu sesión de Cloudflare");
const sesion = () => {
  const r = wrangler(["whoami", "--json"]);
  try {
    const d = json(r.stdout);
    return d.loggedIn ? d : null;
  } catch {
    return null;
  }
};
let quien = sesion();
if (!quien) {
  if (process.env.CLOUDFLARE_API_TOKEN) fallar("Cloudflare no aceptó el CLOUDFLARE_API_TOKEN que tienes en el entorno");
  console.log("Se va a abrir el navegador para que entres a tu cuenta de Cloudflare.");
  if (!wrangler(["login"], { mostrar: true }).ok) fallar("no se pudo iniciar sesión en Cloudflare");
  quien = sesion();
  if (!quien) fallar("Cloudflare no confirmó la sesión");
}

// Con varias cuentas, Wrangler no sabe en cuál instalar: se pregunta y queda en wrangler.jsonc para los demás comandos
const cuentas = quien.accounts ?? [];
const config = readFileSync(CONFIG, "utf8");
if (cuentas.length > 1 && !process.env.CLOUDFLARE_ACCOUNT_ID && !/^\s*"account_id":/m.test(config)) {
  console.log("Tu usuario tiene varias cuentas de Cloudflare:");
  cuentas.forEach((c, i) => console.log(`  ${i + 1}. ${c.name}`));
  let elegida = null;
  while (!elegida) {
    const r = await preguntar("¿En cuál lo instalo? Escribe el número: ");
    if (r === null) fallar("falta elegir la cuenta. También puedes ponerla en la variable CLOUDFLARE_ACCOUNT_ID");
    elegida = /^\d+$/.test(r) ? cuentas[Number(r) - 1] : null;
  }
  writeFileSync(CONFIG, config.replace(/^(\s*)("name":.*)$/m, `$1$2\n$1"account_id": "${elegida.id}",`));
}
console.log("Sesión lista.");

// ---------- 2. Base de datos ----------
titulo("Base de datos");
let idBase = null;
const lista = wrangler(["d1", "list", "--json"]);
if (!lista.ok) fallar("no se pudo leer la lista de bases de datos", lista.salida);
idBase = json(lista.stdout).find((b) => b.name === BASE)?.uuid ?? null;
if (idBase) {
  console.log(`Ya existe ${BASE}, se usa esa.`);
} else {
  const creada = wrangler(["d1", "create", BASE]);
  if (!creada.ok) fallar("no se pudo crear la base de datos", creada.salida);
  const otra = wrangler(["d1", "list", "--json"]);
  idBase = json(otra.stdout).find((b) => b.name === BASE)?.uuid ?? creada.salida.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)?.[0];
  if (!idBase) fallar("se creó la base pero no encontré su id", creada.salida);
  console.log(`Creada ${BASE}.`);
}
const antes = readFileSync(CONFIG, "utf8");
const despues = antes.replace(/("database_id":\s*")[^"]*(")/, `$1${idBase}$2`);
if (despues !== antes) writeFileSync(CONFIG, despues);

const migrar = wrangler(["d1", "migrations", "apply", BASE, "--remote"], { entrada: "y\n" });
if (!migrar.ok) fallar("no se pudieron crear las tablas", migrar.salida);
console.log("Tablas listas.");

// ---------- 3. Agente y panel (un solo Worker) ----------
titulo("Subiendo el agente y el panel");
const vite = spawnSync(process.execPath, [join(raiz, "node_modules", "vite", "bin", "vite.js"), "build", "panel/ui"], { cwd: raiz, encoding: "utf8" });
if (vite.status !== 0) fallar("no se pudo compilar la interfaz del panel", `${vite.stdout ?? ""}${vite.stderr ?? ""}`);
const subida = wrangler(["deploy"]);
if (!subida.ok) fallar("no se pudo subir el agente", subida.salida);
const direccion = subida.salida.match(/https:\/\/[^\s]+\.workers\.dev/)?.[0] ?? null;
console.log(direccion ? `Quedó en ${direccion}` : "Subido.");

// ---------- 4. Claves ----------
const secretos = wrangler(["secret", "list", "--format", "json"]);
if (!secretos.ok) fallar("no se pudo revisar qué claves hay", secretos.salida);
const tiene = (nombre) => secretos.salida.includes(`"${nombre}"`);
const ponerSecreto = (nombre, valor) => {
  const r = wrangler(["secret", "put", nombre], { entrada: valor });
  if (!r.ok) fallar(`no se pudo guardar ${nombre}`, r.salida);
};

// La clave con la que se cifra lo que guardas en el panel. Se crea una sola vez.
if (!tiene("CLAVE_CONFIG")) ponerSecreto("CLAVE_CONFIG", randomBytes(32).toString("base64"));

titulo("Contraseña del panel");
if (tiene("CLAVE_PANEL")) {
  console.log("Ya tienes una, no se toca. Para cambiarla: npx wrangler secret put CLAVE_PANEL");
} else {
  let clave = "";
  while (!clave) {
    const escrita = (await preguntar("Escribe una de 12 caracteres o más (o dale Enter y te creo una): ")) ?? "";
    if (!escrita) {
      clave = randomBytes(15).toString("base64url");
      console.log(`\nTu contraseña es:  ${clave}\nGuárdala ya, no se vuelve a mostrar.`);
    } else if (escrita.length < 12) console.log("Es muy corta.");
    else clave = escrita;
  }
  ponerSecreto("CLAVE_PANEL", clave);
  console.log("Contraseña guardada.");
}

rl?.close();

// Las versiones anteriores tenían el panel en otro Worker, detrás de Cloudflare Access
if (wrangler(["deployments", "list", "--name", "jet-agent-panel"]).ok) {
  console.log(`
Todavía tienes el panel viejo (jet-agent-panel). Ya no hace falta: cuando veas que el nuevo funciona, bórralo con
  npx wrangler delete --name jet-agent-panel`);
}

titulo("Listo");
console.log(`Abre tu panel: ${direccion ?? "(mira la dirección en el dashboard de Cloudflare)"}
Entra con tu contraseña y sigue los cuatro pasos de Configuración.
El agente arranca en modo prueba: no le responde a nadie hasta que lo apagues ahí mismo.`);
