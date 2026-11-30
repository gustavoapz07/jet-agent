import type { D1Migration } from "cloudflare:test";
import type { EnvAgente } from "../src/tipos";

declare global {
  namespace Cloudflare {
    interface Env extends EnvAgente {
      MIGRACIONES: D1Migration[];
    }
  }
}
