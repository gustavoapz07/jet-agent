// Validación de lo que llega desde el panel (con Zod). Los mensajes de error van tal cual al usuario.

import { z } from "zod";
import { bytes, MAX_BYTES_DM, normalizar } from "./normalizar";

const texto = (max: number) => z.string().trim().max(max);
const listaTextos = (maxItems: number, maxLargo: number) =>
  z
    .array(z.unknown())
    .catch([])
    .transform((v) =>
      v
        .map((x) => String(x ?? "").trim())
        .filter(Boolean)
        .slice(0, maxItems)
        .map((t) => t.slice(0, maxLargo))
    );

/** Una pieza como la manda el editor del panel (o scripts/agregar-pieza.mjs). */
export const esquemaRegla = z
  .object({
    pieza: z.string().catch("").transform((t) => t.trim().slice(0, 120)).pipe(z.string().min(1, "Ponle nombre a la pieza")),
    tipo: z.enum(["reel", "carrusel", "otro"]).catch("reel"),
    estado: z.enum(["pendiente", "activa", "pausada"]).catch("pendiente"),
    carpeta: z.string().nullish().catch(null).transform((t) => (t ? t.slice(0, 300) : null)),
    palabras: listaTextos(10, 60)
      .transform((v) => [...new Set(v.map((p) => p.toLowerCase()))])
      .pipe(
        z
          .array(z.string())
          .min(1, "Falta la palabra clave")
          .refine((v) => v.every((p) => normalizar(p).trim()), "Falta la palabra clave")
      ),
    mediaId: z
      .union([z.string(), z.number()])
      .nullish()
      .catch(null)
      .transform((v) => (v !== null && v !== undefined && /^\d+$/.test(String(v)) ? String(v) : null)),
    mediaPermalink: z.string().nullish().catch(null),
    enComentarios: z.boolean().catch(false),
    enDMs: z.boolean().catch(false),
    mensajes: listaTextos(5, 1000).pipe(z.array(z.string()).min(1, "Escribe al menos un mensaje para el DM")),
    respuestasPublicas: listaTextos(10, 300),
    notas: z.string().nullish().catch(null).transform((t) => (t ? t.slice(0, 2000) : null)),
  })
  .refine((d) => d.enComentarios || d.enDMs, "Elige si responde en comentarios, en DMs o en ambos")
  .refine((d) => d.mensajes.every((m) => bytes(m) <= MAX_BYTES_DM), "Un mensaje es muy largo: Meta acepta hasta 1000 bytes por DM (las tildes y los emojis cuentan más de uno)")
  // Desde un comentario van todos juntos en un solo DM (ver alComentario en webhook.ts)
  .refine(
    (d) => !d.enComentarios || bytes(d.mensajes.join("\n\n")) <= MAX_BYTES_DM,
    "Los mensajes suman más de 1000 bytes. Desde un comentario van juntos en un solo DM y Meta no lo acepta: acórtalos"
  )
  .transform((d) => ({
    ...d,
    mediaPermalink: d.mediaId && d.mediaPermalink ? d.mediaPermalink.slice(0, 300) : null,
  }));

export type DatosRegla = z.infer<typeof esquemaRegla>;

export const esquemaEstado = z.object({ estado: z.enum(["pendiente", "activa", "pausada"], { error: "Estado no válido" }) });

/** Un texto vacío deja el valor como estaba (undefined); null lo borra. */
const opcional = (max: number) =>
  z
    .union([texto(max), z.null()])
    .optional()
    .transform((v) => (v === "" ? undefined : v));

export const esquemaConfig = z.object({
  token: opcional(2000),
  secretoApp: opcional(200),
  appId: opcional(25).pipe(z.union([z.string().regex(/^\d{5,25}$/, "El identificador de la app son solo números"), z.null(), z.undefined()])),
  urlAgente: opcional(300)
    .transform((v) => (typeof v === "string" ? v.replace(/\/+$/, "") : v))
    .pipe(
      z.union([
        z.string().regex(/^https:\/\/[^/\s]+$/, "La dirección del agente tiene que ser https://algo, sin nada después"),
        z.null(),
        z.undefined(),
      ])
    ),
  cuenta: z
    .object({
      id: z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d+$/, "Cuenta no válida")),
      username: z.string().nullish(),
      pageId: z.union([z.string(), z.number()]).nullish(),
    })
    .nullable()
    .optional(),
  graphHost: z.enum(["graph.facebook.com", "graph.instagram.com"], { error: "Servidor no válido" }).optional(),
  dryRun: z.boolean().optional(),
  utcOffset: z.coerce.number({ error: "Zona horaria no válida" }).min(-14, "Zona horaria no válida").max(14, "Zona horaria no válida").optional(),
  retencionDias: z.coerce.number().int("Los días de la actividad no son válidos").min(0).max(3650, "Los días de la actividad no son válidos").optional(),
});

export type DatosConfig = z.input<typeof esquemaConfig>;

/** El primer error, en una frase. */
export function primerError(e: z.ZodError) {
  return e.issues[0]?.message || "Datos no válidos";
}
