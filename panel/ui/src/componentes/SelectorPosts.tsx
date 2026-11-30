// Grilla de tus últimos posts para elegir el de una pieza.

import { useEffect, useState } from "preact/hooks";
import { cargarPosts, posts, reglas } from "../estado";
import { vibrar } from "../util";

interface Props {
  elegido: string | null;
  alElegir: (id: string | null) => void;
  /** Muestra la opción «Cualquier post». */
  conCualquiera?: boolean;
  /** La pieza que se está editando: su propio post no sale marcado como usado. */
  reglaId?: number;
}

export function SelectorPosts(props: Props) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    cargarPosts().catch((e) => setError(e.message));
  }, []);

  if (error) return <div class="posts"><p class="ayuda">No se pudieron cargar tus posts ({error}).</p></div>;
  if (!posts.value) {
    return (
      <div class="posts">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} class="post esqueleto" style={{ height: "auto" }} />
        ))}
      </div>
    );
  }

  // Qué posts ya tienen otra pieza, para marcarlos con su palabra
  const usados: Record<string, string> = {};
  for (const r of reglas.value ?? []) if (r.mediaId && r.id !== props.reglaId) usados[r.mediaId] = r.palabras[0];

  const elegir = (id: string | null) => {
    vibrar(5);
    props.alElegir(id);
  };

  return (
    <div class="posts">
      {props.conCualquiera && (
        <button type="button" class="post cualquiera" aria-pressed={!props.elegido} onClick={() => elegir(null)}>
          Cualquier post
        </button>
      )}
      {posts.value.map((p, i) => (
        <button
          type="button"
          key={p.id}
          class="post"
          aria-pressed={props.elegido === p.id}
          title={p.caption}
          style={{ animation: `aparecer .35s var(--suave) ${i * 25}ms both` }}
          onClick={() => elegir(p.id)}
        >
          {p.miniatura && <img src={p.miniatura} alt={p.caption.slice(0, 80)} referrerpolicy="no-referrer" loading="lazy" />}
          {usados[p.id] && <span class="usado">{usados[p.id]}</span>}
          <span class="tipo-post">{p.tipo}</span>
        </button>
      ))}
    </div>
  );
}
