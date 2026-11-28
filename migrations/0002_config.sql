-- Configuración que se maneja desde el panel (token de Meta, cuenta, modo prueba...).
-- Los valores secretos se guardan cifrados con CLAVE_CONFIG, que vive en los Secrets de Cloudflare.
CREATE TABLE IF NOT EXISTS config (
  clave TEXT PRIMARY KEY,
  valor TEXT,
  actualizado TEXT NOT NULL DEFAULT (datetime('now'))
);
