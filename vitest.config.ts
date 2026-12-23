// Pruebas dentro del runtime de Workers (workerd), con una base D1 local y las migraciones aplicadas.
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migraciones = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            MIGRACIONES: migraciones,
            CLAVE_PANEL: "contraseña-de-prueba",
            CLAVE_CONFIG: "clave-de-prueba",
            IG_APP_SECRET: "secreto-de-prueba",
            VERIFY_TOKEN: "token-de-verificacion",
          },
        },
      }),
    ],
    test: { setupFiles: ["./test/preparar.ts"], include: ["test/**/*.test.ts"] },
  };
});
