import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, vi } from "vitest";
import { olvidarConfig } from "../src/config";

await applyD1Migrations(env.DB, env.MIGRACIONES);

beforeEach(async () => {
  await env.DB.batch(["reglas", "actividad", "eventos", "config", "intentos"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  olvidarConfig();
});

afterEach(() => {
  vi.restoreAllMocks();
});
