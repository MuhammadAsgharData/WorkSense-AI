import { useEffect, useMemo, useState } from "react";
import { BurnoutSimulator } from "./components/BurnoutSimulator";
import { BurnoutTrendChart } from "./components/BurnoutTrendChart";
import { MetricCard } from "./components/MetricCard";
import { Recommendations } from "./components/Recommendations";
import { WorkloadBars } from "./components/WorkloadBars";
import { getDashboardDataByEmployeeId, getEmployeeContextByEmployeeId } from "./services/dataset";
import { answerWithMockLogic, buildDailyBrief, buildWellbeingSuggestion } from "./services/chatbot";
import { fetchGoogleCalendarMeetings, fetchGoogleCalendarMeetingsWithAccessToken } from "./services/calendar";
import { getGoogleCalendarAccessToken } from "./services/googleOAuth";
import { getAgentChatReply } from "./services/llm";
import { fetchMcpStatus } from "./services/mcp";
import { fetchMockCalendarData } from "./services/mockData";
import type { CalendarMeeting, ChatMessage, DashboardData, EmployeeContext, McpStatusInfo } from "./types";

function App() {
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [meetings, setMeetings] = useState<CalendarMeeting[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [employeeIdInput, setEmployeeIdInput] = useState("");
  const [quickSwitchId, setQuickSwitchId] = useState("");
  const [displayNameInput, setDisplayNameInput] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [activeEmployeeId, setActiveEmployeeId] = useState("");
  const [activeDisplayName, setActiveDisplayName] = useState("");
  const [activeEmail, setActiveEmail] = useState("");
  const [calendarOAuthToken, setCalendarOAuthToken] = useState("");
  const [idError, setIdError] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatStatus, setChatStatus] = useState<"mcp" | "groq" | "fallback" | "idle">("idle");
  const [activeProvider, setActiveProvider] = useState<"gemini" | "groq" | null>(null);
  const [mcpStatus, setMcpStatus] = useState<McpStatusInfo | null>(null);
  const [mcpPanelOpen, setMcpPanelOpen] = useState(false);
  const [calendarStatus, setCalendarStatus] = useState<"live" | "fallback" | "idle">("idle");
  const [oauthStatus, setOauthStatus] = useState<"connected" | "idle" | "error">("idle");
  const [employeeContext, setEmployeeContext] = useState<EmployeeContext | null>(null);

  useEffect(() => {
    fetchMcpStatus()
      .then((status) => setMcpStatus(status))
      .catch(() => setMcpStatus(null));
  }, []);

  useEffect(() => {
    async function load() {
      if (!activeEmployeeId) {
        return;
      }

      const [dashboardData, contextData] = await Promise.all([
        getDashboardDataByEmployeeId(activeEmployeeId),
        getEmployeeContextByEmployeeId(activeEmployeeId)
      ]);
      if (!dashboardData || !contextData) {
        setIdError("Employee ID not found in dataset. Try ENG_0001 style IDs.");
        setDashboard(null);
        setEmployeeContext(null);
        return;
      }

      let calendarData: CalendarMeeting[] = [];
      try {
        if (calendarOAuthToken) {
          calendarData = await fetchGoogleCalendarMeetingsWithAccessToken(calendarOAuthToken, "primary");
          setCalendarStatus("live");
        } else if (activeEmail) {
          calendarData = await fetchGoogleCalendarMeetings(activeEmail);
          setCalendarStatus("live");
        } else {
          calendarData = await fetchMockCalendarData();
          setCalendarStatus("fallback");
        }
      } catch {
        calendarData = await fetchMockCalendarData();
        setCalendarStatus("fallback");
      }

      setIdError("");
      setDashboard(dashboardData);
      setEmployeeContext(contextData);
      setMeetings(calendarData);

      const intro = buildDailyBrief(calendarData, dashboardData.snapshot);
      const wellbeing = buildWellbeingSuggestion(dashboardData.snapshot);
      setChatMessages([
        { id: "intro", role: "assistant", text: intro },
        { id: "wellbeing", role: "assistant", text: wellbeing }
      ]);
    }
    void load();
  }, [activeEmployeeId, activeEmail, calendarOAuthToken]);

  const burnoutTone = useMemo(() => {
    if (!dashboard) {
      return "normal";
    }
    if (dashboard.snapshot.level === "High") {
      return "danger";
    }
    if (dashboard.snapshot.level === "Medium") {
      return "warn";
    }
    return "good";
  }, [dashboard]);

  const submitPrompt = async (rawPrompt: string) => {
    if (!dashboard || !employeeContext) {
      return;
    }
    const input = rawPrompt.trim();
    if (!input || chatLoading) {
      return;
    }

    const userMessage: ChatMessage = { id: crypto.randomUUID(), role: "user", text: input };
    setChatMessages((prev) => [...prev, userMessage]);
    setChatInput("");
    setChatLoading(true);
    setChatStatus("idle");

    try {
      const result = await getAgentChatReply({
        employeeId: activeEmployeeId,
        dashboard,
        employeeContext,
        meetings,
        userInput: input,
        recentMessages: chatMessages
      });
      const answer: ChatMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        text: result.reply,
        toolCalls: result.toolTrace
      };
      setChatMessages((prev) => [...prev, answer]);
      setChatStatus(result.mode);
      if (result.provider) {
        setActiveProvider(result.provider);
      }
    } catch {
      const fallback = answerWithMockLogic(input, meetings, dashboard.snapshot);
      const answer: ChatMessage = { id: crypto.randomUUID(), role: "assistant", text: fallback };
      setChatMessages((prev) => [...prev, answer]);
      setChatStatus("fallback");
    } finally {
      setChatLoading(false);
    }
  };

  const submitChat = () => {
    void submitPrompt(chatInput);
  };

  const todayLabel = new Date().toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric"
  });
  const baselineHours = Number(employeeContext?.records[0]?.baseline_hours || 40);
  const resolvedDisplayName = activeDisplayName || employeeContext?.profile.employeeName || "Engineer";
  const handleEmployeeStart = () => {
    if (!employeeIdInput.trim()) {
      setIdError("Please enter an employee ID.");
      return;
    }
    setActiveEmployeeId(employeeIdInput.trim().toUpperCase());
    setActiveDisplayName(displayNameInput.trim());
    setActiveEmail(emailInput.trim());
  };

  const handleQuickSwitch = (targetId: string) => {
    const normalized = targetId.trim().toUpperCase();
    if (!normalized) {
      return;
    }
    setActiveDisplayName("");
    setActiveEmployeeId(normalized);
    setQuickSwitchId("");
  };

  const handleGoogleCalendarConnect = async () => {
    try {
      const accessToken = await getGoogleCalendarAccessToken();
      setCalendarOAuthToken(accessToken);
      setOauthStatus("connected");
      setIdError("");
    } catch (error) {
      setOauthStatus("error");
      setIdError(String(error));
    }
  };

  return (
    <>
      {!activeEmployeeId && (
        <div className="onboarding-overlay">
          <div className="onboarding-card">
            <h2>Enter Employee ID</h2>
            <p>Connect Google Calendar (OAuth) for private events, or use email/public-calendar fallback.</p>
            <input
              placeholder="Your name (optional)"
              value={displayNameInput}
              onChange={(e) => setDisplayNameInput(e.target.value)}
            />
            <input placeholder="your.email@gmail.com" value={emailInput} onChange={(e) => setEmailInput(e.target.value)} />
            <button className="secondary-btn" onClick={() => void handleGoogleCalendarConnect()}>
              Connect Google Calendar
            </button>
            {oauthStatus === "connected" ? <p>Google OAuth connected for this session.</p> : null}
            <input
              placeholder="Example: ENG_0001"
              value={employeeIdInput}
              onChange={(e) => setEmployeeIdInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  handleEmployeeStart();
                }
              }}
            />
            {idError ? <p className="onboarding-error">{idError}</p> : null}
            <button onClick={handleEmployeeStart}>Continue</button>
          </div>
        </div>
      )}
      <main className="app-shell">
        <aside className="chat-panel">
          <header>
            <h1>WorkSense AI</h1>
            <p>LLM responses scoped to {activeEmployeeId || "selected user"}.</p>
            {employeeContext ? <p>Profile: {employeeContext.profile.roleLevel} - {employeeContext.profile.team}</p> : null}
            {calendarStatus === "live" ? <p>Status: Calendar connected {calendarOAuthToken ? "(OAuth)" : `(${activeEmail})`}.</p> : null}
            {calendarStatus === "fallback" ? <p className="chat-warning">Status: Calendar fallback mode (mock meetings).</p> : null}
            {mcpStatus?.connected ? (
              <div className="mcp-status-row">
                <span className="mcp-badge">
                  MCP Connected · {mcpStatus.tools.length} tools ({mcpStatus.serverInfo?.name})
                </span>
                <button
                  type="button"
                  className="mcp-inspect-btn"
                  onClick={() => setMcpPanelOpen((prev) => !prev)}
                >
                  {mcpPanelOpen ? "Hide MCP" : "Inspect MCP"}
                </button>
              </div>
            ) : null}
            {mcpPanelOpen && mcpStatus ? (
              <div className="mcp-inspector">
                <strong>Tools ({mcpStatus.tools.length}):</strong>
                <ul>
                  {mcpStatus.tools.map((tool) => (
                    <li key={tool.name}>
                      <code>{tool.name}</code>
                    </li>
                  ))}
                </ul>
                <strong>Resources ({mcpStatus.resources.length}):</strong>
                <ul>
                  {mcpStatus.resources.map((res) => (
                    <li key={res.uri}>
                      <code>{res.uri}</code>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {chatStatus === "mcp" ? (
              <p>
                Status: {activeProvider === "gemini" ? "Gemini" : "Groq"} + Python MCP Agent active.
              </p>
            ) : null}
            {chatStatus === "groq" ? (
              <p>
                Status: {mcpStatus?.llmProvider === "gemini" ? "Gemini" : "LLM"} connected (direct prompt).
              </p>
            ) : null}
            {chatStatus === "fallback" ? <p className="chat-warning">Status: Using fallback responses (check API key/server).</p> : null}
          </header>
          <div className="chat-thread">
            <div className="assistant-title">
              <span className="assistant-status-dot" aria-hidden="true" />
              Assistant
            </div>
            {chatMessages.map((message) => (
              <div key={message.id} className={`bubble ${message.role}`}>
                <div>{message.text}</div>
                {message.toolCalls && message.toolCalls.length > 0 ? (
                  <details className="mcp-trace">
                    <summary>MCP Tools Used ({message.toolCalls.length})</summary>
                    <ul>
                      {message.toolCalls.map((tc, index) => (
                        <li key={`${tc.name}-${index}`}>
                          <code>{tc.name}</code>({JSON.stringify(tc.arguments)})
                          {tc.isError ? " [error]" : ""}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
            ))}
            {chatLoading ? <div className="bubble assistant">Thinking...</div> : null}
          </div>
          <div className="quick-prompts">
            <button onClick={() => setChatInput("This week?")}>This week?</button>
            <button onClick={() => setChatInput("Time off?")}>Time off?</button>
            <button onClick={() => setChatInput("Simulate 2 PTO days")}>Simulate 2 PTO days</button>
            <button onClick={() => setChatInput("Focus plan")}>Focus plan</button>
          </div>
          <div className="chat-input-row">
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask about meetings, burnout, or recovery..."
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  submitChat();
                }
              }}
            />
            <button onClick={() => void submitChat()} disabled={chatLoading}>
              {chatLoading ? "..." : "Send"}
            </button>
          </div>
        </aside>

        <section className="dashboard">
          <div className="top-banner">
            <span>
              <strong>{todayLabel}</strong> · {meetings.length} meetings scheduled ·{" "}
              {dashboard
                ? `${dashboard.snapshot.overtimeHours}h overtime (${dashboard.snapshot.level} risk)`
                : "Loading workload..."}
            </span>
            <button
              type="button"
              disabled={!dashboard || chatLoading}
              onClick={() =>
                void submitPrompt(
                  "Build a realistic focus and recovery plan for today based on my current meetings and burnout score."
                )
              }
            >
              Plan today
            </button>
          </div>
          <header className="dash-header">
            <div>
              <h2>{resolvedDisplayName}</h2>
              <p>
                {employeeContext
                  ? `${employeeContext.profile.roleLevel} · ${employeeContext.profile.team} · ${activeEmployeeId}`
                  : "Personal burnout intelligence & recovery planning"}
              </p>
            </div>
            <div className="dash-header-right">
              <div className="profile-switcher" aria-label="Switch demo employee profile">
                <button
                  type="button"
                  className={activeEmployeeId === "ENG_0001" ? "active" : ""}
                  onClick={() => handleQuickSwitch("ENG_0001")}
                >
                  ENG_0001 (Low)
                </button>
                <button
                  type="button"
                  className={activeEmployeeId === "ENG_0022" ? "active" : ""}
                  onClick={() => handleQuickSwitch("ENG_0022")}
                >
                  ENG_0022 (Mod)
                </button>
                <input
                  placeholder="ID (e.g. ENG_0045)"
                  value={quickSwitchId}
                  onChange={(e) => setQuickSwitchId(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      handleQuickSwitch(quickSwitchId);
                    }
                  }}
                />
              </div>
              <span className={`risk-pill tone-${burnoutTone}`}>
                {dashboard ? `${dashboard.snapshot.level} risk` : "Loading..."}
              </span>
            </div>
          </header>

          {idError && activeEmployeeId ? <p className="onboarding-error">{idError}</p> : null}

          {dashboard ? (
            <>
              <div className="metric-grid">
                <MetricCard
                  title="Burnout Score"
                  value={`${dashboard.snapshot.score}`}
                  subtitle={`${dashboard.snapshot.level} tier (0–100)`}
                  tone={burnoutTone}
                />
                <MetricCard
                  title="Hours This Week"
                  value={`${dashboard.workloadTrend[dashboard.workloadTrend.length - 1]?.hours ?? 0}h`}
                  subtitle={`+${dashboard.snapshot.overtimeHours}h overtime`}
                  tone="warn"
                />
                <MetricCard
                  title="Days Without Break"
                  value={`${dashboard.snapshot.daysWithoutBreak}`}
                  subtitle="Since last PTO"
                  tone="danger"
                />
                <MetricCard
                  title="PTO Available"
                  value={`${dashboard.snapshot.ptoAvailable}d`}
                  subtitle={dashboard.suggestedPtoWindow}
                  tone="good"
                />
              </div>

              <div className="charts-grid">
                <WorkloadBars points={dashboard.workloadTrend} baselineHours={baselineHours} />
                <BurnoutTrendChart points={dashboard.burnoutTrend} />
              </div>

              <BurnoutSimulator
                employeeId={activeEmployeeId}
                currentScore={dashboard.snapshot.score}
                onAskAgent={(prompt) => void submitPrompt(prompt)}
              />

              <Recommendations items={dashboard.recommendations} />

              <footer className="dash-footer">
                <span>
                  <strong>WorkSense AI</strong> · Python 35/25/20/20 Burnout Scorer + MCP Server
                </span>
                <span>Operational workload proxy only (not medical advice) · Scoped to {activeEmployeeId}</span>
              </footer>
            </>
          ) : (
            <section className="panel">Loading employee dashboard...</section>
          )}
        </section>
      </main>
    </>
  );
}

export default App;
