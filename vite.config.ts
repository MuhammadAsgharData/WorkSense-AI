import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { McpStdioClient, runMcpAgentChat, type LlmProviderConfig } from "./server/mcpHost";

function resolveLlmProvider(env: Record<string, string>): LlmProviderConfig {
  const geminiKey =
    env.GEMINI_API_KEY?.trim() ||
    env.VITE_GEMINI_API_KEY?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    "";
  const groqKey =
    env.GROQ_API_KEY?.trim() || env.VITE_GROQ_API_KEY?.trim() || process.env.GROQ_API_KEY?.trim() || "";
  const preferred = (env.LLM_PROVIDER || "").trim().toLowerCase();

  if (preferred === "groq" && groqKey) {
    return {
      name: "groq",
      apiKey: groqKey,
      endpoint: "https://api.groq.com/openai/v1/chat/completions",
      agentModel: env.GROQ_MODEL?.trim() || "llama-3.3-70b-versatile",
      chatModel: env.GROQ_MODEL?.trim() || "llama-3.1-8b-instant"
    };
  }

  if (geminiKey || preferred === "gemini") {
    const geminiModel = env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
    return {
      name: "gemini",
      apiKey: geminiKey,
      endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      agentModel: geminiModel,
      chatModel: geminiModel
    };
  }

  return {
    name: "groq",
    apiKey: groqKey,
    endpoint: "https://api.groq.com/openai/v1/chat/completions",
    agentModel: env.GROQ_MODEL?.trim() || "llama-3.3-70b-versatile",
    chatModel: env.GROQ_MODEL?.trim() || "llama-3.1-8b-instant"
  };
}

function readRequestBody(req: any): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk: Buffer | string) => {
      body += chunk.toString();
    });
    req.on("end", () => resolve(body));
    req.on("error", (err: unknown) => reject(err));
  });
}

function sendJson(res: any, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(payload));
}

function llmProxyPlugin(provider: LlmProviderConfig) {
  return {
    name: "llm-proxy-plugin",
    configureServer(server: { middlewares: { use: (path: string, handler: (req: any, res: any) => void) => void } }) {
      server.middlewares.use("/api/groq-chat", async (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }

        try {
          if (!provider.apiKey) {
            sendJson(res, 500, { error: "Missing GEMINI_API_KEY or GROQ_API_KEY in .env" });
            return;
          }

          const body = await readRequestBody(req);
          const parsed = JSON.parse(body) as {
            model?: string;
            messages?: Array<{ role: "system" | "user" | "assistant"; content: string }>;
          };

          const chosenModel = provider.name === "gemini" ? provider.chatModel : parsed.model ?? provider.chatModel;
          const response = await fetch(provider.endpoint, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${provider.apiKey}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              model: chosenModel,
              messages: parsed.messages ?? []
            })
          });

          const payload = await response.text();
          res.statusCode = response.status;
          res.setHeader("Content-Type", "application/json");
          res.end(payload);
        } catch (error) {
          sendJson(res, 500, { error: `${provider.name} proxy failure`, detail: String(error) });
        }
      });
    }
  };
}

