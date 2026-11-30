// Manda eventos falsos (firmados como Meta) al Worker local para probarlo.
// Uso: con `npm run dev` corriendo en otra terminal →  npm run simular
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = process.env.URL_WORKER || "http://localhost:8787";
const vars = Object.fromEntries(
  readFileSync(new URL("../.dev.vars", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()])
);

const MI_ID = "17841400000000000";

const eventos = {
  "comentario con palabra clave": {
    object: "instagram",
    entry: [{ id: MI_ID, time: 1, changes: [{ field: "comments", value: {
      id: "COMENTARIO_1", text: "WEBS porfa", from: { id: "111", username: "fan_de_prueba" }, media: { id: "MEDIA_1" },
    } }] }],
  },
  "el mismo comentario reenviado por Meta (debe ignorarse)": {
    object: "instagram",
    entry: [{ id: MI_ID, time: 1, changes: [{ field: "comments", value: {
      id: "COMENTARIO_1", text: "WEBS porfa", from: { id: "111", username: "fan_de_prueba" }, media: { id: "MEDIA_1" },
    } }] }],
  },
  "otro comentario de la misma persona (debe ignorarse)": {
    object: "instagram",
    entry: [{ id: MI_ID, time: 1, changes: [{ field: "comments", value: {
      id: "COMENTARIO_9", text: "webs otra vez", from: { id: "111", username: "fan_de_prueba" }, media: { id: "MEDIA_1" },
    } }] }],
  },
  "comentario sin palabra clave": {
    object: "instagram",
    entry: [{ id: MI_ID, time: 1, changes: [{ field: "comments", value: {
      id: "COMENTARIO_2", text: "Qué buen carrusel, me sirvió mucho", from: { id: "222", username: "otra_persona" },
    } }] }],
  },
  "respuesta nuestra (debe ignorarse)": {
    object: "instagram",
    entry: [{ id: MI_ID, time: 1, changes: [{ field: "comments", value: {
      id: "COMENTARIO_3", text: "Te mandé las webs por DM", from: { id: MI_ID, username: "tu_cuenta" },
    } }] }],
  },
  "DM con palabra clave (con tilde y mayúsculas)": {
    object: "instagram",
    entry: [{ id: MI_ID, time: 1, messaging: [{ sender: { id: "333" }, recipient: { id: MI_ID }, message: { mid: "m1", text: "Hola! WÉBS" } }] }],
  },
  "DM sin palabra clave": {
    object: "instagram",
    entry: [{ id: MI_ID, time: 1, messaging: [{ sender: { id: "444" }, recipient: { id: MI_ID }, message: { mid: "m2", text: "Cuánto cobras por una tienda?" } }] }],
  },
  "DM con la palabra sola (responde)": {
    object: "instagram",
    entry: [{ id: MI_ID, time: 1, messaging: [{ sender: { id: "555" }, recipient: { id: MI_ID }, message: { mid: "m4", text: "webs" } }] }],
  },
  "DM repetido de la misma persona (debe ignorarse)": {
    object: "instagram",
    entry: [{ id: MI_ID, time: 1, messaging: [{ sender: { id: "555" }, recipient: { id: MI_ID }, message: { mid: "m5", text: "webs!" } }] }],
  },
  "DM largo que menciona la palabra (debe ignorarse)": {
    object: "instagram",
    entry: [{ id: MI_ID, time: 1, messaging: [{ sender: { id: "666" }, recipient: { id: MI_ID }, message: { mid: "m6", text: "Oye y esas webs que mostraste sirven también para tiendas?" } }] }],
  },
  "eco de nuestro DM (debe ignorarse)": {
    object: "instagram",
    entry: [{ id: MI_ID, time: 1, messaging: [{ sender: { id: MI_ID }, recipient: { id: "333" }, message: { mid: "m3", text: "webs", is_echo: true } }] }],
  },
};

// Verificación del webhook
const v = await fetch(`${BASE}/webhook?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(vars.VERIFY_TOKEN)}&hub.challenge=12345`);
console.log(`Verificación GET → ${v.status} ${await v.text()}`);

// Firma inválida
const malo = await fetch(`${BASE}/webhook`, { method: "POST", headers: { "x-hub-signature-256": "sha256=abc" }, body: "{}" });
console.log(`Firma falsa → ${malo.status}`);

for (const [nombre, evento] of Object.entries(eventos)) {
  const body = JSON.stringify(evento);
  const firma = "sha256=" + createHmac("sha256", vars.IG_APP_SECRET).update(body).digest("hex");
  const r = await fetch(`${BASE}/webhook`, { method: "POST", headers: { "x-hub-signature-256": firma, "content-type": "application/json" }, body });
  console.log(`${nombre} → ${r.status}`);
  await new Promise((ok) => setTimeout(ok, 1500)); // el Worker procesa en segundo plano; así cada evento ve lo que registró el anterior
}
console.log("\nRevisa la terminal de `npm run dev`: ahí aparece lo que el agente habría respondido.");
