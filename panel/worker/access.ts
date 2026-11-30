// Cloudflare Access: cada pedido trae un JWT firmado por Access. Aquí se verifica la firma, la audiencia,
// el emisor y la fecha. Sin esto configurado, el panel no deja entrar a nadie (a propósito).

import type { EnvPanel } from "./tipos";

let llavesCache: { llaves: Record<string, CryptoKey>; vence: number } | null = null;

/** El correo de quien entró, o null si el pedido no viene de Access. */
export async function autenticar(request: Request, env: EnvPanel): Promise<string | null> {
  if (env.DEV_SIN_ACCESS === "true") return "dev@local"; // solo en local (.dev.vars del panel)
  const equipo = (env.ACCESS_TEAM_DOMAIN || "").replace(/\/$/, "");
  if (!equipo || !env.ACCESS_AUD || equipo.startsWith("PON_AQUI") || env.ACCESS_AUD.startsWith("PON_AQUI")) return null;

  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) return null;
  try {
    const [h, p, s] = token.split(".");
    const header = JSON.parse(b64urlTexto(h));
    const payload = JSON.parse(b64urlTexto(p));

    const ahora = Math.floor(Date.now() / 1000);
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.includes(env.ACCESS_AUD)) return null;
    if (payload.iss !== equipo) return null;
    if (!payload.exp || payload.exp < ahora) return null;

    const llave = await llavePublica(equipo, header.kid);
    if (!llave) return null;
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", llave, b64urlBytes(s), new TextEncoder().encode(`${h}.${p}`));
    return ok ? payload.email || "usuario" : null;
  } catch (e) {
    console.warn("JWT de Access inválido:", e instanceof Error ? e.message : e);
    return null;
  }
}

async function llavePublica(equipo: string, kid: string) {
  if (!llavesCache || llavesCache.vence < Date.now() || !llavesCache.llaves[kid]) {
    const r = await fetch(`${equipo}/cdn-cgi/access/certs`);
    const { keys } = (await r.json()) as { keys?: (JsonWebKey & { kid: string })[] };
    const llaves: Record<string, CryptoKey> = {};
    for (const k of keys ?? []) {
      llaves[k.kid] = await crypto.subtle.importKey("jwk", k, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    }
    llavesCache = { llaves, vence: Date.now() + 60 * 60 * 1000 };
  }
  return llavesCache.llaves[kid] || null;
}

function b64urlBytes(s: string) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
function b64urlTexto(s: string) {
  return new TextDecoder().decode(b64urlBytes(s));
}
