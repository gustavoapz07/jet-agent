// La interfaz del panel. `npm run dev:ui` la sirve con recarga en vivo y le pasa /api al panel local (puerto 8788).
import preact from "@preact/preset-vite";
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [preact()],
  build: { outDir: "../dist", emptyOutDir: true, assetsInlineLimit: 0 },
  server: { port: 5173, proxy: { "/api": "http://localhost:8788" } },
});
