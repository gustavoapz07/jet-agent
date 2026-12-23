# Configuración de Cloudflare y de Meta

Todo lo que tiene que quedar puesto para que el agente funcione, en un solo lugar. El paso a paso está en el [README](../README.md); esto es la referencia para instalarlo con calma o para revisar qué falta cuando algo no responde.

Lo de Meta está contrastado con su documentación oficial en diciembre de 2026. Los enlaces están al final.

## Antes de empezar

| Qué | Por qué |
|---|---|
| Cuenta de Instagram **profesional** (empresa o creador) y **pública** | Meta no avisa de los comentarios en cuentas privadas |
| **Portafolio comercial** en Meta | La pestaña «API setup with Unified login» solo sale en apps que son de un portafolio |
| Rol de **administrador** en la app de Meta | Sin él no puedes ver la clave secreta ni configurar el webhook |
| Cuenta de Cloudflare con **subdominio `workers.dev`** | Ahí queda la dirección del panel. En cuentas nuevas se elige una vez, en Workers & Pages |
| Node.js **22.12 o más nuevo** | Solo si instalas desde la terminal |

## Cloudflare

### Lo que se crea

Un solo Worker con todo adentro. Está definido en [`wrangler.jsonc`](../wrangler.jsonc) y no hay que crear nada a mano.

| Pieza | Nombre | Para qué |
|---|---|---|
| Worker | `jet-agent` | El agente (`/webhook`) y el panel (todo lo demás) |
| Base D1 | `jet-agent-db`, conectada como `DB` | Palabras, configuración y actividad. Las tablas salen de `migrations/` |
| Archivos | `panel/dist`, conectados como `ASSETS` | La pantalla del panel. Se compila con `npm run build` |
| Cron | `0 8 * * *` | Limpieza diaria, a las 8 a. m. UTC |

El `database_id` del repositorio son puros ceros a propósito: lo cambia el botón o el instalador. Si haces el despliegue a mano, pon ahí el de tu base.

### Los Secrets

Van en Workers & Pages → `jet-agent` → Settings → Variables and Secrets, siempre como tipo **Secret**.

| Secret | ¿Obligatorio? | Qué es |
|---|---|---|
| `CLAVE_PANEL` | **Sí** | La contraseña del panel, de 12 caracteres o más. La pide el botón o el instalador |
| `CLAVE_CONFIG` | No | Cifra las claves que guardas en el panel. La crea el instalador. Si no está, se cifran con `CLAVE_PANEL` |
| `IG_ACCESS_TOKEN` | No | El token de Meta, si no quieres guardarlo desde el panel |
| `IG_APP_SECRET` | No | La clave secreta de la app, igual |
| `VERIFY_TOKEN` | No | La frase con la que Meta verifica el webhook. Si no la pones, la genera el panel |

Los tres últimos le ganan a lo que haya guardado en el panel.

**No agregues, cambies ni borres `CLAVE_CONFIG` cuando ya guardaste claves en el panel:** dejan de poder leerse y toca pegarlas otra vez. Por eso, si instalaste con el botón, no corras después `npm run instalar`, porque la crea.

### Si instalas con el botón

| Campo | Valor |
|---|---|
| Build command | `npm run build` |
| Deploy command | `npm run deploy` |
| `CLAVE_PANEL` | Tu contraseña |
| Lo demás | Como viene |

`npm run deploy` compila, crea las tablas y sube el Worker. Si lo cambias por `npx wrangler deploy`, las tablas no se crean y el panel falla.

### Si instalas desde un servidor o un CI

Ahí no hay navegador para iniciar sesión. Crea un token en Cloudflare (My Profile → API Tokens) con la plantilla **Edit Cloudflare Workers** y **súmale el permiso Account → D1 → Edit**, que la plantilla no trae. Luego:

```bash
export CLOUDFLARE_API_TOKEN=...
export CLOUDFLARE_ACCOUNT_ID=...
npm install
npm run instalar
```

### El plan gratis

Alcanza para una cuenta normal: 100.000 pedidos al día y bases de hasta 500 MB. Ojo con un detalle: son 5 crons por cuenta de Cloudflare. Si ya los tienes ocupados con otros proyectos, borra la línea `triggers` de `wrangler.jsonc`. El agente funciona igual, solo que no borra lo viejo.

## Meta

### Qué camino usar

Meta tiene tres formas de conectar Instagram. Usa la primera.

| Camino | Token | ¿Sirve aquí? |
|---|---|---|
| **Unified login** | De usuario del sistema, `graph.facebook.com` | **Sí, es el recomendado.** No pide página de Facebook |
| Facebook Login | De usuario del sistema con página, `graph.facebook.com` | Sí, si tu cuenta ya está conectada a una página |
| Instagram Login | De Instagram, `graph.instagram.com` | A medias. El token dura 60 días y el agente no lo renueva |

### La app

