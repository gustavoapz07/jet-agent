import type { AgenteRPC } from "../../src/rpc";
import type { EnvAgente } from "../../src/tipos";

export interface EnvPanel extends EnvAgente {
  /** La interfaz ya compilada (panel/dist). */
  ASSETS: Fetcher;
  UTC_OFFSET_HORAS?: string;
}

/** agente: todo lo que toca las claves de Meta pasa por ahí. */
export type Variables = { agente: AgenteRPC; horas: number };
