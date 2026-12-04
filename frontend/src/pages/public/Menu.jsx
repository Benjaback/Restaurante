import React, { useEffect, useRef, useState } from "react";
import api from "../../services/api";

const formatoPrecio = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const precio = (valor) => formatoPrecio.format(Number(valor) || 0);

// Ingredientes que vale la pena mostrar: si el plato es el mismo producto
// (por ejemplo una gaseosa), no tiene sentido repetirlo.
const ingredientesDe = (plato) => {
  const nombres = (plato.recetas || []).map(r => r.producto_nombre).filter(Boolean);
  if (nombres.length === 1 && nombres[0].toLowerCase() === plato.nombre.toLowerCase()) return [];
  return nombres;
};

const VISIBLES = 3; // tarjetas visibles a cada lado de la elegida

export default function Menu() {
  const [platos, setPlatos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [catActiva, setCatActiva] = useState(null);
  const [indice, setIndice] = useState(0);
  const arrastre = useRef(null);

  useEffect(() => {
    api("/api/platos/")
      .then(data => {
        const activos = data.filter(p => p.activo);
        setPlatos(activos);
        const primera = activos
          .filter(p => p.categoria)
          .sort((a, b) => a.categoria.id - b.categoria.id)[0];
        if (primera) setCatActiva(primera.categoria.nombre);
        else if (activos.length > 0) setCatActiva("Otros");
        setLoading(false);
      })
      .catch(() => {
        setError(true);
        setLoading(false);
      });
  }, []);

  // Categorías en el orden en que se crearon (Entradas, Parrilla, … Bebidas)
  const categorias = [];
  platos
    .filter(p => p.categoria)
    .sort((a, b) => a.categoria.id - b.categoria.id)
    .forEach(p => { if (!categorias.includes(p.categoria.nombre)) categorias.push(p.categoria.nombre); });
  const sinCategoria = platos.filter(p => !p.categoria);
  const todasCategorias = [...categorias, ...(sinCategoria.length > 0 ? ["Otros"] : [])];
  const mostrar = catActiva === "Otros"
    ? sinCategoria
    : platos.filter(p => p.categoria?.nombre === catActiva);
  const actual = Math.min(indice, Math.max(mostrar.length - 1, 0));

  const cambiarCategoria = (cat) => {
    setCatActiva(cat);
    setIndice(0);
  };

  const mover = (paso) => {
    setIndice(i => Math.max(0, Math.min(mostrar.length - 1, Math.min(i, mostrar.length - 1) + paso)));
  };

  const alTeclado = (e) => {
    if (e.key === "ArrowRight") { e.preventDefault(); mover(1); }
    if (e.key === "ArrowLeft") { e.preventDefault(); mover(-1); }
  };

  // Deslizar con el dedo o arrastrar con el mouse
  const empezarArrastre = (e) => { arrastre.current = e.clientX; };
  const terminarArrastre = (e) => {
    if (arrastre.current == null) return;
    const dx = e.clientX - arrastre.current;
    arrastre.current = null;
    if (Math.abs(dx) > 40) mover(dx < 0 ? 1 : -1);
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
      <p className="carta-aviso">
        La carta se está renovando. Volvé en un rato para ver los platos del día.
      </p>
    );
  } else {
    contenido = (
      <>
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

        <div
          className="carta-escenario"
          role="region"
          aria-roledescription="carrusel"
          aria-label={`Platos de ${catActiva}`}
          tabIndex={0}
          onKeyDown={alTeclado}
          onPointerDown={empezarArrastre}
          onPointerUp={terminarArrastre}
          onPointerCancel={() => { arrastre.current = null; }}
        >
          <div className="carta-anillo">
            {mostrar.map((p, i) => {
              const d = i - actual;
              const lejos = Math.abs(d) > VISIBLES;
              const ingredientes = ingredientesDe(p);
              return (
                <article
                  key={p.id}
                  className={`carta-tarjeta ${d === 0 ? "carta-tarjeta--activa" : ""}`}
                  style={{ "--d": d, "--abs": Math.abs(d) }}
                  aria-hidden={d !== 0}
                  hidden={lejos}
                  onClick={() => d !== 0 && setIndice(i)}
                >
                  <div className="carta-tarjeta-cara">
                    <span className="carta-tarjeta-num">{i + 1} de {mostrar.length}</span>
                    <h3 className="carta-tarjeta-nombre">{p.nombre}</h3>
                    {p.descripcion && <p className="carta-tarjeta-desc">{p.descripcion}</p>}
                    {ingredientes.length > 0 && (
                      <p className="carta-tarjeta-ingredientes">Lleva {ingredientes.join(", ").toLowerCase()}.</p>
                    )}
                    <p className="carta-tarjeta-precio">{precio(p.precio)}</p>
                  </div>
                </article>
              );
            })}
          </div>
        </div>

        <div className="carta-controles">
          <button
            type="button"
            className="carta-flecha"
            onClick={() => mover(-1)}
            disabled={actual === 0}
            aria-label="Plato anterior"
          >
            ‹
          </button>
          <p className="carta-contador" aria-live="polite">
            {mostrar[actual]?.nombre}
          </p>
          <button
            type="button"
            className="carta-flecha"
            onClick={() => mover(1)}
            disabled={actual >= mostrar.length - 1}
            aria-label="Plato siguiente"
          >
            ›
          </button>
        </div>
      </>
    );
  }

  return (
    <section className="carta">
      <div className="carta-contenedor">
        <header className="carta-header">
          <h2 className="carta-titulo">La carta</h2>
          <p className="carta-desc">
            Cocinamos todo en el día con productos de temporada. Deslizá para recorrer cada categoría.
          </p>
        </header>
        {contenido}
      </div>
    </section>
  );
}
