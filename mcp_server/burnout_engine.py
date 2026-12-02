"""Python burnout scoring and recovery recommendation engine for WorkSense AI."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from typing import Any

import pandas as pd

DEFAULT_CSV_PATH = Path(__file__).resolve().parent.parent / "src" / "files" / "final_burnout_master.csv"
ANNUAL_PTO_ALLOWANCE_DAYS = 15


def classify_burnout_category(score: float) -> str:
    """Map a 0-100 burnout score to the dataset's risk category."""
    if score < 35.0:
        return "Low"
    if score < 65.0:
        return "Moderate"
    if score < 80.0:
        return "High"
    return "Critical"


def _clip(value: float, low: float = 0.0, high: float = 1.0) -> float:
    return min(high, max(low, value))


def compute_burnout_score(
    overtime_hours_week: float,
    after_hours_min_week: float,
    pto_days_week: float,
    workload_trend_4w: float,
    baseline_hours: float = 40.0,
    baseline_after_hrs: float = 120.0,
    baseline_pto: float = 0.0,
) -> dict[str, Any]:
    """Compute a 0-100 burnout score using the exact WorkSense Python predictor formula.

    Components:
    - O (35%): clip(overtime_hours_week / 20.0, 0, 1)
    - A (25%): clip(max(0, after_hours_min_week - baseline_after_hrs) / 300.0, 0, 1)
    - R (20%): clip(max(0, baseline_pto - pto_days_week) / (baseline_pto + 0.5), 0, 1)
    - W (20%): clip(max(0, workload_trend_4w - baseline_hours) / 20.0, 0, 1)
    """
    o_score = _clip(overtime_hours_week / 20.0)
    ah_excess = max(0.0, after_hours_min_week - baseline_after_hrs)
    a_score = _clip(ah_excess / 300.0)
    recovery_gap = max(0.0, baseline_pto - pto_days_week)
    r_score = _clip(recovery_gap / (baseline_pto + 0.5))
    workload_excess = max(0.0, workload_trend_4w - baseline_hours)
    w_score = _clip(workload_excess / 20.0)

    score = round(100.0 * (0.35 * o_score + 0.25 * a_score + 0.20 * r_score + 0.20 * w_score), 1)
    return {
        "burnout_score": score,
        "burnout_category": classify_burnout_category(score),
        "components": {
            "overtime_O_35pct": round(o_score * 100.0, 1),
            "after_hours_A_25pct": round(a_score * 100.0, 1),
            "recovery_R_20pct": round(r_score * 100.0, 1),
            "workload_W_20pct": round(w_score * 100.0, 1),
        },
    }


@dataclass(frozen=True)
class ForecastWeek:
    week: int
    date_iso: str
    date_label: str
    intensity: str


