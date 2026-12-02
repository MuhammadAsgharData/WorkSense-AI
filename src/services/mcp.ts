import type { CalendarMeeting, EmployeeContext, McpStatusInfo, McpToolTraceItem } from "../types";

export async function fetchMcpStatus(): Promise<McpStatusInfo> {
  const response = await fetch("/api/mcp/status");
  if (!response.ok) {
    throw new Error(`MCP status error (${response.status})`);
  }
  return (await response.json()) as McpStatusInfo;
}

export async function callMcpTool(
  name: string,
  args: Record<string, unknown>,
  employeeId?: string
): Promise<{ structuredContent: Record<string, unknown>; isError: boolean }> {
  const response = await fetch("/api/mcp/call", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, arguments: args, employeeId })
  });
  if (!response.ok) {
    throw new Error(`MCP tool call error (${response.status})`);
  }
  return (await response.json()) as { structuredContent: Record<string, unknown>; isError: boolean };
}

export async function getMcpAgentReply(params: {
  employeeId: string;
  employeeContext: EmployeeContext;
  meetings: CalendarMeeting[];
  userInput: string;
  recentMessages: Array<{ role: "assistant" | "user"; text: string }>;
}): Promise<{ reply: string; toolTrace: McpToolTraceItem[]; provider?: "gemini" | "groq" }> {
  const profileSummary = `${params.employeeContext.profile.employeeName}, ${params.employeeContext.profile.roleLevel}, team=${params.employeeContext.profile.team}`;
  const meetingsSummary = params.meetings.map((m) => `${m.time} ${m.title} (${m.durationMin}m)`).join("; ");

  const response = await fetch("/api/mcp/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      employeeId: params.employeeId,
      profileSummary,
      meetingsSummary,
      userInput: params.userInput,
      recentMessages: params.recentMessages
    })
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error(`MCP agent error (${response.status}): ${details}`);
  }

  return (await response.json()) as {
    reply: string;
    toolTrace: McpToolTraceItem[];
    provider?: "gemini" | "groq";
  };
}
