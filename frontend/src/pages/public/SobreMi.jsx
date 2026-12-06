import React from "react";
import { FiAward, FiHeart, FiStar, FiUsers } from "react-icons/fi";

// Sin cifras: cuando haya datos reales (años, dirección, horarios) se agregan acá.
const statsData = [
  ["Casero", "Todo hecho en el día"],
  ["Brasa", "Parrilla a leña y carbón"],
  ["Temporada", "Productos frescos"],
  ["Mesa larga", "Para compartir"],
];

export default function SobreMi() {
  return (
    <section className="sobre-mi-section">
      <div className="sobre-mi-container">
        <div className="sobre-mi-content">
          <span className="sobre-mi-label">Sobre nosotros</span>
          <h2 className="sobre-mi-title">
            Una familia que <em className="sobre-mi-title-em">cocina para familias</em>
          </h2>
          <p className="sobre-mi-text">
            En La Casa Grande cocinamos como en casa: recetas de siempre, porciones
            generosas y productos frescos que elegimos cada día. La parrilla, las pastas
            y los postres salen de nuestra cocina, sin apuros y para compartir.
          </p>

          <div className="sobre-mi-stats-grid">
            {statsData.map(([num, label], i) => (
              <div key={i} className="sobre-mi-stat">
                <div className="sobre-mi-stat-num">{num}</div>
                <div className="sobre-mi-stat-label">{label}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="sobre-mi-visual">
          <div className="sobre-mi-visual-bg"></div>
          <div className="sobre-mi-visual-card sobre-mi-visual-card--main">
            <FiAward size={48} />
          </div>
          <div className="sobre-mi-visual-card sobre-mi-visual-card--small sobre-mi-visual-card--tl">
            <FiStar size={24} />
          </div>
          <div className="sobre-mi-visual-card sobre-mi-visual-card--small sobre-mi-visual-card--br">
            <FiHeart size={24} />
          </div>
          <div className="sobre-mi-visual-card sobre-mi-visual-card--small sobre-mi-visual-card--bl">
            <FiUsers size={24} />
          </div>
        </div>
      </div>
    </section>
  );
}