| Dónde | Qué queda puesto |
|---|---|
| Caso de uso | **Administrar mensajes y contenido en Instagram** (*Manage messaging & content on Instagram*) |
| Dueño de la app | Tu portafolio comercial |
| Roles de la aplicación | Tu cuenta como **Evaluador de Instagram**, con la invitación aceptada |
| API setup with Unified login → Configura tu aplicación | Una configuración creada, con los permisos de abajo |
| API setup with Unified login → Genera identificadores de acceso | El token generado. Meta lo muestra **una sola vez** |

El vencimiento del token depende de esa configuración, y la vista previa te lo muestra. Si te deja elegir, que no venza. Cuando le das a «Guardar y probar conexión», el panel te avisa si el token tiene fecha de vencimiento.

### Permisos

| Permiso | Para qué | Unified login | Con página |
|---|---|---|---|
| `instagram_basic` | Leer la cuenta y los posts | Sí | Sí |
| `instagram_manage_comments` | Recibir y contestar comentarios | Sí | Sí |
| `instagram_manage_messages` | Mandar y recibir DMs | Sí | Sí |
| `pages_show_list` | Ver tus páginas | No | Sí |
| `pages_read_engagement` | Leer la página conectada | No | Sí |
| `pages_manage_metadata` | Suscribir la página al webhook | No | Sí |

La configuración que Meta crea por defecto ya trae los tres primeros. También trae permisos de anuncios y de publicar, que el agente no usa: los puedes quitar en **Edit permissions**.

### Lo que copias de Meta al panel

| En el panel | De dónde sale en Meta |
|---|---|
| Identificador de la app | Arriba, en el panel de tu app |
| Clave secreta de la app | Configuración de la aplicación → Información básica |
| Token de acceso | API setup with Unified login → Genera identificadores de acceso |
| ID de la cuenta (solo si te lo pide) | En esa misma lista, debajo del nombre de tu cuenta |

Fíjate en que sean el identificador y la clave de la **app de Meta**. Hay otros parecidos que dicen «de la app de Instagram», y esos no son.

### Webhook

El botón «Conectar el webhook en Meta» hace las dos partes. Si alguna falla, se pone a mano:

| Dato | Valor |
|---|---|
| URL de devolución de llamada | `https://TU-DIRECCION.workers.dev/webhook` |
| Token de verificación | El que muestra el panel en el paso 4 |
| Campos | `comments` y `messages` |
| Suscripción a webhook de tu cuenta | Encendida, en «Genera identificadores de acceso» |

Son dos suscripciones distintas y hacen falta ambas: la de la app (a dónde manda Meta los avisos) y la de tu cuenta (de quién los manda).

### En la app de Instagram

En el celular: Configuración y actividad → Mensajes y respuestas a historias → Controles de mensajes → Herramientas conectadas → **Permitir acceso a los mensajes**. Sin eso no llegan los DMs.

### ¿Hay que publicar la app?

Aquí la documentación y la práctica no dicen lo mismo:

- **En la práctica:** la cuenta con la que se hizo este proyecto le responde a cualquier persona con la app sin publicar.
- **Según Meta:** la app tiene que estar publicada (*Live*) para recibir avisos, y los de comentarios piden además **Advanced Access**, que se consigue con la revisión de la app. Para uso en producción también pide verificar el negocio.

Empieza sin publicar y prueba con una cuenta que **no** tenga rol en la app. Si solo te funciona con cuentas que sí tienen rol, te está aplicando la regla de Meta: publica la app (te va a pedir una política de privacidad) y, si sigue igual, pide Advanced Access para los tres permisos de Instagram.

### Límites de los mensajes

- Cada DM puede tener hasta **1000 bytes**. Una tilde o una ñ cuentan 2, y un emoji 4 o más.
- Desde un comentario se manda **un solo DM**, así que ahí el límite es para todos tus mensajes juntos. El panel no te deja guardar una pieza que se pase.
- A un comentario se le puede responder en privado durante 7 días. Por DM, dentro de las 24 horas después del último mensaje de la persona.

El agente usa la versión `v23.0` de la API de Meta, que según su calendario funciona hasta el 8 de octubre de 2027. Está en `src/config.ts`.

## Revisión final

1. El panel abre y entras con tu contraseña.
2. Los cuatro pasos de Configuración salen en verde.
3. Hay una pieza **activa**. Las que están «por activar» no responden.
4. Con el modo prueba encendido, comentas la palabra desde otra cuenta y en Actividad sale «Modo prueba».
5. Apagas el modo prueba, repites con una cuenta sin rol en la app y te llega el DM.

Si el punto 4 falla, el aviso no está llegando: revisa el webhook. Si falla el 5, abre Actividad, que ahí queda el error que devolvió Meta.

## Fuentes

- Meta: [Unified login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started), [tokens](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/authentication), [webhooks](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup), [respuestas privadas](https://developers.facebook.com/docs/instagram-platform/private-replies), [versiones de la API](https://developers.facebook.com/docs/graph-api/changelog/versions)
- Cloudflare: [botón de despliegue](https://developers.cloudflare.com/workers/platform/deploy-buttons/), [límites de Workers](https://developers.cloudflare.com/workers/platform/limits/), [límites de D1](https://developers.cloudflare.com/d1/platform/limits/), [plantillas de tokens](https://developers.cloudflare.com/fundamentals/api/reference/template/)
