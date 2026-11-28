-- Piezas de contenido con su automatización (una fila por carrusel o reel)
CREATE TABLE IF NOT EXISTS reglas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pieza TEXT NOT NULL,                       -- nombre de la pieza
  tipo TEXT NOT NULL DEFAULT 'reel',         -- reel | carrusel | otro
  carpeta TEXT,                              -- carpeta del entregable
  estado TEXT NOT NULL DEFAULT 'pendiente',  -- pendiente | activa | pausada
  palabras TEXT NOT NULL,                    -- JSON: ["webs"]
  media_id TEXT,                             -- post de Instagram (opcional)
  media_permalink TEXT,
  en_comentarios INTEGER NOT NULL DEFAULT 1,
  en_dms INTEGER NOT NULL DEFAULT 1,
  respuestas_publicas TEXT NOT NULL DEFAULT '[]', -- JSON: ["Te lo mandé por DM", ...]
  mensajes TEXT NOT NULL DEFAULT '[]',            -- JSON: ["mensaje 1", "mensaje 2"]
  notas TEXT,
  creado TEXT NOT NULL DEFAULT (datetime('now')),
  actualizado TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Cada vez que una regla se activa
CREATE TABLE IF NOT EXISTS actividad (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fecha TEXT NOT NULL DEFAULT (datetime('now')),
  regla_id INTEGER,
  canal TEXT NOT NULL,          -- comentario | dm
  usuario TEXT,                 -- @usuario o id
  texto TEXT,                   -- lo que escribió (recortado)
  resultado TEXT NOT NULL,      -- ok | error
  detalle TEXT                  -- mensaje de error de Meta, si hubo
);
CREATE INDEX IF NOT EXISTS idx_actividad_regla ON actividad(regla_id, fecha);
CREATE INDEX IF NOT EXISTS idx_actividad_fecha ON actividad(fecha);
