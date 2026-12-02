import type { TrendPoint } from "../types";

interface BurnoutTrendChartProps {
  points: TrendPoint[];
}

export function BurnoutTrendChart({ points }: BurnoutTrendChartProps) {
  const max = Math.max(...points.map((p) => p.value), 1);
  const min = Math.min(...points.map((p) => p.value), 0);
  const width = 640;
  const height = 220;
  const pad = 24;

  const path = points
    .map((point, index) => {
      const x = pad + (index / (points.length - 1)) * (width - pad * 2);
      const y = pad + ((max - point.value) / (max - min || 1)) * (height - pad * 2);
      return `${index === 0 ? "M" : "L"}${x},${y}`;
    })
    .join(" ");

  return (
    <section className="panel chart-card">
      <h3>Burnout Trend</h3>
      <svg viewBox={`0 0 ${width} ${height}`} className="trend-svg" role="img" aria-label="Burnout trend">
        <path d={path} className="trend-line" />
        {points.map((point, index) => {
          const x = pad + (index / (points.length - 1)) * (width - pad * 2);
          const y = pad + ((max - point.value) / (max - min || 1)) * (height - pad * 2);
          return <circle key={point.label} cx={x} cy={y} r="4" className="trend-dot" />;
        })}
      </svg>
      <div className="chart-labels">
        {points.map((point) => (
          <span key={point.label}>{point.label}</span>
        ))}
      </div>
    </section>
  );
}
