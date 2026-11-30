import type { AgenteRPC } from "../../src/rpc";

export interface EnvPanel {
  DB: D1Database;
  /** El agente, por service binding: todo lo que toca las claves de Meta pasa por ahí. */
  AGENTE: Service<AgenteRPC>;
  /** La interfaz ya compilada (panel/dist), servida por el mismo Worker después de revisar Access. */
  ASSETS: Fetcher;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  /** Solo en local (panel/.dev.vars): abre el panel sin Access. */
  DEV_SIN_ACCESS?: string;
  UTC_OFFSET_HORAS?: string;
}

export type Variables = { usuario: string; horas: number };
