import type { CalendarMeeting, DashboardData, EmployeeContext, McpToolTraceItem } from "../types";
import { getMcpAgentReply } from "./mcp";

interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AgentReplyResult {
  reply: string;
  toolTrace: McpToolTraceItem[];
  mode: "mcp" | "groq";
  provider?: "gemini" | "groq";
}

function buildSystemPrompt(
  employeeId: string,
  dashboard: DashboardData,
  employeeContext: EmployeeContext,
  meetings: CalendarMeeting[]
): string {
  const meetingSummary = meetings.map((m) => `${m.time} ${m.title} (${m.durationMin}m)`).join("; ");
  const workloadSummary = dashboard.workloadTrend.map((p) => `${p.label}:${p.hours}h`).join(", ");
  const burnoutSummary = dashboard.burnoutTrend.map((p) => `${p.label}:${p.value}`).join(", ");
  const profileSummary = [
    `employee_name=${employeeContext.profile.employeeName}`,
    `team=${employeeContext.profile.team}`,
    `role_level=${employeeContext.profile.roleLevel}`
  ].join(", ");
  const employeeWeeklyData = JSON.stringify(employeeContext.records);

  return [
    "You are WorkSense AI, a workplace wellbeing assistant.",
    `The authenticated user is employee ID ${employeeId}.`,
    `User profile: ${profileSummary}.`,
    "Only answer questions about this user's own data.",
    "If asked about another user, refuse briefly and state that you can only access the current user's profile.",
    "Use concise, supportive language and include practical suggestions when relevant.",
    `Current burnout snapshot: score ${dashboard.snapshot.score}, level ${dashboard.snapshot.level}, overtime ${dashboard.snapshot.overtimeHours}h, days without break ${dashboard.snapshot.daysWithoutBreak}, PTO available ${dashboard.snapshot.ptoAvailable}.`,
    `Workload trend (recent): ${workloadSummary}.`,
    `Burnout trend (recent): ${burnoutSummary}.`,
    `Today's meetings: ${meetingSummary || "No meetings found."}`,
    `Complete weekly records for this employee only (all available columns): ${employeeWeeklyData}`
  ].join("\n");
}

export async function getGroqChatReply(params: {
  employeeId: string;
  dashboard: DashboardData;
  employeeContext: EmployeeContext;
  meetings: CalendarMeeting[];
  userInput: string;
  recentMessages: Array<{ role: "assistant" | "user"; text: string }>;
}): Promise<string> {
  const messages: LlmMessage[] = [
    {
      role: "system",
      content: buildSystemPrompt(params.employeeId, params.dashboard, params.employeeContext, params.meetings)
    },
    ...params.recentMessages.slice(-8).map((msg) => ({
      role: msg.role,
      content: msg.text
    })),
    {
      role: "user",
      content: params.userInput
    }
  ];

  const response = await fetch("/api/groq-chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "llama-3.1-8b-instant",
      messages
    })
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error(`Groq API error (${response.status}): ${details}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };

  return data.choices?.[0]?.message?.content?.trim() || "I could not generate a response right now.";
}

export async function getAgentChatReply(params: {
  employeeId: string;
  dashboard: DashboardData;
  employeeContext: EmployeeContext;
  meetings: CalendarMeeting[];
  userInput: string;
  recentMessages: Array<{ role: "assistant" | "user"; text: string }>;
}): Promise<AgentReplyResult> {
  try {
    const mcpResult = await getMcpAgentReply({
      employeeId: params.employeeId,
      employeeContext: params.employeeContext,
      meetings: params.meetings,
      userInput: params.userInput,
      recentMessages: params.recentMessages
    });
    return {
      reply: mcpResult.reply,
      toolTrace: mcpResult.toolTrace,
      mode: "mcp",
      provider: mcpResult.provider
    };
  } catch {
    const reply = await getGroqChatReply(params);
    return {
      reply,
      toolTrace: [],
      mode: "groq"
    };
  }
}