class BurnoutEngine:
    """Loads weekly burnout records and provides assessments, forecasts, and simulations."""

    def __init__(self, csv_path: Path | str = DEFAULT_CSV_PATH) -> None:
        self.csv_path = Path(csv_path)
        self.df = pd.read_csv(self.csv_path)
        self.df["week_start"] = pd.to_datetime(self.df["week_start"])
        self.df = self.df.sort_values(["employee_id", "week_start"]).reset_index(drop=True)

        self.employees: dict[str, dict[str, Any]] = {}
        self.teams: dict[str, dict[str, Any]] = {}
        self._build_profiles()
        self._build_team_patterns()

    def _build_profiles(self) -> None:
        for emp_id, emp_data in self.df.groupby("employee_id", sort=False):
            emp_sorted = emp_data.sort_values("week_start")
            latest = emp_sorted.iloc[-1]
            last_4 = emp_sorted.tail(4)

            pto_weeks = emp_sorted[emp_sorted["pto_days_week"] > 0]
            if len(pto_weeks) > 0:
                last_pto = pto_weeks.iloc[-1]["week_start"]
                weeks_since_pto = int((latest["week_start"] - last_pto).days // 7)
            else:
                weeks_since_pto = int(len(emp_sorted))

            days_without_break = 0
            for pto_val in reversed(emp_sorted["pto_days_week"].tolist()):
                if float(pto_val) > 0:
                    break
                days_without_break += 7

            pto_used_ytd = float(emp_sorted["pto_days_week"].sum())
            pto_available = max(0, round(ANNUAL_PTO_ALLOWANCE_DAYS - pto_used_ytd))

            self.employees[str(emp_id)] = {
                "employee_id": str(emp_id),
                "name": str(latest["employee_name"]),
                "team": str(latest["team"]),
                "role_level": str(latest["role_level"]),
                "burnout_score": float(latest["burnout_score"]),
                "burnout_category": str(latest["burnout_category"]),
                "workload": float(latest["total_hours_worked"]),
                "overtime_hours_week": float(latest["overtime_hours_week"]),
                "after_hours_min_week": float(latest["after_hours_min_week"]),
                "pto_days_week": float(latest["pto_days_week"]),
                "baseline_hours": float(latest["baseline_hours"]),
                "baseline_after_hrs": float(latest["after_hours_min_week"]) - float(latest["after_hrs_vs_baseline"]),
                "baseline_pto": float(latest["pto_days_week"]) - float(latest["pto_vs_baseline"]),
                "meetings": float(latest["meetings_count_week"]),
                "hours_vs_baseline": float(latest["hours_vs_baseline"]),
                "workload_trend": float(latest["workload_trend_4w"]),
                "weeks_since_pto": weeks_since_pto,
                "days_without_break": days_without_break,
                "pto_available": pto_available,
                "overtime_weeks": int((last_4["overtime_hours_week"] > 0).sum()),
                "after_hours_weeks": int((last_4["after_hours_min_week"] > 60).sum()),
                "avg_meetings": float(emp_sorted["meetings_count_week"].mean()),
                "current_week": latest["week_start"],
                "history": emp_sorted,
            }

    def _build_team_patterns(self) -> None:
        for team, team_data in self.df.groupby("team", sort=False):
            weekly_avg = team_data.groupby("week_start")["total_hours_worked"].mean()
            overall_avg = float(weekly_avg.mean())
            light_weeks = weekly_avg[weekly_avg < overall_avg * 0.9].index.tolist()
            heavy_weeks = weekly_avg[weekly_avg > overall_avg * 1.1].index.tolist()
            self.teams[str(team)] = {
                "avg_workload": round(overall_avg, 2),
                "member_count": int(team_data["employee_id"].nunique()),
                "light_weeks": light_weeks,
                "heavy_weeks": heavy_weeks,
                "light_month_days": {w.strftime("%m-%d") for w in light_weeks},
                "heavy_month_days": {w.strftime("%m-%d") for w in heavy_weeks},
            }

    @staticmethod
    def _recovery_deficit(weeks_since_pto: float, meetings: float, avg_meetings: float) -> int:
        if weeks_since_pto >= 6:
            deficit = 60
        elif weeks_since_pto >= 4:
            deficit = 45
        elif weeks_since_pto >= 2:
            deficit = 30
        else:
            deficit = 15

        if avg_meetings > 0:
            if meetings > avg_meetings * 1.3:
                deficit += 40
            elif meetings > avg_meetings * 1.2:
                deficit += 25
            elif meetings > avg_meetings * 1.1:
                deficit += 15

        return min(100, deficit)

    def _forecast_workload(self, team: str, current_week: pd.Timestamp, weeks_ahead: int = 4) -> list[ForecastWeek]:
        team_info = self.teams.get(
            team,
            {"light_month_days": set(), "heavy_month_days": set()},
        )
        forecasts: list[ForecastWeek] = []
        for week_num in range(1, weeks_ahead + 1):
            forecast_date = current_week + timedelta(days=7 * week_num)
            month_day = forecast_date.strftime("%m-%d")
            if month_day in team_info["light_month_days"]:
                intensity = "Light"
            elif month_day in team_info["heavy_month_days"]:
                intensity = "Heavy"
            else:
                intensity = "Moderate"

            forecasts.append(
                ForecastWeek(
                    week=week_num,
                    date_iso=forecast_date.strftime("%Y-%m-%d"),
                    date_label=forecast_date.strftime("%b %d, %Y"),
                    intensity=intensity,
                )
            )
        return forecasts

    @staticmethod
    def _select_action(need: float, forecasts: list[ForecastWeek]) -> dict[str, Any]:
        best_week = next((w for w in forecasts if w.intensity == "Light"), forecasts[0])
        if need >= 120:
            action, urgency = "Take 3-5 days off", "High"
        elif need >= 80:
            action, urgency = "Take 1-2 personal days", "Medium"
        elif need >= 50:
            action, urgency = "Block focus time / reduce meetings", "Medium"
        elif need >= 30:
            action, urgency = "Take micro-breaks during the day", "Low"
        else:
            action, urgency = "No immediate action needed", "Low"

        return {
            "action": action,
            "timing_label": best_week.date_label,
            "timing_iso": best_week.date_iso,
            "urgency": urgency,
            "need_score": round(need, 1),
        }

    def list_directory(self, limit: int = 20) -> dict[str, Any]:
        """Return a non-sensitive directory of sample employee IDs and available teams."""
        sample_employees = [
            {
                "employee_id": emp_id,
                "team": emp["team"],
                "role_level": emp["role_level"],
                "latest_week": emp["current_week"].strftime("%Y-%m-%d"),
            }
            for emp_id, emp in list(self.employees.items())[: max(1, min(limit, 50))]
        ]
        return {
            "total_employees": len(self.employees),
            "teams": sorted(self.teams.keys()),
            "sample_employees": sample_employees,
        }

    def get_burnout_assessment(self, employee_id: str) -> dict[str, Any]:
        """Return the latest burnout snapshot and 8-week history for an employee."""
        emp = self.employees.get(employee_id.strip().upper())
        if emp is None:
            return {"error": f"Employee {employee_id} not found"}

        last_8 = emp["history"].tail(8)
        trend = [
            {
                "week_start": row["week_start"].strftime("%Y-%m-%d"),
                "burnout_score": round(float(row["burnout_score"]), 1),
                "burnout_category": str(row["burnout_category"]),
                "total_hours_worked": round(float(row["total_hours_worked"]), 2),
                "overtime_hours_week": round(float(row["overtime_hours_week"]), 2),
                "meetings_count_week": int(row["meetings_count_week"]),
            }
            for _, row in last_8.iterrows()
        ]

        return {
            "employee_id": emp["employee_id"],
            "employee_name": emp["name"],
            "team": emp["team"],
            "role_level": emp["role_level"],
            "latest_week": emp["current_week"].strftime("%Y-%m-%d"),
            "burnout_score": round(emp["burnout_score"], 1),
            "burnout_category": emp["burnout_category"],
            "total_hours_worked": round(emp["workload"], 2),
            "baseline_hours": round(emp["baseline_hours"], 2),
            "overtime_hours_week": round(emp["overtime_hours_week"], 2),
            "after_hours_min_week": round(emp["after_hours_min_week"], 1),
            "meetings_count_week": int(emp["meetings"]),
            "avg_meetings_count": round(emp["avg_meetings"], 1),
            "days_without_break": emp["days_without_break"],
            "weeks_since_pto": emp["weeks_since_pto"],
            "pto_available_days": emp["pto_available"],
            "recent_8_weeks": trend,
        }

    def get_recovery_recommendation(self, employee_id: str) -> dict[str, Any]:
        """Run the 4-step WorkSense recommendation pipeline for an employee."""
        emp = self.employees.get(employee_id.strip().upper())
        if emp is None:
            return {"error": f"Employee {employee_id} not found"}

        burnout_risk = round(emp["burnout_score"], 1)
        recovery_deficit = self._recovery_deficit(emp["weeks_since_pto"], emp["meetings"], emp["avg_meetings"])
        forecasts = self._forecast_workload(emp["team"], emp["current_week"], weeks_ahead=4)
        rec = self._select_action(burnout_risk + recovery_deficit, forecasts)

        reasons: list[str] = []
        if burnout_risk > 50:
            reasons.append(f"Burnout risk is elevated at {burnout_risk}.")
        if emp["weeks_since_pto"] >= 4:
            reasons.append(f"It has been {emp['weeks_since_pto']} weeks since the last PTO break.")
        if emp["overtime_weeks"] >= 2:
            reasons.append(f"{emp['overtime_weeks']} of the last 4 weeks included overtime.")
        if emp["after_hours_weeks"] >= 2:
            reasons.append("After-hours work (>60m/week) has been recurring recently.")
        meeting_ratio = emp["meetings"] / emp["avg_meetings"] if emp["avg_meetings"] > 0 else 1.0
        if meeting_ratio > 1.2:
            reasons.append(
                f"Meeting load ({int(emp['meetings'])}) is {round((meeting_ratio - 1) * 100)}% above personal average."
            )
        if not reasons:
            reasons.append("Workload is relatively stable; maintain regular recovery habits.")

        return {
            "employee_id": emp["employee_id"],
            "employee_name": emp["name"],
            "team": emp["team"],
            "burnout_risk": burnout_risk,
            "recovery_deficit": recovery_deficit,
            "need_score": rec["need_score"],
            "recommendation": rec["action"],
            "urgency": rec["urgency"],
            "best_pto_window": rec["timing_iso"],
            "best_pto_window_label": rec["timing_label"],
            "reasons": reasons,
            "workload_forecast_4w": [
                {"week": f.week, "date_iso": f.date_iso, "date_label": f.date_label, "intensity": f.intensity}
                for f in forecasts
            ],
        }

    def simulate_burnout_scenario(
        self,
        employee_id: str,
        overtime_hours_delta: float = 0.0,
        after_hours_min_delta: float = 0.0,
        planned_pto_days: float = 0.0,
    ) -> dict[str, Any]:
        """Simulate how changing overtime, after-hours work, or PTO impacts burnout and recovery."""
        emp = self.employees.get(employee_id.strip().upper())
        if emp is None:
            return {"error": f"Employee {employee_id} not found"}

        projected_overtime = max(0.0, emp["overtime_hours_week"] + overtime_hours_delta)
        projected_after_hours = max(0.0, emp["after_hours_min_week"] + after_hours_min_delta)
        projected_pto = max(0.0, planned_pto_days)
        projected_total_hours = max(
            0.0,
            emp["workload"] + overtime_hours_delta - projected_pto * 8.0,
        )

        baseline_model = compute_burnout_score(
            overtime_hours_week=emp["overtime_hours_week"],
            after_hours_min_week=emp["after_hours_min_week"],
            pto_days_week=emp["pto_days_week"],
            workload_trend_4w=emp["workload_trend"],
            baseline_hours=emp["baseline_hours"],
            baseline_after_hrs=emp["baseline_after_hrs"],
            baseline_pto=emp["baseline_pto"],
        )

        prev_3_hours = emp["history"]["total_hours_worked"].tail(3).tolist()
        projected_4w_trend = round(sum([*prev_3_hours, projected_total_hours]) / (len(prev_3_hours) + 1), 2)

        simulated_model = compute_burnout_score(
            overtime_hours_week=projected_overtime,
            after_hours_min_week=projected_after_hours,
            pto_days_week=projected_pto,
            workload_trend_4w=projected_4w_trend,
            baseline_hours=emp["baseline_hours"],
            baseline_after_hrs=emp["baseline_after_hrs"],
            baseline_pto=emp["baseline_pto"],
        )

        projected_weeks_since_pto = 0 if projected_pto >= 1.0 else emp["weeks_since_pto"] + 1
        current_deficit = self._recovery_deficit(emp["weeks_since_pto"], emp["meetings"], emp["avg_meetings"])
        projected_deficit = self._recovery_deficit(projected_weeks_since_pto, emp["meetings"], emp["avg_meetings"])

        return {
            "employee_id": emp["employee_id"],
            "current": {
                "recorded_burnout_score": round(emp["burnout_score"], 1),
                "modeled_burnout_score": baseline_model["burnout_score"],
                "burnout_category": emp["burnout_category"],
                "recovery_deficit": current_deficit,
                "overtime_hours_week": round(emp["overtime_hours_week"], 2),
                "after_hours_min_week": round(emp["after_hours_min_week"], 1),
            },
            "simulated": {
                "modeled_burnout_score": simulated_model["burnout_score"],
                "burnout_category": simulated_model["burnout_category"],
                "recovery_deficit": projected_deficit,
                "overtime_hours_week": round(projected_overtime, 2),
                "after_hours_min_week": round(projected_after_hours, 1),
                "planned_pto_days": round(projected_pto, 1),
                "total_hours_worked": round(projected_total_hours, 2),
                "components": simulated_model["components"],
            },
            "delta": {
                "score_change": round(simulated_model["burnout_score"] - baseline_model["burnout_score"], 1),
                "recovery_deficit_change": projected_deficit - current_deficit,
            },
        }

    def get_team_workload_forecast(self, team: str) -> dict[str, Any]:
        """Return aggregated, privacy-preserving workload patterns for a team."""
        matched_name = next((t for t in self.teams if t.lower() == team.strip().lower()), None)
        if matched_name is None:
            return {
                "error": f"Team '{team}' not found",
                "available_teams": sorted(self.teams.keys()),
            }

        info = self.teams[matched_name]
        latest_week = self.df["week_start"].max()
        forecasts = self._forecast_workload(matched_name, latest_week, weeks_ahead=4)
        return {
            "team": matched_name,
            "member_count": info["member_count"],
            "avg_weekly_hours": info["avg_workload"],
            "historical_light_month_days": sorted(info["light_month_days"]),
            "historical_heavy_month_days": sorted(info["heavy_month_days"]),
            "next_4_weeks": [
                {"week": f.week, "date_iso": f.date_iso, "date_label": f.date_label, "intensity": f.intensity}
                for f in forecasts
            ],
        }
