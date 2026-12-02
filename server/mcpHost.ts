import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import readline from "node:readline";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpResourceDefinition {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface McpPromptDefinition {
  name: string;
  description?: string;
  arguments?: Array<{ name: string; description?: string; required?: boolean }>;
}

export interface McpToolTraceItem {
  name: string;
  arguments: Record<string, unknown>;
  result: unknown;
  isError: boolean;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const EMPLOYEE_SCOPED_TOOLS = new Set([
  "get_burnout_assessment",
  "get_recovery_recommendation",
  "simulate_burnout_scenario"
]);

export class McpStdioClient {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private readyPromise: Promise<void> | null = null;
  private serverInfo: { name: string; version: string } | null = null;
  private protocolVersion: string | null = null;
  private readonly pythonBin: string;
  private readonly serverScript: string;

  constructor(
    pythonBin = process.env.PYTHON_BIN || "python3",
    serverScript = path.resolve(process.cwd(), "mcp_server", "server.py")
  ) {
    this.pythonBin = pythonBin;
    this.serverScript = serverScript;
  }

  async ensureConnected(): Promise<void> {
    if (this.proc && !this.proc.killed && this.readyPromise) {
      return this.readyPromise;
    }

    this.readyPromise = this.startAndHandshake().catch((err) => {
      this.cleanup();
      throw err;
    });
    return this.readyPromise;
  }

  private async startAndHandshake(): Promise<void> {
    const proc = spawn(this.pythonBin, [this.serverScript], {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"]
    });
    this.proc = proc;

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed) as {
          id?: number;
          result?: unknown;
          error?: { code: number; message: string };
        };
        if (typeof msg.id === "number") {
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) {
            entry.reject(new Error(`MCP error (${msg.error.code}): ${msg.error.message}`));
          } else {
            entry.resolve(msg.result);
          }
        }
      } catch (err) {
        console.error("[MCP Host] Failed to parse server output:", err);
      }
    });

    proc.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString().trim();
      if (text) {
        console.log(text);
      }
    });

    proc.on("exit", (code) => {
      console.warn(`[MCP Host] Python MCP server exited with code ${code}`);
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`MCP server exited unexpectedly (code ${code})`));
      }
      this.pending.clear();
      this.cleanup();
    });

    const initResult = (await this.sendRequest("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "worksense-vite-host", version: "1.0.0" }
    })) as { protocolVersion?: string; serverInfo?: { name: string; version: string } };

    this.protocolVersion = initResult.protocolVersion ?? "2024-11-05";
    this.serverInfo = initResult.serverInfo ?? { name: "worksense-burnout-mcp", version: "1.0.0" };
    this.sendNotification("notifications/initialized", {});
  }

  private cleanup(): void {
    this.proc = null;
    this.readyPromise = null;
  }

  private sendNotification(method: string, params: Record<string, unknown>): void {
    if (!this.proc?.stdin.writable) return;
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  private sendRequest(method: string, params: Record<string, unknown>, timeoutMs = 15000): Promise<unknown> {
    if (!this.proc?.stdin.writable) {
      return Promise.reject(new Error("MCP server process is not running"));
    }

    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      this.proc!.stdin.write(`${payload}\n`);
    });
  }

  async getStatus(): Promise<{
    connected: boolean;
    protocolVersion: string | null;
    serverInfo: { name: string; version: string } | null;
    tools: McpToolDefinition[];
    resources: McpResourceDefinition[];
    prompts: McpPromptDefinition[];
  }> {
    await this.ensureConnected();
    const [toolsResp, resourcesResp, promptsResp] = (await Promise.all([
      this.sendRequest("tools/list", {}),
      this.sendRequest("resources/list", {}),
      this.sendRequest("prompts/list", {})
    ])) as [
      { tools: McpToolDefinition[] },
      { resources: McpResourceDefinition[] },
      { prompts: McpPromptDefinition[] }
    ];

    return {
      connected: true,
      protocolVersion: this.protocolVersion,
      serverInfo: this.serverInfo,
      tools: toolsResp.tools ?? [],
      resources: resourcesResp.resources ?? [],
      prompts: promptsResp.prompts ?? []
    };
  }

  async listTools(): Promise<McpToolDefinition[]> {
    await this.ensureConnected();
    const resp = (await this.sendRequest("tools/list", {})) as { tools?: McpToolDefinition[] };
    return resp.tools ?? [];
  }

  async readResource(uri: string): Promise<unknown> {
    await this.ensureConnected();
    return this.sendRequest("resources/read", { uri });
  }

  async callToolScoped(
    name: string,
    rawArgs: Record<string, unknown>,
    scopedEmployeeId?: string
  ): Promise<{ structuredContent: Record<string, unknown>; isError: boolean }> {
    await this.ensureConnected();
    const args: Record<string, unknown> = { ...rawArgs };

    if (scopedEmployeeId && EMPLOYEE_SCOPED_TOOLS.has(name)) {
      const normalizedScope = scopedEmployeeId.trim().toUpperCase();
      const requested = typeof args.employee_id === "string" ? args.employee_id.trim().toUpperCase() : normalizedScope;
      if (requested !== normalizedScope) {
        return {
          structuredContent: {
            error: `Privacy guardrail blocked access to ${requested}; session is scoped to ${normalizedScope}.`
          },
          isError: true
        };
      }
      args.employee_id = normalizedScope;
    }

    const result = (await this.sendRequest("tools/call", { name, arguments: args })) as {
      structuredContent?: Record<string, unknown>;
      content?: Array<{ type: string; text?: string }>;
      isError?: boolean;
    };

    let structured = result.structuredContent;
    if (!structured && result.content?.[0]?.text) {
      try {
        structured = JSON.parse(result.content[0].text) as Record<string, unknown>;
      } catch {
        structured = { text: result.content[0].text };
      }
    }

    return {
      structuredContent: structured ?? {},
      isError: Boolean(result.isError)
    };
  }

  dispose(): void {
    if (this.proc && !this.proc.killed) {
      this.proc.kill();
    }
    this.cleanup();
  }
}

