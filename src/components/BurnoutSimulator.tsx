import { useEffect, useState } from "react";
import { callMcpTool } from "../services/mcp";

interface SimulationPayload {
  current?: {
    recorded_burnout_score?: number;
    modeled_burnout_score?: number;
    burnout_category?: string;
    recovery_deficit?: number;
  };
  simulated?: {
    modeled_burnout_score?: number;
    burnout_category?: string;
    recovery_deficit?: number;
    components?: {
      overtime_O_35pct?: number;
      after_hours_A_25pct?: number;
      recovery_R_20pct?: number;
      workload_W_20pct?: number;
    };
  };
  delta?: {
    score_change?: number;
  };
}

interface BurnoutSimulatorProps {
  employeeId: string;
  currentScore: number;
  onAskAgent?: (prompt: string) => void;
}

export function BurnoutSimulator({ employeeId, currentScore, onAskAgent }: BurnoutSimulatorProps) {
  const [overtimeDelta, setOvertimeDelta] = useState(0);
  const [afterHoursDelta, setAfterHoursDelta] = useState(0);
  const [plannedPto, setPlannedPto] = useState(0);
  const [simResult, setSimResult] = useState<SimulationPayload | null>(null);
  const [simLoading, setSimLoading] = useState(false);

  useEffect(() => {
    setOvertimeDelta(0);
    setAfterHoursDelta(0);
    setPlannedPto(0);
  }, [employeeId]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSimLoading(true);
      try {
        const res = await callMcpTool(
          "simulate_burnout_scenario",
          {
            employee_id: employeeId,
            overtime_hours_delta: overtimeDelta,
            after_hours_min_delta: afterHoursDelta,
            planned_pto_days: plannedPto
          },
          employeeId
        );
        if (!cancelled && !res.isError) {
          setSimResult(res.structuredContent as SimulationPayload);
        }
      } catch {
        if (!cancelled) {
          setSimResult(null);
        }
      } finally {
        if (!cancelled) {
          setSimLoading(false);
        }
      }
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [employeeId, overtimeDelta, afterHoursDelta, plannedPto]);

  const projectedScore = simResult?.simulated?.modeled_burnout_score ?? currentScore;
  const projectedCategory = simResult?.simulated?.burnout_category ?? "Low";
  const scoreChange = simResult?.delta?.score_change ?? 0;
  const components = simResult?.simulated?.components;

  const factorRows = [
    { label: "Overtime (O · 35%)", value: components?.overtime_O_35pct ?? 0 },
    { label: "After-Hours (A · 25%)", value: components?.after_hours_A_25pct ?? 0 },
    { label: "Recovery Gap (R · 20%)", value: components?.recovery_R_20pct ?? 0 },
    { label: "4w Workload (W · 20%)", value: components?.workload_W_20pct ?? 0 }
  ];

  const hasChanges = overtimeDelta !== 0 || afterHoursDelta !== 0 || plannedPto !== 0;

  return (
    <section className="panel simulator-card">
      <div className="simulator-header">
        <div>
          <h3>Python 35/25/20/20 Burnout Simulator</h3>
          <p className="simulator-subtitle">
            Live what-if scoring via MCP tool <code>simulate_burnout_scenario</code>
          </p>
        </div>
        <div className="simulator-score-box">
          <span className="simulator-score-label">Projected Score</span>
          <div className="simulator-score-row">
            <strong>{simLoading ? "..." : projectedScore}</strong>
            <span className={`tag tag-${projectedCategory.toLowerCase()}`}>{projectedCategory}</span>
            {hasChanges && !simLoading ? (
              <span className={`delta-pill ${scoreChange <= 0 ? "delta-good" : "delta-bad"}`}>
                {scoreChange > 0 ? `+${scoreChange}` : scoreChange}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="simulator-grid">
        <div className="simulator-controls">
          <label className="slider-field">
            <div className="slider-label-row">
              <span>Overtime change</span>
              <strong>{overtimeDelta > 0 ? `+${overtimeDelta}h` : `${overtimeDelta}h`}</strong>
            </div>
            <input
              type="range"
              min={-10}
              max={10}
              step={1}
              value={overtimeDelta}
              onChange={(e) => setOvertimeDelta(Number(e.target.value))}
            />
          </label>

          <label className="slider-field">
            <div className="slider-label-row">
              <span>After-hours change</span>
              <strong>{afterHoursDelta > 0 ? `+${afterHoursDelta}m` : `${afterHoursDelta}m`}</strong>
            </div>
            <input
              type="range"
              min={-180}
              max={180}
              step={15}
              value={afterHoursDelta}
              onChange={(e) => setAfterHoursDelta(Number(e.target.value))}
            />
          </label>

          <label className="slider-field">
            <div className="slider-label-row">
              <span>Planned PTO days</span>
              <strong>{plannedPto}d</strong>
            </div>
            <input
              type="range"
              min={0}
              max={5}
              step={0.5}
              value={plannedPto}
              onChange={(e) => setPlannedPto(Number(e.target.value))}
            />
          </label>

          <div className="simulator-actions">
            <button
              type="button"
              className="btn-ghost"
              disabled={!hasChanges}
              onClick={() => {
                setOvertimeDelta(0);
                setAfterHoursDelta(0);
                setPlannedPto(0);
              }}
            >
              Reset
            </button>
            {onAskAgent ? (
              <button
                type="button"
                className="btn-outline"
                onClick={() =>
                  onAskAgent(
                    `Simulate changing overtime by ${overtimeDelta}h, after-hours by ${afterHoursDelta}m, and taking ${plannedPto} PTO days for me, and tell me if it's worth it.`
                  )
                }
              >
                Ask AI about this scenario
              </button>
            ) : null}
          </div>
        </div>

        <div className="simulator-factors">
          {factorRows.map((factor) => (
            <div className="factor-row" key={factor.label}>
              <div className="factor-label-row">
                <span>{factor.label}</span>
                <span>{Math.round(factor.value)}%</span>
              </div>
              <div className="bar-track">
                <div className="bar-fill" style={{ width: `${Math.min(100, Math.max(0, factor.value))}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
