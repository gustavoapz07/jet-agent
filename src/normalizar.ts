// Sin dependencias del runtime de Workers: lo usan el agente, el panel y la interfaz (para «Probar»).

/** Sin tildes, en minúsculas y con espacios a los lados, para buscar palabras sueltas con includes(). */
export function normalizar(texto: string): string {
  return ` ${String(texto)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

/** Lo más largo que Meta deja mandar en un DM. Son bytes, no letras: una tilde o una ñ cuentan 2 y un emoji 4 o más. */
export const MAX_BYTES_DM = 1000;
export const bytes = (texto: string) => new TextEncoder().encode(texto).length;

/** ¿El texto trae alguna de las palabras? */
export function tienePalabra(texto: string, palabras: string[]) {
  const t = normalizar(texto);
  return palabras.some((p) => normalizar(p).trim() && t.includes(normalizar(p)));
}