interface GroqToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

interface GroqChoiceMessage {
  role: "assistant";
  content?: string | null;
  tool_calls?: GroqToolCall[];
}

export type LlmProviderName = "gemini" | "groq";

export interface LlmProviderConfig {
  name: LlmProviderName;
  apiKey: string;
  endpoint: string;
  agentModel: string;
  chatModel: string;
}

function stripAdditionalProperties(schema: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "additionalProperties") {
      continue;
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      cleaned[key] = stripAdditionalProperties(value as Record<string, unknown>);
    } else {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

export async function runMcpAgentChat(params: {
  mcpClient: McpStdioClient;
  provider: LlmProviderConfig;
  employeeId: string;
  profileSummary: string;
  meetingsSummary: string;
  userInput: string;
  recentMessages: Array<{ role: "assistant" | "user"; text: string }>;
  model?: string;
}): Promise<{ reply: string; toolTrace: McpToolTraceItem[]; provider: LlmProviderName }> {
  if (!params.provider.apiKey) {
    throw new Error("Missing GEMINI_API_KEY or GROQ_API_KEY in .env");
  }

  const mcpTools = await params.mcpClient.listTools();
  const openaiTools = mcpTools.map((tool) => ({
    type: "function" as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: stripAdditionalProperties(tool.inputSchema)
    }
  }));

  const systemPrompt = [
    "You are WorkSense AI, a privacy-first workplace wellbeing agent connected to a Python Burnout & Recovery MCP Server.",
    `Authenticated employee_id: ${params.employeeId} (${params.profileSummary}).`,
    `Today's calendar meetings: ${params.meetingsSummary || "None recorded."}`,
    "Use the available MCP tools to fetch live burnout scores, recovery recommendations, team workload forecasts, and what-if simulations before answering quantitative questions.",
    "Privacy & Safety Rules:",
    `- Only inspect data for ${params.employeeId} (or privacy-preserving aggregate team forecasts). Refuse requests about any other individual employee.`,
    "- Burnout scores are operational workload proxies, not a medical or psychological diagnosis.",
    "- Keep responses concise, supportive, and grounded in tool outputs."
  ].join("\n");

  const messages: Array<Record<string, unknown>> = [
    { role: "system", content: systemPrompt },
    ...params.recentMessages.slice(-8).map((m) => ({ role: m.role, content: m.text })),
    { role: "user", content: params.userInput }
  ];

  const toolTrace: McpToolTraceItem[] = [];
  const chosenModel = params.model || params.provider.agentModel;

  for (let step = 0; step < 4; step += 1) {
    const response = await fetch(params.provider.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.provider.apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: chosenModel,
        messages,
        tools: openaiTools,
        tool_choice: "auto",
        temperature: 0.2
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`${params.provider.name} API error (${response.status}): ${errText}`);
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: GroqChoiceMessage }>;
    };
    const assistantMsg = payload.choices?.[0]?.message;
    if (!assistantMsg) {
      throw new Error(`${params.provider.name} returned an empty response`);
    }

    const toolCalls = assistantMsg.tool_calls ?? [];
    if (!toolCalls.length) {
      return {
        reply: assistantMsg.content?.trim() || "I could not generate a response right now.",
        toolTrace,
        provider: params.provider.name
      };
    }

    messages.push({
      role: "assistant",
      content: assistantMsg.content ?? "",
      tool_calls: toolCalls
    });

    for (const tc of toolCalls) {
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = tc.function.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
      } catch {
        parsedArgs = {};
      }

      const callResult = await params.mcpClient.callToolScoped(
        tc.function.name,
        parsedArgs,
        params.employeeId
      );

      toolTrace.push({
        name: tc.function.name,
        arguments: parsedArgs,
        result: callResult.structuredContent,
        isError: callResult.isError
      });

      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: JSON.stringify(callResult.structuredContent)
      });
    }
  }

  return {
    reply: "I gathered the burnout metrics via MCP, but reached the tool-calling step limit before finishing. Please try asking a more specific question.",
    toolTrace,
    provider: params.provider.name
  };
}
