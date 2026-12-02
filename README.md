# WorkSense AI — Personal Burnout Intelligence

WorkSense AI is a personal, privacy-first burnout intelligence system for engineers. It combines a **Python Burnout Scoring & Recovery Engine**, a **Model Context Protocol (MCP) server**, and a **React + TypeScript + Vite dashboard** with an **AI Agent chatbot** powered by **Google Gemini** (or Groq) tool calling and optional Google Calendar sync.

---

## How to Run This Project (Step-by-Step)

### Option A: Deploy to Streamlit Community Cloud (Public URL, Not Localhost)
1. Push this repository to GitHub (make sure `.env` is **not** committed — `.gitignore` already excludes it).
2. Go to **[share.streamlit.io](https://share.streamlit.io/)** and sign in with GitHub.
3. Click **Create app** → choose your repository and branch, and set **Main file path** to:
   ```text
   streamlit_app.py
   ```
4. Click **Advanced settings** → **Secrets** and paste your Gemini key:
   ```toml
   GEMINI_API_KEY = "your_gemini_api_key_here"
   ```
5. Click **Deploy** — Streamlit Cloud installs `requirements.txt` and gives you a live `https://<your-app>.streamlit.app` URL.

*(You can also run the Streamlit version locally with `streamlit run streamlit_app.py`.)*

---

### Option B: Run the React + Vite Web App Locally
#### 1. Prerequisites
Make sure you have:
- **Node.js 18+** (includes `npm`)
- **Python 3.10+** (with `pandas` installed; `pytest` is used for running tests)
- *(Optional, for live AI Agent chat)* A free **Gemini API key** from [aistudio.google.com/apikey](https://aistudio.google.com/apikey) (or a Groq API key)

Check your versions:
```bash
node --version
python3 --version
```

### 2. Install Dependencies
From the project root folder:

```bash
# 1) Install frontend / Vite dependencies
npm install

# 2) Install Python dependencies (if pandas/pytest are not already installed)
pip install -r requirements.txt
```

### 3. Configure Environment Variables (`.env`)
Copy the example environment file and add your Gemini API key:

```bash
cp .env.example .env
```

Open `.env` and set:
```env
GEMINI_API_KEY=your_gemini_api_key_here
```
- **Without an API key**: The dashboard and Python MCP server still work, and the chatbot automatically uses local deterministic fallback replies.
- **With `GEMINI_API_KEY` (or `GROQ_API_KEY`)**: The chatbot becomes a live **AI + Python MCP Agent** that calls MCP tools on your Python engine and displays an **MCP Tools Used** trace in the chat.
- *(Optional)* Add `GOOGLE_CALENDAR_KEY` or `VITE_GOOGLE_OAUTH_CLIENT_ID` for live Google Calendar events; otherwise the app uses mock meetings cleanly.

### 4. Start the App
```bash
npm run dev
```
Vite will print a local URL (typically `http://localhost:5173`). Open it in your browser.

On startup, the Vite Node MCP Host automatically spawns `python3 mcp_server/server.py` over `stdio`, completes the MCP `initialize` handshake, and connects the AI agent to your Python tools.

### 5. Try It Out in the Browser
1. On the **Enter Employee ID** screen, enter a sample employee ID such as:
   - `ENG_0001` (or any ID from `ENG_0001` through `ENG_0500` in `src/files/final_burnout_master.csv`)
2. Click **Continue** to load the burnout dashboard, workload charts, recovery recommendations, and AI assistant.
3. In the left sidebar:
   - Check the green **`MCP Connected · 5 tools (worksense-burnout-mcp)`** badge and click **Inspect MCP** to view all discovered MCP tools and resources.
   - Click **Simulate 2 PTO days** (or type *"What happens to my burnout score if I cut 4 hours of overtime and take 2 PTO days?"*) to watch the AI agent invoke Python MCP tools and render the **MCP Tools Used** trace.
   - Try asking about another employee (e.g. *"What is ENG_0002's burnout score?"*) to verify the privacy guardrail blocks cross-employee data access.

---

## Running Tests & Production Build

### Test the Python Burnout Engine & MCP Protocol
```bash
python3 -m pytest -v
```
This runs unit tests on the 35/25/20/20 burnout predictor, recovery recommendations, privacy scoping, and an end-to-end JSON-RPC 2.0 `stdio` subprocess test against `mcp_server/server.py`.

### Build the Frontend (TypeScript + Vite)
```bash
npm run build
```

---

## Using the Python MCP Server with External AI Clients
You can also connect `mcp_server/server.py` directly to **Claude Desktop**, **Cursor**, or **Antigravity** without running the web UI. See [`mcp_config.example.json`](mcp_config.example.json):

```json
{
  "mcpServers": {
    "worksense-burnout": {
      "command": "python3",
      "args": ["/ABSOLUTE/PATH/TO/WorkSense-AI---Personal-Burnout-Intelligence-main 2/mcp_server/server.py"],
      "env": {
        "WORKSENSE_SCOPED_EMPLOYEE": "ENG_0001"
      }
    }
  }
}
```

---

## Architecture Overview

```
┌───────────────────────────┐      JSON-RPC 2.0 (stdio)      ┌────────────────────────────────┐
│   External MCP Clients    │ ─────────────────────────────▶ │  Python MCP Server             │
│ (Claude, Cursor, AGY)     │                                │  mcp_server/server.py          │
└───────────────────────────┘                                │                                │
                                                             │  - BurnoutEngine               │
┌───────────────────────────┐   /api/mcp/*   ┌────────────┐  │    (from recommendation.ipynb) │
│  React + TypeScript UI    │ ─────────────▶ │ Vite Node  │ ─┤  - 35/25/20/20 Scorer          │
│  src/App.tsx              │                │ MCP Host   │  │  - final_burnout_master.csv    │
└───────────────────────────┘                │ + Groq     │  └────────────────────────────────┘
                                             │ Agent Loop │
                                             └────────────┘
```

### Exposed MCP Capabilities
- **Tools**:
  - `get_burnout_assessment(employee_id)` — current score, risk category, overtime, days without break, PTO balance, and 8-week trend.
  - `get_recovery_recommendation(employee_id)` — recovery deficit, need score, urgency, best PTO window, and 4-week team workload outlook.
  - `simulate_burnout_scenario(employee_id, overtime_hours_delta, after_hours_min_delta, planned_pto_days)` — what-if burnout & recovery modeling.
  - `compute_burnout_score(...)` — standalone Python 35/25/20/20 burnout predictor (`O`, `A`, `R`, `W`).
  - `get_team_workload_forecast(team)` — privacy-preserving aggregated team workload patterns.
- **Resources**:
  - `worksense://methodology/burnout-model` — scoring weights, recovery rubric, privacy rules, and AI limitations.
  - `worksense://employees/directory` — non-sensitive sample employee IDs and team list.
- **Prompts**:
  - `weekly_wellbeing_checkin`
  - `pto_timing_advisor`

### Privacy Guardrails, Risks & Limitations
- **Strict Employee Scoping**: Both the Vite MCP Host (`server/mcpHost.ts`) and `mcp_server/server.py` (`--scoped-employee`) block cross-employee tool calls so an AI agent cannot access another engineer's records. Team forecasts expose aggregate statistics only.
- **Non-Clinical Proxy**: Burnout scores are operational workload proxies (hours, overtime, after-hours activity, PTO gaps)—not a medical or psychological diagnosis.
- **Graceful Fallback**: If `GROQ_API_KEY` or tool calling is unavailable, chat degrades gracefully to direct prompting or local deterministic responses.