function mcpHostPlugin(provider: LlmProviderConfig) {
  const mcpClient = new McpStdioClient();

  return {
    name: "worksense-mcp-host-plugin",
    configureServer(server: {
      httpServer?: { on: (event: string, listener: () => void) => void } | null;
      middlewares: { use: (path: string, handler: (req: any, res: any) => void) => void };
    }) {
      server.httpServer?.on("close", () => {
        mcpClient.dispose();
      });

      server.middlewares.use("/api/mcp/status", async (req, res) => {
        if (req.method !== "GET") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }
        try {
          const status = await mcpClient.getStatus();
          sendJson(res, 200, {
            ...status,
            llmProvider: provider.apiKey ? provider.name : "none"
          });
        } catch (error) {
          sendJson(res, 500, { connected: false, llmProvider: "none", error: String(error) });
        }
      });

      server.middlewares.use("/api/mcp/resource", async (req, res) => {
        if (req.method !== "GET") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }
        try {
          const rawUrl = new URL(req.url || "", "http://localhost");
          const uri = rawUrl.searchParams.get("uri");
          if (!uri) {
            sendJson(res, 400, { error: "Missing uri query parameter" });
            return;
          }
          const resource = await mcpClient.readResource(uri);
          sendJson(res, 200, resource);
        } catch (error) {
          sendJson(res, 500, { error: "MCP resource read failed", detail: String(error) });
        }
      });

      server.middlewares.use("/api/mcp/call", async (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }
        try {
          const body = await readRequestBody(req);
          const parsed = JSON.parse(body) as {
            name?: string;
            arguments?: Record<string, unknown>;
            employeeId?: string;
          };
          if (!parsed.name) {
            sendJson(res, 400, { error: "Missing tool name" });
            return;
          }
          const result = await mcpClient.callToolScoped(
            parsed.name,
            parsed.arguments ?? {},
            parsed.employeeId
          );
          sendJson(res, 200, result);
        } catch (error) {
          sendJson(res, 500, { error: "MCP tool call failed", detail: String(error) });
        }
      });

      server.middlewares.use("/api/mcp/chat", async (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }
        try {
          const body = await readRequestBody(req);
          const parsed = JSON.parse(body) as {
            employeeId?: string;
            profileSummary?: string;
            meetingsSummary?: string;
            userInput?: string;
            recentMessages?: Array<{ role: "assistant" | "user"; text: string }>;
            model?: string;
          };
          if (!parsed.employeeId || !parsed.userInput) {
            sendJson(res, 400, { error: "Missing employeeId or userInput" });
            return;
          }
          const result = await runMcpAgentChat({
            mcpClient,
            provider,
            employeeId: parsed.employeeId,
            profileSummary: parsed.profileSummary ?? "",
            meetingsSummary: parsed.meetingsSummary ?? "",
            userInput: parsed.userInput,
            recentMessages: parsed.recentMessages ?? [],
            model: parsed.model
          });
          sendJson(res, 200, result);
        } catch (error) {
          sendJson(res, 500, { error: "MCP agent chat failed", detail: String(error) });
        }
      });
    }
  };
}

function googleCalendarProxyPlugin(googleCalendarKey: string) {
  return {
    name: "google-calendar-proxy-plugin",
    configureServer(server: { middlewares: { use: (path: string, handler: (req: any, res: any) => void) => void } }) {
      server.middlewares.use("/api/google-calendar", async (req, res) => {
        if (req.method !== "GET") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }

        try {
          if (!googleCalendarKey) {
            console.error("[Calendar Proxy] Missing GOOGLE_CALENDAR_KEY in .env");
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: "Missing GOOGLE_CALENDAR_KEY in .env" }));
            return;
          }

          const rawUrl = new URL(req.url || "", "http://localhost");
          const calendarId = rawUrl.searchParams.get("calendarId");
          if (!calendarId) {
            console.error("[Calendar Proxy] Missing calendarId query parameter");
            res.statusCode = 400;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: "Missing calendarId query parameter" }));
            return;
          }

          const timeMin = rawUrl.searchParams.get("timeMin") || new Date().toISOString();
          const timeMax =
            rawUrl.searchParams.get("timeMax") || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

          const apiUrl = new URL(
            `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`
          );
          apiUrl.searchParams.set("key", googleCalendarKey);
          apiUrl.searchParams.set("singleEvents", "true");
          apiUrl.searchParams.set("orderBy", "startTime");
          apiUrl.searchParams.set("timeMin", timeMin);
          apiUrl.searchParams.set("timeMax", timeMax);
          apiUrl.searchParams.set("maxResults", "20");

          const response = await fetch(apiUrl.toString());
          const payload = await response.text();
          if (!response.ok) {
            console.error(
              `[Calendar Proxy] Google API failed for calendarId=${calendarId}. status=${response.status}. body=${payload}`
            );
          } else {
            console.log(`[Calendar Proxy] Success for calendarId=${calendarId}. status=${response.status}`);
          }
          res.statusCode = response.status;
          res.setHeader("Content-Type", "application/json");
          res.end(payload);
        } catch (error) {
          console.error(`[Calendar Proxy] Unexpected failure: ${String(error)}`);
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: "Google Calendar proxy failure", detail: String(error) }));
        }
      });
    }
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const llmProvider = resolveLlmProvider(env);
  const calendarKey =
    env.GOOGLE_CALENDAR_KEY?.trim() ||
    env.VITE_GOOGLE_CALENDAR_KEY?.trim() ||
    process.env.GOOGLE_CALENDAR_KEY?.trim() ||
    "";

  return {
    plugins: [react(), llmProxyPlugin(llmProvider), googleCalendarProxyPlugin(calendarKey), mcpHostPlugin(llmProvider)]
  };
});
