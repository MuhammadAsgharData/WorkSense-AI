import type { Recommendation } from "../types";

interface RecommendationsProps {
  items: Recommendation[];
}

export function Recommendations({ items }: RecommendationsProps) {
  return (
    <section className="panel recommendations-card">
      <h3>Recommendations</h3>
      <div className="recommendation-list">
        {items.map((item) => (
          <article key={item.id} className="recommendation-item">
            <div className="recommendation-main">
              <span className="recommendation-icon" aria-hidden="true" />
              <div>
                <h4>{item.title}</h4>
                <p>{item.detail}</p>
              </div>
            </div>
            <div className="recommendation-side">
              <span className="tag">{item.tag}</span>
              <span className="chevron" aria-hidden="true">
                ›
              </span>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
