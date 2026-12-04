import React, { useEffect, useRef, useState } from "react";
import api from "../../services/api";

// Emoji según lo que dice el nombre (o la categoría) del plato, para que el
// plato 3D muestre algo coherente cuando no hay foto cargada.
const EMOJIS_POR_PALABRA = [
  [/hamburgues/, "🍔"],
  [/pizza|fugazz/, "🍕"],
  [/empanad/, "🥟"],
  [/milanes/, "🍖"],
  [/pollo|suprema|\bala\b|alitas/, "🍗"],
  [/pescad|salm[oó]n|merluza|trucha|at[uú]n|mariscos?|langostin/, "🐟"],
  [/bife|vac[ií]o|asado|entra[ñn]a|lomo|matambre|carne|chorizo|parrill|costill|ojo de bife|cerdo|bondiola/, "🥩"],
  [/pasta|sorrentin|ravio|[ñn]oqui|fideo|tallar|spaghet|lasa[ñn]|canelon|capelet/, "🍝"],
  [/ensalad|verdur|vegetal/, "🥗"],
  [/provolet|queso|picada/, "🧀"],
  [/papas?|frit/, "🍟"],
  [/guiso|locro|sopa|estofad|cazuel|risott/, "🥘"],
  [/taco|burrit|fajita/, "🌮"],
  [/s[aá]ndwich|sanguch|tostad|lomit|chivit/, "🥪"],
  [/flan|budin|pud[ií]n/, "🍮"],
  [/helad/, "🍨"],
  [/torta|pastel|tarta dulce|cheesecake|brownie|postre/, "🍰"],
  [/vino/, "🍷"],
  [/cervez/, "🍺"],
  [/caf[eé]|cortado/, "☕"],
  [/jugo|limonad|gaseosa|bebida|agua/, "🥤"],
];

const emojiDe = (plato) => {
  const textos = [plato.nombre, plato.categoria?.nombre].filter(Boolean).map(t => t.toLowerCase());
  for (const texto of textos) {
    const encontrado = EMOJIS_POR_PALABRA.find(([patron]) => patron.test(texto));
    if (encontrado) return encontrado[1];
  }
  return "🍽️";
};

const formatoPrecio = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const precio = (valor) => formatoPrecio.format(Number(valor) || 0);

