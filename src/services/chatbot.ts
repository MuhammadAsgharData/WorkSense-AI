import type { BurnoutSnapshot, CalendarMeeting } from "../types";

export function buildDailyBrief(meetings: CalendarMeeting[], snapshot: BurnoutSnapshot): string {
  const workloadTrendText =
    snapshot.overtimeHours >= 8 ? "high workload trend" : "manageable workload trend";

  return `You have ${meetings.length} meetings today and a ${workloadTrendText} this week. Consider blocking focus time and protect a short recovery break.`;
}

export function buildWellbeingSuggestion(snapshot: BurnoutSnapshot): string {
  if (snapshot.level === "High") {
    return "Your burnout risk is high. Prioritize PTO within the next week and avoid late-night work.";
  }
  if (snapshot.level === "Medium") {
    return "Your burnout risk is moderate. Add one no-meeting focus block and end work on time for 2 days.";
  }
  return "You are in a healthy range. Keep your meeting load balanced and maintain your recovery habits.";
}

export function answerWithMockLogic(
  input: string,
  meetings: CalendarMeeting[],
  snapshot: BurnoutSnapshot
): string {
  const normalized = input.toLowerCase();

  if (normalized.includes("meeting") || normalized.includes("schedule")) {
    return `Today you have ${meetings.length} meetings. Next one is "${meetings[0]?.title}" at ${meetings[0]?.time}.`;
  }

  if (normalized.includes("burnout") || normalized.includes("stress")) {
    return `Current burnout score is ${snapshot.score} (${snapshot.level}). Overtime is ${snapshot.overtimeHours}h this week.`;
  }

  if (normalized.includes("time off") || normalized.includes("pto") || normalized.includes("break")) {
    return "Best time to take time off is next week when team load drops. A Tue-Thu break gives stronger recovery.";
  }

  return buildDailyBrief(meetings, snapshot);
}
