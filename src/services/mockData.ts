import type { CalendarMeeting, DashboardData } from "../types";

export async function fetchMockDashboardData(): Promise<DashboardData> {
  // Integration-ready placeholder for burnout dataset API.
  return {
    snapshot: {
      score: 67,
      level: "Medium",
      overtimeHours: 8,
      daysWithoutBreak: 18,
      ptoAvailable: 12
    },
    burnoutTrend: [
      { label: "W1", value: 42 },
      { label: "W2", value: 46 },
      { label: "W3", value: 49 },
      { label: "W4", value: 44 },
      { label: "W5", value: 53 },
      { label: "W6", value: 56 },
      { label: "W7", value: 61 },
      { label: "W8", value: 67 }
    ],
    workloadTrend: [
      { label: "W5", hours: 50 },
      { label: "W6", hours: 49 },
      { label: "W7", hours: 54 },
      { label: "W8", hours: 52 }
    ],
    recommendations: [
      {
        id: "r1",
        title: "Take time off next week",
        detail: "Team workload drops 22%; best recovery window in 6 weeks.",
        tag: "Top pick"
      },
      {
        id: "r2",
        title: "Block 2h focus time tomorrow",
        detail: "10am-12pm has no calendar conflicts based on recent meeting pattern.",
        tag: "Today"
      },
      {
        id: "r3",
        title: "Cut late-night sessions",
        detail: "7 after-hours sessions this week are directly tied to score rise.",
        tag: "Pattern"
      }
    ],
    suggestedPtoWindow: "Best time off: next week (Tue-Thu)"
  };
}

export async function fetchMockCalendarData(): Promise<CalendarMeeting[]> {
  // Integration-ready placeholder for Gmail/Calendar APIs.
  return [
    { id: "m1", title: "Product Standup", time: "9:00 AM", durationMin: 30 },
    { id: "m2", title: "Client Check-in", time: "11:00 AM", durationMin: 45 },
    { id: "m3", title: "Design Review", time: "1:30 PM", durationMin: 60 },
    { id: "m4", title: "Hiring Debrief", time: "3:30 PM", durationMin: 30 },
    { id: "m5", title: "Roadmap Sync", time: "4:30 PM", durationMin: 45 }
  ];
}
