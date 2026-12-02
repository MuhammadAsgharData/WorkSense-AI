import type { WorkloadPoint } from "../types";

interface WorkloadBarsProps {
  points: WorkloadPoint[];
  baselineHours?: number;
}

export function WorkloadBars({ points, baselineHours }: WorkloadBarsProps) {
  const maxHours = Math.max(...points.map((point) => point.hours), 1);

  return (
    <section className="panel workload-card">
      <h3>Weekly Load vs Baseline</h3>
      <div className="bars">
        {points.map((point) => (
          <div className="bar-row" key={point.label}>
            <span>{point.label}</span>
            <div className="bar-track">
              <div className="bar-fill" style={{ width: `${(point.hours / maxHours) * 100}%` }} />
            </div>
            <strong>{point.hours}h</strong>
          </div>
        ))}
      </div>
      <p className="baseline">Baseline {baselineHours ? `${baselineHours.toFixed(1)}h` : "40.0h"}</p>
    </section>
  );
}
