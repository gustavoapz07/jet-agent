# JET Agent

Seguro ya lo has visto: alguien comenta «WEBS» en un post y al ratico le llega el link por DM. Eso es lo que hace este proyecto, pero en tu propia cuenta y sin pagar ManyChat cada mes.

Lo armé para mi cuenta y ya lo tengo funcionando en real, así que lo dejo aquí por si a ti también te sirve. Corre en Cloudflare Workers y, para el uso de una cuenta normal, entra en el plan gratis.

**Pruébalo antes de instalarlo en [jet-agent.pages.dev](https://jet-agent.pages.dev):** escribes un comentario y ves qué contesta.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/gustavoapz07/jet-agent)

El botón lo instala en tu cuenta de Cloudflare desde el navegador, sin terminal. Abajo está [cómo](#paso-1-instálalo).

## Qué hace

Cada post tiene su palabra clave. Cuando alguien la escribe:

- **En un comentario:** le contesta en público con una frase corta (va rotando entre varias para que no se vea como robot) y le manda el DM con lo que prometiste.
- **Por DM:** le contesta con tus mensajes, uno por uno.

Si el comentario o el mensaje no trae ninguna palabra clave, el agente no hace nada. Esas conversaciones las sigues tú.

Trae también un panel web donde creas las palabras, escribes los mensajes, eliges el post y ves quién escribió qué. Desde ese mismo panel conectas tu cuenta: pegas el token, eliges la cuenta y conectas el webhook, sin tocar archivos de configuración. El panel se abre con tu contraseña.

## Detalles que aprendí a la mala

- **Desde un comentario, Meta te deja mandar un solo DM** a alguien que nunca te ha escrito. Si intentas mandar un segundo mensaje, Meta te responde que está fuera de la ventana permitida. Por eso, cuando la respuesta viene de un comentario, el agente junta todos tus mensajes en uno, separados por una línea en blanco. Escríbelos de forma que se lean bien juntos y separados, y que no pasen de 1000 bytes en total (las tildes cuentan 2), que es lo máximo que acepta Meta.
- **En DMs solo cuentan los mensajes cortos**, de 6 palabras o menos. Si no, alguien te escribe «buena idea, hagámoslo» y le salta el automático de la palabra IDEA en plena conversación.
- **A cada persona le responde una sola vez por pieza**, sea por comentario o por DM. Si vuelve a escribir la palabra, ya no le contesta el agente, le contestas tú.
- **Meta a veces manda el mismo aviso dos veces.** El agente guarda cuáles ya procesó, así nadie recibe el mensaje repetido.
- **Los tiempos los pone Instagram:** a un comentario se le puede responder en privado durante 7 días, y por DM solo dentro de las 24 horas después del último mensaje de la persona.

## Cómo está armado

Todo está en TypeScript y corre en un solo Worker de Cloudflare.

| Parte | Dónde | Qué hace |
|---|---|---|
| Agente | `src/` | Recibe los avisos de Meta (webhooks), responde y limpia lo viejo una vez al día |
| Panel | `panel/worker/` | La API del panel (con [Hono](https://hono.dev)) y la entrada con contraseña |
| Interfaz | `panel/ui/` | La pantalla del panel, con [Preact](https://preactjs.com) y [Vite](https://vite.dev). Se compila en `panel/dist` |
| Base de datos | `migrations/` | Una base D1 con cinco tablas: `reglas`, `actividad`, `config`, `eventos` e `intentos` |
| Instalador | `scripts/instalar.mjs` | Para instalar desde la terminal: crea la base, compila, sube todo y guarda tu contraseña |
| Script | `scripts/agregar-pieza.mjs` | Carga una palabra nueva desde un archivo JSON, por si prefieres la terminal |
| Pruebas | `test/` | Pruebas automáticas con Vitest dentro del runtime de Workers (`npm test`) y un simulador de eventos de Meta |

Lo que llega del panel se valida con [Zod](https://zod.dev) antes de tocar la base.

Las claves de Meta solo las usa el agente. Cuando el panel necesita tus posts o probar la conexión, se lo pide al agente, así las claves completas nunca llegan al navegador.

## Lo que necesitas

- Una cuenta de Instagram profesional (de empresa o de creador) y pública. No hace falta página de Facebook.
- Una cuenta de Meta para desarrolladores ([developers.facebook.com](https://developers.facebook.com)), con la misma cuenta de Facebook con la que manejas tu portafolio comercial. El portafolio es obligatorio: sin él, Meta no muestra la pantalla donde se saca el token.
- Una cuenta de Cloudflare. Con la gratis alcanza.
- Una cuenta de GitHub o GitLab, donde Cloudflare guarda tu copia del código. Si instalas desde la terminal no hace falta, pero sí Git y Node.js 22.12 o más nuevo.
- Media hora y paciencia con Meta. La parte de Meta es la más enredada, no el código.

Son tres pasos: instalarlo, crear la app en Meta y conectar tu cuenta en el panel.

Si quieres ver de una vez todo lo que tiene que quedar puesto (Secrets, permisos, webhook, límites), está en tablas en [Configuración de Cloudflare y de Meta](docs/CONFIGURACION.md).

## Paso 1: instálalo

### Con el botón

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/gustavoapz07/jet-agent)

1. Toca el botón y entra a tu cuenta de Cloudflare. Te pide conectar GitHub o GitLab para guardar ahí tu copia del código.
2. En `CLAVE_PANEL` escribe la contraseña con la que vas a entrar a tu panel, de 12 caracteres o más. Guárdala, que Cloudflare no te la vuelve a mostrar. Lo demás déjalo como está.
3. Dale a crear y espera a que termine. Cloudflare crea la base de datos y sube todo.
4. Abre la dirección que te da, algo como `https://jet-agent.tu-usuario.workers.dev`. Ese es tu panel. Si sale un error 404, espera un par de minutos y recarga: Cloudflare tarda un poco en activar una dirección nueva.

### Desde la terminal

```bash
git clone https://github.com/gustavoapz07/jet-agent.git
cd jet-agent
npm install
npm run instalar
```

El instalador te pide entrar a Cloudflare, crea la base de datos, sube todo y te pide la contraseña del panel (o te crea una). Si tu usuario tiene varias cuentas de Cloudflare, te pregunta en cuál instalarlo. Al final te da la dirección.

Para instalarlo desde un servidor o un CI, sin navegador, mira [qué permisos necesita el token](docs/CONFIGURACION.md#si-instalas-desde-un-servidor-o-un-ci).

## Paso 2: tu app de Meta

Esto es lo único que no se puede hacer desde el panel, porque Meta solo lo deja hacer en su web. El panel te muestra estos mismos pasos en Configuración, para que los sigas ahí. Meta cambia los nombres de los menús seguido, así que si algo no se llama igual, busca lo que más se parezca.

1. En [developers.facebook.com](https://developers.facebook.com) toca **Crear aplicación**. Ponle un nombre, elige el caso de uso **Administrar mensajes y contenido en Instagram** y conéctala a tu portafolio comercial.
2. En **Roles de la aplicación → Roles → Añadir personas**, elige **Evaluador de Instagram** y escribe tu cuenta. Después acepta la invitación desde Instagram: en tu perfil, Configuración → Apps y sitios web (en la web, Configuración → Permisos de sitios web) → Invitaciones de tester.
3. En **Casos de uso → Personalizar → API setup with Unified login**:
   - En «Configura tu aplicación», toca **Crear nueva configuración** si no hay ninguna. La vista previa dice cuándo vence el token: si te deja elegir, que no venza.
   - En «Genera identificadores de acceso», tu cuenta ya sale en la lista (si no, toca «Añadir cuenta»). Toca **Generar identificador**, revisa que la ventana diga tu cuenta y copia el token. Guárdalo, que Meta no lo vuelve a mostrar y lo vas a pegar en el panel.
4. Ten a mano el **identificador de la app** (sale arriba en el panel de tu app) y la **clave secreta** (Configuración de la aplicación → Información básica).
5. En la app de Instagram, en tu celular: Configuración y actividad → Mensajes y respuestas a historias → **Controles de mensajes** → Herramientas conectadas, y activa **Permitir acceso a los mensajes**. Solo sale en cuentas profesionales.

Yo no publiqué la app, y así mi agente le responde a cualquier persona que escriba la palabra, no solo a las cuentas con rol en la app. Pero la documentación de Meta sí pide publicarla, así que pruébalo con una cuenta sin rol. Si a esa no le responde, mira [qué hacer](docs/CONFIGURACION.md#hay-que-publicar-la-app).

Si tu cuenta de Instagram está conectada a una página de Facebook, también sirve el camino viejo: un **usuario del sistema** en tu portafolio con la app, la página y la cuenta asignadas, y un token con `instagram_basic`, `instagram_manage_comments`, `instagram_manage_messages`, `pages_show_list`, `pages_read_engagement` y `pages_manage_metadata`.

## Paso 3: el panel

Abre tu panel y entra con tu contraseña. La primera vez se abre solo en **Configuración**. Son cuatro pasos y cada uno te dice si quedó listo:

1. **Tu app de Meta:** pegas el identificador y la clave secreta.
2. **Token de acceso:** pegas el token y le das a «Guardar y probar conexión». Ahí mismo te avisa si el token no sirve, si le falta algún permiso o si la clave secreta no corresponde.
3. **Tu cuenta de Instagram:** te salen las cuentas que ve el token y tocas la tuya. Si hay una sola, queda elegida sola. Si Meta no dice de qué cuenta es el token, el panel te pide el **ID de tu cuenta**, que sale debajo de su nombre en «Genera identificadores de acceso». Lo pegas, tocas «Usar esta cuenta» y el agente revisa con Meta que la pueda manejar.
4. **Webhook:** le das a «Conectar el webhook en Meta». El panel genera el token de verificación, le dice a Meta a dónde mandar los comentarios y los DMs, y suscribe tu cuenta (o tu página, si entraste por el camino viejo). Te muestra cómo salió cada paso y, si alguno falla, el error de Meta. Lo que falle lo puedes hacer a mano en tu app de Meta, en Casos de uso → API de Instagram: en «Configura los webhooks» pegas la dirección del agente con `/webhook` al final y el token de verificación que te muestra el panel, y te suscribes a `comments` y `messages`; en «Genera identificadores de acceso» enciendes la **Suscripción a webhook** de tu cuenta.

En Configuración también eliges cuánto tiempo se guarda la actividad (6 meses por defecto). Lo más viejo se borra solo cada día. Si se borra el registro de alguien a quien ya se le respondió, el agente le puede volver a responder.

El agente arranca en **modo prueba**: recibe todo pero no le responde a nadie, solo deja escrito lo que haría. Corre `npm run logs`, comenta tu palabra desde otra cuenta y mira qué sale. En Actividad queda como «Modo prueba» y no cuenta como respondido, así que cuando apagues el modo prueba esa misma cuenta sí recibe la respuesta. Cuando lo veas bien, apaga el modo prueba en Configuración y listo, no hay que volver a subir nada.

### Sobre tu contraseña

El panel está en internet y lo único que lo cierra es tu contraseña, así que usa una larga que no tengas en otro lado. Después de 5 intentos fallidos hay que esperar 15 minutos. La sesión dura 30 días.

Para cambiarla, entra en Cloudflare a Workers & Pages → `jet-agent` → Settings → Variables and Secrets y edita `CLAVE_PANEL`. Al cambiarla se cierran todas las sesiones.

### Sobre dónde quedan tus claves

El token y la clave secreta que pegas en el panel se guardan cifrados en la base de datos. Si instalaste con el botón, se cifran con tu contraseña del panel: si la cambias, tienes que volver a pegarlos y a conectar el webhook. Si instalaste desde la terminal, se cifran con `CLAVE_CONFIG`, una clave aparte que crea el instalador. El panel nunca te las vuelve a mostrar completas, solo los últimos cuatro caracteres, y todo lo que las usa pasa por el agente.

Si prefieres no guardarlas en la base, puedes cargarlas como Secrets de Cloudflare y el agente usa esas primero:

```bash
npx wrangler secret put IG_ACCESS_TOKEN
npx wrangler secret put IG_APP_SECRET
npx wrangler secret put VERIFY_TOKEN
```

En ese caso el panel te muestra que están en Cloudflare y no te deja cambiarlas desde ahí.

## Crear tu primera palabra

Desde el panel, toca «Nueva pieza», escribe la palabra, los mensajes y las respuestas públicas, y elige el post. Si no eliges post, la palabra funciona en cualquiera de tus publicaciones.

Si prefieres la terminal, copia `piezas/ejemplo.json`, cámbiale los textos y corre:

```bash
node scripts/agregar-pieza.mjs piezas/mi-pieza.json
```

Queda como «por activar», y la prendes desde el panel cuando publiques el post. Si la palabra ya la está usando otra pieza, el script te avisa y no la carga.

Elige palabras que nadie escribiría por casualidad. WEBS, PLANTILLA o el nombre de lo que regalas funcionan bien. «Hola» o «info» no, porque te van a saltar a cada rato.

## Probarlo en tu computador

No necesitas Meta para esto.

```bash
npm test
```

Corre todas las pruebas automáticas: comentarios, DMs, avisos repetidos, una vez por persona, firma de Meta, limpieza diaria, cifrado de claves y la API del panel. `npm run check` revisa los tipos.

Primero corre `npm install`. Para abrir el panel y el agente en local, copia `test/dev.vars.ejemplo` como `.dev.vars` en la carpeta principal, y luego:

```bash
npx wrangler d1 migrations apply DB --local --persist-to .wrangler/state
node scripts/agregar-pieza.mjs piezas/ejemplo.json --local
npm run dev
```

Abres `http://localhost:8787` y entras con la `CLAVE_PANEL` de ese archivo. Si vas a cambiar la interfaz, deja eso corriendo y en otra terminal corre `npm run dev:ui`, que abre `http://localhost:5173` y se recarga sola cada vez que guardas.

Para ver qué respondería el agente a eventos de Meta, deja corriendo `npm run dev` y en otra terminal corre `npm run simular`. Antes activa la pieza de ejemplo en el panel: se carga como «por activar» y así no responde. En la terminal del agente vas a ver lo que habría respondido a cada evento: comentarios con la palabra, avisos repetidos, DMs, mensajes largos que debe ignorar y sus propias respuestas, que también tiene que ignorar.

## Actualizar si ya lo tenías instalado

**Si lo instalaste desde la terminal**, en la misma carpeta:

```bash
git checkout -- .
git pull
npm install
npm run instalar
```

El `git checkout -- .` deshace los cambios que el instalador hizo en la configuración, para que no choquen con los nuevos. El instalador los vuelve a poner. Si tú cambiaste algo del código, guárdalo antes en un commit. Tus piezas, tu configuración y tus claves no se tocan.

Si vienes de la versión con el panel aparte (`jet-agent-panel`, detrás de Cloudflare Access), el instalador te pide una contraseña y el panel pasa a estar en la dirección del agente. El webhook no cambia. Cuando veas que todo funciona, borra el panel viejo con `npx wrangler delete --name jet-agent-panel`.

**Si lo instalaste con el botón**, tu copia está en tu GitHub o GitLab. Clónala y tráele lo nuevo:

```bash
git remote add original https://github.com/gustavoapz07/jet-agent.git
git fetch original
git checkout original/master -- src panel migrations scripts test docs package.json package-lock.json
git commit -m "Actualiza JET Agent"
git push
```

Con el push, Cloudflare lo vuelve a subir solo. `wrangler.jsonc` no se trae porque ahí está el id de tu base: compáralo con `git diff HEAD original/master -- wrangler.jsonc` y copia a mano lo que haya cambiado, menos ese id y el nombre.

## Si algo no funciona

- **La instalación con el botón falla al crear las tablas, con un error de permisos o de autenticación:** el token que usa Cloudflare para compilar no puede tocar D1. En Cloudflare, My Profile → API Tokens, edita el de Workers Builds, agrégale Account → D1 → Edit y vuelve a correr el despliegue.
- **No sale «API setup with Unified login»:** la app no es de un portafolio comercial, o es vieja y usa el Facebook Login normal. Lo más rápido es crear una app nueva conectada a tu portafolio.
- **Solo le responde a cuentas con rol en la app:** mira [si hay que publicar la app](docs/CONFIGURACION.md#hay-que-publicar-la-app).
- **Dejó de responder de un día para otro:** casi siempre se venció el token. Mira el error en Actividad, genera otro y pégalo en el panel.
- **Llegan los eventos a los registros pero no responde:** revisa que la pieza esté activa, que el modo prueba esté apagado y que a esa persona no se le haya respondido ya.
- **El panel dice que falta tu contraseña o que es muy corta:** ponla en Cloudflare, en Workers & Pages → `jet-agent` → Settings → Variables and Secrets, como un Secret llamado `CLAVE_PANEL`.
- **Cambiaste la contraseña y ahora falta el token:** es normal si instalaste con el botón. Vuelve a pegar el token y la clave secreta, y conecta otra vez el webhook.
- **«Probar conexión» dice que Meta no aceptó el token:** cópialo otra vez completo. Si lo generaste hace rato, puede que se haya vencido: genera uno nuevo.
- **Meta dice que no pudo validar la URL del webhook:** revisa que la dirección del agente sea la correcta, sin nada después de `.workers.dev`.
- **En los registros sale «firma inválida»:** la clave secreta que pegaste no es de la app que tiene el webhook.
- **Los comentarios funcionan pero los DMs no llegan:** casi siempre falta activar el permiso de mensajes en la app de Instagram (el punto 5 del paso 2).
- **«Usar esta cuenta» dice que Meta no deja usarla:** revisa que el ID sea el de la misma cuenta con la que generaste el token, en la misma app.
- **El instalador dice que falta un subdominio workers.dev:** pasa con las cuentas nuevas de Cloudflare. Entra a Workers & Pages en el dashboard, elige tu subdominio y corre `npm run instalar` otra vez.
- **No llega nada, ni a los registros:** revisa que la «Suscripción a webhook» de tu cuenta esté encendida en tu app de Meta (Casos de uso → API de Instagram → Genera identificadores de acceso).

## Lo que no hace

No usa IA. Solo busca palabras clave y responde lo que tú escribiste. Me pareció lo más seguro para empezar: no gasta nada por mensaje y nunca le va a contestar algo raro a un seguidor tuyo. Si quieres meterle IA, el lugar es `alMensaje` en `src/webhook.ts`.

## Licencia

[AGPL-3.0](LICENSE). Copyright (c) 2026 Gustavo Pérez.

En corto: úsalo gratis en tu cuenta, cámbialo como quieras y compártelo. La única condición es que, si lo ofreces como servicio a otras personas (por ejemplo, alojándolo para tus clientes), tienes que publicar el código con tus cambios bajo la misma licencia. Si necesitas usarlo de otra forma, escríbeme.

Lo comparto tal cual: si Meta cambia algo en su API y se rompe, no tengo cómo dar soporte, pero los pull requests son bienvenidos.

Lo hizo [@gusxdev_](https://instagram.com/gusxdev_).
