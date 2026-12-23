-- Intentos fallidos de entrar al panel, para frenar a quien pruebe contraseñas.
-- No se guarda la IP, solo una huella. Se borra al entrar bien y en la limpieza diaria.
CREATE TABLE IF NOT EXISTS intentos (
  huella TEXT PRIMARY KEY,
  cantidad INTEGER NOT NULL,
  vence INTEGER NOT NULL                       -- segundos (epoch) en que vuelve a cero
);
