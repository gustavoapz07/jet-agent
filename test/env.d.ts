import type { D1Migration } from "cloudflare:test";
import type { EnvPanel } from "../panel/worker/tipos";

declare global {
  namespace Cloudflare {
    interface Env extends EnvPanel {
      MIGRACIONES: D1Migration[];
    }
  }
}