// Plato 3D: se inclina siguiendo el puntero y gira al elegir otro plato.
function Plato3D({ plato }) {
  const escenaRef = useRef(null);
  const [imagenRota, setImagenRota] = useState(false);

  useEffect(() => { setImagenRota(false); }, [plato?.id]);

  const mover = (e) => {
    const el = escenaRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--giro-y", `${x * 24}deg`);
    el.style.setProperty("--giro-x", `${52 - y * 18}deg`);
  };

  const soltar = () => {
    const el = escenaRef.current;
    if (!el) return;
    el.style.removeProperty("--giro-y");
    el.style.removeProperty("--giro-x");
  };

  const conImagen = plato?.imagen && !imagenRota;

  return (
    <div
      className="carta-escena"
      ref={escenaRef}
      onPointerMove={mover}
      onPointerLeave={soltar}
      aria-hidden="true"
    >
      <div className="carta-brasa" />
      <div className="carta-plato">
        <div className="carta-plato-giro" key={plato?.id ?? "vacio"}>
          <div className="carta-plato-canto carta-plato-canto--1" />
          <div className="carta-plato-canto carta-plato-canto--2" />
          <div className="carta-plato-canto carta-plato-canto--3" />
          <div className="carta-plato-ala" />
          <div className="carta-plato-fondo" />
          {plato && (
            <div className="carta-plato-comida">
              {conImagen ? (
                <img src={plato.imagen} alt="" onError={() => setImagenRota(true)} />
              ) : (
                <span>{emojiDe(plato)}</span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function Menu() {
  const [platos, setPlatos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [catActiva, setCatActiva] = useState(null);
  const [elegidoId, setElegidoId] = useState(null);
  const destacadoRef = useRef(null);

  // En pantallas angostas el plato está arriba de la lista: al elegir un plato
  // lo traemos a la vista para que se vea el cambio.
  const elegir = (id) => {
    setElegidoId(id);
    const el = destacadoRef.current;
    if (!el || !window.matchMedia("(max-width: 960px)").matches) return;
    if (el.getBoundingClientRect().top < 70) {
      const suave = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({
        top: window.scrollY + el.getBoundingClientRect().top - 86,
        behavior: suave ? "smooth" : "auto",
      });
    }
  };

  useEffect(() => {
    api("/api/platos/")
      .then(data => {
        const activos = data.filter(p => p.activo);
        setPlatos(activos);
        const cats = [...new Set(activos.filter(p => p.categoria).map(p => p.categoria.nombre))];
        if (cats.length > 0) setCatActiva(cats[0]);
        else if (activos.length > 0) setCatActiva("Otros");
        setLoading(false);
      })
      .catch(() => {
        setError(true);
        setLoading(false);
      });
  }, []);

  const categorias = [...new Set(platos.filter(p => p.categoria).map(p => p.categoria.nombre))];
  const sinCategoria = platos.filter(p => !p.categoria);
  const todasCategorias = [...categorias, ...(sinCategoria.length > 0 ? ["Otros"] : [])];
  const mostrar = catActiva === "Otros"
    ? sinCategoria
    : platos.filter(p => p.categoria?.nombre === catActiva);
  const elegido = mostrar.find(p => p.id === elegidoId) || mostrar[0] || null;

  const cambiarCategoria = (cat) => {
    setCatActiva(cat);
    setElegidoId(null);
  };

  let contenido;
  if (loading) {
    contenido = <p className="carta-aviso">Cargando la carta…</p>;
  } else if (error) {
    contenido = (
      <p className="carta-aviso">
        No pudimos cargar la carta. Revisá tu conexión y recargá la página.
      </p>
    );
  } else if (platos.length === 0) {
    contenido = (
      <div className="carta-vacia">
        <Plato3D plato={null} />
        <p className="carta-aviso">
          La carta se está renovando. Volvé en un rato para ver los platos del día.
        </p>
      </div>
    );
  } else {
    contenido = (
      <div className="carta-cuerpo">
        <div className="carta-lista-col">
          <div className="carta-tabs" role="tablist" aria-label="Categorías de la carta">
            {todasCategorias.map(cat => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={catActiva === cat}
                className={`carta-tab ${catActiva === cat ? "carta-tab--activa" : ""}`}
                onClick={() => cambiarCategoria(cat)}
              >
                {cat}
              </button>
            ))}
          </div>

          <ul className="carta-lista" role="tabpanel" aria-label={catActiva || "Platos"}>
            {mostrar.map(p => {
              const activo = elegido?.id === p.id;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    className={`carta-item ${activo ? "carta-item--activo" : ""}`}
                    aria-pressed={activo}
                    onClick={() => elegir(p.id)}
                  >
                    <span className="carta-item-linea">
                      <span className="carta-item-nombre">{p.nombre}</span>
                      <span className="carta-item-puntos" aria-hidden="true" />
                      <span className="carta-item-precio">{precio(p.precio)}</span>
                    </span>
                    {p.descripcion && <span className="carta-item-desc">{p.descripcion}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <aside className="carta-destacado" aria-live="polite" ref={destacadoRef}>
          <Plato3D plato={elegido} />
          {elegido && (
            <div className="carta-destacado-info">
              <h3 className="carta-destacado-nombre">{elegido.nombre}</h3>
              <p className="carta-destacado-precio">{precio(elegido.precio)}</p>
              {elegido.recetas?.length > 0 && (
                <p className="carta-destacado-ingredientes">
                  Lleva {elegido.recetas.map(r => r.producto_nombre).filter(Boolean).join(", ")}.
                </p>
              )}
            </div>
          )}
        </aside>
      </div>
    );
  }

  return (
    <section className="carta">
      <div className="carta-contenedor">
        <header className="carta-header">
          <h2 className="carta-titulo">La carta</h2>
          <p className="carta-desc">
            Cocinamos todo en el día con productos de temporada. Elegí un plato para verlo de cerca.
          </p>
        </header>
        {contenido}
      </div>
    </section>
  );
}
