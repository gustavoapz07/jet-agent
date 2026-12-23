// Los pasos que se hacen en la web de Meta, plegados dentro de cada paso de Configuración.

import type { ComponentChildren } from "preact";

const META = "https://developers.facebook.com/apps";

export const Enlace = ({ a, children }: { a: string; children: ComponentChildren }) => (
  <a href={a} target="_blank" rel="noopener">
    {children}
  </a>
);

const Guia = ({ titulo, abierta, children }: { titulo: string; abierta: boolean; children: ComponentChildren }) => (
  <details class="guia" open={abierta}>
    <summary>{titulo}</summary>
    {children}
  </details>
);

export const GuiaApp = ({ abierta, appId }: { abierta: boolean; appId: string }) => (
  <Guia titulo="Cómo crear tu app en Meta" abierta={abierta}>
    <ol>
      <li>
        <Enlace a={`${META}/creation/`}>Crea una aplicación</Enlace> con el caso de uso <b>Administrar mensajes y contenido en Instagram</b> y conéctala a tu portafolio comercial.
      </li>
      <li>
        En <b>Roles de la aplicación → Roles → Añadir personas</b> elige <b>Evaluador de Instagram</b> y escribe tu cuenta.
      </li>
      <li>
        Acepta la invitación en Instagram: Configuración → <b>Apps y sitios web → Invitaciones de tester</b>.
      </li>
      <li>
        Copia el identificador y la clave secreta de <Enlace a={/^\d+$/.test(appId) ? `${META}/${appId}/settings/basic/` : `${META}/`}>tu app</Enlace>, en Configuración de la aplicación → Información básica.
      </li>
    </ol>
    <p>No hace falta publicar la app. Meta cambia los nombres de los menús seguido: si algo no se llama igual, busca lo que más se parezca.</p>
  </Guia>
);

export const GuiaToken = ({ abierta }: { abierta: boolean }) => (
  <Guia titulo="Cómo sacar el token" abierta={abierta}>
    <ol>
      <li>
        En <Enlace a={`${META}/`}>tu app</Enlace> entra a <b>Casos de uso → Personalizar → API setup with Unified login</b>.
      </li>
      <li>
        En «Configura tu aplicación» toca <b>Crear nueva configuración</b>, si no hay ninguna.
      </li>
      <li>
        En «Genera identificadores de acceso» toca <b>Generar identificador</b> en tu cuenta y copia el token. Copia también el ID que sale debajo del nombre, lo vas a usar en el paso 3.
      </li>
    </ol>
  </Guia>
);

export const GuiaMensajes = ({ abierta }: { abierta: boolean }) => (
  <Guia titulo="Para que lleguen los DMs" abierta={abierta}>
    <p>
      En la app de Instagram, en tu celular: Configuración y actividad → Mensajes y respuestas a historias → <b>Controles de mensajes</b> → Herramientas conectadas, y activa{" "}
      <b>Permitir acceso a los mensajes</b>. Solo sale en cuentas profesionales.
    </p>
  </Guia>
);
