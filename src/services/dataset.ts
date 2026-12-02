import type { DashboardData, EmployeeContext } from "../types";

interface BurnoutRow {
  employee_id: string;
  employee_name: string;
  team: string;
  role_level: string;
  week_start: string;
  total_hours_worked: number;
  overtime_hours_week: number;
  after_hours_min_week: number;
  pto_days_week: number;
  meetings_count_week: number;
  workload_trend_4w: number;
  hours_vs_baseline: number;
  burnout_score: number;
  burnout_category: string;
}

function parseCsvLine(line: string): string[] {
  return line.split(",").map((token) => token.trim());
}

function toLevel(rawCategory: string): "Low" | "Medium" | "High" {
  const normalized = rawCategory.toLowerCase();
  if (normalized.includes("high")) {
    return "High";
  }
  if (normalized.includes("moderate") || normalized.includes("medium")) {
    return "Medium";
  }
  return "Low";
}

function computeDaysWithoutBreak(rows: BurnoutRow[]): number {
  let countWeeks = 0;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i].pto_days_week > 0) {
      break;
    }
    countWeeks += 1;
  }
  return countWeeks * 7;
}

function buildRecommendations(latest: BurnoutRow): DashboardData["recommendations"] {
  const topPick =
    latest.overtime_hours_week >= 8
      ? "Take time off next week"
      : "Protect two focus blocks this week";

  return [
    {
      id: "r1",
      title: topPick,
      detail: "Use your lowest meeting window for recovery and deep work.",
      tag: "Top pick"
    },
    {
      id: "r2",
      title: "Block 2h focus tomorrow",
      detail: "Morning focus blocks reduce context switching and after-hours spillover.",
      tag: "Today"
    },
    {
      id: "r3",
      title: "Set a hard stop for late work",
      detail: "High after-hours work is strongly associated with burnout score increase.",
      tag: "Pattern"
    }
  ];
}

function computeRecoveryDeficit(emp: {
  weeksSincePto: number;
  meetings: number;
  avgMeetings: number;
}): number {
  let deficit = 0;

  if (emp.weeksSincePto >= 6) {
    deficit += 60;
  } else if (emp.weeksSincePto >= 4) {
    deficit += 45;
  } else if (emp.weeksSincePto >= 2) {
    deficit += 30;
  } else {
    deficit += 15;
  }

  if (emp.meetings > emp.avgMeetings * 1.3) {
    deficit += 40;
  } else if (emp.meetings > emp.avgMeetings * 1.2) {
    deficit += 25;
  } else if (emp.meetings > emp.avgMeetings * 1.1) {
    deficit += 15;
  }

  return Math.min(100, deficit);
}

