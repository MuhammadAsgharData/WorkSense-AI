export type BurnoutLevel = "Low" | "Medium" | "High";

export interface CalendarMeeting {
  id: string;
  title: string;
  time: string;
  durationMin: number;
}

export interface BurnoutSnapshot {
  score: number;
  level: BurnoutLevel;
  overtimeHours: number;
  daysWithoutBreak: number;
  ptoAvailable: number;
}

export interface TrendPoint {
  label: string;
  value: number;
}

export interface WorkloadPoint {
  label: string;
  hours: number;
}

export interface Recommendation {
  id: string;
  title: string;
  detail: string;
  tag: string;
}

export interface DashboardData {
  snapshot: BurnoutSnapshot;
  burnoutTrend: TrendPoint[];
  workloadTrend: WorkloadPoint[];
  recommendations: Recommendation[];
  suggestedPtoWindow: string;
}

export interface McpToolTraceItem {
  name: string;
  arguments: Record<string, unknown>;
  result: unknown;
  isError: boolean;
}

export interface McpToolSummary {
  name: string;
  description: string;
}

export interface McpStatusInfo {
  connected: boolean;
  llmProvider?: "gemini" | "groq" | "none";
  protocolVersion: string | null;
  serverInfo: { name: string; version: string } | null;
  tools: McpToolSummary[];
  resources: Array<{ uri: string; name: string; description?: string }>;
  prompts: Array<{ name: string; description?: string }>;
}

export interface ChatMessage {
  id: string;
  role: "assistant" | "user";
  text: string;
  toolCalls?: McpToolTraceItem[];
}

export interface EmployeeProfile {
  employeeId: string;
  employeeName: string;
  team: string;
  roleLevel: string;
}

export interface EmployeeRecord {
  [columnName: string]: string;
}

export interface EmployeeContext {
  profile: EmployeeProfile;
  records: EmployeeRecord[];
}
