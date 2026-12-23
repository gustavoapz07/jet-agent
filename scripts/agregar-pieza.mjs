// Agrega una pieza al panel como "pendiente" (la activas desde el panel cuando la publiques).
// Uso:  node scripts/agregar-pieza.mjs ruta/a/pieza.json            → base de datos en Cloudflare
//       node scripts/agregar-pieza.mjs ruta/a/pieza.json --local    → base de datos local (para probar)
//
// pieza.json:
// {
//   "pieza": "Mi stack para construir con IA",
//   "tipo": "carrusel",                       // reel | carrusel | otro
//   "carpeta": "Entregables/Carrusel - Mi stack",
//   "palabras": ["stack"],
//   "mensajes": ["Hola, aquí tienes la lista: https://...", "cuéntame, qué estás construyendo?"],
//   "respuestasPublicas": ["Te lo mandé por DM", "Listo, revisa tus mensajes", "Ya te llegó al DM"],
//   "notas": "Se publica el 20 nov 2026",
//   "enComentarios": true, "enDMs": true
// }
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const archivo = process.argv.slice(2).find((a) => !a.startsWith("--"));
const destino = process.argv.includes("--local") ? "--local" : "--remote";
if (!archivo) {
  console.error("Uso: node scripts/agregar-pieza.mjs pieza.json");
  process.exit(1);
}
const d = JSON.parse(readFileSync(archivo, "utf8"));

const lista = (v) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : []);
const palabras = [...new Set(lista(d.palabras).map((p) => p.toLowerCase()))];
const mensajes = lista(d.mensajes);
if (!d.pieza || !palabras.length || !mensajes.length) {
  console.error("Faltan datos: pieza, palabras y mensajes son obligatorios.");
  process.exit(1);
}

// Meta acepta hasta 1000 bytes por DM, y desde un comentario van todos los mensajes juntos en uno
const largo = (t) => Buffer.byteLength(t, "utf8");
if (mensajes.some((m) => largo(m) > 1000) || (d.enComentarios !== false && largo(mensajes.join("\n\n")) > 1000)) {
  console.error("Los mensajes son muy largos: Meta acepta hasta 1000 bytes por DM, y desde un comentario van todos juntos en uno. Acórtalos.");
  process.exit(1);
}

const norm = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
// Se llama a Wrangler con node directamente (sin shell), así los argumentos con espacios no se parten en Windows
const wrangler = (args) =>
  execFileSync(process.execPath, [join(raiz, "node_modules", "wrangler", "bin", "wrangler.js"), "d1", "execute", "DB", destino, "--yes", ...args], {
    cwd: raiz,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

// ¿La palabra ya la usa otra pieza no pausada?
const salida = wrangler(["--json", "--command", "SELECT pieza, palabras FROM reglas WHERE estado != 'pausada'"]);
const filas = JSON.parse(salida.slice(salida.indexOf("[")))[0].results;
for (const f of filas) {
  const usadas = JSON.parse(f.palabras).map(norm);
  const rep = palabras.find((p) => usadas.includes(norm(p)));
  if (rep) {
    console.error(`La palabra «${rep.toUpperCase()}» ya la usa «${f.pieza}». Elige otra.`);
    process.exit(2);
  }
}

const q = (v) => (v === null || v === undefined || v === "" ? "NULL" : `'${String(v).replace(/'/g, "''")}'`);
const sql =
  "INSERT INTO reglas (pieza, tipo, carpeta, estado, palabras, en_comentarios, en_dms, respuestas_publicas, mensajes, notas) VALUES (" +
  [
    q(d.pieza),
    q(["reel", "carrusel", "otro"].includes(d.tipo) ? d.tipo : "reel"),
    q(d.carpeta),
    q("pendiente"),
    q(JSON.stringify(palabras)),
    d.enComentarios === false ? 0 : 1,
    d.enDMs === false ? 0 : 1,
    q(JSON.stringify(lista(d.respuestasPublicas))),
    q(JSON.stringify(mensajes)),
    q(d.notas),
  ].join(", ") +
  ");";

wrangler(["--command", sql]);
console.log(`Listo: «${d.pieza}» quedó en el panel como POR ACTIVAR con la palabra ${palabras.map((p) => p.toUpperCase()).join(", ")}.`);
