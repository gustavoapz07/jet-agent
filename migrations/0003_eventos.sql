-- Eventos de Meta ya procesados. Meta a veces manda el mismo aviso dos veces;
-- con esto el agente no responde dos veces lo mismo. Se limpia sola cada día (los de más de 30 días).
CREATE TABLE IF NOT EXISTS eventos (
  id TEXT PRIMARY KEY,                         -- "c:<id del comentario>" o "m:<id del mensaje>"
  fecha TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_eventos_fecha ON eventos(fecha);

-- El id numérico de quien escribió, para saber si ya se le respondió sin preguntarle a Meta su @usuario
ALTER TABLE actividad ADD COLUMN usuario_id TEXT;
CREATE INDEX IF NOT EXISTS idx_actividad_usuario ON actividad(regla_id, usuario_id);