function formatDateLabel(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00`);
  return date.toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" });
}

function getMonthDay(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00`);
  const mm = `${date.getMonth() + 1}`.padStart(2, "0");
  const dd = `${date.getDate()}`.padStart(2, "0");
  return `${mm}-${dd}`;
}

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00`);
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function buildNotebookStyleRecommendations(allRows: BurnoutRow[], employeeRows: BurnoutRow[]): {
  recommendations: DashboardData["recommendations"];
  suggestedPtoWindow: string;
} {
  const latest = employeeRows[employeeRows.length - 1];
  const last4 = employeeRows.slice(-4);
  const avgMeetings = employeeRows.reduce((sum, row) => sum + row.meetings_count_week, 0) / employeeRows.length;

  const ptoRows = employeeRows.filter((row) => row.pto_days_week > 0);
  const weeksSincePto = ptoRows.length
    ? Math.floor(
        (new Date(`${latest.week_start}T00:00:00`).getTime() -
          new Date(`${ptoRows[ptoRows.length - 1].week_start}T00:00:00`).getTime()) /
          (1000 * 60 * 60 * 24 * 7)
      )
    : employeeRows.length;

  const burnoutRisk = Math.round(latest.burnout_score * 10) / 10;
  const recoveryDeficit = computeRecoveryDeficit({
    weeksSincePto,
    meetings: latest.meetings_count_week,
    avgMeetings
  });

  const teamRows = allRows.filter((row) => row.team === latest.team);
  const teamByWeek = new Map<string, { total: number; count: number }>();
  teamRows.forEach((row) => {
    const curr = teamByWeek.get(row.week_start) ?? { total: 0, count: 0 };
    curr.total += row.total_hours_worked;
    curr.count += 1;
    teamByWeek.set(row.week_start, curr);
  });

  const weeklyAverages = Array.from(teamByWeek.entries()).map(([week, v]) => ({
    week,
    avgHours: v.total / v.count
  }));
  const overallAvg =
    weeklyAverages.reduce((sum, point) => sum + point.avgHours, 0) / Math.max(weeklyAverages.length, 1);
  const lightWeekSet = new Set(weeklyAverages.filter((p) => p.avgHours < overallAvg * 0.9).map((p) => getMonthDay(p.week)));
  const heavyWeekSet = new Set(weeklyAverages.filter((p) => p.avgHours > overallAvg * 1.1).map((p) => getMonthDay(p.week)));

  const forecasts = [1, 2, 3, 4].map((wk) => {
    const dateIso = addDays(latest.week_start, wk * 7);
    const md = getMonthDay(dateIso);
    const intensity = lightWeekSet.has(md) ? "Light" : heavyWeekSet.has(md) ? "Heavy" : "Moderate";
    return { week: wk, dateIso, dateLabel: formatDateLabel(dateIso), intensity };
  });

  const bestWeek = forecasts.find((f) => f.intensity === "Light") ?? forecasts[0];
  const need = burnoutRisk + recoveryDeficit;
  const action =
    need >= 120
      ? "Take 3-5 days off"
      : need >= 80
        ? "Take 1-2 personal days"
        : need >= 50
          ? "Block focus time / reduce meetings"
          : need >= 30
            ? "Take micro-breaks during the day"
            : "No immediate action needed";
  const urgency = need >= 120 ? "High" : need >= 50 ? "Medium" : "Low";

  const reasons: string[] = [];
  if (burnoutRisk > 50) {
    reasons.push(`Burnout risk is ${burnoutRisk}.`);
  }
  if (weeksSincePto >= 4) {
    reasons.push(`${weeksSincePto} weeks since your last break.`);
  }
  const overtimeWeeks = last4.filter((r) => r.overtime_hours_week > 0).length;
  if (overtimeWeeks >= 2) {
    reasons.push(`${overtimeWeeks} overtime weeks in the last month.`);
  }
  const afterHoursWeeks = last4.filter((r) => r.after_hours_min_week > 60).length;
  if (afterHoursWeeks >= 2) {
    reasons.push("After-hours work has been recurring recently.");
  }
  const meetingRatio = avgMeetings > 0 ? latest.meetings_count_week / avgMeetings : 1;
  if (meetingRatio > 1.2) {
    reasons.push("Current week has a heavy meeting load.");
  }
  if (!reasons.length) {
    reasons.push("Workload is fairly stable; keep regular recovery habits.");
  }

  return {
    recommendations: [
      {
        id: "r1",
        title: action,
        detail: `Best timing: week of ${bestWeek.dateLabel}. Need score: ${Math.round(need)}.`,
        tag: `${urgency} urgency`
      },
      {
        id: "r2",
        title: "Why this recommendation",
        detail: reasons.slice(0, 2).join(" "),
        tag: "Insight"
      },
      {
        id: "r3",
        title: "4-week workload outlook",
        detail: forecasts.map((f) => `W${f.week}: ${f.intensity}`).join(" | "),
        tag: "Forecast"
      }
    ],
    suggestedPtoWindow: `Best week starts ${bestWeek.dateIso}`
  };
}

export async function getDashboardDataByEmployeeId(employeeId: string): Promise<DashboardData | null> {
  const csvUrl = new URL("../files/final_burnout_master.csv", import.meta.url).href;
  const csvText = await fetch(csvUrl).then((res) => res.text());
  const lines = csvText.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) {
    return null;
  }

  const headers = parseCsvLine(lines[0]);
  const byHeader = (name: string) => headers.indexOf(name);

  const idxEmployee = byHeader("employee_id");
  const idxName = byHeader("employee_name");
  const idxTeam = byHeader("team");
  const idxRole = byHeader("role_level");
  const idxWeekStart = byHeader("week_start");
  const idxHours = byHeader("total_hours_worked");
  const idxOvertime = byHeader("overtime_hours_week");
  const idxAfterHours = byHeader("after_hours_min_week");
  const idxPto = byHeader("pto_days_week");
  const idxMeetings = byHeader("meetings_count_week");
  const idxWorkloadTrend = byHeader("workload_trend_4w");
  const idxHoursVsBaseline = byHeader("hours_vs_baseline");
  const idxScore = byHeader("burnout_score");
  const idxCategory = byHeader("burnout_category");

  const allRows: BurnoutRow[] = lines.slice(1).map((line) => {
    const parts = parseCsvLine(line);
    return {
      employee_id: parts[idxEmployee],
      employee_name: parts[idxName] ?? "",
      team: parts[idxTeam] ?? "",
      role_level: parts[idxRole] ?? "",
      week_start: parts[idxWeekStart],
      total_hours_worked: Number(parts[idxHours] ?? 0),
      overtime_hours_week: Number(parts[idxOvertime] ?? 0),
      after_hours_min_week: Number(parts[idxAfterHours] ?? 0),
      pto_days_week: Number(parts[idxPto] ?? 0),
      meetings_count_week: Number(parts[idxMeetings] ?? 0),
      workload_trend_4w: Number(parts[idxWorkloadTrend] ?? 0),
      hours_vs_baseline: Number(parts[idxHoursVsBaseline] ?? 0),
      burnout_score: Number(parts[idxScore] ?? 0),
      burnout_category: parts[idxCategory] ?? "Low"
    };
  });

  const rows = allRows.filter((row) => row.employee_id === employeeId).sort((a, b) => a.week_start.localeCompare(b.week_start));

  if (!rows.length) {
    return null;
  }

  const last8 = rows.slice(-8);
  const latest = last8[last8.length - 1];
  const ptoUsedYtd = rows.reduce((sum, row) => sum + row.pto_days_week, 0);
  const ptoAvailable = Math.max(0, Math.round(15 - ptoUsedYtd));
  const notebookLogic = buildNotebookStyleRecommendations(allRows, rows);

  return {
    snapshot: {
      score: Math.round(latest.burnout_score),
      level: toLevel(latest.burnout_category),
      overtimeHours: Math.round(latest.overtime_hours_week * 10) / 10,
      daysWithoutBreak: computeDaysWithoutBreak(rows),
      ptoAvailable
    },
    burnoutTrend: last8.map((row, index) => ({
      label: `W${index + 1}`,
      value: Math.round(row.burnout_score)
    })),
    workloadTrend: last8.slice(-4).map((row, index) => ({
      label: `W${index + 5}`,
      hours: Math.round(row.total_hours_worked)
    })),
    recommendations: notebookLogic.recommendations.length ? notebookLogic.recommendations : buildRecommendations(latest),
    suggestedPtoWindow: notebookLogic.suggestedPtoWindow
  };
}

export async function getEmployeeContextByEmployeeId(employeeId: string): Promise<EmployeeContext | null> {
  const csvUrl = new URL("../files/final_burnout_master.csv", import.meta.url).href;
  const csvText = await fetch(csvUrl).then((res) => res.text());
  const lines = csvText.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) {
    return null;
  }

  const headers = parseCsvLine(lines[0]);
  const idxEmployee = headers.indexOf("employee_id");
  const idxName = headers.indexOf("employee_name");
  const idxTeam = headers.indexOf("team");
  const idxRole = headers.indexOf("role_level");

  const userRows = lines
    .slice(1)
    .map((line) => parseCsvLine(line))
    .filter((parts) => parts[idxEmployee] === employeeId);

  if (!userRows.length) {
    return null;
  }

  const records = userRows
    .map((parts) =>
      headers.reduce<Record<string, string>>((acc, header, idx) => {
        acc[header] = parts[idx] ?? "";
        return acc;
      }, {})
    )
    .sort((a, b) => (a.week_start ?? "").localeCompare(b.week_start ?? ""));

  return {
    profile: {
      employeeId,
      employeeName: userRows[0][idxName] ?? "Unknown",
      team: userRows[0][idxTeam] ?? "Unknown",
      roleLevel: userRows[0][idxRole] ?? "Unknown"
    },
    records
  };
}
